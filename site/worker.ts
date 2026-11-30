import { derivativePath } from '@cartazes/publication';
import type { R2Bucket } from '@cloudflare/workers-types';
import { galleryPathPattern, isGalleryPagination, galleryQuery, readGalleryFilters, writeGalleryColors } from './src/lib/gallery.ts';

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  DERIVATIVES?: R2Bucket;
}

const headers = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};

// Wrangler dev serves plain HTTP on loopback; every other host must move to HTTPS.
const loopback = new Set(['localhost', '127.0.0.1', '[::1]']);

function normalizeGalleryQuery(url: URL) {
  if (!galleryPathPattern.test(url.pathname)) return;
  const params = url.searchParams;
  if (!params.has('cor') && !params.has('familia')) return;
  const previous = params.toString();
  writeGalleryColors(params, readGalleryFilters(params));
  if (params.toString() !== previous) {
    url.search = galleryQuery(params);
    return true;
  }
}

export function siteWorker(permanentLinks: Record<string, string>, pages: string[] = [], publicOrigin?: string, history: Record<string, string> = {}) {
  const pagePaths = new Set(pages);
  return {
    async fetch(request: Request, env: Env) {
      const url = new URL(request.url);
      const path = url.pathname;
      const id = /^\/id\/([0-9a-hjkmnp-tv-z]{7})\/?$/.exec(path)?.[1];
      const local = loopback.has(url.hostname);
      const canonical = new URL(publicOrigin && !local ? publicOrigin : url.origin);
      if (!local) canonical.protocol = 'https:';
      const withSlash = path.endsWith('/') ? path : path + '/';
      const permanent = id && Object.hasOwn(permanentLinks, id) ? permanentLinks[id] : undefined;
      const historical = Object.hasOwn(history, withSlash) ? history[withSlash] : undefined;
      canonical.pathname = permanent ?? historical ?? (pagePaths.has(withSlash) ? withSlash
        : isGalleryPagination(path) ? '/' : path);
      canonical.search = permanent ? '' : url.search;
      let response;
      if (canonical.origin !== url.origin || canonical.pathname !== path) {
        normalizeGalleryQuery(canonical);
        const location = canonical.origin === url.origin ? canonical.pathname + canonical.search : canonical.href;
        response = new Response(null, { status: 301, headers: { Location: location } });
      } else if (derivativePath.test(path.slice(1)) && env.DERIVATIVES && ['GET', 'HEAD'].includes(request.method)) {
        const object = request.method === 'HEAD'
          ? await env.DERIVATIVES.head(path.slice(1))
          : await env.DERIVATIVES.get(path.slice(1));
        if (!object) {
          response = new Response(request.method === 'HEAD' ? null : 'Imagem não encontrada.', { status: 404,
            headers: { 'Cache-Control': 'no-store' } });
        } else {
          const metadata = new Headers();
          object.writeHttpMetadata(metadata as unknown as Parameters<typeof object.writeHttpMetadata>[0]);
          metadata.set('Cache-Control', 'public, no-cache');
          metadata.set('Content-Length', String(object.size));
          metadata.set('ETag', object.httpEtag);
          response = new Response('body' in object ? object.body as ReadableStream : null, { headers: metadata });
        }
      } else {
        response = normalizeGalleryQuery(url) ? Response.redirect(url, 308) : await env.ASSETS.fetch(request);
      }
      const result = new Response(response.body, response);
      if (result.headers.get('Content-Type')?.startsWith('text/html')) {
        result.headers.set('Cache-Control', result.headers.has('ETag') ? 'public, no-cache' : 'no-store');
      }
      for (const [name, value] of Object.entries(headers)) result.headers.set(name, value);
      if (galleryPathPattern.test(path)) {
        result.headers.set('Content-Security-Policy', `${headers['Content-Security-Policy']}; script-src 'self'; connect-src 'self'`);
      }
      if (path === '/gallery-index.json' || path === '/gallery-cards.json' || path === '/gallery-facets.json') result.headers.set('Cache-Control', 'public, no-cache');
      if (!publicOrigin || result.status >= 400) result.headers.set('X-Robots-Tag', 'noindex');
      if (url.protocol === 'https:') result.headers.set('Strict-Transport-Security', 'max-age=31536000');
      return result;
    },
  };
}
