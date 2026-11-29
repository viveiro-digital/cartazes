import { execFileSync } from 'node:child_process';
import { lstat, mkdir, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import type { loadConfig } from './config.ts';
import { syncPath } from './export.ts';

export async function entry(path: string) {
  return lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
}

function diskIdentity(root: string): { mountPoint: string; uuid: string; internal?: boolean; externalMedia?: boolean } {
  try {
    const info = execFileSync('/usr/sbin/diskutil', ['info', '-plist', root], { stdio: ['ignore', 'pipe', 'ignore'] });
    const property = (key: string) => execFileSync('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', '-'],
      { input: info, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] }).trim();
    const optionalBoolean = (key: string) => {
      try {
        return property(key) === 'true';
      } catch {
        return undefined;
      }
    };
    return {
      mountPoint: property('MountPoint'), uuid: property('VolumeUUID'),
      internal: optionalBoolean('Internal'), externalMedia: optionalBoolean('RemovableMediaOrExternalDevice'),
    };
  } catch {
    throw new Error(`Não foi possível identificar o volume com diskutil: ${root}.`);
  }
}

type VolumeConfig = Pick<Awaited<ReturnType<typeof loadConfig>>, 'externalMasters' | 'externalVolumeUuid' | 'repo' | 'masters'>;

export async function externalVolume(config: VolumeConfig, platform = { volumes: '/Volumes', entry, diskIdentity }) {
  const { volumes } = platform;
  if (!config.externalMasters) return;
  const [name, ...subdirectories] = relative(volumes, config.externalMasters).split(sep);
  if (!name || name === '..' || !subdirectories.length) {
    throw new Error('Informe external_masters em uma pasta do HD externo sob /Volumes.');
  }
  const root = join(volumes, name);
  const mounted = await platform.entry(root);
  if (!mounted) return;
  if (!mounted.isDirectory() || mounted.dev === (await stat('/')).dev ||
      mounted.dev === (await stat(volumes)).dev ||
      mounted.dev === (await stat(config.repo)).dev ||
      mounted.dev === (await entry(config.masters))?.dev) {
    throw new Error(`Destino não é um HD externo separado: ${root}.`);
  }
  if (!config.externalVolumeUuid || !/^[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}$/.test(config.externalVolumeUuid)) {
    throw new Error(`Configure external_volume_uuid com o Volume UUID de diskutil info ${root}.`);
  }
  const { mountPoint, uuid, internal, externalMedia } = platform.diskIdentity(root);
  if (internal && !externalMedia) throw new Error(`O diskutil identificou um disco interno: ${root}.`);
  if (mountPoint !== root) throw new Error(`Destino não é um ponto de montagem: ${root}.`);
  if (uuid.toUpperCase() !== config.externalVolumeUuid) {
    throw new Error(`HD diferente do configurado: ${root}. Confira external_volume_uuid.`);
  }
  return { root, mounted, entry: platform.entry };
}

export async function checkDirectory(volume: NonNullable<Awaited<ReturnType<typeof externalVolume>>>, directory: string, create = false) {
  const { root, mounted } = volume;
  const path = relative(root, directory);
  if (path === '..' || path.startsWith(`..${sep}`)) throw new Error(`Destino fora do HD: ${directory}.`);
  const current = await volume.entry(root);
  if (current?.dev !== mounted.dev || current.ino !== mounted.ino) throw new Error('O HD ficou indisponível durante a operação.');
  let parent = root;
  for (const part of path ? path.split(sep) : []) {
    const child = join(parent, part);
    let found = await volume.entry(child);
    if (!found && create) {
      await mkdir(child, { mode: 0o700 });
      await syncPath(parent);
      found = await volume.entry(child);
    }
    if (!found) return false;
    if (!found.isDirectory() || found.dev !== mounted.dev) throw new Error(`Pasta inválida no HD: ${child}.`);
    parent = child;
  }
  return true;
}

export async function externalMastersVolume(config: VolumeConfig, probe = externalVolume) {
  const volume = await probe(config);
  if (!volume || !config.externalMasters || !await checkDirectory(volume, config.externalMasters)) return;
  return volume;
}
