import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, realpath, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Archive, WithdrawalCleanup } from '@cartazes/publication';
import type { loadConfig } from './config.ts';
import { archiveDump, exportArchive, syncPath, writeAtomic } from './export.ts';
import { collect, maxBytes, sha256 } from './image.ts';

type Config = Awaited<ReturnType<typeof loadConfig>>;
type Get = (path: string) => Promise<Response>;

export function masterFilename(value: unknown) {
  const master = typeof value === 'string' ? JSON.parse(value) : null;
  if (typeof master?.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(master.sha256) ||
      typeof master.format !== 'string' || !/^(jpg|png|tif|webp)$/.test(master.format)) {
    throw new Error('Matriz inválida no Acervo.');
  }
  return `${master.sha256}.${master.format}`;
}

export async function readOptional(path: string, limit?: number) {
  try {
    if (limit !== undefined && (await stat(path)).size > limit) {
      throw new Error('Arquivo local maior que o limite esperado.');
    }
    return await readFile(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return null;
  }
}

async function download(get: Get, path: string) {
  const response = await get(path);
  if (response.status === 404) {
    await response.body?.cancel();
    return null;
  }
  if (!response.body) throw new Error('Resposta vazia do armazenamento privado.');
  const bytes = await collect(response.body, response.headers.get('Content-Length'));
  return { bytes, sha256: response.headers.get('X-Master-SHA256'), etag: response.headers.get('ETag') };
}

function matches(filename: string, bytes: Buffer) {
  return sha256(bytes) === filename.slice(0, 64);
}

type MasterInput = { id: string; master: string | null };
type Delete = (path: string, hash: string, etag?: string) => Promise<boolean>;

function inputPath(id: string) {
  if (!/^[0-9A-HJKMNP-TV-Z]{26}$/.test(id)) throw new Error('Identificador de reprodução inválido.');
  return `images/${id}/input`;
}

export async function legacyMasters(get: Get) {
  const names: string[] = [];
  let cursor: string | null = null;
  do {
    const page: { names: string[]; cursor: string | null } =
      await (await get(cursor ? `legacy-masters?cursor=${encodeURIComponent(cursor)}` : 'legacy-masters')).json();
    for (const name of page.names) {
      if (!/^[a-f0-9]{64}\.(jpg|png|tif|webp)$/.test(name)) throw new Error('Inventário inválido no R2 privado.');
      names.push(name);
    }
    cursor = page.cursor;
  } while (cursor);
  return names;
}

async function mountedDirectory(path: string | undefined) {
  if (!path) return undefined;
  try {
    return (await stat(path)).isDirectory() ? await realpath(path) : undefined;
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'ENODEV'].includes((error as NodeJS.ErrnoException).code ?? '')) return undefined;
    throw error;
  }
}

export async function cleanupMasterInputs(config: Config, get: Get, remove: Delete, dryRun = false) {
  const uploads = await (await get('master-inputs')).json() as MasterInput[];
  const candidates = uploads.flatMap(({ id, master }) => master ? [{ name: masterFilename(master), path: inputPath(id) }] : []);
  for (const name of await legacyMasters(get)) candidates.push({ name, path: `objects/masters/${name}` });
  if (!candidates.length) return;

  const external = await mountedDirectory(config.externalMasters);
  const mac = await mountedDirectory(config.masters);
  const hdUnavailable = !config.externalMasters ? 'HD não configurado'
    : !external ? 'HD desmontado' : external === mac ? 'HD aponta para o diretório do Mac' : null;
  const kept = new Map<string, Set<string>>();
  for (const { name, path } of candidates) {
    const reason = await clean(name, path);
    if (reason) {
      const names = kept.get(reason) ?? new Set<string>();
      names.add(name);
      kept.set(reason, names);
    }
  }
  const total = new Set([...kept.values()].flatMap(names => [...names])).size;
  if (total) console.warn(`${total} ${total === 1 ? 'Matriz preservada' : 'Matrizes preservadas'} no R2: ${[...kept]
    .map(([reason, names]) => `${reason} (${names.size})`).join(', ')}.`);

  async function clean(name: string, path: string) {
    if (hdUnavailable || !external) return hdUnavailable;
    const local = await check(name, () => readOptional(join(config.masters, name), maxBytes));
    if (local !== 'íntegra') return `Mac: Matriz ${local}`;
    const hd = await check(name, () => readOptional(join(external, name), maxBytes));
    if (hd !== 'íntegra') return `HD: Matriz ${hd}`;
    const macPath = join(config.masters, name);
    const hdPath = join(external, name);
    try {
      const [macFile, hdFile] = await Promise.all([stat(macPath), stat(hdPath)]);
      if (macFile.dev === hdFile.dev && macFile.ino === hdFile.ino) return 'Mac e HD apontam para o mesmo arquivo';
    } catch {
      return 'cópia local ficou indisponível';
    }

    let etag;
    if (dryRun || path.startsWith('objects/')) {
      const remote = await download(get, path);
      if (!remote) return;
      if (!matches(name, remote.bytes)) return 'SHA-256 remoto divergente';
      etag = remote.etag ?? undefined;
    }
    if (!dryRun) {
      try {
        await syncPath(macPath);
        await syncPath(config.masters);
        await syncPath(hdPath);
        await syncPath(external);
      } catch {
        return 'falha ao sincronizar Mac ou HD';
      }
      if (!await remove(path, name.slice(0, 64), etag)) return 'conflito na limpeza do R2 (HTTP 409)';
    }
    console.log(`${dryRun ? 'Removeria' : 'Entrada processada'}: ${path} · ${name}`);
  }
}

async function warnExternalCopy(marker: string | undefined) {
  let modified;
  try {
    if (marker) {
      const entry = await stat(marker);
      if (entry.isFile()) modified = entry.mtimeMs;
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const now = Date.now();
  if (modified === undefined || modified > now) {
    console.warn('Aviso: data da última cópia externa indisponível.');
  } else if (now - modified > 30 * 86400_000) {
    console.warn('Aviso: a última cópia externa tem mais de 30 dias.');
  }
}

export async function removeMasterCopies(config: Pick<Config, 'masters' | 'externalMasters'>, { masters, uploads, incoming }: WithdrawalCleanup) {
  if (!masters.length && !uploads.length && !incoming.length) return;
  if (masters.some(name => !/^[a-f0-9]{64}\.(jpg|png|tif|webp)$/.test(name)) ||
    uploads.some(path => !/^(uploads|staging)\/[0-9A-HJKMNP-TV-Z]{26}$/.test(path)) ||
    incoming.some(id => !/^[0-9A-HJKMNP-TV-Z]{26}$/.test(id))) throw new Error('Inventário inválido para exclusão da Matriz.');
  const reproductionIds = new Set(incoming);
  async function stagedCopies(directory: string) {
    if (!reproductionIds.size) return [];
    const staging = join(directory, '.incoming');
    const staged = await readdir(staging).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    return staged.filter(name => /^[0-9A-HJKMNP-TV-Z]{26}-[a-f0-9]{64}$/.test(name) && reproductionIds.has(name.slice(0, 26)))
      .map(name => join(staging, name));
  }
  const localStaged = await stagedCopies(config.masters);
  const external = await mountedDirectory(config.externalMasters);
  if (!external) {
    throw new Error('Monte o HD externo e configure external_masters para concluir a exclusão da Matriz.');
  }
  const externalStaged = await stagedCopies(external);
  for (const path of uploads) await rm(join(external, '..', path), { force: true });
  for (const directory of new Set([config.masters, external])) {
    for (const name of masters) await rm(join(directory, name), { force: true });
  }
  for (const path of new Set([...localStaged, ...externalStaged])) await rm(path, { force: true });
}

export async function backup(config: Config, archive: Archive, inventory: string[], get: Get) {
  await warnExternalCopy(config.externalBackupMarker);
  // O inventário do Editor exclui Matrizes com exclusão já confirmada.
  const files = new Set(inventory.map(masterFilename));
  const uploads = new Map<string, string[]>();
  for (const { id, master } of await (await get('master-inputs')).json() as MasterInput[]) {
    if (!master) continue;
    const name = masterFilename(master);
    const paths = uploads.get(name) ?? [];
    paths.push(inputPath(id));
    uploads.set(name, paths);
  }
  await mkdir(config.masters, { recursive: true, mode: 0o700 });
  let downloaded = 0;
  for (const filename of files) {
    const path = join(config.masters, filename);
    const local = await readOptional(path, maxBytes);
    if (local) {
      if (!matches(filename, local)) throw new Error(`Matriz local alterada: ${filename}. Execute cartazes fixity.`);
      continue;
    }
    const external = config.externalMasters && await readOptional(join(config.externalMasters, filename), maxBytes);
    let bytes = external && matches(filename, external) ? external : undefined;
    if (!bytes) {
      for (const source of [`objects/masters/${filename}`, ...(uploads.get(filename) ?? [])]) {
        const remote = await download(get, source);
        if (remote && matches(filename, remote.bytes)) {
          bytes = remote.bytes;
          break;
        }
      }
    }
    if (!bytes || !matches(filename, bytes)) throw new Error(`Matriz ausente ou alterada no HD externo e no R2 privado: ${filename}.`);
    await writeAtomic(path, bytes, { replace: false, flush: true });
    downloaded++;
  }
  await exportArchive(config.repo, archive, archiveDump(archive));
  console.log(`${downloaded} Matrizes baixadas · Acervo exportado.`);
}

async function check(filename: string, read: () => Promise<Buffer | null>) {
  try {
    const bytes = await read();
    if (!bytes) return 'ausente';
    return matches(filename, bytes) ? 'íntegra' : 'alterada';
  } catch {
    return 'erro de leitura';
  }
}

export async function fixity(config: Config, inventory: string[], get: Get) {
  const external = await mountedDirectory(config.externalMasters);
  const hdNotice = external ? null : 'HD indisponível. Conferência do HD não realizada.';
  if (hdNotice) console.warn(hdNotice);
  async function localNames(directory: string) {
    const names = await readdir(directory).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    return names.filter(name => /^[a-f0-9]{64}\.(jpg|png|tif|webp)$/.test(name));
  }
  const names = new Set([...inventory.map(masterFilename), ...await localNames(config.masters),
    ...(external ? await localNames(external) : [])]);
  const rows = [];
  let issues = hdNotice ? 1 : 0;
  for (const name of [...names].sort()) {
    const mac = await check(name, () => readOptional(join(config.masters, name), maxBytes));
    const hd = external
      ? await check(name, () => readOptional(join(external, name), maxBytes))
      : 'não conferida';
    const goodCopy = mac === 'íntegra' ? 'Mac' : hd === 'íntegra' ? 'HD externo' : 'nenhuma confirmada';
    rows.push(`| \`${name}\` | ${mac} | ${hd} | ${goodCopy} |`);
    if (mac !== 'íntegra' || (external && hd !== 'íntegra')) {
      issues++;
      console.warn(`${name}: Mac ${mac}, HD externo ${hd}. Cópia boa: ${goodCopy}.`);
    }
  }

  const pending = (await (await get('master-inputs')).json() as MasterInput[])
    .map(({ id, master }) => ({ path: inputPath(id), hash: master ? masterFilename(master).slice(0, 64) : null }));
  for (const name of await legacyMasters(get)) pending.push({ path: `objects/masters/${name}`, hash: name.slice(0, 64) });
  const inputRows = [];
  for (const { path, hash } of pending) {
    let status;
    try {
      const input = await download(get, path);
      if (!input) status = 'ausente';
      else if (hash || input.sha256) status = sha256(input.bytes) === (hash ?? input.sha256) ? 'íntegra' : 'alterada';
      // Uploads legados usavam PUT simples, cujo ETag registra o MD5.
      else if (/^"[a-f0-9]{32}"$/.test(input.etag ?? '')) {
        status = `"${createHash('md5').update(input.bytes).digest('hex')}"` === input.etag ? 'íntegra (MD5 legado)' : 'alterada';
      } else status = 'sem checksum';
    } catch {
      status = 'erro de leitura';
    }
    if (!status.startsWith('íntegra')) {
      issues++;
      console.warn(`${path}: R2 privado ${status}.`);
    }
    inputRows.push(`| \`${path}\` | ${status} |`);
  }

  const date = new Date().toISOString();
  const directory = join(config.repo, 'data/reports');
  await mkdir(directory, { recursive: true });
  const path = join(directory, `fixity-${date.slice(0, 10)}.md`);
  const summary = `${names.size} Matrizes · ${pending.length} entradas conferidas no R2 privado · ${issues} divergências ou falhas`;
  await writeAtomic(path, [
    `# Fixity · ${date}`, '', summary, '', ...(hdNotice ? [hdNotice, ''] : []),
    '| Matriz | Mac | HD externo | Cópia boa |', '| --- | --- | --- | --- |', ...rows, '',
    '| Entrada pendente | R2 privado |', '| --- | --- |', ...inputRows, '',
  ].join('\n'));
  console.log(`${summary}. Relatório: ${path}`);
  return issues;
}
