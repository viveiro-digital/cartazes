import assert from 'node:assert/strict';
import { test } from 'node:test';
import sharp from 'sharp';
import { ImageError, prepareImage, sha256 } from '../src/image.ts';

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
    assert.ok(derivative.path.startsWith(`p/${sha256(data)}/`));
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
  assert.equal(color.hue_order, null);
});
