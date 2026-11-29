import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import sharp from 'sharp';
import { downloadImage, encoder, ImageError, prepareImage, prepareLegacyDerivative, RetryableImageError, sha256 } from '../src/image.ts';

test('publica variantes orientadas, sem EXIF e com URLs baseadas nos bytes', async () => {
  const input = await sharp({ create: { width: 1000, height: 1500, channels: 3, background: '#d41f20' } })
    .jpeg().withMetadata({ orientation: 6 }).withExifMerge({ IFD3: {
      GPSLatitudeRef: 'N', GPSLatitude: '12/1 34/1 0/1',
    } }).toBuffer();
  const source = await sharp(input).metadata();
  assert.equal(source.orientation, 6);
  assert.ok(source.exif?.includes(Buffer.from([0x25, 0x88, 4, 0]))); // GPS IFD pointer
  const first = await prepareImage(input);
  const second = await prepareImage(input);
  assert.equal(first.master.sha256, sha256(input));
  assert.deepEqual(first, second);
  assert.deepEqual(first.derivatives.map(({ derivative: { width, format, kind } }) => [width, format, kind]), [
    ...[320, 480, 640, 960, 1440].flatMap(width => [[width, 'jpeg', undefined], [width, 'avif', undefined]]),
    [1500, 'jpeg', 'zoom'], [1200, 'jpeg', 'share'],
  ]);
  for (const { derivative, data } of first.derivatives) {
    const metadata = await sharp(data).metadata();
    assert.equal(metadata.format, derivative.format === 'avif' ? 'heif' : 'jpeg');
    if (derivative.format === 'avif') assert.equal(metadata.compression, 'av1');
    assert.equal(metadata.width, derivative.width);
    assert.equal(metadata.height, derivative.height);
    assert.ok(metadata.icc);
    assert.equal(metadata.space, 'srgb');
    assert.equal(metadata.exif, undefined);
    assert.equal(derivative.bytes, data.length);
    assert.equal(derivative.sha256, sha256(data));
    assert.ok(derivative.path.startsWith(`p/${derivative.sha256}/`));
    assert.deepEqual(derivative.recipe, { quality: derivative.format === 'avif' ? 50 : 85, ...encoder });
    assert.match(`${encoder.sharp} ${encoder.libvips}`, /^\d+\.\d+\.\d+ \d+\.\d+\.\d+$/);
  }
  assert.equal(first.derivatives.at(-1)?.derivative.height, 630);
  assert.deepEqual(first.color.color_families, ['red']);
});

test('recusa uma imagem válida acima de 40 megapixels e uma imagem truncada', async () => {
  const giant = await sharp({ create: { width: 8001, height: 5000, channels: 3, background: '#fff' } })
    .png().toBuffer();
  assert.ok(giant.length < 10 * 1024 * 1024);
  await assert.rejects(prepareImage(giant), ImageError);
  await assert.rejects(prepareImage(giant.subarray(0, 20)), ImageError);
});

test('reproduções pequenas preservam o tamanho e a paleta inclui branco', async () => {
  const input = await sharp({ create: { width: 42, height: 60, channels: 3, background: '#fff' } })
    .png().toBuffer();
  const { derivatives, color } = await prepareImage(input);
  assert.deepEqual(derivatives.map(({ derivative }) => [derivative.width, derivative.height]), [
    [42, 60], [42, 60], [1200, 630],
  ]);
  assert.deepEqual(color.color_families, ['white']);
  assert.equal(color.chromatic_mode, 'black_and_white');
  // The editor accepts OKLab lightness only within [0, 1].
  for (const { oklab: [l, a, b] } of color.palette) {
    assert.ok(l >= 0 && l <= 1 && Math.abs(a) <= 1 && Math.abs(b) <= 1, `OKLab fora do contrato: ${[l, a, b]}`);
  }
  assert.equal(color.hue_order, null);
});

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

test('falhas do codificador mantêm uma entrada válida recuperável', async t => {
  const input = await sharp({ create: { width: 2, height: 3, channels: 3, background: '#fff' } }).png().toBuffer();
  t.mock.method(sharp.prototype, 'avif', () => { throw new Error('synthetic encoder failure'); });
  await assert.rejects(prepareImage(input), RetryableImageError);
});

test('restauração legada exige largura, tamanho e SHA publicados', async () => {
  const input = await sharp({ create: { width: 42, height: 60, channels: 3, background: '#fff' } }).png().toBuffer();
  const output = await sharp(input).withIccProfile('srgb').jpeg({ quality: 85 }).toBuffer();
  const derivative = {
    path: `p/${sha256(input).slice(0, 12)}/42.jpg`, width: 42, height: 60, format: 'jpeg' as const,
    sha256: sha256(output), bytes: output.length,
  };
  assert.deepEqual(await prepareLegacyDerivative(input, derivative), output);
  for (const change of [{ sha256: '0'.repeat(64) }, { bytes: output.length + 1 }, { width: 43 }, { sha256: undefined }]) {
    await assert.rejects(prepareLegacyDerivative(input, { ...derivative, ...change }));
  }
});

test('classifica dimensões acima do limite de AVIF e formatos fora do contrato como entrada inválida', async () => {
  const source = { width: 1, channels: 3 as const, background: '#fff' };
  const extreme = await sharp({ create: { ...source, height: 16385 } }).png().toBuffer();
  await assert.rejects(prepareImage(extreme), ImageError);

  const withinLimit = await sharp({ create: { ...source, height: 16384 } }).png().toBuffer();
  const { derivatives } = await prepareImage(withinLimit);
  assert.equal(derivatives.find(({ derivative }) => derivative.format === 'avif')?.derivative.height, 16384);

  const unsupported = await sharp({ create: { ...source, height: 2 } }).gif().toBuffer();
  await assert.rejects(prepareImage(unsupported), ImageError);
});

test('registra as dimensões produzidas pelo Sharp em altura fracionária', async () => {
  const input = await sharp({ create: { width: 2432, height: 1558, channels: 3, background: '#fff' } }).png().toBuffer();
  const { derivatives } = await prepareImage(input);
  assert.deepEqual(derivatives.filter(({ derivative }) => derivative.width === 1440)
    .map(({ derivative }) => derivative.height), [922, 922]);
});
