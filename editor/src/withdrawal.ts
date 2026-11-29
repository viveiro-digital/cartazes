import { derivativePath } from '@cartazes/publication';
import type { WithdrawalCleanup } from '@cartazes/publication';
import type { D1Database, R2Bucket } from '@cloudflare/workers-types';
import type { Env } from './env.ts';

export const pendingMasterErase = 'master_erase_committed_at IS NOT NULL AND master_erased_at IS NULL';

async function deleteObjects(bucket: R2Bucket, keys: string[]) {
  for (let offset = 0; offset < keys.length; offset += 1000) {
    await bucket.delete(keys.slice(offset, offset + 1000));
  }
}

export async function deleteWithdrawnDerivatives(env: Env, ids: string) {
  const selected = `SELECT id FROM posters WHERE withdrawn_at IS NOT NULL AND id IN (SELECT value FROM json_each(?))`;
  const { results } = await env.DB.prepare(`SELECT DISTINCT o.path FROM reproduction_objects o
    WHERE o.kind = 'derivative' AND o.poster_id IN (${selected})
    AND NOT EXISTS (SELECT 1 FROM reproduction_objects other JOIN posters owner ON owner.id = other.poster_id
      WHERE other.kind = o.kind AND other.path = o.path
        AND (owner.withdrawn_at IS NULL OR (owner.withdrawal_published_at IS NULL
          AND owner.id NOT IN (${selected}))))`).bind(ids, ids).all<{ path: string }>();
  const paths = results.map(row => row.path);
  if (paths.some(path => !derivativePath.test(path))) throw new Error('Inventário inválido para retirada.');
  if (!paths.length) return;
  if (!env.DERIVATIVES) throw new Error('R2 dos Derivados indisponível.');
  await deleteObjects(env.DERIVATIVES, paths);
}

export async function masterErasures(db: D1Database) {
  const { results } = await db.prepare(`SELECT p.id, f.title FROM posters p JOIN films f ON f.id = p.film_id
    WHERE ${pendingMasterErase} ORDER BY p.id`).all<{ id: string; title: string }>();
  return results;
}

export async function masterErasePlan(db: D1Database, id: string): Promise<WithdrawalCleanup> {
  const selected = `SELECT id FROM posters WHERE id = ? AND ${pendingMasterErase}`;
  const [objects, reproductions] = await db.batch<{ kind: string; path: string; id: string }>([
    db.prepare(`SELECT o.kind, o.path FROM reproduction_objects o WHERE o.poster_id IN (${selected})
      AND o.kind IN ('master', 'upload')
      AND NOT EXISTS (SELECT 1 FROM reproduction_objects other JOIN posters owner ON owner.id = other.poster_id
        WHERE other.kind = o.kind AND other.path = o.path AND owner.master_erase_committed_at IS NULL)`).bind(id),
    db.prepare(`SELECT id FROM reproductions WHERE poster_id IN (${selected})`).bind(id),
  ]);
  const masters = objects.results.filter(row => row.kind === 'master').map(row => row.path);
  const uploads = objects.results.filter(row => row.kind === 'upload').map(row => row.path);
  const incoming = reproductions.results.map(row => row.id);
  if (masters.some(path => !/^[a-f0-9]{64}\.(jpg|png|tif|webp)$/.test(path)) ||
    uploads.some(path => !/^(uploads|staging)\/[0-9A-HJKMNP-TV-Z]{26}$/.test(path)) ||
    incoming.some(value => !/^[0-9A-HJKMNP-TV-Z]{26}$/.test(value))) throw new Error('Inventário inválido para retirada.');
  return { masters, uploads, incoming };
}

export async function finishMasterErase(env: Env, id: string) {
  const { masters, uploads } = await masterErasePlan(env.DB, id);
  await deleteObjects(env.MASTERS, [...masters.map(path => `masters/${path}`), ...uploads]);
  await env.DB.prepare(`UPDATE posters SET master_erased_at = ? WHERE id = ? AND ${pendingMasterErase}`)
    .bind(new Date().toISOString(), id).run();
}
