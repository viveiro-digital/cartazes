import { authenticate, loginSchema, sessionSeconds, sign, verify } from './auth.ts';
import type { Env } from './env.ts';
import { redirect, respond } from './http.ts';
import { boundedForm, validationPortuguese } from './input.ts';
import { loginPage } from './view.ts';

const cookieName = '__Host-cartazes_session';
const loginWindow = 15 * 60;

function sessionCookie(token: string) {
  return { 'Set-Cookie': `${cookieName}=${token}; Path=/; Max-Age=${token ? sessionSeconds : 0}; Secure; HttpOnly; SameSite=Strict` };
}

export function showLogin(env: Env) {
  return respond(loginPage(env.TURNSTILE_SITE_KEY));
}

export async function login(request: Request, env: Env) {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) return respond('Editor indisponível.', 503);
  const form = await boundedForm(request, 16 * 1024);
  const input = loginSchema.safeParse(form && Object.fromEntries(form), validationPortuguese);
  const now = Math.floor(Date.now() / 1000);
  const ip = request.headers.get('CF-Connecting-IP') ?? 'local';
  await env.DB.prepare('DELETE FROM login_attempts WHERE expires_at <= ?').bind(now).run();
  const rate = await env.DB.prepare(`
    INSERT INTO login_attempts (key, attempts, expires_at, generation) VALUES (?, 1, ?, ?)
    ON CONFLICT (key) DO UPDATE SET attempts = attempts + 1
    WHERE attempts - reset_through < 5
    RETURNING generation, attempts
  `).bind(ip, now + loginWindow, crypto.randomUUID()).first<{ generation: string; attempts: number }>();
  if (!rate) {
    return respond(loginPage(env.TURNSTILE_SITE_KEY, 'Muitas tentativas. Tente novamente em até 15 minutos.'), 429);
  }
  if (!input.success || !await authenticate(env, input.data)) {
    return respond(loginPage(env.TURNSTILE_SITE_KEY, 'Confira o e-mail, a senha e a verificação de segurança.'), 401);
  }
  const session = crypto.randomUUID();
  const token = await sign(env.SESSION_SECRET, 'session', session, sessionSeconds);
  const issuedAt = Math.floor(Date.now() / 1000);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM editor_sessions WHERE expires_at <= ?').bind(issuedAt),
    env.DB.prepare('INSERT INTO editor_sessions (id, expires_at) VALUES (?, ?)').bind(session, issuedAt + sessionSeconds),
    // A concurrent attempt reserved after this success still counts in the new window.
    env.DB.prepare(`UPDATE login_attempts SET reset_through = ?, expires_at = ?
      WHERE key = ? AND generation = ? AND reset_through < ?`)
      .bind(rate.attempts, issuedAt + loginWindow, ip, rate.generation, rate.attempts),
  ]);
  return redirect('/', sessionCookie(token));
}

export async function readSession(request: Request, env: Env) {
  const cookie = request.headers.get('Cookie')?.split(';')
    .map(value => value.trim()).find(value => value.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
  const session = cookie && env.SESSION_SECRET && await verify(env.SESSION_SECRET, 'session', cookie);
  if (!session || !await env.DB.prepare('SELECT id FROM editor_sessions WHERE id = ? AND expires_at > ?')
      .bind(session, Math.floor(Date.now() / 1000)).first()) return undefined;
  return session;
}

export async function logout(env: Env, session: string) {
  await env.DB.prepare('DELETE FROM editor_sessions WHERE id = ?').bind(session).run();
  return redirect('/entrar', sessionCookie(''));
}
