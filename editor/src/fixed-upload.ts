import type { FixedLengthStream as WorkerFixedLengthStream } from '@cloudflare/workers-types';

declare const FixedLengthStream: typeof WorkerFixedLengthStream;

// Keep backpressure while replaying the inspected prefix to the fixed-length writer.
export function fixedUpload(size: number, source: ReadableStream<Uint8Array>, prefix?: Uint8Array) {
  const stream = new FixedLengthStream(size);
  const readable = stream.readable as unknown as ReadableStream<Uint8Array>;
  const writable = stream.writable as unknown as WritableStream<Uint8Array>;
  const completion = (async () => {
    if (prefix?.length) {
      const writer = writable.getWriter();
      try { await writer.write(prefix); } finally { writer.releaseLock(); }
    }
    await source.pipeTo(writable);
  })();
  void completion.catch(() => source.cancel().catch(() => {}));
  return readable;
}
