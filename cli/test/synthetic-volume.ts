import { registerHooks } from 'node:module';
import { join, relative, sep } from 'node:path';
import { lstat } from 'node:fs/promises';

export const syntheticUuid = '00000000-0000-0000-0000-000000000026';
export const syntheticMasters = 'Volumes/hd/masters';

export function syntheticPlatform(root: string, uuid = syntheticUuid) {
  const volumes = join(root, 'Volumes');
  const mount = join(volumes, 'hd');
  return {
    volumes,
    async entry(path: string) {
      const file = await lstat(path).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return undefined;
        throw error;
      });
      const fromMount = relative(mount, path);
      if (file && fromMount !== '..' && !fromMount.startsWith(`..${sep}`)) file.dev = -1;
      return file;
    },
    diskIdentity: (mountPoint: string) => ({ mountPoint, uuid }),
  };
}

export function installSyntheticVolume(root: string, uuid?: string) {
  const moduleUrl = new URL('../src/external-volume.ts', import.meta.url).href;
  registerHooks({
    load(url, context, nextLoad) {
      if (url !== moduleUrl) return nextLoad(url, context);
      return {
        format: 'module',
        shortCircuit: true,
        source: `
          import * as actual from ${JSON.stringify(moduleUrl + '?native')};
          import { syntheticPlatform } from ${JSON.stringify(import.meta.url)};
          export * from ${JSON.stringify(moduleUrl + '?native')};
          export const externalVolume = config => actual.externalVolume(config, syntheticPlatform(${JSON.stringify(root)}, ${JSON.stringify(uuid)}));
          export const externalMastersVolume = config => actual.externalMastersVolume(config, externalVolume);
        `,
      };
    },
  });
}
