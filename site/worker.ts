import { derivativePath } from '@cartazes/publication';
import type { R2Bucket } from '@cloudflare/workers-types';
import { familySlugs, galleryColorHex, galleryPathPattern } from './src/lib/gallery.ts';
import type { ColorFamily } from '@cartazes/publication';

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  DERIVATIVES?: R2Bucket;
}

const headers = {
  'X-Robots-Tag': 'noindex',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};

// Wrangler dev serves plain HTTP on loopback; every other host must move to HTTPS.
const loopback = new Set(['localhost', '127.0.0.1', '[::1]']);

function galleryRedirect(url: URL) {
  if (!galleryPathPattern.test(url.pathname)) return;
  const previous = url.search;
  const color = url.searchParams.get('cor');
  const hex = color && galleryColorHex.exec(color)?.[1].toLowerCase();
  if (hex && hex !== color) url.searchParams.set('cor', hex);
  const family = url.searchParams.get('familia');
  if (family && Object.hasOwn(familySlugs, family)) url.searchParams.set('familia', familySlugs[family as ColorFamily]);
  if (previous !== url.search) return Response.redirect(url, 308);
}

export function siteWorker(permanentLinks: Record<string, string>) {
  return {
    async fetch(request: Request, env: Env) {
      const url = new URL(request.url);
      const path = url.pathname;
      const id = /^\/id\/([0-9a-hjkmnp-tv-z]{7})\/?$/.exec(path)?.[1];
      let response;
      if (url.protocol === 'http:' && !loopback.has(url.hostname)) {
        const secure = new URL(url);
        secure.protocol = 'https:';
        response = new Response(null, { status: 301, headers: { Location: secure.href } });
      } else if (id && Object.hasOwn(permanentLinks, id)) {
        response = new Response(null, { status: 301, headers: { Location: permanentLinks[id] } });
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
        response = galleryRedirect(url) ?? await env.ASSETS.fetch(request);
      }
      const result = new Response(response.body, response);
      if (result.headers.get('Content-Type')?.startsWith('text/html')) {
        result.headers.set('Cache-Control', result.headers.has('ETag') ? 'public, no-cache' : 'no-store');
      }
      for (const [name, value] of Object.entries(headers)) result.headers.set(name, value);
      if (galleryPathPattern.test(path)) {
        result.headers.set('Content-Security-Policy', `${headers['Content-Security-Policy']}; script-src 'self'; connect-src 'self'`);
      }
      if (path === '/gallery-index.json' || path === '/gallery-cards.json') result.headers.set('Cache-Control', 'public, no-cache');
      if (url.protocol === 'https:') result.headers.set('Strict-Transport-Security', 'max-age=31536000');
      return result;
    },
  };
}
