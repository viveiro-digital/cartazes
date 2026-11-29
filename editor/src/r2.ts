import type { R2Bucket, R2Object, ReadableStream as WorkerStream } from '@cloudflare/workers-types';
import { toHex } from './auth.ts';

export function storedChecksum(object: R2Object | null | undefined) {
  const checksum = object?.checksums.sha256;
  return checksum && toHex(new Uint8Array(checksum));
}

export function checksumError(error: unknown) {
  return error instanceof Error && /checksum|digest|sha.?256/i.test(error.message);
}

export async function storeVerified(
  bucket: R2Bucket, key: string, stream: ReadableStream, size: number, sha256: string,
  metadata: { httpMetadata?: R2Object['httpMetadata']; customMetadata?: Record<string, string> } = {},
) {
  const existing = await bucket.head(key);
  const digest = storedChecksum(existing);
  if (digest) {
    void stream.cancel().catch(() => {});
    return digest === sha256 && existing?.size === size;
  }
  // An older object can gain a native checksum when the trusted writer resends its bytes.
  if (existing && (existing.size !== size || (existing.customMetadata?.sha256 && existing.customMetadata.sha256 !== sha256))) {
    void stream.cancel().catch(() => {});
    return false;
  }
  const written = await bucket.put(key, stream as unknown as WorkerStream, {
    ...metadata, onlyIf: existing ? { etagMatches: existing.etag } : { etagDoesNotMatch: '*' }, sha256,
  });
  if (written) return true;
  const winner = await bucket.head(key);
  return winner?.size === size && storedChecksum(winner) === sha256;
}

export async function verifyStored(bucket: R2Bucket, object: R2Object, hash: string) {
  const digest = storedChecksum(object);
  if (digest) return digest === hash;
  // R2 validates legacy bytes against the expected hash when updating their metadata.
  const current = await bucket.get(object.key, { onlyIf: { etagMatches: object.etag } });
  if (!current || !('body' in current)) return false;
  try {
    return Boolean(await bucket.put(object.key, current.body, {
      onlyIf: { etagMatches: object.etag }, sha256: hash,
      customMetadata: current.customMetadata, httpMetadata: current.httpMetadata,
    }));
  } catch (error) {
    if (checksumError(error)) return false;
    throw error;
  }
}
