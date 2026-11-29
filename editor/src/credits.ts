import { normalizeTitle } from '@cartazes/normalize';
import { creditRoles, creditCertainties } from '@cartazes/publication';
import { ulid } from 'ulid';
import { z } from 'zod';
import { sessionSeconds, sign, verify } from './auth.ts';
import type { Env } from './env.ts';
import { redirect, respond } from './http.ts';
import { boundedForm, validationPortuguese } from './input.ts';
import { newPublicId } from './public-id.ts';
import { escape, formField, page } from './view.ts';

const idPattern = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const exactText = (max: number) => z.string().max(max).refine(value => value.trim().length > 0,
  'Preencha este campo.');
const choice = <T extends string>(labels: Record<T, string>) =>
  z.custom<T>(value => typeof value === 'string' && Object.hasOwn(labels, value), 'Escolha uma opção.');
const choices = (labels: Record<string, string>) => Object.entries(labels).map(([slug, label]) => ({ slug, label }));

const creditInput = z.object({
  name_as_recorded: exactText(300),
  role: choice(creditRoles),
  certainty: choice(creditCertainties),
  attribution_source: exactText(500),
  agent_id: z.string(),
  agent_name: z.string().trim().max(300),
  agent_kind: z.enum(['person', 'studio']),
  agent_variants: z.string().max(2000),
});

export async function editCredits(request: Request, { DB: db, SESSION_SECRET: secret }: Env, session: string, posterId: string) {
  const path = `/creditos/${posterId}`;
  const url = new URL(request.url);
  const editId = url.searchParams.get('editar');
  const poster = await db.prepare(`SELECT f.title, p.withdrawn_at FROM posters p JOIN films f ON f.id = p.film_id
    WHERE p.id = ?`).bind(posterId).first<{ title: string; withdrawn_at: string | null }>();
  if (!poster) return respond('Cartaz não encontrado.', 404);

  const [creditsResult, agentsResult] = await db.batch<{
    id: string; revision: string; name: string; kind: string; name_as_recorded: string; agent_id: string | null;
    role: keyof typeof creditRoles; attribution_source: string; certainty: keyof typeof creditCertainties;
  }>([
    db.prepare('SELECT * FROM credits WHERE poster_id = ? ORDER BY id').bind(posterId),
    db.prepare('SELECT id, name, kind FROM agents ORDER BY name COLLATE NOCASE, id'),
  ]);
  const credits = creditsResult.results;
  const agents = agentsResult.results;
  const stored = credits.find(credit => credit.id === editId);
  if (editId && !stored) return respond('Crédito não encontrado neste Cartaz.', 404);

  const scope = `credits:${session}:${posterId}:${editId ?? 'new'}`;
  const render = async (data: Record<string, unknown> = { ...stored, agent_kind: 'person' }, status = 200,
    message = '', errors: Record<string, string[] | undefined> = {}, retryId = stored?.revision ?? ulid()) => {
    const token = await sign(secret, scope, retryId, sessionSeconds);
    const field = formField(data, errors, message);
    return respond(page(`<div class="design-edit">
<p><a href="/#fila">Voltar aos Cartazes cadastrados</a></p>
<h1>Créditos de ${escape(poster.title)}</h1>
${url.searchParams.has('salvo') ? '<p role="status">Créditos atualizados.</p>' : ''}
${message ? `<p role="alert" class="notice error" tabindex="-1" autofocus>${escape(message)}</p>` : ''}
${credits.length ? `<ul>${credits.map(credit => `<li>${creditRoles[credit.role]} · ${escape(credit.name_as_recorded)}
  ${poster.withdrawn_at ? '' : `<a href="${path}?editar=${credit.id}">Editar Crédito de ${escape(credit.name_as_recorded)} (${creditRoles[credit.role]})</a>`}</li>`).join('')}</ul>`
    : '<p>autoria não identificada</p>'}
${poster.withdrawn_at ? '<p>Este Cartaz foi retirado.</p>' : `
<h2 id="credit-form">${stored ? 'Editar Crédito' : 'Adicionar Crédito'}</h2>
<form method="post" action="${path}${stored ? `?editar=${stored.id}` : ''}" aria-labelledby="credit-form">
  <input type="hidden" name="token" value="${escape(token)}">
  <div class="fields">
    ${field('name_as_recorded', 'Nome como registrado na fonte', 'required maxlength="300"')}
    ${field('role', 'Papel', 'required', '', false, [{ slug: '', label: 'Selecione' }, ...choices(creditRoles)])}
    ${field('certainty', 'Grau de certeza', 'required', '', false, [{ slug: '', label: 'Selecione' }, ...choices(creditCertainties)])}
    ${field('attribution_source', 'Onde a atribuição aparece', 'required maxlength="500"')}
    <fieldset><legend>Agente (opcional)</legend><div class="fields">
      ${field('agent_id', 'Agente cadastrado', '', '', false, [{ slug: '', label: 'Nenhum' },
        ...agents.map(agent => ({ slug: agent.id, label: `${agent.name} (${agent.kind === 'studio' ? 'estúdio' : 'pessoa'})` }))])}
      ${field('agent_name', 'Nome de exibição de novo Agente', 'maxlength="300"', 'Preencha para cadastrar um Agente com este Crédito.')}
      ${field('agent_kind', 'Tipo de novo Agente', '', '', false, choices({ person: 'Pessoa', studio: 'Estúdio' }))}
      ${field('agent_variants', 'Variantes de grafia de novo Agente', 'maxlength="2000" rows="3"', 'Uma variante por linha.', true)}
    </div></fieldset>
    <p><button type="submit" name="action" value="save">Salvar Crédito</button>
    ${stored ? `<button type="submit" name="action" value="delete" formnovalidate>Remover Crédito</button>
    <a href="${path}">Cancelar edição</a>` : ''}</p>
  </div>
</form>`}</div>`, true), status);
  };
  if (request.method === 'GET') return render();
  if (poster.withdrawn_at) return render({}, 409, 'Este Cartaz foi retirado.');
  const form = await boundedForm(request, 16 * 1024);
  const data = form ? Object.fromEntries(form) : {};
  const token = typeof data.token === 'string' && await verify(secret, scope, data.token);
  if (!token || (!stored && !idPattern.test(token))) {
    return render(data, 403, 'O formulário expirou. Confira os dados e envie novamente.');
  }
  if (stored && stored.revision !== token) {
    return render(data, 409, 'Este Crédito mudou. Confira a versão atual antes de salvar.');
  }
  if (stored && data.action === 'delete') {
    const deleted = await db.prepare(`DELETE FROM credits WHERE id = ? AND poster_id = ? AND revision = ?
      AND EXISTS (SELECT 1 FROM posters WHERE id = ? AND withdrawn_at IS NULL)`)
      .bind(stored.id, posterId, token, posterId).run();
    if (!deleted.meta.changes) return render(data, 409, 'Este Crédito mudou. Abra a versão atual antes de remover.');
    return redirect(`${path}?salvo=1`);
  }
  const result = creditInput.safeParse(data, validationPortuguese);
  if (!result.success) return render(data, 422, '', result.error.flatten().fieldErrors, token);
  const { name_as_recorded, role, certainty, attribution_source, agent_id, agent_name, agent_kind, agent_variants } = result.data;
  if (agent_id && (!agents.some(agent => agent.id === agent_id) || agent_name)) {
    return render(data, 422, '', { agent_id: ['Escolha um Agente cadastrado ou preencha o nome de um novo Agente.'] }, token);
  }
  if (!agent_name && agent_variants.trim()) {
    return render(data, 422, '', { agent_name: ['Informe o nome de exibição para salvar as variantes.'] }, token);
  }
  const variants = [...new Set(agent_variants.split(/\r?\n/).map(value => value.trim()).filter(value => value && value !== agent_name))];
  const agentId = agent_name ? ulid() : agent_id || null;
  const active = 'EXISTS (SELECT 1 FROM posters WHERE id = ? AND withdrawn_at IS NULL)';
  const matchingCredit = 'SELECT 1 FROM credits WHERE id = ? AND poster_id = ?';
  const previousArgs = [stored?.id ?? token, posterId];
  const publicId = newPublicId();
  const slugSeed = normalizeTitle(agent_name).match(/[a-z0-9]+/g)?.join('-').slice(0, 70).replace(/-$/, '') || 'agente';
  const [, saved] = await db.batch([
    db.prepare(`INSERT INTO agents (id, public_id, slug_seed, name, name_variants, kind)
      SELECT ?, ?, ?, ?, ?, ? WHERE ? <> '' AND ${active}
      AND ${stored ? `EXISTS (${matchingCredit} AND revision = ?)` : `NOT EXISTS (${matchingCredit})`}
      AND NOT EXISTS (SELECT 1 FROM films WHERE public_id = ?)
      AND NOT EXISTS (SELECT 1 FROM collections WHERE public_id = ?)
      ON CONFLICT DO NOTHING`).bind(agentId, publicId, slugSeed, agent_name, JSON.stringify(variants), agent_kind, agent_name,
      posterId, ...previousArgs, ...(stored ? [token] : []), publicId, publicId),
    stored
      ? db.prepare(`UPDATE credits SET agent_id = ?, name_as_recorded = ?, role = ?, attribution_source = ?, certainty = ?,
        revision = lower(hex(randomblob(16))) WHERE id = ? AND poster_id = ? AND revision = ? AND ${active}
        AND (? IS NULL OR EXISTS (SELECT 1 FROM agents WHERE id = ?))`)
        .bind(agentId, name_as_recorded, role, attribution_source, certainty, stored.id, posterId, token, posterId, agentId, agentId)
      : db.prepare(`INSERT INTO credits (id, poster_id, agent_id, name_as_recorded, role, attribution_source, certainty)
        SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${active} AND (? IS NULL OR EXISTS (SELECT 1 FROM agents WHERE id = ?))
        ON CONFLICT (id) DO NOTHING`).bind(token, posterId, agentId, name_as_recorded, role, attribution_source, certainty,
        posterId, agentId, agentId),
  ]);
  if (!saved.meta.changes && (stored || !await db.prepare(matchingCredit).bind(token, posterId).first())) {
    return render(data, 409, 'O Crédito não foi salvo. Confira os dados e tente novamente.', {}, token);
  }
  return redirect(`${path}?salvo=1`);
}
