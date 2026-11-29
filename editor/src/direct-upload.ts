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

export const directUploadScript = `
const form = document.querySelector('#poster-form');
const fileInput = form.elements.image_file;
const receipt = form.elements.upload_receipt;
const submit = form.querySelector('button[type=submit]');
const status = document.querySelector('#upload-status');
let busy = false;

form.addEventListener('formdata', event => event.formData.delete('image_file'));
form.addEventListener('submit', async event => {
  if (busy) { event.preventDefault(); return; }
  const file = fileInput.files[0];
  if (!file || receipt.value) return;
  event.preventDefault();
  if (form.elements.image_url.value.trim()) {
    status.textContent = 'Escolha um arquivo ou informe um link, preenchendo apenas uma opção.';
    fileInput.focus();
    return;
  }
  if (!form.elements.image_source_name.value.trim()) {
    status.textContent = 'Informe a procedência do arquivo.';
    form.elements.image_source_name.focus();
    return;
  }
  if (!file.size || file.size > ${maxImageBytes}) {
    status.textContent = 'Escolha uma imagem de até 10 MiB.';
    fileInput.focus();
    return;
  }
  busy = true;
  fileInput.disabled = true;
  submit.disabled = true;
  status.textContent = 'Enviando imagem…';
  try {
    const authorization = await fetch(form.action + '/upload', {
      method: 'POST',
      body: new URLSearchParams({ size: String(file.size) }),
      signal: AbortSignal.timeout(15000),
    });
    if (!authorization.ok) throw new Error('Upload authorization failed');
    const { url, contentType, receipt: proof } = await authorization.json();
    const upload = await fetch(url, {
      method: 'PUT', body: file, headers: { 'Content-Type': contentType },
      credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(120000),
    });
    if (!upload.ok) throw new Error('Upload failed');
    receipt.value = proof;
  } catch {
    status.textContent = 'O envio não terminou. Seus dados continuam no formulário. Tente novamente.';
  } finally {
    busy = false;
    fileInput.disabled = false;
    submit.disabled = false;
  }
  if (receipt.value) {
    status.textContent = 'Salvando cartaz…';
    form.requestSubmit();
    receipt.value = '';
  }
});
`;
