import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accessMode, accessSession } from '../src/access.ts';
import worker from '../src/index.ts';
import type { Env } from '../src/index.ts';

test('Access fica desligado por padrão e valida JWTs RS256 com a chave da equipe', async t => {
  const issuer = 'https://cartazes-cpu-lote-test.cloudflareaccess.com';
  const aud = 'audiencia-sintetica';
  const env = { ACCESS_ISSUER: issuer, ACCESS_AUD: aud };
  const clock = Math.floor(Date.now() / 1000);
  const pair = await crypto.subtle.generateKey({
    name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256', publicExponent: Uint8Array.of(1, 0, 1), modulusLength: 2048,
  }, true, ['sign', 'verify']);
  const jwk = { ...await crypto.subtle.exportKey('jwk', pair.publicKey), kid: 'teste', alg: 'RS256' };
  let advertised = jwk;
  const fetchKeys = t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(url, issuer + '/cdn-cgi/access/certs');
    return Response.json({ keys: [advertised] });
  });

  const encode = (data: unknown) => Buffer.from(JSON.stringify(data)).toString('base64url');
  async function jwt(values = {}, kid = jwk.kid) {
    const body = encode({ alg: 'RS256', kid }) + '.' + encode({
      iss: issuer, aud: [aud], sub: 'giu-sintetica', email: 'giu@example.test',
      type: 'app', iat: clock, nbf: clock, exp: clock + 300, ...values,
    });
    const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(body));
    return body + '.' + Buffer.from(signature).toString('base64url');
  }
  function request(token?: string, path = '/') {
    return new Request('https://editor.example.test' + path, {
      headers: token ? { 'Cf-Access-Jwt-Assertion': token } : {},
    });
  }

  assert.equal(accessMode({}), 'off');
  assert.equal((await worker.fetch(request(), { ACCESS_AUD: aud } as Env)).status, 503);
  assert.equal((await worker.fetch(request(), {} as Env)).status, 303);
  assert.equal((await worker.fetch(request(), env as Env)).status, 403);
  assert.equal((await worker.fetch(request(undefined, '/entrar'), env as Env)).headers.get('Location'), '/');
  const good = await jwt();
  assert.equal(await accessSession(request(good), env), 'access:giu-sintetica');
  for (const invalid of [
    await jwt({ aud: ['outra'] }), await jwt({ iss: 'https://example.test' }),
    await jwt({ exp: clock }), await jwt({ nbf: clock + 30 }), await jwt({ email: undefined }),
    good.split('.').slice(0, 2).join('.') + '.forged',
  ]) assert.equal(await accessSession(request(invalid), env), null);
  assert.equal(fetchKeys.mock.callCount(), 1);
  advertised = { ...jwk, kid: 'nova' };
  assert.equal(await accessSession(request(await jwt({}, 'nova')), env), 'access:giu-sintetica');
  assert.equal(await accessSession(request(await jwt({}, 'inexistente')), env), null);
  assert.equal(fetchKeys.mock.callCount(), 2);
});
