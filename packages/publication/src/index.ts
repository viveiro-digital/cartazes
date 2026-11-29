export const schemaVersion = 2;

export const archiveSchema = {
  films: 'id TEXT PRIMARY KEY, public_id TEXT UNIQUE, slug TEXT, slug_history TEXT, merged_into TEXT, title TEXT, title_normalized TEXT, alt_titles TEXT, year INTEGER, year_kind TEXT, directors TEXT, countries TEXT, work_type TEXT, runtime_min INTEGER',
  posters: 'id TEXT PRIMARY KEY, film_id TEXT, is_primary INTEGER, designation TEXT, territory TEXT, year INTEGER, official_evidence TEXT, printing TEXT, caption TEXT, alt_text TEXT, rights_statement TEXT, rights_holder TEXT, design TEXT, editorial_status TEXT, is_test INTEGER, created_at TEXT',
  reproductions: 'id TEXT PRIMARY KEY, poster_id TEXT, is_displayed INTEGER, image_status TEXT, master TEXT, derivatives TEXT, physical_dimensions_cm TEXT, reproduction_credit TEXT, color TEXT',
  sources: 'id TEXT PRIMARY KEY, poster_id TEXT, reproduction_id TEXT, kind TEXT, name TEXT, url TEXT, identifier TEXT, uses TEXT, accessed_at TEXT, provenance TEXT',
  external_ids: 'id TEXT PRIMARY KEY, film_id TEXT, source TEXT, external_id TEXT, snapshot TEXT, linked_at TEXT',
};

export type Table = keyof typeof archiveSchema;
export type ArchiveRow = Record<string, string | number | null>;
export type Archive = Record<Table, ArchiveRow[]>;
export const tables = Object.keys(archiveSchema) as Table[];
export const columns = (table: Table) => archiveSchema[table].split(', ').map(column => column.split(' ')[0]);

export interface PendingImage {
  id: string;
  title: string;
  input_url: string | null;
  restricted: number;
}
export interface PublicationStatus {
  lastPublishedAt: string | null;
  publishedDigest: string | null;
  awaiting: number;
  readyChanges: number;
  readyItems: { id: string; title: string | null }[];
  pending: PendingImage[];
  errors: { title: string; image_error: string }[];
}
export interface Snapshot {
  archive: Archive;
  ready: { id: string; revision: string }[];
}
export interface Derivative {
  path: string;
  width: number;
  height: number;
  format: 'jpeg' | 'avif';
}
