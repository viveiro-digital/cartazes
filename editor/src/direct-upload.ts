import { AwsClient } from 'aws4fetch';
import type { R2Bucket } from '@cloudflare/workers-types';
import { ulid } from 'ulid';
import { sign, uploadSeconds } from './auth.ts';
import { maxImageBytes } from './input.ts';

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

export async function authorizeUpload(env: UploadConfig, origin: string, secret: string, scope: string) {
  const id = ulid();
  const client = new AwsClient({
    accessKeyId: env.R2_S3_ACCESS_KEY_ID!,
    secretAccessKey: env.R2_S3_SECRET_ACCESS_KEY!,
    service: 's3',
    region: 'auto',
  });
  const request = await client.sign(
    `${origin}/${env.R2_S3_BUCKET}/${stagingKey(id)}?X-Amz-Expires=${uploadSeconds}`,
    { method: 'PUT', headers: { 'Content-Type': contentType }, aws: { signQuery: true, allHeaders: true } },
  );
  return { url: request.url, contentType, receipt: await sign(secret, scope, id, uploadSeconds) };
}

export async function readStagedImage(bucket: R2Bucket, id: string) {
  const key = stagingKey(id);
  const meta = await bucket.head(key);
  if (!meta || meta.size < 1 || meta.size > maxImageBytes) return null;
  const object = await bucket.get(key, { onlyIf: { etagMatches: meta.etag } });
  if (!object || !('body' in object) || !object.body || object.size !== meta.size) return null;
  const bytes = new Uint8Array(meta.size);
  const reader = object.body.getReader();
  let offset = 0;
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) return offset === bytes.length ? bytes.buffer : null;
    if (offset + chunk.value.byteLength > bytes.length) {
      await reader.cancel();
      return null;
    }
    bytes.set(chunk.value, offset);
    offset += chunk.value.byteLength;
  }
}
