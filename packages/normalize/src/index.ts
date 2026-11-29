export function normalizeTitle(title: string): string {
  return title
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replaceAll('&', ' e ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

// Grafia de exibição provisória para nomes que a ANCINE registra em caixa alta.
// Sem dependências de escopo: o editor serializa esta função para o navegador.
export function displayName(name: string): string {
  if (name !== name.toUpperCase()) return name;
  let first = true;
  return name.toLowerCase().replace(/[\p{L}\p{M}]+/gu, word => {
    const particle = !first && ['de', 'da', 'do', 'dos', 'das', 'e'].includes(word);
    first = false;
    return particle ? word : word[0].toUpperCase() + word.slice(1);
  });
}
