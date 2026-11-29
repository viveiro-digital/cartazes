import { designFields, designNoteLimit, designOptions, designReview, other, readDesign } from '@cartazes/publication/design';
import { listDesignedPosters, readPosterDesign, updatePosterDesign } from './archive.ts';
import { sessionSeconds, sign, toHex, verify } from './auth.ts';
import type { Env } from './env.ts';
import { redirect, respond } from './http.ts';
import { boundedForm, maxMetadataBytes } from './input.ts';
import { conflictDraft, designEditorPage, designNotesPage, page } from './view.ts';

export function designInput(data: Record<string, unknown>, stored: Record<string, unknown> = {}) {
  const errors: Record<string, string[]> = {};
  const values: Record<string, string | null> = {};
  const notes: Record<string, string | null> = {};
  for (const field of designFields) {
    const value = data[field.key] ?? '';
    const noteKey = field.key + '_note';
    const note = typeof data[noteKey] === 'string' ? data[noteKey].replaceAll('\r\n', '\n').trim() : '';
    values[field.key] = null;
    notes[field.key] = null;
    if (!designOptions(field, stored[field.key]).some(option => option.slug === value)) {
      errors[field.key] = ['Escolha um valor da lista.'];
    } else if (value) {
      values[field.key] = String(value);
      if (value === other.slug) {
        if (!note || note.length > designNoteLimit) {
          errors[noteKey] = [`Escreva uma nota de até ${designNoteLimit} caracteres ou escolha outro valor.`];
        } else notes[field.key] = note;
      }
    }
  }

  const filledValues = Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null));
  const filledNotes = Object.fromEntries(Object.entries(notes).filter(([, note]) => note !== null));
  return {
    errors,
    json: JSON.stringify({ ...filledValues, ...(Object.keys(filledNotes).length ? { manual_notes: filledNotes } : {}) }),
    patch: JSON.stringify({ ...values, manual_notes: notes }),
  };
}

export function designFormData(json: string | null) {
  const design = readDesign(json);
  return Object.fromEntries(designFields.flatMap(field => {
    const slug = typeof design[field.key] === 'string' ? design[field.key] : '';
    return [[field.key, slug], [field.key + '_note', slug === other.slug ? design.manual_notes?.[field.key] ?? '' : '']];
  }));
}

export async function showDesignNotes(env: Env) {
  const posters = await listDesignedPosters(env.DB);
  return respond(designNotesPage(posters.flatMap(poster =>
    designReview(readDesign(poster.design)).map(item => ({ id: poster.id, title: poster.title, ...item })))));
}

export async function editPosterDesign(request: Request, env: Env, session: string, designId: string) {
  const poster = await readPosterDesign(env.DB, designId);
  if (!poster) return respond('Cartaz não encontrado.', 404);
  const scope = `design:${session}:${designId}`;
  const revisionOf = async (design: string) => toHex(new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(design)), 0, 16));
  const revision = await revisionOf(poster.design);
  if (request.method === 'GET') {
    const token = await sign(env.SESSION_SECRET, scope, revision, sessionSeconds);
    return respond(designEditorPage(poster, token, designFormData(poster.design), {}, new URL(request.url).searchParams.get('salvo') === '1'));
  }

  // URL encoding can use 9 bytes per UTF-16 unit: 16 × 350 × 9 = 50,400 bytes, plus controls and token.
  const form = await boundedForm(request, maxMetadataBytes);
  if (!form) return respond('Confira os campos do formulário.', 400);
  const data = Object.fromEntries(form);
  const token = typeof data.token === 'string' ? data.token : '';
  const submittedRevision = await verify(env.SESSION_SECRET, scope, token);
  if (!submittedRevision) {
    return respond(designEditorPage(poster, token, data, {}, false, 'O formulário expirou.'), 403);
  }
  const conflict = async () => {
    const current = await readPosterDesign(env.DB, designId);
    const draft = conflictDraft(designFields.flatMap(field => {
      const value = data[field.key];
      const label = designOptions(field, value).find(option => option.slug === value)?.label ?? value;
      const fields: [string, unknown][] = [[field.label, label]];
      const note = data[field.key + '_note'];
      if (note) fields.push([`Nota · ${field.label}`, note]);
      return fields;
    }));
    const currentToken = current && await sign(env.SESSION_SECRET, scope, await revisionOf(current.design), sessionSeconds);
    return respond(current && currentToken
      ? designEditorPage(current, currentToken, designFormData(current.design), {}, false,
        'Os metadados mudaram em outra aba ou sessão.', draft)
      : page(`<h1>Cartaz indisponível</h1>${draft}`, true), 409);
  };
  if (submittedRevision !== revision) return conflict();
  const design = designInput(data, readDesign(poster.design));
  if (Object.keys(design.errors).length) return respond(designEditorPage(poster, token, data, design.errors), 422);
  if (!await updatePosterDesign(env.DB, designId, poster.design, design.patch)) return conflict();
  return redirect(`/design/${designId}?salvo=1`);
}
