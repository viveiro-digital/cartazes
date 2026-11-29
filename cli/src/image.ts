import { createHash } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { get } from 'node:https';
import { isIP } from 'node:net';
import type { TcpNetConnectOpts } from 'node:net';
import type { RequestOptions } from 'node:https';
import ipaddr from 'ipaddr.js';
import sharp from 'sharp';
import type { Metadata, Sharp } from 'sharp';
import { derivativeFilename, responsiveWidths, shareDimensions, zoomWidth } from '@cartazes/publication';
import type { Derivative } from '@cartazes/publication';
import { measureColor } from './color.ts';

export const maxBytes = 10 * 1024 * 1024;
const maxPixels = 40_000_000;
const maxAvifDimension = 16_384;
export class ImageError extends Error {}
export class RetryableImageError extends Error {}
/** Encoder versions recorded in each Derivative; restoring the same URLs requires the same ones (ADR-0005). */
export const encoder = { sharp: sharp.versions.sharp ?? 'unknown', libvips: sharp.versions.vips };
export const sha256 = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');

export async function collect(body: AsyncIterable<Uint8Array>, length?: string | null) {
  if (Number(length) > maxBytes) throw new ImageError('Imagem maior que 10 MiB.');
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.length;
    if (size > maxBytes) throw new ImageError('Imagem maior que 10 MiB.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

function isPublic(address: string) {
  const ip = ipaddr.parse(address);
  if (ip.range() !== 'unicast') return false;
  // Accept only IPv6 global unicast space and reject transition and reserved ranges.
  return ip.kind() === 'ipv4' || (ip as ipaddr.IPv6).match(ipaddr.IPv6.parse('2000::'), 3);
}

async function lookupPublicHost(hostname: string, signal: AbortSignal) {
  let cancel: () => void;
  const timeout = new Promise<never>((_, reject) => {
    cancel = () => reject(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
  });
  try {
    return await Promise.race([lookup(hostname, { all: true }), timeout]);
  } finally {
    signal.removeEventListener('abort', cancel!);
  }
}

async function readLink(raw: string, signal: AbortSignal, redirects = 0): Promise<Buffer<ArrayBuffer>> {
  signal.throwIfAborted();
  const url = URL.parse(raw);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port) {
    throw new ImageError('Use um endereço HTTPS público sem credenciais ou porta personalizada.');
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  if (/(^|\.)(tmdb\.org|themoviedb\.org)\.?$/.test(hostname)) {
    throw new ImageError('Use uma Reprodução de uma fonte autorizada para publicação.');
  }
  const family = isIP(hostname);
  const addresses = family ? [{ address: hostname, family }] : await lookupPublicHost(hostname, signal);
  signal.throwIfAborted();
  if (!addresses.length || addresses.some(({ address }) => !isPublic(address))) {
    throw new ImageError('Link recusado: endereço de rede privada, local ou reservada.');
  }
  const pinned = addresses[0];
  const options: RequestOptions & Pick<TcpNetConnectOpts, 'autoSelectFamily'> = {
    agent: false,
    autoSelectFamily: false,
    family: pinned.family,
    signal,
    lookup: (_host, _options, callback) => callback(null, pinned.address, pinned.family),
    headers: { Accept: 'image/jpeg, image/png, image/tiff, image/webp' },
  };
  const response = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
    get(url, options, resolve).on('error', reject);
  });
  try {
    const status = response.statusCode ?? 0;
    if ([301, 302, 303, 307, 308].includes(status)) {
      const location = response.headers.location;
      if (!location || redirects >= 4) throw new ImageError('Redirecionamento de imagem inválido.');
      const next = URL.parse(location, url);
      if (!next) throw new ImageError('Redirecionamento de imagem inválido.');
      response.destroy();
      return await readLink(next.href, signal, redirects + 1);
    }
    if (status !== 200) {
      if (status >= 500 || status === 429 || status === 408) throw new Error('Resposta temporária da origem.');
      throw new ImageError('O link não retornou uma imagem disponível. Baixe a imagem de uma fonte autorizada e anexe o arquivo no editor.');
    }
    return await collect(response, response.headers['content-length']);
  } finally {
    response.destroy();
  }
}

export async function downloadImage(url: string) {
  for (let attempt = 1; ; attempt++) {
    const signal = AbortSignal.timeout(10_000);
    try {
      return await readLink(url, signal);
    } catch (error) {
      if (error instanceof ImageError) throw error;
      if (attempt === 3) throw new RetryableImageError('Não foi possível baixar a imagem agora. Continua na fila para a próxima publicação.');
    }
  }
}

const extensions = { jpeg: 'jpg', png: 'png', tiff: 'tif', webp: 'webp' } as const;

export async function prepareImage(bytes: Buffer, recorded?: Derivative[]) {
  let input: Sharp;
  let metadata: Metadata;
  try {
    if (bytes.length > maxBytes) throw new Error('Image too large');
    input = sharp(bytes, { limitInputPixels: maxPixels, failOn: 'warning' });
    metadata = await input.metadata();
    if (!metadata.format || !Object.hasOwn(extensions, metadata.format) ||
        !metadata.width || !metadata.height || (metadata.pages ?? 1) > 1) throw new Error('Unsupported image');
    const { width, height } = metadata.autoOrient;
    const avifWidths = recorded ? recorded.filter(derivative => derivative.format === 'avif').map(derivative => derivative.width)
      : responsiveWidths(width);
    // Sharp's HEIF encoder caps each side at 16,384 pixels.
    if (avifWidths.some(target => Math.max(target, Math.ceil(height * target / width)) > maxAvifDimension)) {
      throw new ImageError('As proporções da imagem excedem o limite de 16.384 pixels por lado das variantes AVIF.');
    }
    // Force full decoding before processing so truncated inputs remain terminal errors.
    await input.clone().stats();
  } catch (error) {
    if (error instanceof ImageError) throw error;
    throw new ImageError('O arquivo não é uma imagem JPEG, PNG, TIFF ou WebP válida de até 40 megapixels.');
  }

  const format = extensions[metadata.format! as keyof typeof extensions];
  try {
    const orientedWidth = metadata.autoOrient.width;
    const orientedHeight = metadata.autoOrient.height;
    const variants: { derivative: Derivative; data: Buffer }[] = [];
    const poster = () => input.clone().autoOrient().withIccProfile('srgb').flatten({ background: '#fff' });
    const encode = async (pipeline: Sharp, format: Derivative['format'], kind?: Derivative['kind'],
      quality = format === 'jpeg' ? 85 : 50) => {
      const encoded = format === 'jpeg' ? pipeline.jpeg({ quality }) : pipeline.avif({ quality });
      const { data, info: { width, height } } = await encoded.toBuffer({ resolveWithObject: true });
      if (data.length > maxBytes) throw new ImageError('Um Derivado da imagem passou de 10 MiB. Use uma Reprodução menor.');
      const filename = derivativeFilename({ width, format, kind });
      const hash = sha256(data);
      variants.push({ data, derivative: {
        path: `p/${hash}/${filename}`, format, width, height, bytes: data.length, sha256: hash, ...(kind && { kind }),
        recipe: { quality, ...encoder },
      } });
    };

    if (recorded) {
      for (const { width, format, kind, recipe } of recorded) {
        if (kind !== 'share') await encode(poster().resize({ width }), format, kind, recipe?.quality);
      }
    } else {
      for (const width of responsiveWidths(orientedWidth)) {
        const scaled = poster().resize({ width });
        await encode(scaled.clone(), 'jpeg');
        await encode(scaled, 'avif');
      }
      const zoom = zoomWidth(orientedWidth);
      if (zoom) await encode(poster().resize({ width: zoom }), 'jpeg', 'zoom');
    }

    const { color, background } = await measureColor(await poster()
      .resize({ width: 160, height: 160, fit: 'inside', withoutEnlargement: true }).png().toBuffer());
    if (!color.palette.length) throw new ImageError('Não foi possível extrair a Paleta da imagem.');
    const scale = Math.min(1, shareDimensions.width / orientedWidth, shareDimensions.height / orientedHeight);
    const inset = await poster().resize({
      width: Math.max(1, Math.round(orientedWidth * scale)),
      height: Math.max(1, Math.round(orientedHeight * scale)),
      fit: 'fill',
    }).png().toBuffer();
    const share = recorded?.find(derivative => derivative.kind === 'share');
    if (!recorded || share) {
      await encode(sharp({ create: { ...shareDimensions, channels: 3, background } })
        .composite([{ input: inset }]).withIccProfile('srgb'), 'jpeg', 'share', share?.recipe?.quality);
    }

    return {
      master: {
        sha256: sha256(bytes), format, bytes: bytes.length, width: metadata.width, height: metadata.height,
        icc_profile: metadata.hasProfile ?? false, bit_depth: metadata.bitsPerSample ?? null,
      },
      derivatives: variants, color,
    };
  } catch (cause) {
    // Deterministic defects of the image are terminal; encoder or runtime failures stay in the queue.
    if (cause instanceof ImageError) throw cause;
    throw new RetryableImageError('Não foi possível processar a Reprodução agora. Continua na fila para a próxima publicação.', { cause });
  }
}

export async function prepareLegacyDerivative(bytes: Buffer, derivative: Derivative) {
  const prefix = sha256(bytes).slice(0, 12);
  if (!derivative.sha256 || !derivative.bytes || derivative.format !== 'jpeg' || derivative.kind ||
      derivative.path !== `p/${prefix}/${derivativeFilename(derivative)}`) {
    throw new Error('Derivado legado sem metadados suficientes para restauração segura.');
  }

  const { data, info } = await sharp(bytes, { limitInputPixels: maxPixels, failOn: 'warning' }).autoOrient()
    .resize({ width: 960, withoutEnlargement: true }).flatten({ background: '#fff' })
    .withIccProfile('srgb').jpeg({ quality: 85 }).toBuffer({ resolveWithObject: true });
  if (info.width !== derivative.width || info.height !== derivative.height ||
      data.length !== derivative.bytes || sha256(data) !== derivative.sha256) {
    throw new Error('O Derivado legado recriado difere do publicado.');
  }
  return data;
}
