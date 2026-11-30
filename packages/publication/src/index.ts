export const schemaVersion = 7;

const sharingHost = /(?:^|\.)(?:drive\.google\.com|docs\.google\.com|drive\.usercontent\.google\.com|dropbox\.com|dropboxusercontent\.com|db\.tt|onedrive\.live\.com|1drv\.ms|sharepoint\.com|wetransfer\.com|we\.tl)\.?$/i;
const credential = /(?:^|[-_])(?:token|key|sig|signature|authkey|credential|password|secret)(?:$|[-_])/i;

export function publicSource(source: Record<string, unknown>) {
  const name = typeof source.name === 'string' ? source.name : null;
  if (source.kind === 'personal_collection' || source.kind === 'person' ||
      /\b(?:coleção|acervo) particular\b/i.test(name ?? '')) {
    return { name: 'Coleção particular', url: null, identifier: null };
  }
  const url = typeof source.url === 'string' ? URL.parse(source.url) : null;
  const publicUrl = url?.protocol === 'https:' && !url.username && !url.password &&
    !sharingHost.test(url.hostname) && ![...url.searchParams.keys()].some(key => credential.test(key)) &&
    !/(?:^|\/)(?:token|key|sig|signature)(?:\/|=)/i.test(url.pathname)
    ? url.origin + url.pathname : null;
  return { name, url: publicUrl, identifier: typeof source.identifier === 'string' ? source.identifier : null };
}

export const archiveSchema = {
  films: 'id TEXT PRIMARY KEY, public_id TEXT UNIQUE, slug TEXT, slug_history TEXT, merged_into TEXT, title TEXT, title_normalized TEXT, alt_titles TEXT, year INTEGER, year_kind TEXT, directors TEXT, countries TEXT, work_type TEXT, runtime_min INTEGER',
  posters: 'id TEXT PRIMARY KEY, film_id TEXT, is_primary INTEGER, designation TEXT, territory TEXT, year INTEGER, official_evidence TEXT, printing TEXT, caption TEXT, alt_text TEXT, rights_statement TEXT, rights_statement_uri TEXT, rights_holder TEXT, design TEXT, editorial_status TEXT, is_test INTEGER, created_at TEXT, public_id TEXT UNIQUE, updated_at TEXT',
  reproductions: 'id TEXT PRIMARY KEY, poster_id TEXT, is_displayed INTEGER, image_status TEXT, master TEXT, derivatives TEXT, physical_dimensions_cm TEXT, reproduction_credit TEXT, color TEXT',
  sources: 'id TEXT PRIMARY KEY, poster_id TEXT, reproduction_id TEXT, kind TEXT, name TEXT, url TEXT, identifier TEXT, uses TEXT, accessed_at TEXT, provenance TEXT',
  collections: 'id TEXT PRIMARY KEY, public_id TEXT UNIQUE, slug TEXT UNIQUE, title TEXT, description TEXT, poster_ids TEXT',
  agents: 'id TEXT PRIMARY KEY, public_id TEXT UNIQUE, slug TEXT UNIQUE, name TEXT, name_variants TEXT, kind TEXT, external_ids TEXT',
  credits: 'id TEXT PRIMARY KEY, poster_id TEXT, agent_id TEXT, name_as_recorded TEXT, role TEXT, attribution_source TEXT, certainty TEXT',
  external_ids: 'id TEXT PRIMARY KEY, film_id TEXT, source TEXT, external_id TEXT, snapshot TEXT, linked_at TEXT',
};

export const creditRoles = {
  design: 'Design', illustration: 'Ilustração', photography: 'Fotografia', art_direction: 'Direção de arte',
  printer: 'Gráfica', studio: 'Estúdio', other: 'Outro',
} as const;

export const creditCertainties = {
  recorded: 'Registrado na fonte', signature_visible: 'Assinatura visível', attributed: 'Atribuído por fonte secundária',
} as const;

export const unknownAuthorship = (credits: { role: string }[]) => credits.every(credit => credit.role === 'printer');

export type Table = keyof typeof archiveSchema;
export type ArchiveRow = Record<string, string | number | null>;
export interface WithdrawalNotice {
  public_id: string;
  kind: 'poster' | 'additional_poster' | 'collection' | 'agent';
  slug: string;
  at: string;
}
export type Archive = Record<Table, ArchiveRow[]> & { withdrawal_notices?: WithdrawalNotice[]; launch?: { origin: string; launched_at: string }; published_paths?: string[]; merged_posters?: { public_id: string; slug: string }[] };
export const tables = Object.keys(archiveSchema) as Table[];
export const columns = (table: Table) => archiveSchema[table].split(', ').map(column => column.split(' ')[0]);
export const editorialColumns = (table: Table) => columns(table).filter(column => column !== 'rights_statement_uri');

export interface PendingImage {
  id: string;
  title: string;
  input_url: string | null;
  restricted: number;
}
export interface PublicationStatus {
  masterErasuresPending?: boolean;
  launchPending?: boolean;
  masterInputsPending?: boolean;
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
  withdrawalIds?: string[];
  withdrawalDate?: string;
  collectionPublications?: { id: string; unpublishedOn: string | null }[];
}
export interface WithdrawalCleanup {
  masters: string[];
  uploads: string[];
  incoming: string[];
}
/** How a Derivative was encoded. Same recipe and versions reproduce the same bytes, so the same URL. */
export interface DerivativeRecipe {
  quality: number;
  sharp: string;
  libvips: string;
}
export interface Derivative {
  path: string;
  width: number;
  height: number;
  format: 'jpeg' | 'avif';
  kind?: 'zoom' | 'share';
  bytes?: number;
  sha256?: string;
  recipe?: DerivativeRecipe;
}

export function derivativeFilename({ width, format, kind }: Pick<Derivative, 'width' | 'format' | 'kind'>) {
  return kind === 'share' ? 'share.jpg' : `${width}.${format === 'jpeg' ? 'jpg' : 'avif'}`;
}

export const responsiveWidths = (width: number) => [...new Set([320, 480, 640, 960, 1440].map(size => Math.min(size, width)))];
export const zoomWidth = (width: number) => width > 1440 ? Math.min(2400, width) : undefined;
export const shareDimensions = { width: 1200, height: 630 } as const;

export const derivativePath = /^p\/(?:[a-f0-9]{12}\/\d+\.(?:jpg|avif)|[a-f0-9]{64}\/(?:\d+\.(?:jpg|avif)|share\.jpg))$/;

export const colorFamilies = {
  red: 'Vermelho', orange: 'Laranja', yellow: 'Amarelo', green: 'Verde',
  blue: 'Azul', purple: 'Roxo', pink: 'Rosa', brown: 'Marrom',
  black: 'Preto', white: 'Branco', gray: 'Cinza',
} as const;

export type ColorFamily = keyof typeof colorFamilies;

export interface ReproductionColor {
  palette: { hex: string; proportion: number; oklab: [number, number, number] }[];
  color_families: ColorFamily[];
  color_count: 1 | 2 | 3 | '4+';
  chromatic_mode: 'black_and_white' | 'monochromatic' | 'duotone' | 'polychromatic';
  temperature: 'warm' | 'cool' | 'neutral';
  hue_order: number | null;
  lightness: 'light' | 'medium' | 'dark';
  contrast: 'low' | 'medium' | 'high';
  saturation: 'desaturated' | 'moderate' | 'saturated';
  design_reviewed?: boolean;
}

export function testCollectionIds(collections: readonly { id: string; is_test: number }[]): string[] {
  return collections.filter(collection => collection.is_test === 1).map(collection => collection.id);
}

export function definitiveOrigin(value: unknown) {
  if (typeof value !== 'string') return null;
  const url = URL.parse(value);
  if (!url || url.origin !== value || url.protocol !== 'https:' || url.port ||
    !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(url.hostname) ||
    url.hostname.endsWith('.workers.dev')) return null;
  return url.origin;
}

export interface TestFlagPoster {
  id: string;
  public_id: string;
  title: string;
  caption: string | null;
  is_test: number;
}

export interface LaunchInventory {
  posters: TestFlagPoster[];
  derivatives: string[];
  uploads: string[];
  masters: string[];
  collections: { id: string; title: string }[];
  agents: { id: string; name: string }[];
  emptyCollections: { id: string; title: string }[];
  resetAgents: { id: string; name: string }[];
  resetCollections: { id: string; title: string }[];
  realPublished: number;
  cleaned: boolean;
}
