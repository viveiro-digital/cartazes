import { normalizeTitle } from '@cartazes/normalize';
import { z } from 'zod';
import { sessionSeconds, sign, verify } from './auth.ts';
import type { Env } from './env.ts';
import { redirect, respond } from './http.ts';
import { boundedForm, maxMetadataBytes, validationPortuguese } from './input.ts';
import { conflictDraft, escape, formField, page } from './view.ts';

export const agentKinds = { person: 'Pessoa', studio: 'Estúdio' };
export const agentSlugSeed = (name: string) =>
  normalizeTitle(name).match(/[a-z0-9]+/g)?.join('-').slice(0, 70).replace(/-$/, '') || 'agente';
export const agentVariants = (lines: string, name: string) =>
  [...new Set(lines.split(/\r?\n/).map(value => value.trim()).filter(value => value && value !== name))];

const input = z.object({
  name: z.string().trim().min(1).max(300),
  kind: z.enum(['person', 'studio']),
  variants: z.string().max(2000),
});

export async function editAgent(request: Request, env: Env, session: string, id: string) {
  const path = `/agentes/${id}`;
  const scope = `agent:${session}:${id}`;
  const { DB: db, SESSION_SECRET: secret } = env;
  const read = () => db.prepare('SELECT name, name_variants, kind, revision FROM agents WHERE id = ?')
    .bind(id).first<{ name: string; name_variants: string; kind: string; revision: string }>();
  const titled = (title: string, html: string) => page(`<div class="design-edit">
<p><a href="/#fila">Voltar aos Cartazes cadastrados</a></p>
<h1>${title}</h1>${html}</div>`, true);
  const agent = await read();
  if (!agent) return respond('Agente não encontrado.', 404);

  const render = async (current = agent, data: Record<string, unknown> = {
    ...current, variants: (JSON.parse(current.name_variants) as string[]).join('\n'),
  }, status = 200, errors: Record<string, string[] | undefined> = {}, draft = '') => {
    const token = await sign(secret, scope, current.revision, sessionSeconds);
    const field = formField(data, errors, draft);
    return respond(titled('Editar Agente', `
${draft ? '<p role="alert" class="notice error" tabindex="-1" autofocus>Este Agente mudou em outra aba ou sessão.</p>' : ''}
${draft}
${draft ? '<h2>Versão atual</h2>' : ''}
${status === 200 && new URL(request.url).searchParams.has('salvo') ? '<p role="status">Agente atualizado.</p>' : ''}
<form method="post" action="${path}">
  <input type="hidden" name="token" value="${escape(token)}">
  <div class="fields">
    ${field('name', 'Nome de exibição', 'required maxlength="300"')}
    ${field('kind', 'Tipo de Agente', 'required', '', false, Object.entries(agentKinds).map(([slug, label]) => ({ slug, label })))}
    ${field('variants', 'Variantes de grafia', 'maxlength="2000" rows="3"', 'Uma variante por linha.', true)}
    <p><button type="submit">Salvar Agente</button></p>
  </div>
</form>`), status);
  };
  if (request.method === 'GET') return render();

  const form = await boundedForm(request, maxMetadataBytes);
  if (!form) return respond('Confira os campos do formulário.', 400);
  const data = Object.fromEntries(form);
  const revision = typeof data.token === 'string' && await verify(secret, scope, data.token);
  if (!revision) return respond('O formulário expirou. Abra novamente a ficha do Agente.', 403);
  const conflict = async () => {
    const current = await read();
    const draft = conflictDraft([
      ['Nome de exibição', data.name], ['Tipo de Agente', data.kind === 'studio' ? agentKinds.studio : agentKinds.person],
      ['Variantes de grafia', data.variants],
    ]);
    return current ? render(current, undefined, 409, {}, draft) : respond(titled('Agente indisponível', draft), 409);
  };
  if (revision !== agent.revision) return conflict();
  const parsed = input.safeParse(data, validationPortuguese);
  if (!parsed.success) return render(agent, data, 422, parsed.error.flatten().fieldErrors);

  const { name, kind, variants } = parsed.data;
  const result = await db.prepare(`UPDATE agents SET name = ?, kind = ?, name_variants = ?, slug_seed = ?,
    revision = lower(hex(randomblob(16))) WHERE id = ? AND revision = ?`)
    .bind(name, kind, JSON.stringify(agentVariants(variants, name)), agentSlugSeed(name), id, revision).run();
  return result.meta.changes ? redirect(`${path}?salvo=1`) : conflict();
}
