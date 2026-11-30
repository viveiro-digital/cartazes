import { derivativePath, testCollectionIds } from '@cartazes/publication';
import type { Env } from './env.ts';

const posters = 'SELECT id FROM posters WHERE is_test = 1';
const reproductions = `SELECT id FROM reproductions WHERE poster_id IN (${posters})`;

export async function launchInventory({ DB }: Env) {
  const [objects, collections, count] = await DB.batch([
    DB.prepare(`SELECT DISTINCT o.kind, o.path FROM reproduction_objects o WHERE o.poster_id IN (${posters})
      AND NOT EXISTS (SELECT 1 FROM reproduction_objects other JOIN posters p ON p.id = other.poster_id
        WHERE other.kind = o.kind AND other.path = o.path AND p.is_test = 0) ORDER BY o.kind, o.path`),
    DB.prepare('SELECT id, is_test FROM collections WHERE is_test = 1 ORDER BY id'),
    DB.prepare(`SELECT count(*) AS total FROM posters WHERE is_test = 1`),
  ]);
  const paths = objects.results as { kind: string; path: string }[];
  const derivatives = paths.filter(row => row.kind === 'derivative').map(row => row.path);
  const uploads = paths.filter(row => row.kind === 'upload').map(row => row.path);
  const masters = paths.filter(row => row.kind === 'master').map(row => row.path);
  if (derivatives.some(path => !derivativePath.test(path)) ||
    uploads.some(path => !/^(uploads|staging)\/[0-9A-HJKMNP-TV-Z]{26}$/.test(path)) ||
    masters.some(path => !/^[a-f0-9]{64}\.(jpg|png|tif|webp)$/.test(path))) {
    throw new Error('Inventário inválido para lançamento.');
  }
  return { posters: Number((count.results[0] as { total: number }).total), derivatives, uploads, masters,
    collections: testCollectionIds(collections.results as { id: string; is_test: number }[]) };
}

export async function cleanLaunch(env: Env) {
  const { DB, DERIVATIVES, MASTERS } = env;
  const inventory = await launchInventory(env);
  if (inventory.derivatives.length && !DERIVATIVES) throw new Error('R2 dos Derivados indisponível.');
  const privateKeys = [...inventory.uploads, ...inventory.masters.map(name => `masters/${name}`)];
  for (let i = 0; i < inventory.derivatives.length; i += 1000) {
    await DERIVATIVES!.delete(inventory.derivatives.slice(i, i + 1000));
  }
  for (let i = 0; i < privateKeys.length; i += 1000) {
    await MASTERS.delete(privateKeys.slice(i, i + 1000));
  }
  await DB.batch([
    DB.prepare('DELETE FROM collections WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(inventory.collections)),
    DB.prepare(`UPDATE collections SET
      poster_ids = (SELECT json_group_array(value ORDER BY key) FROM json_each(poster_ids) WHERE value NOT IN (${posters})),
      revision = lower(hex(randomblob(16)))
      WHERE EXISTS (SELECT 1 FROM json_each(poster_ids) WHERE value IN (${posters}))`),
    DB.prepare(`DELETE FROM sources WHERE poster_id IN (${posters}) OR reproduction_id IN (${reproductions})`),
    DB.prepare(`DELETE FROM reproductions WHERE id IN (${reproductions})`),
    DB.prepare(`DELETE FROM posters WHERE id IN (${posters})`),
    DB.prepare('DELETE FROM publication_queue WHERE poster_id NOT IN (SELECT id FROM posters)'),
    // Pré-lançamento addresses do not enter the permanent registry.
    DB.prepare("UPDATE films SET slug_history = '[]', slug = CASE WHEN merged_into IS NULL THEN slug ELSE NULL END WHERE slug_history <> '[]' OR (merged_into IS NOT NULL AND slug IS NOT NULL)"),
    DB.prepare('UPDATE launch_state SET cleaned = 1 WHERE id = 1'),
  ]);
}
