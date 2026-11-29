#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { ReadableStream } from 'node:stream/web';
import { DatabaseSync } from 'node:sqlite';
import type { Derivative, PendingImage, PublicationStatus, Snapshot } from '@cartazes/publication';
import { loadConfig } from './config.ts';
import { archiveDump, exportArchive, writeAtomic } from './export.ts';
import { collect, downloadImage, ImageError, maxBytes, prepareImage, prepareLegacyDerivative, sha256 } from './image.ts';

async function readOptional(path: string, limit?: number) {
  try {
    if (limit !== undefined && (await stat(path)).size > limit) {
      throw new Error('Arquivo local maior que o limite esperado.');
    }
    return await readFile(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return null;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const restore = args.length === 2 && args[0] === 'derivatives' && args[1] === '--all';
  const positionals = args.filter(arg => arg !== '--dry-run');
  if (!restore && (positionals.length > 1 || args.length - positionals.length > 1 ||
      !['publish', 'status'].includes(positionals[0] ?? 'publish') || (positionals[0] === 'status' && dryRun))) {
    throw new Error('Uso: cartazes [publish [--dry-run] | status | derivatives --all]');
  }

  const config = await loadConfig();
  const api = async (path: string, method = 'GET', body?: BodyInit, contentType = 'application/json') => {
    const response = await fetch(`${config.origin}/api/publication/${path}`, {
      method, body, redirect: 'error', signal: AbortSignal.timeout(60_000),
      headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': contentType },
    });
    if (response.status === 404 && method === 'GET' && /^images\/[^/]+\/input$/.test(path)) {
      await response.body?.cancel();
      throw new ImageError('O arquivo enviado não está disponível.');
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Editor recusou a operação (${method} ${path}, HTTP ${response.status}).`);
    }
    return response;
  };
  const json = async <T,>(path: string): Promise<T> => (await api(path)).json() as Promise<T>;
  const post = async (path: string, payload: unknown) => {
    await (await api(path, 'POST', JSON.stringify(payload))).body?.cancel();
  };
  const put = async (path: string, bytes: Buffer) => {
    await (await api(`objects/${path}`, 'PUT', new Uint8Array(bytes), 'application/octet-stream')).body?.cancel();
  };

  if (restore) {
    const { archive } = await json<Snapshot>('snapshot');
    let restored = 0;
    for (const reproduction of archive.reproductions) {
      const master = JSON.parse(String(reproduction.master)) as { sha256: string; format: string };
      if (!/^[a-f0-9]{64}$/.test(master.sha256) || !/^(jpg|png|tif|webp)$/.test(master.format)) {
        throw new Error('Matriz inválida no Acervo.');
      }
      const filename = `${master.sha256}.${master.format}`;
      const bytes = await readOptional(join(config.masters, filename), maxBytes);
      if (!bytes || sha256(bytes) !== master.sha256) throw new Error(`Matriz ausente ou alterada: ${filename}.`);
      const derivatives = JSON.parse(String(reproduction.derivatives)) as Derivative[];
      const legacy = derivatives.length === 1 && /^p\/[a-f0-9]{12}\/\d+\.jpg$/.test(derivatives[0].path);
      if (legacy) {
        await put(derivatives[0].path, await prepareLegacyDerivative(bytes));
      } else {
        const { derivatives: variants } = await prepareImage(bytes);
        const byPath = new Map(variants.map(({ derivative, data }) => [derivative.path, data]));
        if (derivatives.some(derivative => !byPath.has(derivative.path))) {
          throw new Error(`Os parâmetros ou a versão do codificador diferem dos usados em ${filename}.`);
        }
        for (const derivative of derivatives) await put(derivative.path, byPath.get(derivative.path)!);
      }
      restored += derivatives.length;
    }
    console.log(`${restored} Derivados restaurados.`);
    return;
  }

  const status = await json<PublicationStatus>('status');
  if (positionals[0] === 'status' || dryRun) {
    console.log(`Última publicação: ${status.lastPublishedAt ?? 'nenhuma'} · ${status.awaiting} aguardando`);
    for (const item of status.pending) console.log(`Imagem a processar: ${item.title}`);
    for (const item of status.errors) console.log(`Erro na imagem: ${item.title} · ${item.image_error}`);
    if (dryRun && (status.pending.length || status.readyChanges)) {
      console.log(`Simulação: ${status.readyChanges} alterações prontas. Se o acervo mudar, exportaria o SQLite e o dump, geraria o site${config.local ? ' para validação local' : ', faria deploy e commit do export'}.`);
    }
    return;
  }
  if (!status.pending.length && !status.readyChanges) {
    console.log('Nenhuma alteração aguardando publicação.');
    return;
  }

  const dataDir = join(config.repo, 'data');
  await mkdir(dataDir, { recursive: true });
  const lock = new DatabaseSync(join(dataDir, 'archive.sqlite.lock'), { timeout: 0 });
  try {
    lock.exec('BEGIN IMMEDIATE');
    const current = await json<PublicationStatus>('status');
    let ready = 0;
    let rejected = 0;
    for (const item of current.pending) {
      if (await processImage(item)) ready++;
      else rejected++;
    }

    const { archive, ready: revisions } = await json<Snapshot>('snapshot');
    if (!revisions.length) {
      console.log(rejected ? `Nenhum Filme publicado · ${rejected} imagens com erro.` : 'Nenhuma alteração aguardando publicação.');
      return;
    }
    const dump = archiveDump(archive);
    const digest = sha256(dump);
    const journal = join(dataDir, 'archive.sqlite.deployed');
    if (!current.publishedDigest && !archive.posters.length) {
      await post('complete', { digest, ready: revisions, deployed: false });
      return;
    }
    if (digest !== current.publishedDigest) {
      await exportArchive(config.repo, archive, dump);
      const alreadyDeployed = (await readOptional(journal))?.toString() === digest;
      const run = (command: string, parameters: string[]) => execFileSync(command, parameters, {
        cwd: config.repo, stdio: 'inherit', env: {
          ...process.env, ASTRO_TELEMETRY_DISABLED: '1', CARTAZES_SITE_URL: config.siteUrl ?? '',
        },
      });
      if (!alreadyDeployed) {
        run('pnpm', ['--filter', '@cartazes/site', 'build']);
        if (!config.local) {
          run('pnpm', ['--filter', '@cartazes/site', 'exec', 'wrangler', 'deploy', '--config', config.siteWranglerConfig!]);
          await writeAtomic(journal, digest);
        }
      }
      if (!config.local) {
        const files = ['data/archive.sql', 'data/archive.csv'];
        run('git', ['add', '--', ...files]);
        const changed = execFileSync('git', ['diff', '--cached', '--name-only', '--', ...files],
          { cwd: config.repo, encoding: 'utf8' });
        if (changed.trim()) run('git', ['commit', '-m', 'Atualizar export do Acervo', '--', ...files]);
      }
    }
    await post('complete', { digest, ready: revisions, deployed: digest !== current.publishedDigest });
    await rm(journal, { force: true });
    console.log(`Publicação concluída · ${ready} imagens prontas · ${rejected} com erro.`);
  } finally {
    lock.close();
  }

  async function processImage(item: PendingImage) {
    if (!/^[0-9A-HJKMNP-TV-Z]{26}$/.test(item.id)) throw new Error('Identificador de reprodução inválido.');
    const incoming = join(config.masters, '.incoming');
    await mkdir(incoming, { recursive: true, mode: 0o700 });
    const staged = join(incoming, `${item.id}-${sha256(item.input_url ?? 'upload')}`);
    let bytes = await readOptional(staged, maxBytes);
    let prepared;
    try {
      if (!bytes) {
        if (item.input_url) {
          bytes = await downloadImage(item.input_url);
        } else {
          const response = await api(`images/${item.id}/input`);
          if (!response.body) throw new ImageError('O arquivo enviado está vazio.');
          bytes = await collect(response.body as unknown as ReadableStream<Uint8Array>, response.headers.get('Content-Length'));
        }
      }
      prepared = await prepareImage(bytes);
    } catch (error) {
      if (!(error instanceof ImageError)) throw error;
      await post(`images/${item.id}`, { image_status: 'error', image_error: error.message });
      await rm(staged, { force: true });
      console.log(`Erro na imagem: ${item.title} · ${error.message}`);
      return false;
    }

    await writeAtomic(staged, bytes);
    const { master, derivatives, color } = prepared;
    const filename = `${master.sha256}.${master.format}`;
    const masterPath = join(config.masters, filename);
    const existing = await readOptional(masterPath, maxBytes);
    if (existing && sha256(existing) !== master.sha256) throw new Error(`SHA-256 divergente na matriz local ${filename}.`);
    if (!existing) await writeAtomic(masterPath, bytes);
    await put(`masters/${filename}`, bytes);
    for (const { derivative, data } of derivatives) await put(derivative.path, data);
    await post(`images/${item.id}`, { image_status: 'ready', master, derivatives: derivatives.map(item => item.derivative), color });
    await rm(staged, { force: true });
    return true;
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : 'Falha na publicação.');
  process.exitCode = 1;
});
