import { DatabaseSync } from 'node:sqlite';
import { publicSource, schemaVersion } from '@cartazes/publication';
import { publicDesign } from '@cartazes/publication/design';
import { rightsStatement } from '@cartazes/publication/rights';
import type { LookupRecord } from '@cartazes/lookup';

const tmdb = /tmdb|the\s*movie\s*database/i;
export interface ConfirmedFilm { public_id: string; title: string; year: number; directors: string[] }

export function readConfirmations(input: unknown) {
  if (!Array.isArray(input)) throw new Error('A conferência deve ser uma lista JSON de Filmes.');
  const confirmed = new Map<string, ConfirmedFilm>();
  for (const row of input) {
    if (!row || typeof row.public_id !== 'string' || !row.public_id.trim() || confirmed.has(row.public_id) ||
        typeof row.title !== 'string' || !row.title.trim() || !Number.isInteger(row.year) ||
        !Array.isArray(row.directors) || !row.directors.length ||
        row.directors.some((name: unknown) => typeof name !== 'string' || !name.trim())) {
      throw new Error('Cada conferência deve ter public_id único, title, year e directors.');
    }
    confirmed.set(row.public_id, row);
  }
  return confirmed;
}
type Row = Record<string, string | number | null>;
const decoded = (value: Row[string]) => value == null ? null : JSON.parse(String(value));

const colorFields = ['palette', 'color_families', 'color_count', 'chromatic_mode', 'temperature',
  'hue_order', 'lightness', 'contrast', 'saturation'] as const;

function publicColor(value: Row[string]) {
  const color = decoded(value);
  if (!color) return null;
  const result = Object.fromEntries(colorFields.filter(field => field in color).map(field => [field, color[field]]));
  if (Array.isArray(result.palette)) {
    result.palette = result.palette.map(({ hex, proportion, oklab }) => ({ hex, proportion, oklab }));
  }
  return result;
}

function group(rows: Row[], key: string) {
  const groups = new Map<Row[string], Row[]>();
  for (const row of rows) {
    const list = groups.get(row[key]) ?? [];
    list.push(row);
    groups.set(row[key], list);
  }
  return groups;
}

export function readPublishedArchive(path: string, records: LookupRecord[], confirmed: ReadonlyMap<string, ConfirmedFilm>) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const all = (sql: string) => db.prepare(sql).all() as Row[];
    const hasMetadata = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'archive_metadata'").get();
    const version = hasMetadata && db.prepare('SELECT schema_version FROM archive_metadata').get()?.schema_version;
    if (typeof version !== 'number' || !Number.isInteger(version) || version < 6 || version > schemaVersion) {
      throw new Error(`Versão incompatível do archive.sqlite. Gere um novo export da Publicação com schema_version ${schemaVersion}.`);
    }
    const hasNotices = db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'withdrawal_notices'").get();
    const active = hasNotices ? `AND NOT EXISTS (
      SELECT 1 FROM withdrawal_notices w JOIN films f ON f.id = p.film_id
      WHERE (w.kind = 'poster' AND p.is_primary = 1 AND w.public_id = f.public_id)
         OR (w.kind = 'additional_poster' AND w.public_id = p.public_id))` : '';
    const candidates = all(`SELECT p.*, r.id AS reproduction_id, r.color, r.reproduction_credit, r.physical_dimensions_cm
      FROM posters p JOIN reproductions r ON r.poster_id = p.id
      WHERE p.editorial_status = 'published' AND p.is_test = 0 AND r.is_displayed = 1 AND r.image_status = 'ready'
        ${active}
      ORDER BY p.id`);
    const films = new Map(all('SELECT id, public_id, title, year, directors FROM films ORDER BY id').map(row => [row.id, row]));
    const links = group(all("SELECT film_id, source, external_id FROM external_ids WHERE source IN ('ancine','wikidata') ORDER BY id"), 'film_id');
    const sources = all('SELECT * FROM sources ORDER BY id');
    const posterSources = group(sources, 'poster_id');
    const reproductionSources = group(sources, 'reproduction_id');
    const credits = group(all(`SELECT c.*, a.public_id AS agent_public_id, a.name AS agent_name
      FROM credits c LEFT JOIN agents a ON a.id = c.agent_id ORDER BY c.id`), 'poster_id');
    const byIdentity = new Map(records.flatMap(row => (['ancine', 'wikidata'] as const)
      .flatMap(source => row.ids[source] ? [[source + ':' + row.ids[source], row] as const] : [])));
    const linked = new Map<string, string>();
    const curated = new Map<string, { film_key: string; public_id: string; title: string; year: number; directors: string[] }>();
    const excluded: string[] = [];
    const posters = candidates.flatMap(p => {
      const f = films.get(p.film_id)!;
      if (typeof f.public_id !== 'string' || !f.public_id) throw new Error('Filme sem Link permanente.');
      const publicId = p.public_id ?? (p.is_primary === 1 ? f.public_id : null);
      if (typeof publicId !== 'string' || !publicId) throw new Error('Cartaz sem Link permanente.');
      const posterEvidence = posterSources.get(p.id) ?? [];
      const reproductionEvidence = reproductionSources.get(p.reproduction_id) ?? [];
      const restricted = (s: Row) => s.provenance === 'tmdb_api' || tmdb.test(`${s.name} ${s.url}`);
      if (reproductionEvidence.some(restricted) || posterEvidence.some(s => s.provenance === 'tmdb_api')) {
        excluded.push(publicId);
        return [];
      }
      const identities = links.get(f.id) ?? [];
      const matches = new Set(identities.map(row => byIdentity.get(row.source + ':' + row.external_id)));
      if (matches.has(undefined) || matches.size > 1) {
        throw new Error(`Vínculos ANCINE/Wikidata não resolvidos para ${f.public_id}. Confira os snapshots e o cruzamento.`);
      }
      const match = [...matches][0];
      const filmKey = match?.key ?? 'archive:' + f.public_id;
      if (!match && !curated.has(filmKey)) {
        const attestation = confirmed.get(f.public_id);
        if (!attestation) throw new Error(`Confirme título, ano e direção na peça antes de incluir ${f.public_id}.`);
        if (attestation.title !== f.title || attestation.year !== f.year ||
            JSON.stringify(attestation.directors) !== JSON.stringify(decoded(f.directors))) {
          throw new Error(`A conferência na peça diverge do export para ${f.public_id}.`);
        }
        curated.set(filmKey, {
          film_key: filmKey, public_id: f.public_id, title: attestation.title,
          year: attestation.year, directors: attestation.directors,
        });
      }
      if (linked.has(filmKey) && linked.get(filmKey) !== f.public_id) throw new Error(`Filmes do Acervo disputam o vínculo ${filmKey}.`);
      linked.set(filmKey, f.public_id);
      const rights = rightsStatement(p.rights_statement);
      return [{
        public_id: publicId, film_key: filmKey, film_public_id: f.public_id,
        cpb: match?.ids.ancine ?? null, qid: match?.ids.wikidata ?? null, is_primary: p.is_primary,
        designation: p.designation, territory: p.territory, year: p.year, official_evidence: p.official_evidence,
        printing: p.printing, caption: p.caption, alt_text: p.alt_text,
        rights_statement: rights.code, rights_statement_uri: rights.uri, rights_holder: p.rights_holder,
        design: JSON.parse(publicDesign(p.design as string | null)), color: publicColor(p.color),
        physical_dimensions_cm: decoded(p.physical_dimensions_cm), reproduction_credit: p.reproduction_credit,
        credits: (credits.get(p.id) ?? []).filter(c => !tmdb.test(String(c.attribution_source ?? ''))).map(c => ({
          name_as_recorded: c.name_as_recorded, role: c.role, certainty: c.certainty,
          attribution_source: c.attribution_source, agent_public_id: c.agent_public_id, agent_name: c.agent_name,
        })),
        sources: [...new Set([...posterEvidence, ...reproductionEvidence])].filter(s => !restricted(s)).map(s => ({
          scope: s.reproduction_id === p.reproduction_id ? 'reproduction' : 'poster',
          kind: s.kind, ...publicSource(s),
          uses: decoded(s.uses), accessed_at: s.accessed_at,
        })),
      }];
    });
    return { posters, linked, curated: [...curated.values()], excluded };
  } finally {
    db.close();
  }
}
