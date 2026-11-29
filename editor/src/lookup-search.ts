
interface SearchRecord {
  key: string;
  title: string;
  title_normalized: string;
  year: number | null;
  work_type: string;
}

export function rankLookup<T extends SearchRecord>(records: T[], query: string, literal = '') {
  if (!query && !literal) return [];
  const words = query.split(' ');

  const matches: { record: T; score: number }[] = [];
  for (const record of records) {
    const title = record.title_normalized;
    if (!query) {
      if (!title && record.title === literal) matches.push({ record, score: 0 });
    } else if (title === query) matches.push({ record, score: 0 });
    else if (query.length === 1) continue;
    else if (title.startsWith(query)) matches.push({ record, score: 1 });
    else {
      const tokens = title.split(' ');
      const missing = words.filter(word => !tokens.includes(word));
      if (!missing.length) matches.push({ record, score: 2 });
      else if (missing.length === 1 && missing[0].length >= 2 && tokens.some(token => {
        if (token.length < 3 || missing[0].length < 3) {
          return token.length === 2 && missing[0] === token[1] + token[0];
        }
        let a = token;
        let b = missing[0];
        if (a.length > b.length) [a, b] = [b, a];
        if (b.length - a.length > 1) return false;
        let i = 0;
        while (i < a.length && a[i] === b[i]) i++;
        if (a.length < b.length) return a.slice(i) === b.slice(i + 1);
        return a.slice(i + 1) === b.slice(i + 1) ||
          (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
      })) matches.push({ record, score: 3 });
    }
  }

  return matches.sort((a, b) => a.score - b.score ||
    Number(a.record.work_type === 'documentary') - Number(b.record.work_type === 'documentary') ||
    (a.record.year ?? 9999) - (b.record.year ?? 9999) ||
    (a.record.key < b.record.key ? -1 : Number(a.record.key > b.record.key)))
    .slice(0, 8).map(match => match.record);
}
