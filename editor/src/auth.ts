import { z } from 'zod';

const encoder = new TextEncoder();
const hashPattern = /^[a-f0-9]{64}$/;

export function toHex(bytes: Uint8Array) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

function fromHex(value: string) {
  return Uint8Array.from(value.match(/../g) ?? [], byte => Number.parseInt(byte, 16));
}
export const sessionSeconds = 30 * 24 * 60 * 60;
export const uploadSeconds = 15 * 60;

export interface AuthConfig {
  EDITOR_EMAIL: string;
  EDITOR_PASSWORD_HASH: string;
  SESSION_SECRET: string;
  TURNSTILE_SITE_KEY: string;
  TURNSTILE_SECRET_KEY: string;
}

export const loginSchema = z.object({
  email: z.email().max(254),
  password: z.string().min(1).max(256),
  'cf-turnstile-response': z.string().min(1).max(2048),
});

export async function passwordHash(password: string, salt: Uint8Array<ArrayBuffer>) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  // Workers Web Crypto caps PBKDF2 at 100,000 iterations. Turnstile and the rate limit run first.
  const hash = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100_000 }, key, 256,
  );
  return new Uint8Array(hash);
}

function equal(left: Uint8Array, right: Uint8Array) {
  let difference = left.length ^ right.length;
  for (let i = 0; i < right.length; i++) difference |= (left[i] ?? 0) ^ right[i];
  return difference === 0;
}

export async function authenticate(env: AuthConfig, input: z.infer<typeof loginSchema>) {
  const verification = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    body: new URLSearchParams({
      secret: env.TURNSTILE_SECRET_KEY,
      response: input['cf-turnstile-response'],
    }),
    signal: AbortSignal.timeout(5000),
  }).catch(() => null);
  if (!verification?.ok) return false;
  const result = z.object({ success: z.literal(true) }).safeParse(await verification.json().catch(() => null));
  if (!result.success) return false;

  const [salt, expected, extra] = (env.EDITOR_PASSWORD_HASH ?? '').split('.');
  if (extra !== undefined || !/^[a-f0-9]{32}$/.test(salt) || !hashPattern.test(expected)) return false;
  const hash = await passwordHash(input.password, fromHex(salt));
  return equal(hash, fromHex(expected)) && input.email.toLowerCase() === env.EDITOR_EMAIL?.toLowerCase();
}

async function signingKey(secret: string) {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function sign(secret: string, scope: string, id: string, seconds: number) {
  const value = `${id}.${Math.floor(Date.now() / 1000) + seconds}`;
  const signature = await crypto.subtle.sign('HMAC', await signingKey(secret), encoder.encode(`${scope}:${value}`));
  return `${value}.${toHex(new Uint8Array(signature))}`;
}

export async function verify(secret: string, scope: string, token: string) {
  const [id, expiry, signature, extra] = token.split('.');
  if (extra !== undefined || !/^[A-Z0-9-]{26,36}$/i.test(id) || !/^\d{10}$/.test(expiry) ||
      Number(expiry) <= Date.now() / 1000 || !hashPattern.test(signature)) return null;

  const valid = await crypto.subtle.verify(
    'HMAC', await signingKey(secret), fromHex(signature), encoder.encode(`${scope}:${id}.${expiry}`),
  );
  return valid ? id : null;
}

export async function bearerAuthorized(token: string | undefined, authorization: string | null) {
  if (!token || token.length < 32 || !authorization) return false;
  const digest = (text: string) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  const [expected, received] = await Promise.all([digest(`Bearer ${token}`), digest(authorization)]);
  const actual = new Uint8Array(received);
  return new Uint8Array(expected).reduce((difference, byte, index) => difference | (byte ^ actual[index]), 0) === 0;
}
