import config from '../../../config/vocabularies.json' with { type: 'json' };

export const defaultRightsStatement = 'CNE';
const vocabulary = config.rights_statements;
export const rightsStatements = vocabulary.labels;

export function rightsStatement(value: unknown) {
  const code = typeof value === 'string' && Object.hasOwn(rightsStatements, value)
    ? value as keyof typeof rightsStatements
    : defaultRightsStatement;
  const uri = `${vocabulary.uri_base}${code}/${vocabulary.version}/`;
  return { code, label: rightsStatements[code], uri };
}
