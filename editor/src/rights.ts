import { rightsStatement, rightsStatements } from '@cartazes/publication/rights';
import { sessionSeconds, sign, verify } from './auth.ts';
import type { Env } from './env.ts';
import { redirect, respond } from './http.ts';
import { boundedForm } from './input.ts';
import { escape, page } from './view.ts';

export async function editRights(request: Request, env: Env, session: string, id: string) {
  const poster = await env.DB.prepare(`SELECT f.title, p.rights_statement, p.rights_holder, p.withdrawn_at,
      p.withdrawal_note, p.erase_master, p.withdrawal_published_at, p.master_erase_committed_at,
      p.master_erased_at, r.reproduction_credit
    FROM posters p JOIN films f ON f.id = p.film_id
    LEFT JOIN reproductions r ON r.poster_id = p.id AND r.is_displayed = 1 WHERE p.id = ?`)
    .bind(id).first<Record<string, string | number | null>>();
  if (!poster) return respond('Cartaz não encontrado.', 404);
  const scope = `rights:${session}`;
  const path = `/direitos/${id}`;
  const render = async (values = poster, error = '', status = 200) => {
    const token = await sign(env.SESSION_SECRET, scope, id, sessionSeconds);
    const hidden = `<input type="hidden" name="token" value="${escape(token)}">`;
    const saved = new URL(request.url).searchParams.has('salvo');
    return respond(page(`<div class="design-edit"><p><a href="/#fila">Voltar aos Cartazes cadastrados</a></p>
<h1>Direitos e retirada de ${escape(poster.title)}</h1>
${error ? `<p role="alert" class="notice error" tabindex="-1" autofocus>${escape(error)}</p>` : ''}
${saved ? '<p role="status">Alteração salva.</p>' : ''}
${poster.withdrawn_at ? `<p>${poster.withdrawal_published_at ? 'Retirada publicada em' : 'Retirada registrada em'} ${escape(poster.withdrawal_published_at ?? poster.withdrawn_at)}</p>` : `
<h2 id="rights">Direitos</h2>
<form method="post" action="${path}" aria-labelledby="rights">${hidden}
<div class="fields"><div><label for="statement">Declaração de direitos</label>
<select id="statement" name="rights_statement">${Object.entries(rightsStatements).map(([value, label]) =>
    `<option value="${value}"${value === rightsStatement(values.rights_statement).code ? ' selected' : ''}>${label}</option>`).join('')}</select></div>
<div><label for="holder">Detentor dos direitos</label>
<input id="holder" name="rights_holder" maxlength="300" value="${escape(values.rights_holder)}"></div>
<div><label for="credit">Crédito da Reprodução</label>
<input id="credit" name="reproduction_credit" maxlength="300" value="${escape(values.reproduction_credit)}"></div>
<p><button type="submit" name="action" value="rights">Salvar direitos</button></p></div>
</form>`}
<h2 id="withdraw">Retirada</h2>
<form method="post" action="${path}" aria-labelledby="withdraw">${hidden}
<div class="fields">
<p>Na próxima Publicação, a página passará a mostrar o aviso de retirada e os Derivados exclusivos do Cartaz serão apagados.</p>
<div><label for="note">Motivo da retirada (privado, opcional)</label>
<textarea id="note" name="withdrawal_note" maxlength="1000" rows="3">${escape(values.withdrawal_note)}</textarea></div>
${poster.master_erased_at ? `<p>Exclusão da Matriz concluída em ${escape(poster.master_erased_at)}.</p>`
    : poster.master_erase_committed_at ? '<p>Exclusão da Matriz pendente. O operador deve concluir a limpeza na CLI.</p>'
    : poster.erase_master ? `<p>Exclusão da Matriz solicitada para a próxima Publicação.</p>
<p><button type="submit" name="action" value="cancel_erase">Cancelar exclusão da Matriz</button></p>` : `
<div class="checks"><label for="erase"><input id="erase" type="checkbox" name="erase_master" value="1"${values.erase_master ? ' checked' : ''}>
Apagar também a Matriz do Mac e do HD externo, incluindo eventual entrada pendente no R2</label>
<label for="confirm-erase"><input id="confirm-erase" type="checkbox" name="confirm_erase" value="1">
Confirmo a exclusão permanente da Matriz</label></div>`}
<p><button type="submit" name="action" value="withdraw">${poster.withdrawn_at ? 'Atualizar retirada' : 'Retirar Cartaz'}</button></p>
</div></form></div>`, true), status);
  };
  if (request.method === 'GET') return render();

  const form = await boundedForm(request, 16 * 1024);
  const token = form?.get('token');
  const values = { ...poster };
  const readText = (name: string, max: number) => {
    const raw = form?.get(name);
    const value = typeof raw === 'string' ? raw.trim() : '';
    values[name] = value.slice(0, max);
    return typeof raw === 'string' && value.length <= max;
  };
  const action = form?.get('action');
  const erase = form?.get('erase_master');
  const noteValid = action === 'withdraw' && readText('withdrawal_note', 1000);
  const valid = action === 'withdraw'
    ? noteValid && (erase === null || erase === '1')
    : action === 'cancel_erase' || action === 'rights' && [readText('rights_statement', 40), readText('rights_holder', 300),
      readText('reproduction_credit', 300)].every(Boolean) && Object.hasOwn(rightsStatements, String(values.rights_statement));
  if (action === 'withdraw' && erase === '1') values.erase_master = 1;
  if (typeof token !== 'string' || await verify(env.SESSION_SECRET, scope, token) !== id) {
    return render(values, 'O formulário expirou. Confira os dados e envie novamente.', 403);
  }
  if (!valid) return render(values, 'Confira os campos e envie novamente.', 422);
  if (action === 'cancel_erase') {
    const result = await env.DB.prepare(`UPDATE posters SET erase_master = 0 WHERE id = ?
      AND erase_master = 1 AND master_erase_committed_at IS NULL`).bind(id).run();
    if (!result.meta.changes) return respond('O pedido já foi processado. Reabra a ficha para ver o estado atual.', 409);
  } else if (action === 'withdraw') {
    if (erase === '1' && form?.get('confirm_erase') !== '1') {
      return render(values, 'Marque a confirmação para solicitar a exclusão permanente da Matriz.', 422);
    }
    await env.DB.prepare(`UPDATE posters SET withdrawn_at = coalesce(withdrawn_at, ?),
      withdrawal_note = ?, erase_master = max(erase_master, ?) WHERE id = ?`)
      .bind(new Date().toISOString(), values.withdrawal_note || null, Number(erase === '1'), id).run();
  } else {
    if (poster.withdrawn_at) return render(poster, 'Este Cartaz já foi retirado.', 409);
    await env.DB.batch([
      env.DB.prepare('UPDATE posters SET rights_statement = ?, rights_holder = ? WHERE id = ? AND withdrawn_at IS NULL')
        .bind(values.rights_statement, values.rights_holder || null, id),
      env.DB.prepare(`UPDATE reproductions SET reproduction_credit = ? WHERE poster_id = ? AND is_displayed = 1
        AND EXISTS (SELECT 1 FROM posters WHERE id = ? AND withdrawn_at IS NULL)`)
        .bind(values.reproduction_credit || null, id, id),
    ]);
  }
  return redirect(`${path}?salvo=1`);
}
