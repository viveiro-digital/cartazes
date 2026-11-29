export interface AccessConfig {
  ACCESS_ISSUER?: string;
  ACCESS_AUD?: string;
}

const nextRefresh = new Map<string, number>();
const keyCache = new Map<string, Promise<{ expires: number; keys: Map<string, CryptoKey> }>>();

function decode(value: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Invalid base64url');
  return Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0));
}

function claims(value: string) {
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(decode(value)));
}

async function keysFor(issuer: string, kid: string) {
  const pending = keyCache.get(issuer);
  const cached = await pending;
  const now = Date.now();
  if (cached && cached.expires > now) {
    if (cached.keys.has(kid) || now < (nextRefresh.get(issuer) ?? 0)) return cached.keys;
    nextRefresh.set(issuer, now + 30_000);
  }
  const refresh = (async () => {
    const response = await fetch(issuer + '/cdn-cgi/access/certs', { redirect: 'error', signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error('Access keys unavailable');
    const { keys: jwks } = await response.json() as { keys: (JsonWebKey & { kid: string })[] };
    const keys = new Map<string, CryptoKey>();
    for (const jwk of jwks) {
      if (jwk.kty === 'RSA' && jwk.alg === 'RS256' && jwk.kid) {
        keys.set(jwk.kid, await crypto.subtle.importKey('jwk', jwk,
          { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']));
      }
    }
    return { keys, expires: Date.now() + 300_000 };
  })();
  keyCache.set(issuer, refresh);
  try {
    return (await refresh).keys;
  } catch (error) {
    if (keyCache.get(issuer) === refresh) {
      if (cached && cached.expires > Date.now()) keyCache.set(issuer, Promise.resolve(cached));
      else keyCache.delete(issuer);
    }
    throw error;
  }
}

export function accessMode(config: AccessConfig) {
  if (!config.ACCESS_ISSUER && !config.ACCESS_AUD) return 'off';
  if (!config.ACCESS_AUD?.trim() || !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(config.ACCESS_ISSUER ?? '')) return 'invalid';
  return 'on';
}

export async function accessSession(request: Request, config: AccessConfig) {
  const issuer = config.ACCESS_ISSUER;
  const audience = config.ACCESS_AUD;
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!issuer || !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer) ||
      !audience || !token || token.length > 8192) return null;
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, payload, signature] = parts;
    const { alg, kid } = claims(header);
    if (alg !== 'RS256' || typeof kid !== 'string') return null;
    const { iss, aud, exp, nbf, iat, sub, email, type } = claims(payload);
    const now = Math.floor(Date.now() / 1000);
    if (iss !== issuer || !Array.isArray(aud) || !aud.includes(audience) ||
        !Number.isSafeInteger(exp) || exp <= now || !Number.isSafeInteger(iat) || iat > now + 30 ||
        (nbf !== undefined && (!Number.isSafeInteger(nbf) || nbf > now)) ||
        type !== 'app' || typeof email !== 'string' || !email.includes('@') ||
        typeof sub !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(sub)) return null;
    const key = (await keysFor(issuer, kid)).get(kid);
    if (!key || !await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, decode(signature),
      new TextEncoder().encode(header + '.' + payload))) return null;
    return 'access:' + sub;
  } catch {
    return null;
  }
}
