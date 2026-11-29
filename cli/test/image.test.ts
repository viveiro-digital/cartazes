import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { downloadImage, ImageError, RetryableImageError } from '../src/image.ts';

test('transient DNS and HTTP failures remain retryable while stable responses are rejected', async t => {
  let attempts = 0;
  const lookup = t.mock.method(dns, 'lookup', async (host: string) => {
    if (host === 'dns.example.test') {
      attempts++;
      throw Object.assign(new Error('DNS unavailable'), { code: 'EAI_AGAIN' });
    }
    return [{ address: '8.8.8.8', family: 4 }];
  });
  const get = t.mock.method(https, 'get', (url: URL, _options: unknown, callback: (body: unknown) => void) => {
    attempts++;
    const req = new EventEmitter();
    queueMicrotask(() => {
      if (url.hostname === 'timeout.example.test') {
        req.emit('error', Object.assign(new Error('Timed out'), { code: 'ETIMEDOUT' }));
      } else {
        const response = Object.assign(Readable.from([]), { statusCode: Number(url.pathname.slice(1)), headers: {} });
        callback(response);
      }
    });
    return req;
  });
  syncBuiltinESMExports();
  try {
    for (const url of ['https://dns.example.test/image', 'https://timeout.example.test/image', 'https://example.test/429', 'https://example.test/503']) {
      attempts = 0;
      await assert.rejects(downloadImage(url), RetryableImageError);
      assert.equal(attempts, 3);
    }
    attempts = 0;
    await assert.rejects(downloadImage('https://example.test/404'), ImageError);
    assert.equal(attempts, 1);
  } finally {
    lookup.mock.restore();
    get.mock.restore();
    syncBuiltinESMExports();
  }
});
