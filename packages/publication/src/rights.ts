export const defaultRightsStatement = 'copyright_not_evaluated';

// RightsStatements.org 1.0: https://rightsstatements.org/page/1.0/
export const rightsStatements = {
  copyright_not_evaluated: ['CNE', 'Direitos não avaliados'],
  InC: ['InC', 'Protegido por direitos autorais'],
  'InC-OW-EU': ['InC-OW-EU', 'Protegido por direitos autorais · obra órfã na UE'],
  'InC-EDU': ['InC-EDU', 'Protegido por direitos autorais · uso educacional permitido'],
  'InC-NC': ['InC-NC', 'Protegido por direitos autorais · uso não comercial permitido'],
  'InC-RUU': ['InC-RUU', 'Protegido por direitos autorais · detentor não localizado ou identificado'],
  'NoC-CR': ['NoC-CR', 'Sem direitos autorais · restrições contratuais'],
  'NoC-NC': ['NoC-NC', 'Sem direitos autorais · apenas uso não comercial'],
  'NoC-OKLR': ['NoC-OKLR', 'Sem direitos autorais · outras restrições legais conhecidas'],
  'NoC-US': ['NoC-US', 'Sem direitos autorais nos Estados Unidos'],
  UND: ['UND', 'Direitos autorais indeterminados'],
  NKC: ['NKC', 'Sem direitos autorais conhecidos'],
} as const;

export function rightsStatement(value: string) {
  return Object.hasOwn(rightsStatements, value)
    ? rightsStatements[value as keyof typeof rightsStatements]
    : rightsStatements[defaultRightsStatement];
}
