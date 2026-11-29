import type { Env } from '../src/env.ts';

// The Node platform proxy strips the length when tunneling a ReadableStream to
// Workerd. HTTP requests served by the deployed Worker retain their length.
export function withLocalR2<T extends Env>(env: T): T {
  const wrap = (bucket: Env['MASTERS']) => new Proxy(bucket, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver);
      if (property !== 'put') return typeof value === 'function' ? value.bind(target) : value;
      return async (key: string, body: Parameters<Env['MASTERS']['put']>[1], options?: Parameters<Env['MASTERS']['put']>[2]) => {
        const data = body && typeof body === 'object' && 'getReader' in body
          ? await new Response(body as unknown as ReadableStream).arrayBuffer() : body;
        return target.put(key, data as ArrayBuffer, options);
      };
    },
  });
  return {
    ...env, MASTERS: wrap(env.MASTERS),
    DERIVATIVES: env.DERIVATIVES && wrap(env.DERIVATIVES),
    LOOKUP: env.LOOKUP && wrap(env.LOOKUP),
  };
}
