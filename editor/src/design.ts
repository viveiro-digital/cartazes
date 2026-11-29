import { designEntries, designFields, designNoteLimit, designOptions, other } from '@cartazes/publication/design';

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
