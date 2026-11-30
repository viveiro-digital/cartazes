import { derivativePath, testCollectionIds } from '@cartazes/publication';
import type { LaunchInventory, TestFlagPoster } from '@cartazes/publication';
import type { D1Database } from '@cloudflare/workers-types';
import type { Env } from './env.ts';

const posters = 'SELECT id FROM posters WHERE is_test = 1';
const reproductions = `SELECT id FROM reproductions WHERE poster_id IN (${posters})`;

const testAgents = `SELECT agent_id FROM credits JOIN posters p ON p.id = credits.poster_id WHERE p.is_test = 1
  EXCEPT SELECT agent_id FROM credits JOIN posters p ON p.id = credits.poster_id WHERE p.is_test = 0`;
const agentsOutsideLaunch = (publishable: string) => `slug IS NOT NULL AND id NOT IN (
  SELECT agent_id FROM credits WHERE agent_id IS NOT NULL AND poster_id IN (${publishable} AND p.is_test = 0))`;
const unpublishedCollections = 'unpublished_at IS NOT NULL AND ever_published = 1';
const containsTest = `EXISTS (SELECT 1 FROM json_each(poster_ids) WHERE value IN (${posters}))`;
const flagRows = `SELECT p.id, coalesce(p.public_id, f.public_id) AS public_id, f.title, p.caption, p.is_test
  FROM posters p JOIN films f ON f.id = p.film_id`;
export async function testFlags(db: D1Database, id?: string) {
  const query = db.prepare(`${flagRows} ${id ? 'WHERE p.id = ?' : ''} ORDER BY f.title, p.id`);
  const { results } = await (id ? query.bind(id) : query).all<TestFlagPoster>();
  return results;
}

export async function launchInventory({ DB }: Env, publishable: string): Promise<LaunchInventory> {
  const [objects, collections, marked, agents, empty, resetAgents, resetCollections, state] = await DB.batch([
    DB.prepare(`SELECT DISTINCT o.kind, o.path FROM reproduction_objects o WHERE o.poster_id IN (${posters})
      AND NOT EXISTS (SELECT 1 FROM reproduction_objects other JOIN posters p ON p.id = other.poster_id
        WHERE other.kind = o.kind AND other.path = o.path AND p.is_test = 0) ORDER BY o.kind, o.path`),
    DB.prepare('SELECT id, title, is_test FROM collections WHERE is_test = 1 ORDER BY id'),
    DB.prepare(`${flagRows} WHERE p.is_test = 1 ORDER BY f.title, p.id`),
    DB.prepare(`SELECT id, name FROM agents WHERE id IN (${testAgents}) ORDER BY id`),
    DB.prepare(`SELECT id, title FROM collections WHERE is_test = 0 AND unpublished_at IS NULL
      AND ${containsTest} AND NOT EXISTS (SELECT 1 FROM json_each(poster_ids)
        WHERE value IN (${publishable} AND p.is_test = 0 AND p.is_primary = 1)) ORDER BY id`),
    DB.prepare(`SELECT id, name FROM agents WHERE ${agentsOutsideLaunch(publishable)}
      AND NOT EXISTS (SELECT 1 FROM (${testAgents}) AS exclusive WHERE exclusive.agent_id = agents.id) ORDER BY id`),
    DB.prepare(`SELECT id, title FROM collections WHERE is_test = 0 AND ${unpublishedCollections} ORDER BY id`),
    DB.prepare(`SELECT (SELECT count(*) FROM posters WHERE is_test = 0 AND id IN (${publishable})) AS realPublished,
      EXISTS (SELECT 1 FROM launch_state WHERE cleaned = 1) AS cleaned`),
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
  const testCollections = collections.results as (LaunchInventory['collections'][number] & { is_test: number })[];
  const selectedCollections = new Set(testCollectionIds(testCollections));
  const launch = state.results[0] as { realPublished: number; cleaned: number };
  return { posters: marked.results as LaunchInventory['posters'], derivatives, uploads, masters,
    collections: testCollections.filter(row => selectedCollections.has(row.id)).map(({ id, title }) => ({ id, title })), agents: agents.results as LaunchInventory['agents'],
    emptyCollections: empty.results as LaunchInventory['emptyCollections'],
    resetAgents: resetAgents.results as LaunchInventory['resetAgents'],
    resetCollections: resetCollections.results as LaunchInventory['resetCollections'],
    realPublished: launch.realPublished, cleaned: Boolean(launch.cleaned) };
}

export async function cleanLaunch(env: Env, inventory: LaunchInventory, publishable: string) {
  const { DB, DERIVATIVES, MASTERS } = env;
  if (inventory.derivatives.length && !DERIVATIVES) throw new Error('R2 dos Derivados indisponível.');
  const privateKeys = [...inventory.uploads, ...inventory.masters.map(name => `masters/${name}`)];
  for (let i = 0; i < inventory.derivatives.length; i += 1000) {
    await DERIVATIVES!.delete(inventory.derivatives.slice(i, i + 1000));
  }
  for (let i = 0; i < privateKeys.length; i += 1000) {
    await MASTERS.delete(privateKeys.slice(i, i + 1000));
  }
  await DB.batch([
    DB.prepare('DELETE FROM collections WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(inventory.collections.map(row => row.id))),
    DB.prepare(`UPDATE collections SET unpublished_at = CURRENT_TIMESTAMP, ever_published = 0, unpublish_published_at = NULL
      WHERE id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(inventory.emptyCollections.map(row => row.id))),
    DB.prepare(`UPDATE collections SET
      poster_ids = (SELECT json_group_array(value ORDER BY key) FROM json_each(poster_ids) WHERE value NOT IN (${posters})),
      revision = lower(hex(randomblob(16)))
      WHERE EXISTS (SELECT 1 FROM json_each(poster_ids) WHERE value IN (${posters}))`),
    DB.prepare(`DELETE FROM sources WHERE poster_id IN (${posters}) OR reproduction_id IN (${reproductions})`),
    DB.prepare(`DELETE FROM reproductions WHERE id IN (${reproductions})`),
    DB.prepare(`DELETE FROM posters WHERE id IN (${posters})`),
    DB.prepare(`DELETE FROM agents WHERE id IN (SELECT value FROM json_each(?))
      AND NOT EXISTS (SELECT 1 FROM credits WHERE agent_id = agents.id)`).bind(JSON.stringify(inventory.agents.map(row => row.id))),
    DB.prepare('DELETE FROM publication_queue WHERE poster_id NOT IN (SELECT id FROM posters)'),
    // Pré-lançamento addresses do not enter the permanent registry.
    DB.prepare(`UPDATE agents SET slug = NULL WHERE ${agentsOutsideLaunch(publishable)}`),
    DB.prepare(`UPDATE collections SET ever_published = 0, unpublish_published_at = NULL WHERE ${unpublishedCollections}`),
    DB.prepare("UPDATE films SET slug_history = '[]', slug = CASE WHEN merged_into IS NULL THEN slug ELSE NULL END WHERE slug_history <> '[]' OR (merged_into IS NOT NULL AND slug IS NOT NULL)"),
    DB.prepare('UPDATE launch_state SET cleaned = 1 WHERE id = 1'),
  ]);
}
