import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { derivativePath, schemaVersion } from '@cartazes/publication';
import type { Derivative, ReproductionColor, WithdrawalNotice } from '@cartazes/publication';

export const filmPath = (slug: string) => `/filmes/${slug}/`;
export const collectionPath = (slug: string) => `/colecoes/${slug}/`;
export const permanentPath = (id: string) => `/id/${id}/`;

interface FilmRow {
  poster_id: string;
  slug: string;
  public_id: string;
  title: string;
  year: number | null;
  directors: string;
  runtime_min: number | null;
  work_type: string | null;
  countries: string;
  caption: string;
  poster_year: number | null;
  alt_text: string;
  rights_statement: string;
  rights_holder: string | null;
  reproduction_credit: string | null;
  derivatives: string;
  design: string;
  color: string;
}

function openArchive() {
  const db = new DatabaseSync(resolve(process.env.CARTAZES_ARCHIVE_SQLITE || '../data/archive.sqlite'), { readOnly: true });
  try {
    const version = db.prepare('SELECT schema_version FROM archive_metadata').get()?.schema_version;
    if (typeof version !== 'number' || !Number.isInteger(version) || version < 1 || version > schemaVersion) {
      throw new Error('Versão do esquema do Acervo incompatível com o site.');
    }
    return { db, version };
  } catch (error) {
    db.close();
    throw error;
  }
}

function validateAddress(slug: string, publicId: string) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || !/^[0-9a-hjkmnp-tv-z]{7}$/.test(publicId)) {
    throw new Error('Identificador ou slug inválido no export.');
  }
}

export function readFilms() {
  const { db } = openArchive();
  try {
    const rows = db.prepare(`SELECT p.id AS poster_id, f.slug, f.public_id, f.title, f.year, f.directors, f.runtime_min, f.work_type, f.countries,
        p.caption, p.year AS poster_year, p.alt_text, p.rights_statement, p.rights_holder, p.design,
        r.reproduction_credit, r.derivatives, r.color
      FROM films f JOIN posters p ON p.film_id = f.id
      JOIN reproductions r ON r.poster_id = p.id AND r.is_displayed = 1
      WHERE p.is_primary = 1 AND p.editorial_status = 'published' AND r.image_status = 'ready'
      ORDER BY f.title_normalized, f.id`).all() as unknown as FilmRow[];
    return rows.map(row => {
      validateAddress(row.slug, row.public_id);
      const derivatives: Derivative[] = JSON.parse(row.derivatives);
      const variants = derivatives.filter(item => !item.kind).sort((a, b) => a.width - b.width);
      const poster = variants.findLast(item => item.format === 'jpeg');
      if (!poster || derivatives.some(item => !derivativePath.test(item.path) ||
        !Number.isInteger(item.width) || item.width < 1 || !Number.isInteger(item.height) || item.height < 1)) {
        throw new Error(`Derivado ausente ou inválido para ${row.slug}.`);
      }
      const share = derivatives.find(item => item.kind === 'share') ?? poster;
      return {
        ...row, directors: JSON.parse(row.directors) as string[], countries: JSON.parse(row.countries) as string[],
        poster, derivatives, variants, share: { image: share, alt: row.alt_text },
        color: JSON.parse(row.color) as Partial<ReproductionColor>,
      };
    });
  } finally {
    db.close();
  }
}

export type PublishedFilm = ReturnType<typeof readFilms>[number];

interface CollectionRow {
  slug: string;
  public_id: string;
  title: string;
  description: string;
  poster_ids: string;
}

export function readCollections() {
  const { db, version } = openArchive();
  try {
    if (version === 1 || version === 2) return [];
    return (db.prepare('SELECT slug, public_id, title, description, poster_ids FROM collections ORDER BY slug')
      .all() as unknown as CollectionRow[]).map(({ poster_ids, ...collection }) => {
      validateAddress(collection.slug, collection.public_id);
      return { ...collection, posterIds: JSON.parse(poster_ids) as string[] };
    });
  } finally {
    db.close();
  }
}


export function readWithdrawalNotices(kind?: WithdrawalNotice['kind']) {
  const { db, version } = openArchive();
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'withdrawal_notices'").get()) return [];
    const fields = version === 3 ? "public_id, 'poster' AS kind, slug, withdrawn_at AS at" : 'public_id, kind, slug, at';
    const notices = db.prepare(`SELECT ${fields} FROM withdrawal_notices ORDER BY slug`)
      .all() as unknown as WithdrawalNotice[];
    for (const notice of notices) validateAddress(notice.slug, notice.public_id);
    return kind ? notices.filter(notice => notice.kind === kind) : notices;
  } finally {
    db.close();
  }
}

export function permanentLinks() {
  return Object.fromEntries([
    ...readFilms().map(film => [film.public_id, filmPath(film.slug)]),
    ...readWithdrawalNotices().map(notice => [notice.public_id, (notice.kind === 'collection' ? collectionPath : filmPath)(notice.slug)]),
    ...readCollections().map(collection => [collection.public_id, collectionPath(collection.slug)]),
  ]);
}
