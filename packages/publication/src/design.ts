import config from '../../../config/vocabularies.json' with { type: 'json' };

interface DesignOption {
  slug: string;
  url_slug?: string;
  label: string;
}

interface DesignField {
  key: string;
  param: string;
  label: string;
  values?: DesignOption[];
}

export const designGroups: { label: string; fields: DesignField[] }[] = config.groups;
export const designFields = designGroups.flatMap(group => group.fields);
export const other = config.states.other;
export const designNoteLimit = 350;

// A stored slug the triage removed stays selectable until someone replaces it on purpose.
export function designOptions(field: DesignField, stored?: unknown): DesignOption[] {
  const options = [config.states.unevaluated, ...(field.values ?? config.presence), other];
  return typeof stored === 'string' && stored && !options.some(option => option.slug === stored)
    ? [...options, { slug: stored, label: `Valor fora do vocabulário: ${stored}` }]
    : options;
}

const isCurrent = (field: DesignField, slug: unknown) =>
  typeof slug === 'string' && designOptions(field).some(option => option.slug === slug);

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

// "Outro" and values or fields removed from the vocabulary are pending review; public outputs treat them as unfilled.
export function publicDesign(json: string | null) {
  const design = readDesign(json);
  return JSON.stringify(Object.fromEntries(designFields.flatMap(field => {
    const slug = design[field.key];
    return slug && slug !== other.slug && isCurrent(field, slug) ? [[field.key, slug]] : [];
  })));
}

// Notes for "Outro" plus stored values the vocabulary no longer has, for Luma's review.
export function designReview(design: ReturnType<typeof readDesign>) {
  const notes = Object.entries(design.manual_notes ?? {}).flatMap(([key, note]) => typeof note === 'string'
    ? [{ field: designFields.find(field => field.key === key)?.label ?? key, note }] : []);
  const retired = Object.entries(design).flatMap(([key, slug]) => {
    if (key === 'manual_notes' || slug === null || slug === '') return [];
    const field = designFields.find(candidate => candidate.key === key);
    if (!field) return [{ field: key, note: `Campo fora do vocabulário: ${JSON.stringify(slug)}` }];
    return isCurrent(field, slug) ? [] : [{ field: field.label, note: `Valor fora do vocabulário: ${String(slug)}` }];
  });
  return [...notes, ...retired];
}
