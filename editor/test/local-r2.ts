import { createRequire } from 'node:module';
import type { Env } from '../src/env.ts';

const require = createRequire(import.meta.url);
const workerRequire = createRequire(require.resolve('wrangler'));
const { Miniflare, convertV4MiniflareOptions } = workerRequire('miniflare') as {
  convertV4MiniflareOptions(options: unknown): unknown;
  Miniflare: new (options: unknown) => {
    getBindings(): Promise<Env>;
    dispatchFetch(input: string, init: RequestInit & { duplex: 'half' }): Promise<Response>;
    dispose(): Promise<void>;
  };
};

const lengths = new WeakMap<object, number>();
// Node runs the handlers in these tests; Workerd supplies its native stream in production.
Object.defineProperty(globalThis, 'FixedLengthStream', {
  value: class extends TransformStream<Uint8Array, Uint8Array> {
    constructor(size: number) {
      let sent = 0;
      super({
        transform(chunk, controller) {
          sent += chunk.byteLength;
          if (sent > size) throw new Error('Stream exceeded its declared length');
          controller.enqueue(chunk);
        },
        flush() {
          if (sent !== size) throw new Error('Stream did not reach its declared length');
        },
      });
      lengths.set(this.readable, size);
    }
  },
});

export async function localEditor() {
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: true, compatibilityDate: '2026-11-19',
    d1Databases: { DB: 'editor' },
    r2Buckets: { MASTERS: 'masters', DERIVATIVES: 'derivatives', LOOKUP: 'lookup' },
    script: `
      export default {
        async fetch(request, env) {
          const [binding, ...segments] = new URL(request.url).pathname.slice(1).split('/');
          const key = decodeURIComponent(segments.join('/'));
          const opts = JSON.parse(request.headers.get('x-r2-options'));
          const pipe = new FixedLengthStream(Number(request.headers.get('content-length')));
          const piping = request.body.pipeTo(pipe.writable);
          try {
            const object = await env[binding].put(key, pipe.readable, opts);
            if (!object) return new Response(null, { status: 412 });
            await piping;
            return Response.json({ written: true });
          } catch (error) {
            return new Response(error.message, { status: 400 });
          } finally {
            await piping.catch(() => {});
          }
        }
      };
    `,
  }));
  const env = await mf.getBindings();
  function wrap(bucket: Env['MASTERS'], binding: string) {
    return new Proxy(bucket, {
      get(target, property, receiver) {
        const value = Reflect.get(target, property, receiver);
        if (property === 'get') {
          return async (key: string, options?: Parameters<Env['MASTERS']['get']>[1]) => {
            const object = await target.get(key, options);
            // Reflect the actual metadata instead of relying on Proxy's 'in' trap.
            const body = object && 'body' in object ? object.body : null;
            if (body) lengths.set(body, object!.size);
            return body ? new Proxy(object!, {
              get(entry, field) {
                if (field === 'body') return body;
                if (field === 'arrayBuffer') return () => new Response(body as unknown as ReadableStream).arrayBuffer();
                if (field === 'text') return () => new Response(body as unknown as ReadableStream).text();
                return Reflect.get(entry, field, entry);
              },
            }) : object;
          };
        }
        if (property !== 'put') return typeof value === 'function' ? value.bind(target) : value;
        return async (key: string, body: Parameters<Env['MASTERS']['put']>[1], options?: Parameters<Env['MASTERS']['put']>[2]) => {
          if (!body || typeof body !== 'object' || !('getReader' in body)) return target.put(key, body, options);
          const size = lengths.get(body);
          if (size === undefined) throw new TypeError('R2 requires a stream of known length');
          const result = await mf.dispatchFetch(`http://local/${binding}/${encodeURIComponent(key)}`, {
            method: 'PUT', body: body as unknown as ReadableStream, duplex: 'half',
            headers: { 'content-length': String(size), 'x-r2-options': JSON.stringify(options ?? {}) },
          });
          if (result.status === 412) return null;
          if (!result.ok) throw new Error(await result.text());
          await result.body?.cancel();
          return target.head(key);
        };
      },
    });
  }
  return {
    env: { ...env, MASTERS: wrap(env.MASTERS, 'MASTERS'), DERIVATIVES: wrap(env.DERIVATIVES!, 'DERIVATIVES'), LOOKUP: wrap(env.LOOKUP!, 'LOOKUP') },
    dispose: () => mf.dispose(),
  };
}
