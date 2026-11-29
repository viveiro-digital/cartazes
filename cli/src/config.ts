import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { readFile, stat } from 'node:fs/promises';
import { parse } from 'smol-toml';

export async function loadConfig() {
  const path = resolve(process.env.CARTAZES_CONFIG ?? join(homedir(), '.config/cartazes/config.toml'));
  const config = parse(await readFile(path, 'utf8'));
  const configuredPath = (value: unknown, fallback?: string) => {
    if (typeof value === 'string' && value.startsWith('~/')) return join(homedir(), value.slice(2));
    if (typeof value === 'string' && value.trim()) return resolve(dirname(path), value);
    if (fallback && isAbsolute(fallback)) return fallback;
    throw new Error('Informe repo no arquivo de configuração.');
  };
  const editor = typeof config.editor_url === 'string' ? URL.parse(config.editor_url) : null;
  const local = editor?.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(editor.hostname);
  if (!editor || (!local && editor.protocol !== 'https:') || editor.pathname !== '/' || editor.username ||
      editor.password || editor.search || editor.hash) throw new Error('Informe editor_url como uma origem HTTPS ou HTTP local.');
  if (config.site_url !== undefined) {
    const site = typeof config.site_url === 'string' ? URL.parse(config.site_url) : null;
    if (!site || !['https:', 'http:'].includes(site.protocol) || site.pathname !== '/' ||
        site.username || site.password || site.search || site.hash || (!local && site.protocol !== 'https:')) {
      throw new Error('Informe site_url como a origem do site.');
    }
  }
  if (!local && (typeof config.site_url !== 'string' || typeof config.site_wrangler_config !== 'string' || !config.site_wrangler_config.trim())) {
    throw new Error('Informe site_url e site_wrangler_config para publicação remota.');
  }
  if (config.token !== undefined && ((await stat(path)).mode & 0o077)) {
    throw new Error('O arquivo de configuração com token precisa de permissão 600.');
  }
  const token = process.env.CARTAZES_PUBLICATION_TOKEN ?? (typeof config.token === 'string' ? config.token : undefined) ??
    (typeof config.keychain_service === 'string'
      ? execFileSync('security', ['find-generic-password', '-s', config.keychain_service, '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
      : '');
  if (token.length < 32 || !/^[\x21-\x7e]+$/.test(token)) throw new Error('Configure um token válido do editor.');
  const gitRemote = typeof config.git_remote === 'string' ? config.git_remote : 'origin';
  const gitBranch = typeof config.git_branch === 'string' ? config.git_branch : '';
  if (!local && (!gitBranch || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(gitRemote))) {
    throw new Error('Configure git_branch e um nome válido em git_remote para publicação remota.');
  }
  return {
    gitRemote, gitBranch,
    repo: configuredPath(config.repo),
    masters: configuredPath(config.masters, join(homedir(), 'Acervo/masters')),
    externalMasters: typeof config.external_masters === 'string' && config.external_masters.trim()
      ? configuredPath(config.external_masters) : undefined,
    externalVolumeUuid: typeof config.external_volume_uuid === 'string' ? config.external_volume_uuid.trim().toUpperCase() : undefined,
    editorWranglerConfig: typeof config.editor_wrangler_config === 'string' && config.editor_wrangler_config.trim()
      ? configuredPath(config.editor_wrangler_config) : undefined,
    externalBackupMarker: typeof config.external_backup_marker === 'string' && config.external_backup_marker.trim()
      ? configuredPath(config.external_backup_marker) : undefined,
    origin: editor.origin,
    local,
    siteWranglerConfig: local ? undefined : configuredPath(config.site_wrangler_config),
    siteUrl: typeof config.site_url === 'string' ? config.site_url : undefined,
    token,
  };
}
