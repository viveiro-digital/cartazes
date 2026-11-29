import { execFileSync } from 'node:child_process';
import { lstat, mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Archive } from '@cartazes/publication';
import type { loadConfig } from './config.ts';
import { archiveDump, exportArchive, syncPath, writeAtomic } from './export.ts';
import { maxBytes } from './image.ts';
import { download, inputIntegrity, inputPath, masterFilename, matches, readOptional } from './masters.ts';

type Config = Awaited<ReturnType<typeof loadConfig>>;
type Get = (path: string) => Promise<Response>;
const volumes = '/Volumes';

async function entry(path: string) {
  return lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
}

async function externalVolume(config: Config) {
  if (!config.externalMasters) return;
  const [name, ...subdirectories] = relative(volumes, config.externalMasters).split(sep);
  if (!name || name === '..' || !subdirectories.length) {
    throw new Error('Informe external_masters em uma pasta do HD externo sob /Volumes.');
  }
  const root = join(volumes, name);
  const mounted = await entry(root);
  if (!mounted) return;
  if (!mounted.isDirectory() || mounted.dev === (await stat('/')).dev ||
      mounted.dev === (await stat(volumes)).dev ||
      mounted.dev === (await stat(config.repo)).dev ||
      mounted.dev === (await entry(config.masters))?.dev) {
    throw new Error(`Destino não é um HD externo separado: ${root}.`);
  }
  const info = execFileSync('/usr/sbin/diskutil', ['info', '-plist', root]);
  const property = (key: string) => execFileSync('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', '-'],
    { input: info, encoding: 'utf8' }).trim();
  if (property('Internal') !== 'false' || property('MountPoint') !== root) {
    throw new Error(`Destino não é um HD externo separado: ${root}.`);
  }
  if (property('VolumeUUID').toUpperCase() !== config.externalVolumeUuid) {
    throw new Error(`HD diferente do configurado: ${root}. Confira external_volume_uuid.`);
  }
  return { root, mounted };
}

async function checkDirectory(volume: NonNullable<Awaited<ReturnType<typeof externalVolume>>>, directory: string, create = false) {
  const { root, mounted } = volume;
  const path = relative(root, directory);
  if (path === '..' || path.startsWith(`..${sep}`)) throw new Error(`Destino fora do HD: ${directory}.`);
  const current = await entry(root);
  if (current?.dev !== mounted.dev || current.ino !== mounted.ino) throw new Error('O HD ficou indisponível durante o backup.');
  let parent = root;
  for (const part of path ? path.split(sep) : []) {
    const child = join(parent, part);
    let found = await entry(child);
    if (!found && create) {
      await mkdir(child, { mode: 0o700 });
      await syncPath(parent);
      found = await entry(child);
    }
    if (!found?.isDirectory() || found.dev !== mounted.dev) throw new Error(`Pasta inválida no HD: ${child}.`);
    parent = child;
  }
}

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
        return [{ path: inputPath(id), key: upload_key, hash: image_status === 'ready' && master !== null ? masterFilename(master).slice(0, 64) : null }];
      }),
    };
  } finally {
    db.close();
  }
}

export async function backup(config: Config, archive: Archive, get: Get) {
  const dump = archiveDump(archive);
  await exportArchive(config.repo, archive, dump);
  console.log('Acervo exportado.');
  const mountedVolume = await externalVolume(config);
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
    const previous = await entry(marker);
    if (previous && (!previous.isFile() || previous.dev !== volume.mounted.dev)) throw new Error('Marcador inválido no HD.');
    if (previous) markerDate = previous.mtime.toISOString();
    await checkDirectory(volume, masters, true);

    const dbPath = join(temp, 'editor.sql');
    editorDump(config, dbPath);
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
        if (!local) throw new Error(`Matriz ausente ou alterada no HD e no R2 privado: ${name}.`);
        await writeAtomic(mac, local, { replace: false, flush: true });
      }
      if (external) {
        await syncPath(hd);
        present++;
      } else {
        await checkDirectory(volume, masters);
        // A publicação por link do temporário impede sobrescrita mesmo em caso de corrida.
        await writeAtomic(hd, local, { replace: false, flush: true });
        const written = await readExternal(hd, maxBytes);
        if (!written || !matches(name, written)) {
          divergent++;
          throw new Error(`SHA-256 divergente após copiar a Matriz: ${name}.`);
        }
        copied++;
      }
    }
    if (divergent) throw new Error('A cópia externa contém Matrizes divergentes.');

    for (const { key, path, hash } of uploads) {
      const upload = await download(get, path);
      if (!upload || upload.key !== key || !inputIntegrity(upload, hash).startsWith('íntegra')) {
        throw new Error(`Upload pendente ausente ou divergente: ${key}.`);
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
    await checkDirectory(volume, dirname(marker));
    await writeAtomic(marker, `${date}\n`, { flush: true });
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
    await checkDirectory(volume, dirname(path));
    const found = await entry(path);
    if (!found) return null;
    if (!found.isFile() || found.dev !== volume.mounted.dev) throw new Error(`Arquivo inválido no HD: ${path}.`);
    return readOptional(path, limit);
  }

  async function copy(path: string, bytes: Buffer) {
    await checkDirectory(volume, dirname(path), true);
    const existing = await readExternal(path);
    if (!existing?.equals(bytes)) await writeAtomic(path, bytes, { flush: true });
    else {
      await syncPath(path);
      await syncPath(dirname(path));
    }
  }
}
