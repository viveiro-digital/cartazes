import { agentKinds, agentSlugSeed, agentVariants } from './agents.ts';
import { creditRoles, creditCertainties, unknownAuthorship } from '@cartazes/publication';
import { ulid } from 'ulid';
import { z } from 'zod';
import { sessionSeconds, sign, verify } from './auth.ts';
import type { Env } from './env.ts';
import { redirect, respond } from './http.ts';
import { boundedForm, maxMetadataBytes, validationPortuguese } from './input.ts';
import { newPublicId } from './public-id.ts';
import { conflictDraft, escape, formField, page } from './view.ts';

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

export async function editCredits(request: Request, env: Env, session: string, posterId: string,
  conflictData?: Record<string, unknown>): Promise<Response> {
  const { DB: db, SESSION_SECRET: secret } = env;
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
  if (request.method === 'GET' && editId && !stored) return respond('Crédito não encontrado neste Cartaz.', 404);

  const scope = `credits:${session}:${posterId}:${editId ?? 'new'}`;
  const render = async (data: Record<string, unknown> = { ...stored, agent_kind: 'person' }, status = 200,
    message = '', errors: Record<string, string[] | undefined> = {}, retryId = stored?.revision ?? ulid(), draft = '') => {
    const token = await sign(secret, scope, retryId, sessionSeconds);
    const field = formField(data, errors, message);
    return respond(page(`<div class="design-edit">
<p><a href="/#fila">Voltar aos Cartazes cadastrados</a></p>
<h1>Créditos de ${escape(poster.title)}</h1>
${url.searchParams.has('salvo') ? '<p role="status">Créditos atualizados.</p>' : ''}
${message ? `<p role="alert" class="notice error" tabindex="-1" autofocus>${escape(message)}</p>` : ''}
${unknownAuthorship(credits) ? '<p>autoria não identificada</p>' : ''}
${credits.length ? `<ul>${credits.map(credit => `<li>${creditRoles[credit.role]} · ${escape(credit.name_as_recorded)}
  ${poster.withdrawn_at ? '' : `<a href="${path}?editar=${credit.id}">Editar Crédito de ${escape(credit.name_as_recorded)} (${creditRoles[credit.role]})</a>`}</li>`).join('')}</ul>`
    : ''}
${draft}
${poster.withdrawn_at ? '<p>Este Cartaz foi retirado.</p>' : editId && !stored ? '' : `
<h2 id="credit-form">${draft ? 'Versão atual' : stored ? 'Editar Crédito' : 'Adicionar Crédito'}</h2>
<form method="post" action="${path}${stored ? `?editar=${stored.id}` : ''}" aria-labelledby="credit-form">
  <input type="hidden" name="token" value="${escape(token)}">
  <div class="fields">
    ${field('name_as_recorded', 'Nome como registrado na fonte', 'required maxlength="300"')}
    ${field('role', 'Papel', 'required', '', false, [{ slug: '', label: 'Selecione' }, ...choices(creditRoles)])}
    ${field('certainty', 'Grau de certeza', 'required', '', false, [{ slug: '', label: 'Selecione' }, ...choices(creditCertainties)])}
    ${field('attribution_source', 'Onde a atribuição aparece', 'required maxlength="500"', 'Campo público. Evite incluir contatos ou outros dados pessoais.')}
    <fieldset><legend>Agente (opcional)</legend><div class="fields">
      ${field('agent_id', 'Agente cadastrado', '', '', false, [{ slug: '', label: 'Nenhum' },
        ...agents.map(agent => ({ slug: agent.id, label: `${agent.name} (${agent.kind === 'studio' ? 'estúdio' : 'pessoa'})` }))])}
      ${field('agent_name', 'Nome de exibição de novo Agente', 'maxlength="300"', 'Preencha para cadastrar um Agente com este Crédito.')}
      ${field('agent_kind', 'Tipo de novo Agente', '', '', false, choices(agentKinds))}
      ${field('agent_variants', 'Variantes de grafia de novo Agente', 'maxlength="2000" rows="3"', 'Uma variante por linha.', true)}
    </div></fieldset>
    ${data.agent_id && agents.some(agent => agent.id === data.agent_id) ? `<p><a href="/agentes/${escape(data.agent_id)}">Editar o Agente vinculado</a></p>` : ''}
    <p><button type="submit" name="action" value="save">Salvar Crédito</button>
    ${stored ? `<button type="submit" name="action" value="delete" formnovalidate>Remover Crédito</button>
    <a href="${path}">Cancelar edição</a>` : ''}</p>
  </div>
</form>`}</div>`, true), status);
  };
  if (conflictData) {
    const labels = (labels: Record<string, string>, value: unknown) =>
      typeof value === 'string' && Object.hasOwn(labels, value) ? labels[value] : value;
    const draft = conflictDraft([
      ['Ação', conflictData.action === 'delete' ? 'Remover Crédito' : 'Salvar Crédito'],
      ['Nome como registrado na fonte', conflictData.name_as_recorded],
      ['Papel', labels(creditRoles, conflictData.role)],
      ['Grau de certeza', labels(creditCertainties, conflictData.certainty)],
      ['Onde a atribuição aparece', conflictData.attribution_source],
      ['Agente cadastrado', agents.find(agent => agent.id === conflictData.agent_id)?.name ?? conflictData.agent_id],
      ['Nome de exibição de novo Agente', conflictData.agent_name],
      ['Tipo de novo Agente', labels(agentKinds, conflictData.agent_kind)],
      ['Variantes de grafia de novo Agente', conflictData.agent_variants],
    ]);
    return render(undefined, 409, stored && !poster.withdrawn_at
      ? 'Este Crédito mudou. Confira a versão atual antes de salvar ou remover.'
      : 'Este Crédito já não está disponível para edição.', {}, undefined, draft);
  }
  if (request.method === 'GET') return render();
  const form = await boundedForm(request, maxMetadataBytes);
  const data = form ? Object.fromEntries(form) : {};
  const token = typeof data.token === 'string' && await verify(secret, scope, data.token);
  if (!token || (!editId && !idPattern.test(token))) {
    if (editId) return respond('O formulário expirou. Abra novamente a ficha do Crédito.', 403);
    return render(data, 403, 'O formulário expirou. Confira os dados e envie novamente.');
  }
  // Read the winning revision again after a failed write before signing its form.
  const conflict = () => editCredits(request, env, session, posterId, data);
  if (poster.withdrawn_at || (editId && stored?.revision !== token)) return conflict();
  if (stored && data.action === 'delete') {
    const deleted = await db.prepare(`DELETE FROM credits WHERE id = ? AND poster_id = ? AND revision = ?
      AND EXISTS (SELECT 1 FROM posters WHERE id = ? AND withdrawn_at IS NULL)`)
      .bind(stored.id, posterId, token, posterId).run();
    if (!deleted.meta.changes) return conflict();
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
  const variants = agentVariants(agent_variants, agent_name);
  const agentId = agent_name ? ulid() : agent_id || null;
  const active = 'EXISTS (SELECT 1 FROM posters WHERE id = ? AND withdrawn_at IS NULL)';
  const matchingCredit = 'SELECT 1 FROM credits WHERE id = ? AND poster_id = ?';
  const previousArgs = [stored?.id ?? token, posterId];
  const publicId = newPublicId();
  const slugSeed = agentSlugSeed(agent_name);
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
    if (stored) return conflict();
    return render(data, 409, 'O Crédito não foi salvo. Confira os dados e tente novamente.', {}, token);
  }
  return redirect(`${path}?salvo=1`);
}
