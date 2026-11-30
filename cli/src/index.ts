#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { ReadableStream } from 'node:stream/web';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { definitiveOrigin } from '@cartazes/publication';
import type { ArchiveRow, Derivative, LaunchInventory, TestFlagPoster, PendingImage, PublicationStatus, Snapshot, WithdrawalCleanup } from '@cartazes/publication';
import { backup } from './backup.ts';
import { cleanupMasterInputs, fixity, masterFilename, readOptional, removeMasterCopies } from './masters.ts';
import { loadConfig } from './config.ts';
import { archiveDump, exportArchive, writeAtomic } from './export.ts';
import { pushExport } from './git-export.ts';
import { collect, downloadImage, encoder, ImageError, maxBytes, prepareImage, prepareLegacyDerivative, RetryableImageError, sha256 } from './image.ts';
import { diffLookup, uploadLookup } from './lookup.ts';

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === 'lookup') {
    if (args[1] === 'build') {
      const build = fileURLToPath(new URL('../../etl/src/build-lookup.ts', import.meta.url));
      const result = spawnSync(process.execPath, [build, ...args.slice(2)], { stdio: 'inherit' });
      if (result.error) throw result.error;
      process.exitCode = result.status ?? 1;
      return;
    }
    if (args[1] === 'diff') return diffLookup(args.slice(2));
    return uploadLookup(args.slice(1));
  }
  const launchCommand = args[0] === 'launch';
  const simulateLaunch = launchCommand && (args.length === 1 || (args.length === 2 && args[1] === '--dry-run'));
  const launch = launchCommand && args[1] === '--confirm' && args[3] === '--inventory' &&
    /^[a-f0-9]{64}$/.test(args[4] ?? '') && (args.length === 5 || (args.length === 6 && args[5] === '--allow-empty'));
  const testFlag = args[0] === 'test-flag';
  const filmCommand = args[0] === 'film' && args.length === 4 && ['title', 'slug', 'merge'].includes(args[1]) &&
    /^[0-9a-hjkmnp-tv-z]{7}$/.test(args[2]);
  const dryRun = args.includes('--dry-run');
  const restore = args.length === 2 && args[0] === 'derivatives' && args[1] === '--all';
  const maintenance = args.length === 1 && (args[0] === 'backup' || args[0] === 'fixity') ? args[0] : null;
  const positionals = args.filter(arg => arg !== '--dry-run');
  if (!launchCommand && !testFlag && !filmCommand && !restore && !maintenance && (positionals.length > 1 || args.length - positionals.length > 1 ||
      !['publish', 'status', 'cleanup-masters'].includes(positionals[0] ?? 'publish') || (positionals[0] === 'status' && dryRun))) {
    throw new Error('Uso: cartazes [publish [--dry-run] | status | cleanup-masters [--dry-run] | backup | fixity | derivatives --all | lookup build <diretório ANCINE> | lookup upload <origem> <arquivo.gz> | lookup diff <arquivo.gz>]');
  }

  if (launchCommand && !launch && !simulateLaunch) {
    throw new Error('Uso: cartazes launch [--dry-run] | cartazes launch --confirm https://dominio-definitivo --inventory <sha256> [--allow-empty]');
  }
  if (testFlag && !((args[1] === '--list' && (args.length === 2 || (args.length === 3 && dryRun))) ||
      (['--set', '--unset'].includes(args[1]) && /^[0-9A-HJKMNP-TV-Z]{26}$/.test(args[2] ?? '') &&
       (args.length === 3 || (args.length === 4 && ['--dry-run', '--apply'].includes(args[3])))))) {
    throw new Error('Uso: cartazes test-flag --list | cartazes test-flag --set|--unset <id-cartaz> [--apply]');
  }
  const config = await loadConfig();
  if (launch && (config.local || !config.siteUrl || definitiveOrigin(args[2]) !== new URL(config.siteUrl).origin)) {
    throw new Error('Confirme a origem HTTPS definitiva configurada em site_url. O lançamento local está desativado.');
  }
  const api = async (path: string, method = 'GET', body?: BodyInit, contentType = 'application/json', headers?: Record<string, string>) => {
    const response = await fetch(`${config.origin}/api/publication/${path}`, {
      method, body, redirect: 'error', signal: AbortSignal.timeout(60_000),
      headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': contentType, ...headers },
    });
    if (response.status === 404 && method === 'GET' &&
        (path.startsWith('objects/masters/') || /^images\/[^/]+\/input$/.test(path))) return response;
    if (response.status === 409 && method === 'DELETE') return response;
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
    await (await api(`objects/${path}`, 'PUT', new Uint8Array(bytes), 'application/octet-stream', { 'X-Object-SHA256': sha256(bytes) })).body?.cancel();
  };

  const remove = async (path: string, hash: string, etag?: string) => {
    const response = await api(path, 'DELETE', undefined, undefined, {
      'X-Verified-Master-SHA256': hash,
      ...(etag ? { 'If-Match': etag } : {}),
    });
    await response.body?.cancel();
    return response.ok;
  };

  if (filmCommand) {
    await post(`films/${args[2]}/${args[1]}`, args[3]);
    console.log('Alteração registrada. Rode cartazes publish para publicar.');
    return;
  }
  const displayPoster = ({ id, public_id, title, caption, is_test }: TestFlagPoster) =>
    `${id} · /id/${public_id}/ · ${JSON.stringify(title)}${caption ? ' · ' + JSON.stringify(caption) : ''} · ${is_test ? 'De teste' : 'Real'}`;
  const list = (label: string, items: string[]) => {
    console.log(`${label} (${items.length})`);
    for (const item of items) console.log('  ' + item);
  };
  if (testFlag) {
    const path = args[1] === '--list' ? 'test-flag' : `test-flag/${args[2]}`;
    const items = await json<TestFlagPoster[]>(path);
    list('Cartazes', items.map(displayPoster));
    if (args[1] !== '--list') {
      if (!items.length) throw new Error('Cartaz não encontrado.');
      const marked = args[1] === '--set';
      const apply = args[3] === '--apply';
      if (apply) await post(path, marked);
      console.log(`${apply ? 'Classificação gravada' : 'Simulação'} · ${marked ? 'De teste' : 'Real'}`);
    }
    return;
  }
  let checkedRouting = false;
  function checkSiteRouting() {
    if (config.local || checkedRouting) return;
    execFileSync('pnpm', ['--filter', '@cartazes/site', 'exec', 'node', '--input-type=module', '-e', `
      import { unstable_readConfig } from 'wrangler';
      if (unstable_readConfig({ config: process.argv[1] }).assets?.run_worker_first !== true) {
        throw new Error('Configure assets.run_worker_first: true para publicar o site.');
      }
    `, config.siteWranglerConfig!], { cwd: config.repo, stdio: 'inherit' });
    checkedRouting = true;
  }
  async function printLaunchInventory() {
    const plan = await json<LaunchInventory>('launch');
    list('Cartazes de teste', plan.posters.map(displayPoster));
    list('Derivados', plan.derivatives);
    list('Objetos privados no R2', [...plan.uploads, ...plan.masters.map(name => `masters/${name}`)]);
    list('Coleções de teste', plan.collections.map(row => `${row.id} · ${JSON.stringify(row.title)}`));
    list('Agentes exclusivos dos Cartazes de teste', plan.agents.map(row => `${row.id} · ${JSON.stringify(row.name)}`));
    list('Coleções reais que ficarão vazias e serão despublicadas', plan.emptyCollections.map(row => `${row.id} · ${JSON.stringify(row.title)}`));
    list('Agentes cujo slug do Pré-lançamento será liberado', plan.resetAgents.map(row => `${row.id} · ${JSON.stringify(row.name)}`));
    list('Coleções cujo aviso do Pré-lançamento será removido', plan.resetCollections.map(row => `${row.id} · ${JSON.stringify(row.title)}`));
    const hash = sha256(JSON.stringify(plan));
    console.log(`Cartazes reais elegíveis para Publicação: ${plan.realPublished}
Inventário SHA-256: ${hash}`);
    return { plan, hash };
  }
  if (simulateLaunch) {
    await printLaunchInventory();
    return;
  }
  if (restore) {
    const { archive } = await json<Snapshot>('snapshot');
    let restored = 0;
    const failures: string[] = [];
    for (const reproduction of archive.reproductions) {
      // One missing or divergent Matriz must not block the recovery of the others.
      try {
        restored += await restoreDerivatives(reproduction);
      } catch (error) {
        failures.push(`${reproduction.id}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    console.log(`${restored} Derivados restaurados.`);
    if (failures.length) {
      console.error(`${failures.length} ${failures.length === 1 ? 'Reprodução não restaurada' : 'Reproduções não restauradas'}:`);
      for (const failure of failures) console.error(`- ${failure}`);
      process.exitCode = 1;
    }
    return;
  }

  if (positionals[0] === 'cleanup-masters' && dryRun) {
    await cleanupMasterInputs(config, api, remove, true);
    return;
  }
  const dataDir = join(config.repo, 'data');
  if (maintenance === 'fixity') {
    if (await fixity(config, await json<string[]>('masters'), api)) process.exitCode = 1;
    return;
  }
  if (maintenance === 'backup' || positionals[0] === 'cleanup-masters') {
    await mkdir(dataDir, { recursive: true });
    const lock = new DatabaseSync(join(dataDir, 'archive.sqlite.lock'), { timeout: 0 });
    try {
      lock.exec('BEGIN IMMEDIATE');
      if (positionals[0] === 'cleanup-masters') {
        await cleanupMasterInputs(config, api, remove);
      } else {
        const { archive } = await json<Snapshot>('snapshot');
        await backup(config, archive, api);
      }
    } finally {
      lock.close();
    }
    return;
  }
  const journal = join(dataDir, 'archive.sqlite.deployed');
  const statusPath = launch ? 'status?launch' : 'status';
  const status = await json<PublicationStatus>(statusPath);
  const recovery = await readOptional(journal, 1024);
  if (positionals[0] === 'status' || dryRun) {
    console.log(`Última publicação: ${status.lastPublishedAt ?? 'nenhuma'} · ${status.awaiting} aguardando`);
    for (const item of status.pending) console.log(`Imagem a processar: ${item.title}`);
    for (const item of status.readyItems) console.log(`Alteração pronta: ${item.title ?? item.id}`);
    if (status.masterInputsPending) console.log('Há entradas de Matrizes aguardando a limpeza do R2.');
    if (status.masterErasuresPending) console.log('Há exclusões de Matrizes aguardando a limpeza do armazenamento.');
    if (recovery) console.log('Há uma publicação interrompida para retomar.');
    for (const item of status.errors) console.log(`Erro na imagem: ${item.title} · ${item.image_error}`);
    if (dryRun && (status.pending.length || status.readyChanges || recovery)) {
      console.log(`Simulação: ${status.readyChanges} ${status.readyChanges === 1 ? 'alteração pronta' : 'alterações prontas'}. Se o acervo mudar, exportaria o SQLite e o dump, geraria o site${config.local ? ' para validação local' : ', faria deploy, commit e push do export'}.`);
    }
    return;
  }
  if (status.launchPending && !launch) throw new Error('Retome o lançamento com a confirmação do domínio.');
  if (!launch && !status.pending.length && !status.readyChanges && !recovery && !status.masterErasuresPending && !status.masterInputsPending) {
    console.log('Nenhuma alteração aguardando publicação.');
    return;
  }

  await mkdir(dataDir, { recursive: true });
  const lock = new DatabaseSync(join(dataDir, 'archive.sqlite.lock'), { timeout: 0 });
  try {
    lock.exec('BEGIN IMMEDIATE');
    if (launch) {
      if (recovery && !status.launchPending) throw new Error('Conclua a Publicação interrompida antes de lançar.');
      const { plan, hash } = await printLaunchInventory();
      if (hash !== args[4]) throw new Error('O inventário mudou. Confira novamente a simulação.');
      const allowEmpty = args[5] === '--allow-empty';
      if (!plan.cleaned && !plan.realPublished && !allowEmpty) {
        throw new Error('Nenhum Cartaz real elegível. Revise as marcações ou confirme um lançamento vazio com --allow-empty.');
      }
      checkSiteRouting();
      await post('launch', { origin: args[2], inventory: hash, allowEmpty });
    }
    const current = await json<PublicationStatus>(statusPath);
    if (current.launchPending && !launch) throw new Error('Retome o lançamento com a confirmação do domínio.');
    let ready = 0;
    let rejected = 0;
    let deferred = 0;
    for (const item of launch ? [] : current.pending) {
      const result = await processImage(item);
      if (result === 'ready') ready++;
      else if (result === 'error') rejected++;
      else deferred++;
    }

    const recorded = (await readOptional(journal, 1024))?.toString().trim();
    const journalEntry = /^(intent|confirmed) ([a-f0-9]{64})(?: (\d{4}-\d{2}-\d{2}))?$/.exec(recorded ?? '');
    const snapshotPath = journalEntry?.[3] ? `snapshot?withdrawalDate=${journalEntry[3]}` : 'snapshot';
    let snapshot = await json<Snapshot>(snapshotPath);
    if (!recorded && !current.launchPending && !snapshot.ready.length) {
      if (!launch && current.masterErasuresPending) await eraseMasters();
      if (!launch && (current.masterInputsPending || ready)) await cleanupMasterInputs(config, api, remove);
      console.log(`Nenhum Filme publicado · ${rejected} imagens com erro · ${deferred} para tentar novamente.`);
      return;
    }
    let dump = archiveDump(snapshot.archive);
    let digest = sha256(dump);
    if (journalEntry?.[3] && digest !== journalEntry[2]) {
      // A different snapshot needs a new deployment and its own publication date.
      snapshot = await json<Snapshot>('snapshot');
      dump = archiveDump(snapshot.archive);
      digest = sha256(dump);
    }
    const { archive, ready: revisions, withdrawalIds, withdrawalDate, collectionPublications } = snapshot;
    const confirmedDigest = journalEntry?.[1] === 'confirmed' ? journalEntry[2]
      : recorded && /^[a-f0-9]{64}$/.test(recorded) ? recorded : null;
    if (!archive.launch && !recorded && !current.publishedDigest && !archive.posters.length && !archive.collections?.length &&
        !archive.withdrawal_notices?.length && !withdrawalIds?.length) {
      await post('complete', { digest, ready: revisions, deployed: false });
      if (!launch && (current.masterInputsPending || ready)) await cleanupMasterInputs(config, api, remove);
      return;
    }

    if (archive.launch && (!config.siteUrl || new URL(config.siteUrl).origin !== archive.launch.origin)) {
      throw new Error('Use o domínio registrado no lançamento para publicar.');
    }
    const deploy = recorded ? confirmedDigest !== digest : digest !== current.publishedDigest;
    let publishedPaths: string[] | undefined;
    if (deploy || recorded) {
      await exportArchive(config.repo, archive, dump);
      const run = (command: string, parameters: string[]) => execFileSync(command, parameters, {
        cwd: config.repo, stdio: 'inherit', env: {
          ...process.env, ASTRO_TELEMETRY_DISABLED: '1', CARTAZES_SITE_URL: config.siteUrl ?? '',
          CARTAZES_ARCHIVE_SQLITE: join(dataDir, 'archive.sqlite'),
          // Rehearsal redirects never enter a hosted Pré-lançamento build.
          CARTAZES_REHEARSE_REDIRECTS: config.local ? process.env.CARTAZES_REHEARSE_REDIRECTS : undefined,
        },
      });
      if (deploy || archive.launch) run('pnpm', ['--filter', '@cartazes/site', 'build']);
      if (archive.launch) {
        publishedPaths = JSON.parse(await readFile(join(config.repo, 'site/.astro/published-paths.json'), 'utf8')) as string[];
        archive.published_paths = publishedPaths;
        const withPaths = archiveDump(archive);
        if (withPaths !== dump) {
          dump = withPaths;
          digest = sha256(dump);
          await exportArchive(config.repo, archive, dump);
        }
      }
      if (deploy) {
        if (!config.local) {
          // A lost deploy response is ambiguous. Replay the desired snapshot until Wrangler confirms it.
          checkSiteRouting();
          const entry = withdrawalDate ? `${digest} ${withdrawalDate}` : digest;
          await writeAtomic(journal, `intent ${entry}`);
          if (publishedPaths) await post('published-paths', publishedPaths);
          run('pnpm', ['--filter', '@cartazes/site', 'exec', 'wrangler', 'deploy', '--config', config.siteWranglerConfig!]);
          await writeAtomic(journal, `confirmed ${entry}`);
        }
      }
    }
    if (withdrawalIds?.length) await post('withdrawals', { withdrawalIds });
    if ((deploy || recorded) && !config.local) pushExport(config.repo, config.gitRemote, config.gitBranch);
    await post('complete', { digest, ready: revisions, deployed: deploy || Boolean(recorded), withdrawalIds, withdrawalDate, collectionPublications, publishedPaths });
    await rm(journal, { force: true });
    console.log(`Publicação concluída · ${ready} ${ready === 1 ? 'imagem pronta' : 'imagens prontas'} · ${rejected} com erro · ${deferred} para tentar novamente.`);
    if (!launch && (withdrawalIds?.length || current.masterErasuresPending)) await eraseMasters();
    if (!launch && (current.masterInputsPending || ready)) await cleanupMasterInputs(config, api, remove);
  } finally {
    lock.close();
  }

  async function eraseMasters() {
    const items = await json<{ id: string; title: string }[]>('master-erasures');
    for (const { id, title } of items) {
      try {
        const path = `master-erasures/${id}`;
        await removeMasterCopies(config, await json<WithdrawalCleanup>(path));
        await post(path, {});
        console.log(`Exclusão da Matriz concluída · ${title}`);
      } catch (error) {
        console.warn(`Exclusão da Matriz pendente · ${title} · ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  async function restoreDerivatives(reproduction: ArchiveRow) {
    const filename = masterFilename(reproduction.master);
    const bytes = await readOptional(join(config.masters, filename), maxBytes);
    if (!bytes || sha256(bytes) !== filename.slice(0, 64)) throw new Error(`Matriz ausente ou alterada: ${filename}.`);
    const derivatives = JSON.parse(String(reproduction.derivatives)) as Derivative[];
    const legacy = derivatives.length === 1 && /^p\/[a-f0-9]{12}\/\d+\.jpg$/.test(derivatives[0].path);
    if (legacy) {
      await put(derivatives[0].path, await prepareLegacyDerivative(bytes, derivatives[0]));
      return 1;
    }
    const recorded = derivatives.find(({ recipe }) => recipe &&
      (recipe.sharp !== encoder.sharp || recipe.libvips !== encoder.libvips))?.recipe;
    if (recorded) {
      throw new Error(`Derivados gerados com sharp ${recorded.sharp} e libvips ${recorded.libvips}; instalados sharp ${encoder.sharp} e libvips ${encoder.libvips}. Use a versão original ou recupere os objetos do backup.`);
    }
    const { derivatives: variants } = await prepareImage(bytes, derivatives);
    const byPath = new Map(variants.map(({ derivative, data }) => [derivative.path, data]));
    if (derivatives.some(derivative => !byPath.has(derivative.path))) {
      throw new Error(`Os parâmetros ou a versão do codificador diferem dos usados em ${filename}.`);
    }
    for (const derivative of derivatives) await put(derivative.path, byPath.get(derivative.path)!);
    return derivatives.length;
  }

  async function processImage(item: PendingImage) {
    if (!/^[0-9A-HJKMNP-TV-Z]{26}$/.test(item.id)) throw new Error('Identificador de reprodução inválido.');
    const incoming = join(config.masters, '.incoming');
    await mkdir(incoming, { recursive: true, mode: 0o700 });
    const staged = join(incoming, `${item.id}-${sha256(item.input_url ?? 'upload')}`);
    let bytes = await readOptional(staged, maxBytes);
    let prepared;
    try {
      if (item.restricted) throw new ImageError('A origem registrada requer revisão antes da publicação. Use uma Reprodução de fonte autorizada.');
      if (!bytes) {
        if (item.input_url) {
          bytes = await downloadImage(item.input_url);
        } else {
          const response = await api(`images/${item.id}/input`);
          if (response.status === 404 || !response.body) {
            await response.body?.cancel();
            throw new ImageError('O arquivo enviado não está disponível.');
          }
          bytes = await collect(response.body as unknown as ReadableStream<Uint8Array>, response.headers.get('Content-Length'));
        }
      }
      await writeAtomic(staged, bytes);
      prepared = await prepareImage(bytes);
    } catch (error) {
      if (error instanceof RetryableImageError) {
        console.log(`Imagem ainda pendente: ${item.title} · ${error.message}`);
        return 'retry';
      }
      if (!(error instanceof ImageError)) throw error;
      const message = item.input_url && error.message.startsWith('O arquivo não é uma imagem')
        ? 'O link não retornou uma imagem válida. Baixe a imagem de uma fonte autorizada e anexe o arquivo no editor.'
        : error.message;
      await post(`images/${item.id}`, { image_status: 'error', image_error: message });
      await rm(staged, { force: true });
      console.log(`Erro na imagem: ${item.title} · ${message}`);
      return 'error';
    }

    const { master, derivatives, color } = prepared;
    const filename = `${master.sha256}.${master.format}`;
    if (item.input_url) await put(`masters/${filename}`, bytes);
    const masterPath = join(config.masters, filename);
    let stored = await readOptional(masterPath, maxBytes);
    if (!stored) {
      await writeAtomic(masterPath, bytes, { replace: false, flush: true });
      stored = await readOptional(masterPath, maxBytes);
    }
    if (!stored || sha256(stored) !== master.sha256) throw new Error(`SHA-256 divergente na Matriz local ${filename}.`);
    for (const { derivative, data } of derivatives) await put(derivative.path, data);
    await post(`images/${item.id}`, { image_status: 'ready', master, derivatives: derivatives.map(item => item.derivative), color });
    await rm(staged, { force: true });
    return 'ready';
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : 'Falha na publicação.');
  process.exitCode = 1;
});
