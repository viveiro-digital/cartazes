import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Archive } from '@cartazes/publication';
import type { loadConfig } from './config.ts';
import { archiveDump, exportArchive, syncPath, writeAtomic } from './export.ts';
import { checkDirectory, entry, externalVolume } from './external-volume.ts';
import { maxBytes } from './image.ts';
import { download, inputIntegrity, inputPath, masterFilename, matches, readOptional } from './masters.ts';

type Config = Awaited<ReturnType<typeof loadConfig>>;
type Get = (path: string) => Promise<Response>;
function editorDump(config: Config, output: string) {
  if (!config.editorWranglerConfig) throw new Error('Configure editor_wrangler_config para copiar o D1 do editor.');
  execFileSync('pnpm', ['--dir', join(config.repo, 'editor'), 'exec', 'wrangler', 'd1', 'export', 'DB',
    ...(config.local ? ['--local'] : ['--remote', '--skip-confirmation']), '--config', config.editorWranglerConfig, '--output', output], {
    stdio: ['ignore', 'ignore', 'inherit'],
  });
}

function backupInventory(sql: Buffer) {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(sql.toString('utf8'));
    const rows = db.prepare(`SELECT r.id, r.master, r.image_status,
      CASE WHEN r.upload_cleared_at IS NULL THEN r.upload_key END AS upload_key
      FROM reproductions r JOIN posters p ON p.id = r.poster_id
      WHERE p.erase_master = 0 AND p.master_erase_committed_at IS NULL ORDER BY r.id`).all();
    return {
      names: [...new Set(rows.flatMap(row => row.master === null ? [] : [masterFilename(row.master)]))].sort(),
      uploads: rows.flatMap(({ id, upload_key, image_status, master }) => {
        if (upload_key === null) return [];
        if (typeof id !== 'string' || typeof upload_key !== 'string' ||
            !/^(uploads|staging)\/[0-9A-HJKMNP-TV-Z]{26}$/.test(upload_key)) {
          throw new Error('Chave inválida na cópia operacional do Editor.');
        }
        return [{ path: inputPath(id), key: upload_key, matrix: image_status === 'ready' && master !== null ? masterFilename(master) : null }];
      }),
    };
  } finally {
    db.close();
  }
}

export async function backup(config: Config, archive: Archive, get: Get, { probe = externalVolume, dumpEditor = editorDump, write = writeAtomic } = {}) {
  const dump = archiveDump(archive);
  await exportArchive(config.repo, archive, dump);
  console.log('Acervo exportado.');
  const mountedVolume = await probe(config);
  if (!mountedVolume || !config.externalMasters) {
    console.warn('HD desmontado ou não configurado. Cópia externa pendente.');
    return;
  }

  const volume = mountedVolume;
  await mkdir(config.masters, { recursive: true, mode: 0o700 });
  const masters = config.externalMasters;
  const directory = dirname(masters);
  const marker = config.externalBackupMarker;
  const reserved = [masters, ...['uploads', 'staging', 'archive.sqlite', 'archive.sql', 'archive.csv', 'editor.sql']
    .map(name => join(directory, name))].map(path => path.toLowerCase());
  if (!marker || reserved.some(path => marker.toLowerCase() === path || marker.toLowerCase().startsWith(`${path}${sep}`))) {
    throw new Error('Configure external_backup_marker em um arquivo separado no mesmo HD.');
  }

  let copied = 0;
  let present = 0;
  let divergent = 0;
  let markerDate = 'indisponível';
  const temp = await mkdtemp(join(tmpdir(), 'cartazes-editor-'));
  try {
    await checkDirectory(volume, dirname(marker), true);
    const previous = await volume.entry(marker);
    if (previous && (!previous.isFile() || previous.dev !== volume.mounted.dev)) throw new Error('Marcador inválido no HD.');
    if (previous) markerDate = previous.mtime.toISOString();
    await checkDirectory(volume, masters, true);

    const dbPath = join(temp, 'editor.sql');
    await dumpEditor(config, dbPath);
    const sql = await readFile(dbPath);
    const { names, uploads } = backupInventory(sql);
    await verifyInventory(names);

    const inputs = new Map<string, string[]>();
    for (const { id, master } of await (await get('master-inputs')).json() as { id: string; master: string | null }[]) {
      if (!master) continue;
      const name = masterFilename(master);
      const paths = inputs.get(name) ?? [];
      paths.push(inputPath(id));
      inputs.set(name, paths);
    }
    for (const name of names) {
      const hd = join(masters, name);
      const mac = join(config.masters, name);
      const external = await readExternal(hd, maxBytes);
      const macFile = await entry(mac);
      if (macFile && (!macFile.isFile() || macFile.dev === volume.mounted.dev)) {
        throw new Error(`Arquivo inválido para a cópia no Mac: ${mac}.`);
      }
      let local = await readOptional(mac, maxBytes);
      const hdDiverges = external && !matches(name, external);
      if (hdDiverges || (local && !matches(name, local))) {
        divergent++;
        console.error(`Matriz divergente no ${hdDiverges ? 'HD' : 'Mac'}: ${name}. Execute cartazes fixity.`);
        continue;
      }
      if (!local) {
        local = external;
        if (!local) {
          for (const path of [`objects/masters/${name}`, ...(inputs.get(name) ?? [])]) {
            const remote = await download(get, path);
            if (remote && matches(name, remote.bytes)) {
              local = remote.bytes;
              break;
            }
          }
        }
        if (!local) throw new Error(`Matriz ausente ou alterada no Mac, HD e R2 privado: ${name}. Recupere uma cópia íntegra e repita o backup.`);
        await write(mac, local, { replace: false, flush: true });
      }
      if (external) {
        await syncPath(hd);
        present++;
      } else {
        if (!await checkDirectory(volume, masters)) throw new Error('Pasta de Matrizes indisponível no HD.');
        // A publicação por link do temporário impede sobrescrita mesmo em caso de corrida.
        await write(hd, local, { replace: false, flush: true });
        const written = await readExternal(hd, maxBytes);
        if (!written || !matches(name, written)) {
          divergent++;
          throw new Error(`SHA-256 divergente após copiar a Matriz: ${name}.`);
        }
        copied++;
      }
    }
    if (divergent) throw new Error('A cópia externa contém Matrizes divergentes.');

    for (const { key, path, matrix } of uploads) {
      const upload = await download(get, path);
      if (!upload) {
        // O R2 pode ter apagado a entrada antes de o D1 registrar a limpeza.
        if (matrix) {
          console.warn(`Upload já limpo no R2: ${key}. Matriz conferida no Mac e no HD.`);
          continue;
        }
        throw new Error(`Upload pendente ausente no R2: ${key}. Recupere o arquivo da entrada ou reenvie pelo Editor e repita o backup.`);
      }
      if (upload.key !== key || !inputIntegrity(upload, matrix?.slice(0, 64)).startsWith('íntegra')) {
        throw new Error(`Upload pendente divergente: ${key}. Confira o arquivo no Editor e a versão do Worker.`);
      }
      await copy(join(directory, key), upload.bytes);
    }
    for (const name of ['archive.sqlite', 'archive.sql', 'archive.csv']) {
      await copy(join(directory, name), await readFile(join(config.repo, 'data', name)));
    }
    await copy(join(directory, 'editor.sql'), sql);
    await syncPath(masters);
    await verifyInventory(names);
    const date = new Date().toISOString();
    if (!await checkDirectory(volume, dirname(marker))) throw new Error('Pasta do marcador indisponível.');
    await write(marker, `${date}\n`, { flush: true });
    markerDate = date;
  } finally {
    await rm(temp, { recursive: true, force: true });
    console.log(`HD: ${copied} Matrizes copiadas · ${present} já presentes · ${divergent} com divergência · marcador: ${markerDate}.`);
  }

  async function verifyInventory(names: string[]) {
    const current = [...new Set(((await (await get('masters')).json()) as string[]).map(masterFilename))].sort();
    if (JSON.stringify(names) !== JSON.stringify(current)) throw new Error('O inventário de Matrizes mudou ou diverge do D1 configurado. Repita o backup.');
  }

  async function readExternal(path: string, limit?: number) {
    if (!await checkDirectory(volume, dirname(path))) throw new Error(`Pasta indisponível no HD: ${dirname(path)}.`);
    const found = await volume.entry(path);
    if (!found) return null;
    if (!found.isFile() || found.dev !== volume.mounted.dev) throw new Error(`Arquivo inválido no HD: ${path}.`);
    return readOptional(path, limit);
  }

  async function copy(path: string, bytes: Buffer) {
    await checkDirectory(volume, dirname(path), true);
    const existing = await readExternal(path);
    if (!existing?.equals(bytes)) await write(path, bytes, { flush: true });
    else {
      await syncPath(path);
      await syncPath(dirname(path));
    }
  }
}
