import { AwsClient } from 'aws4fetch';
import type { R2Bucket } from '@cloudflare/workers-types';
import { ulid } from 'ulid';
import { sign, uploadSeconds } from './auth.ts';
import { imageType, maxImageBytes } from './input.ts';
import { storedChecksum } from './r2.ts';

export interface UploadConfig {
  R2_S3_ENDPOINT?: string;
  R2_S3_BUCKET?: string;
  R2_S3_ACCESS_KEY_ID?: string;
  R2_S3_SECRET_ACCESS_KEY?: string;
}

export function uploadOrigin(env: UploadConfig) {
  if (!env.R2_S3_ENDPOINT && !env.R2_S3_BUCKET && !env.R2_S3_ACCESS_KEY_ID && !env.R2_S3_SECRET_ACCESS_KEY) return null;
  const endpoint = new URL(env.R2_S3_ENDPOINT ?? '');
  if (endpoint.protocol !== 'https:' || endpoint.href !== endpoint.origin + '/' ||
      !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(env.R2_S3_BUCKET ?? '') ||
      !env.R2_S3_ACCESS_KEY_ID || !env.R2_S3_SECRET_ACCESS_KEY) {
    throw new Error('Invalid R2 upload configuration');
  }
  return endpoint.origin;
}

const contentType = 'application/octet-stream';
const stagingKey = (id: string) => `staging/${id}`;

export async function authorizeUpload(env: UploadConfig, origin: string, secret: string, scope: string, checksum: string) {
  const id = ulid();
  const client = new AwsClient({
    accessKeyId: env.R2_S3_ACCESS_KEY_ID!,
    secretAccessKey: env.R2_S3_SECRET_ACCESS_KEY!,
    service: 's3',
    region: 'auto',
  });
  const request = await client.sign(
    `${origin}/${env.R2_S3_BUCKET}/${stagingKey(id)}?X-Amz-Expires=${uploadSeconds}`,
    { method: 'PUT', headers: { 'Content-Type': contentType, 'X-Amz-Checksum-Sha256': checksum }, aws: { signQuery: true, allHeaders: true } },
  );
  return { url: request.url, contentType, receipt: await sign(secret, scope, id, uploadSeconds) };
}

export async function readStagedImage(bucket: R2Bucket, id: string) {
  const key = stagingKey(id);
  const meta = await bucket.head(key);
  const sha256 = storedChecksum(meta);
  if (!meta || !sha256 || meta.size < 1 || meta.size > maxImageBytes) return null;
  const prefix = await bucket.get(key, { range: { offset: 0, length: Math.min(meta.size, 12) }, onlyIf: { etagMatches: meta.etag } });
  if (!prefix || !('body' in prefix)) return null;
  const mime = imageType(new Uint8Array(await new Response(prefix.body as unknown as ReadableStream).arrayBuffer()));
  return mime && { id, key, sha256, mime, etag: meta.etag };
}
