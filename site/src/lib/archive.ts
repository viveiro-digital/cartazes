import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { derivativePath, schemaVersion } from '@cartazes/publication';
import type { Derivative, ReproductionColor } from '@cartazes/publication';

export const filmPath = (slug: string) => `/filmes/${slug}/`;
export const permanentPath = (id: string) => `/id/${id}/`;

interface FilmRow {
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

export function readFilms() {
  const db = new DatabaseSync(resolve(process.env.CARTAZES_ARCHIVE_SQLITE || '../data/archive.sqlite'), { readOnly: true });
  try {
    const version = db.prepare('SELECT schema_version FROM archive_metadata').get()?.schema_version;
    // The site reads the same projection from the first export format.
    if (version !== schemaVersion && version !== 1) {
      throw new Error('Versão do esquema do Acervo incompatível com o site.');
    }
    const rows = db.prepare(`SELECT f.slug, f.public_id, f.title, f.year, f.directors, f.runtime_min, f.work_type, f.countries,
        p.caption, p.year AS poster_year, p.alt_text, p.rights_statement, p.rights_holder, p.design,
        r.reproduction_credit, r.derivatives, r.color
      FROM films f JOIN posters p ON p.film_id = f.id AND p.is_primary = 1
      JOIN reproductions r ON r.poster_id = p.id AND r.is_displayed = 1
      WHERE p.editorial_status = 'published' AND r.image_status = 'ready'
      ORDER BY f.title_normalized, f.id`).all() as unknown as FilmRow[];
    return rows.map(row => {
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(row.slug) || !/^[0-9a-hjkmnp-tv-z]{7}$/.test(row.public_id)) {
        throw new Error('Identificador ou slug do Filme inválido no export.');
      }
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
