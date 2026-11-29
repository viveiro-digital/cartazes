import config from '../../../config/vocabularies.json' with { type: 'json' };

interface DesignOption {
  slug: string;
  label: string;
}

interface DesignField {
  key: string;
  label: string;
  values?: DesignOption[];
}

export const designGroups: { label: string; fields: DesignField[] }[] = config.groups;
export const designFields = designGroups.flatMap(group => group.fields);
export const other = config.states.other;
export const designNoteLimit = 350;

export function designOptions(field: DesignField) {
  return [config.states.unevaluated, ...(field.values ?? config.presence), other];
}

export function readDesign(json: string | null): Record<string, unknown> & { manual_notes?: Record<string, string> } {
  return JSON.parse(json ?? '{}') ?? {};
}

export function designEntries(design: ReturnType<typeof readDesign>) {
  return designFields.flatMap(field => {
    const slug = design[field.key];
    const value = typeof slug === 'string' && slug && designOptions(field).find(option => option.slug === slug);
    return value ? [{ field, value }] : [];
  });
}

// "Outro" is an internal request for a new value; public outputs treat it as unfilled.
export function publicDesign(json: string | null) {
  const { manual_notes: _notes, ...design } = readDesign(json);
  return JSON.stringify(Object.fromEntries(Object.entries(design).filter(([key, value]) =>
    !(value === other.slug && designFields.some(field => field.key === key)))));
}
