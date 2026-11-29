export const pagePolicy = "default-src 'none'; style-src 'unsafe-inline'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";

export function respond(body: string | null, status = 200, headers: Record<string, string> = {}) {
  return new Response(body, { status, headers: {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': pagePolicy,
    ...headers,
  } });
}

export function redirect(location: string, headers: Record<string, string> = {}) {
  return respond(null, 303, { Location: location, ...headers });
}
