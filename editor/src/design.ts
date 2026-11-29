import { designEntries, designFields, designNoteLimit, designOptions, other } from '@cartazes/publication/design';
import { listDesignNotes, readPosterDesign, updatePosterDesign } from './archive.ts';
import { sessionSeconds, sign, verify } from './auth.ts';
import type { Env } from './env.ts';
import { redirect, respond } from './http.ts';
import { boundedForm } from './input.ts';
import { designEditorPage, designNotesPage } from './view.ts';

export function designInput(data: Record<string, unknown>) {
  const errors: Record<string, string[]> = {};
  const values: Record<string, string | null> = {};
  const notes: Record<string, string | null> = {};
  for (const field of designFields) {
    const value = data[field.key] ?? '';
    const noteKey = field.key + '_note';
    const note = typeof data[noteKey] === 'string' ? data[noteKey].trim() : '';
    values[field.key] = null;
    notes[field.key] = null;
    if (!designOptions(field).some(option => option.slug === value)) {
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
  const design = JSON.parse(json ?? '{}') ?? {};
  return Object.fromEntries(designEntries(json).flatMap(({ field, value }) => [
    [field.key, value.slug],
    [field.key + '_note', value.slug === other.slug ? design.manual_notes?.[field.key] ?? '' : ''],
  ]));
}

export async function showDesignNotes(env: Env) {
  return respond(designNotesPage(await listDesignNotes(env.DB)));
}

export async function editPosterDesign(request: Request, env: Env, session: string, designId: string) {
  const poster = await readPosterDesign(env.DB, designId);
  if (!poster) return respond('Cartaz não encontrado.', 404);
  const scope = `design:${session}:${designId}`;
  const token = await sign(env.SESSION_SECRET, scope, designId, sessionSeconds);
  if (request.method === 'GET') {
    return respond(designEditorPage(poster, token, designFormData(poster.design), {}, new URL(request.url).searchParams.get('salvo') === '1'));
  }

  const form = await boundedForm(request, 32 * 1024);
  if (!form) return respond('Confira os campos do formulário.', 400);
  const data = Object.fromEntries(form);
  if (typeof data.token !== 'string' || !await verify(env.SESSION_SECRET, scope, data.token)) {
    return respond(designEditorPage(poster, token, data, {}, false, 'O formulário expirou. Confira os dados e envie novamente.'), 403);
  }
  const design = designInput(data);
  if (Object.keys(design.errors).length) return respond(designEditorPage(poster, token, data, design.errors), 422);
  await updatePosterDesign(env.DB, designId, design.patch);
  return redirect(`/design/${designId}?salvo=1`);
}
