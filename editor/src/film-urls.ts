import { normalizeTitle } from '@cartazes/normalize';
import type { D1Database } from '@cloudflare/workers-types';

export const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const publicIdPattern = /^[0-9a-hjkmnp-tv-z]{7}$/;
const availableSlug = `NOT EXISTS (SELECT 1 FROM films f, json_each(f.slug_history) h WHERE h.value = ? AND f.id <> films.id)
  AND NOT EXISTS (SELECT 1 FROM films f WHERE f.slug = ? AND f.id <> films.id)`;

export async function changeFilmTitle(db: D1Database, id: string, title: string) {
  return db.prepare('UPDATE films SET title = ?, title_normalized = ? WHERE public_id = ? AND merged_into IS NULL RETURNING id')
    .bind(title, normalizeTitle(title), id).first();
}

export async function changeFilmSlug(db: D1Database, id: string, slug: string) {
  const current = await db.prepare('SELECT slug FROM films WHERE public_id = ? AND merged_into IS NULL').bind(id).first<{ slug: string }>();
  if (current?.slug === slug) return current;
  return db.prepare(`UPDATE films SET slug = ?, slug_history = (SELECT json_group_array(DISTINCT value) FROM (
      SELECT value FROM json_each(slug_history) WHERE value <> ? UNION ALL SELECT films.slug))
    WHERE public_id = ? AND slug IS NOT NULL AND merged_into IS NULL AND ${availableSlug} RETURNING id`)
    .bind(slug, slug, id, slug, slug).first();
}

export async function mergeFilms(db: D1Database, from: string, into: string, publishable: string) {
  // The removed Film keeps its records and permanent identity. Its editorial data can be recovered.
  return db.prepare(`UPDATE films SET merged_into = (SELECT id FROM films WHERE public_id = ?)
    WHERE public_id = ? AND merged_into IS NULL AND slug IS NOT NULL
      AND EXISTS (SELECT 1 FROM films target JOIN posters p ON p.film_id = target.id AND p.is_primary = 1
        WHERE target.public_id = ? AND target.slug IS NOT NULL AND p.id IN (${publishable}))
    RETURNING id`).bind(into, from, into).first();
}
