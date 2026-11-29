import { derivativePath } from '@cartazes/publication';
import type { WithdrawalCleanup } from '@cartazes/publication';
import type { Env } from './env.ts';

export async function withdrawalCleanup(env: Env, revisions: string, phase: 'public' | 'private'): Promise<WithdrawalCleanup> {
  const selected = `SELECT p.id FROM posters p JOIN publication_queue q ON q.poster_id = p.id
    WHERE p.withdrawn_at IS NOT NULL AND (p.id, q.revision) IN
      (SELECT json_extract(value, '$.id'), json_extract(value, '$.revision') FROM json_each(?))`;
  const [objects, reproductions] = await env.DB.batch<{ kind: string; path: string; id: string }>([
    env.DB.prepare(`SELECT DISTINCT o.kind, o.path FROM reproduction_objects o
      JOIN posters p ON p.id = o.poster_id WHERE p.id IN (${selected})
      AND (o.kind = 'derivative' OR p.erase_master = 1)
      AND NOT EXISTS (SELECT 1 FROM reproduction_objects other JOIN posters owner ON owner.id = other.poster_id
        WHERE other.kind = o.kind AND other.path = o.path
        AND (owner.withdrawn_at IS NULL OR (o.kind <> 'derivative' AND owner.erase_master = 0)
          OR (EXISTS (SELECT 1 FROM publication_queue WHERE poster_id = owner.id)
            AND owner.id NOT IN (${selected}))))`).bind(revisions, revisions),
    env.DB.prepare(`SELECT r.id FROM reproductions r JOIN posters p ON p.id = r.poster_id
      WHERE p.erase_master = 1 AND p.id IN (${selected})`).bind(revisions),
  ]);
  const derivatives = objects.results.filter(row => row.kind === 'derivative').map(row => row.path);
  const masters = objects.results.filter(row => row.kind === 'master').map(row => row.path);
  const uploads = objects.results.filter(row => row.kind === 'upload').map(row => row.path);
  const incoming = reproductions.results.map(row => row.id);
  if (derivatives.some(path => !derivativePath.test(path)) ||
    masters.some(path => !/^[a-f0-9]{64}\.(jpg|png|tif|webp)$/.test(path)) ||
    uploads.some(path => !/^(uploads|staging)\/[0-9A-HJKMNP-TV-Z]{26}$/.test(path)) ||
    incoming.some(value => !/^[0-9A-HJKMNP-TV-Z]{26}$/.test(value))) throw new Error('Inventário inválido para retirada.');
  if (phase === 'public') {
    if (derivatives.length) {
      if (!env.DERIVATIVES) throw new Error('R2 dos Derivados indisponível.');
      for (let offset = 0; offset < derivatives.length; offset += 1000) {
        await env.DERIVATIVES.delete(derivatives.slice(offset, offset + 1000));
      }
    }
  } else {
    const privateObjects = [...masters.map(path => `masters/${path}`), ...uploads];
    for (let offset = 0; offset < privateObjects.length; offset += 1000) {
      await env.MASTERS.delete(privateObjects.slice(offset, offset + 1000));
    }
  }
  return { masters, uploads, incoming };
}
