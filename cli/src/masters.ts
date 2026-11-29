import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { WithdrawalCleanup } from '@cartazes/publication';
import type { loadConfig } from './config.ts';
import { checkDirectory, entry, externalMastersVolume } from './external-volume.ts';
import { syncPath, writeAtomic } from './export.ts';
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

export async function download(get: Get, path: string) {
  const response = await get(path);
  if (response.status === 404) {
    await response.body?.cancel();
    return null;
  }
  if (!response.body) throw new Error('Resposta vazia do armazenamento privado.');
  const bytes = await collect(response.body, response.headers.get('Content-Length'));
  return { bytes, sha256: response.headers.get('X-Master-SHA256'), etag: response.headers.get('ETag'), key: response.headers.get('X-Upload-Key') };
}

export function inputIntegrity(input: NonNullable<Awaited<ReturnType<typeof download>>>, hash: string | null = null) {
  const expected = hash ?? input.sha256;
  if (expected) return sha256(input.bytes) === expected ? 'íntegra' : 'alterada';
  // Uploads legados usavam PUT simples, cujo ETag registra o MD5.
  if (/^"[a-f0-9]{32}"$/.test(input.etag ?? '')) {
    return `"${createHash('md5').update(input.bytes).digest('hex')}"` === input.etag ? 'íntegra (MD5 legado)' : 'alterada';
  }
  return 'sem checksum';
}

export function matches(filename: string, bytes: Buffer) {
  return sha256(bytes) === filename.slice(0, 64);
}

type MasterInput = { id: string; master: string | null };
type Delete = (path: string, hash: string, etag?: string) => Promise<boolean>;

export function inputPath(id: string) {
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

async function checkExternal(config: Parameters<typeof externalMastersVolume>[0], probe = externalMastersVolume) {
  try {
    const volume = await probe(config);
    return { volume, reason: volume ? null : config.externalMasters ? 'HD desmontado ou pasta de Matrizes indisponível' : 'HD não configurado' };
  } catch (error) {
    return { volume: undefined, reason: error instanceof Error ? error.message : String(error) };
  }
}

export async function cleanupMasterInputs(config: Config, get: Get, remove: Delete, dryRun = false) {
  const uploads = await (await get('master-inputs')).json() as MasterInput[];
  const candidates = uploads.flatMap(({ id, master }) => master ? [{ name: masterFilename(master), path: inputPath(id) }] : []);
  for (const name of await legacyMasters(get)) candidates.push({ name, path: `objects/masters/${name}` });
  if (!candidates.length) return;

  const { volume, reason } = await checkExternal(config);
  const external = config.externalMasters;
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
    if (!volume || !external) return reason;
    const local = await check(name, () => readOptional(join(config.masters, name), maxBytes));
    if (local !== 'íntegra') return `Mac: Matriz ${local}`;
    const macPath = join(config.masters, name);
    const hdPath = join(external, name);
    try {
      if (!await checkDirectory(volume, external)) return 'pasta de Matrizes indisponível';
      const [macFile, hdFile] = await Promise.all([entry(macPath), volume.entry(hdPath)]);
      if (!hdFile) return 'HD: Matriz ausente';
      if (!macFile?.isFile() || macFile.dev === volume.mounted.dev ||
          !hdFile.isFile() || hdFile.dev !== volume.mounted.dev) return 'cópia inválida no Mac ou no HD';
    } catch {
      return 'cópia local ficou indisponível';
    }
    const hd = await check(name, () => readOptional(hdPath, maxBytes));
    if (hd !== 'íntegra') return `HD: Matriz ${hd}`;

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
        if (!await checkDirectory(volume, external)) return 'pasta de Matrizes indisponível';
      } catch {
        return 'falha ao sincronizar Mac ou HD';
      }
      if (!await remove(path, name.slice(0, 64), etag)) return 'conflito na limpeza do R2 (HTTP 409)';
    }
    console.log(`${dryRun ? 'Removeria' : 'Entrada processada'}: ${path} · ${name}`);
  }
}

export async function removeMasterCopies(config: Parameters<typeof externalMastersVolume>[0], { masters, uploads, incoming }: WithdrawalCleanup, probe = externalMastersVolume) {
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
  const { volume, reason } = await checkExternal(config, probe);
  const external = config.externalMasters;
  if (!volume || !external) {
    throw new Error(`Monte o HD externo configurado para concluir a exclusão da Matriz. ${reason ?? ''}`);
  }
  const localStaged = await stagedCopies(config.masters);
  const externalStaged = await checkDirectory(volume, join(external, '.incoming')) ? await stagedCopies(external) : [];
  for (const path of uploads) {
    const destination = join(external, '..', path);
    if (await checkDirectory(volume, dirname(destination))) await rm(destination, { force: true });
  }
  if (!await checkDirectory(volume, external)) throw new Error('Pasta de Matrizes indisponível no HD.');
  for (const directory of new Set([config.masters, external])) {
    for (const name of masters) await rm(join(directory, name), { force: true });
  }
  for (const path of new Set([...localStaged, ...externalStaged])) await rm(path, { force: true });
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
  const { volume, reason } = await checkExternal(config);
  const external = volume && config.externalMasters;
  const hdNotice = external ? null : `HD indisponível. Conferência do HD não realizada. ${reason ?? ''}`.trim();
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
      ? await check(name, async () => {
        if (!volume || !await checkDirectory(volume, external)) throw new Error('HD indisponível.');
        const path = join(external, name);
        const found = await volume.entry(path);
        if (found && (!found.isFile() || found.dev !== volume.mounted.dev)) throw new Error('Arquivo inválido no HD.');
        return readOptional(path, maxBytes);
      })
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
      else status = inputIntegrity(input, hash);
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
