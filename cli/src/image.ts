import { createHash } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { get } from 'node:https';
import { isIP } from 'node:net';
import type { TcpNetConnectOpts } from 'node:net';
import type { RequestOptions } from 'node:https';
import ipaddr from 'ipaddr.js';
import sharp from 'sharp';

export const maxBytes = 10 * 1024 * 1024;
const maxPixels = 40_000_000;
export class ImageError extends Error {}
export class RetryableImageError extends Error {}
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

export async function prepareImage(bytes: Buffer) {
  const input = sharp(bytes, { limitInputPixels: maxPixels, failOn: 'warning' });
  try {
    const metadata = await input.metadata();
    const format = metadata.format && extensions[metadata.format as keyof typeof extensions];
    if (!format || !metadata.width || !metadata.height) throw new Error('Unsupported image');
    const sha = sha256(bytes);
    const derivative = await input.autoOrient().resize({ width: 960, withoutEnlargement: true })
      .flatten({ background: '#fff' }).withIccProfile('srgb').jpeg({ quality: 85 }).toBuffer({ resolveWithObject: true });
    return {
      master: {
        sha256: sha, format, bytes: bytes.length, width: metadata.width, height: metadata.height,
        icc_profile: metadata.hasProfile ?? false, bit_depth: metadata.bitsPerSample ?? null,
      },
      derivative: {
        path: `p/${sha.slice(0, 12)}/${derivative.info.width}.jpg`,
        format: 'jpeg' as const,
        width: derivative.info.width, height: derivative.info.height,
      },
      data: derivative.data,
    };
  } catch {
    throw new ImageError('O arquivo não é uma imagem JPEG, PNG, TIFF ou WebP válida de até 40 megapixels.');
  }
}
