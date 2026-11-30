import { randomUUID } from 'node:crypto';
import { link, mkdir, open, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { archiveSchema, columns, schemaVersion, tables } from '@cartazes/publication';
import type { Archive } from '@cartazes/publication';
import { rightsStatement } from '@cartazes/publication/rights';

function sqlValue(value: string | number | null) {
  if (value === null) return 'NULL';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Número inválido no export.');
    return String(value);
  }
  if (/[\x00-\x1f\x7f\u0085\u2028\u2029]/u.test(value)) {
    return `CAST(X'${Buffer.from(value).toString('hex')}' AS TEXT)`;
  }
  return `'${value.replaceAll("'", "''")}'`;
}

export function archiveDump(archive: Archive) {
  const lines = [
    'BEGIN;',
    'CREATE TABLE archive_metadata (schema_version INTEGER NOT NULL);',
    `INSERT INTO archive_metadata VALUES (${schemaVersion});`,
  ];

  for (const table of tables) {
    lines.push(`CREATE TABLE ${table} (${archiveSchema[table]});`);
    const fields = columns(table);
    for (const row of archive[table] ?? []) {
      const rights = table === 'posters' && rightsStatement(row.rights_statement);
      const exported = rights ? { ...row, rights_statement: rights.code, rights_statement_uri: rights.uri } : row;
      lines.push(`INSERT INTO ${table} VALUES (${fields.map(field => sqlValue(exported[field] ?? null)).join(', ')});`);
    }
  }
  if (archive.withdrawal_notices?.length) {
    lines.push("CREATE TABLE withdrawal_notices (public_id TEXT PRIMARY KEY, kind TEXT CHECK (kind IN ('poster', 'additional_poster', 'collection', 'agent')), slug TEXT, at TEXT, UNIQUE (kind, slug, public_id));");
    for (const { public_id, kind, slug, at } of archive.withdrawal_notices) {
      lines.push(`INSERT INTO withdrawal_notices VALUES (${[public_id, kind, slug, at].map(sqlValue).join(', ')});`);
    }
  }

  if (archive.merged_posters?.length) {
    lines.push('CREATE TABLE merged_posters (public_id TEXT PRIMARY KEY, slug TEXT NOT NULL);');
    for (const { public_id, slug } of archive.merged_posters) {
      lines.push(`INSERT INTO merged_posters VALUES (${sqlValue(public_id)}, ${sqlValue(slug)});`);
    }
  }
  if (archive.launch) {
    lines.push('CREATE TABLE launch_state (origin TEXT NOT NULL, launched_at TEXT NOT NULL);');
    lines.push(`INSERT INTO launch_state VALUES (${sqlValue(archive.launch.origin)}, ${sqlValue(archive.launch.launched_at)});`);
    lines.push('CREATE TABLE published_paths (path TEXT PRIMARY KEY NOT NULL);');
    for (const path of archive.published_paths ?? []) lines.push(`INSERT INTO published_paths VALUES (${sqlValue(path)});`);
  }

  return [...lines, 'COMMIT;', ''].join('\n');
}

function archiveCsv(archive: Archive) {
  const films = new Map(archive.films.map(film => [film.id, film]));
  const reproductions = new Map(archive.reproductions.map(reproduction => [reproduction.poster_id, reproduction]));
  const cpbs = new Map(archive.external_ids.filter(row => row.source === 'ancine')
    .map(row => [row.film_id, row.external_id]));
  const headings = ['public_id', 'permanent_path', 'title', 'year', 'caption', 'alt_text', 'rights_statement', 'rights_statement_uri', 'rights_holder', 'reproduction_credit', 'design', 'color', 'ancine_cpb'];
  const rows = archive.posters.map(poster => {
    const film = films.get(poster.film_id)!;
    const rights = rightsStatement(poster.rights_statement);
    return [film.public_id, `/id/${film.public_id}/`, film.title, film.year, poster.caption,
      poster.alt_text, rights.code, rights.uri, poster.rights_holder, reproductions.get(poster.id)?.reproduction_credit,
      poster.design, reproductions.get(poster.id)?.color, cpbs.get(film.id)];
  });
  return [headings, ...rows].map(row => row.map(value => {
    const text = String(value ?? '');
    // Keep spreadsheet readers from interpreting editorial text as a formula.
    return `"${(/^[=+\-@\t\r\n]/.test(text) ? "'" + text : text).replaceAll('"', '""')}"`;
  }).join(',')).join('\n') + '\n';
}

export async function syncPath(path: string) {
  const handle = await open(path, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export async function writeAtomic(path: string, contents: string | Uint8Array, { replace = true, flush = false } = {}) {
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, contents, { mode: 0o600, flush });
    if (replace) await rename(temp, path);
    else await link(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
  if (flush) await syncPath(dirname(path));
}

export async function exportArchive(repo: string, archive: Archive, dump: string) {
  const dir = join(repo, 'data');
  await mkdir(dir, { recursive: true });
  const sqlitePath = join(dir, 'archive.sqlite');
  const temp = `${sqlitePath}.${randomUUID()}.tmp`;
  try {
    const db = new DatabaseSync(temp);
    try {
      db.exec(dump);
    } finally {
      db.close();
    }
    await rename(temp, sqlitePath);
  } finally {
    await rm(temp, { force: true });
  }
  await writeAtomic(join(dir, 'archive.sql'), dump);
  await writeAtomic(join(dir, 'archive.csv'), archiveCsv(archive));
}
