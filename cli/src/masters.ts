import { randomInt } from 'node:crypto';
import { mkdir, readFile, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Archive, WithdrawalCleanup } from '@cartazes/publication';
import type { loadConfig } from './config.ts';
import { archiveDump, exportArchive, writeAtomic } from './export.ts';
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

async function download(get: Get, filename: string) {
  const response = await get(`objects/masters/${filename}`);
  if (response.status === 404) {
    await response.body?.cancel();
    return null;
  }
  if (!response.body) throw new Error('Resposta vazia do armazenamento privado.');
  return collect(response.body, response.headers.get('Content-Length'));
}

function matches(filename: string, bytes: Buffer) {
  return sha256(bytes) === filename.slice(0, 64);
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
  const external = config.externalMasters;
  const mounted = external && (await stat(external).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  }))?.isDirectory();
  if (!mounted && (masters.length || uploads.length || localStaged.length)) {
    throw new Error('Monte o HD externo e configure external_masters para concluir a exclusão da Matriz.');
  }
  if (!external || !mounted) return;
  const externalStaged = await stagedCopies(external);
  for (const path of uploads) await rm(join(external, '..', path), { force: true });
  for (const directory of new Set([config.masters, external])) {
    for (const name of masters) await rm(join(directory, name), { force: true });
  }
  for (const path of new Set([...localStaged, ...externalStaged])) await rm(path, { force: true });
}

export async function backup(config: Config, archive: Archive, inventory: string[], get: Get) {
  await warnExternalCopy(config.externalBackupMarker);
  const files = new Set([...inventory, ...archive.reproductions.map(row => row.master)].map(masterFilename));
  await mkdir(config.masters, { recursive: true, mode: 0o700 });
  let downloaded = 0;
  for (const filename of files) {
    const path = join(config.masters, filename);
    const local = await readOptional(path, maxBytes);
    if (local) {
      if (!matches(filename, local)) throw new Error(`Matriz local alterada: ${filename}. Execute cartazes fixity.`);
      continue;
    }
    const bytes = await download(get, filename);
    if (!bytes || !matches(filename, bytes)) throw new Error(`Matriz ausente ou alterada no R2 privado: ${filename}.`);
    await writeAtomic(path, bytes, { replace: false });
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
  const registered = [...new Set(inventory.map(masterFilename))];
  const local = await readdir(config.masters).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const names = new Set([...registered, ...local.filter(name => /^[a-f0-9]{64}\.(jpg|png|tif|webp)$/.test(name))]);
  const candidates = [...registered];
  const sample = new Set<string>();
  while (sample.size < 10 && candidates.length) {
    const index = randomInt(candidates.length);
    sample.add(candidates[index]);
    candidates[index] = candidates[candidates.length - 1];
    candidates.pop();
  }

  const rows = [];
  let issues = 0;
  let checkedRemotely = 0;
  for (const name of [...names].sort()) {
    const mac = await check(name, () => readOptional(join(config.masters, name), maxBytes));
    const verifyRemote = sample.has(name) || mac !== 'íntegra';
    const remote = verifyRemote ? await check(name, () => download(get, name)) : 'não verificada';
    if (verifyRemote) checkedRemotely++;
    const goodCopy = mac === 'íntegra' ? 'Mac' : remote === 'íntegra' ? 'R2 privado' : 'nenhuma confirmada';
    rows.push(`| \`${name}\` | ${mac} | ${remote} | ${goodCopy} |`);
    if (mac !== 'íntegra' || (verifyRemote && remote !== 'íntegra')) {
      issues++;
      console.warn(`${name}: Mac ${mac}, R2 privado ${remote}. Cópia boa: ${goodCopy}.`);
    }
  }

  const date = new Date().toISOString();
  const directory = join(config.repo, 'data/reports');
  await mkdir(directory, { recursive: true });
  const path = join(directory, `fixity-${date.slice(0, 10)}.md`);
  const summary = `${names.size} Matrizes · ${checkedRemotely} verificações no R2 privado · ${issues} divergências ou falhas`;
  await writeAtomic(path, [
    `# Fixity · ${date}`, '', summary, '',
    '| Matriz | Mac | R2 privado | Cópia boa |', '| --- | --- | --- | --- |', ...rows, '',
  ].join('\n'));
  console.log(`${summary}. Relatório: ${path}`);
  return issues;
}
