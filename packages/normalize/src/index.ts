export function normalizeTitle(title: string): string {
  return title
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replaceAll('&', ' e ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
