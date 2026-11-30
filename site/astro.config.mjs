import { defineConfig } from 'astro/config';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { addressHistory, launchState, permanentLinks, permanentPath, publishedPaths } from './src/lib/archive.ts';

import { isGalleryPagination } from './src/lib/gallery.ts';

const site = process.env.CARTAZES_SITE_URL || undefined;

export default defineConfig({
  site,
  trailingSlash: 'always',
  build: { inlineStylesheets: 'never' },
  integrations: [{
    name: 'cartazes-publication-worker',
    hooks: {
      'astro:build:done': async ({ dir: output }) => {
        const launch = launchState();
        if (launch && (!site || new URL(site).origin !== launch.origin)) {
          throw new Error('A origem do site difere do domínio confirmado no lançamento.');
        }
        const pages = new Set((await readdir(output, { recursive: true }))
          .filter(file => file === 'index.html' || file.endsWith('/index.html'))
          .map(file => '/' + file.slice(0, -'index.html'.length)));
        const permanent = permanentLinks();
        const { links, redirects } = launch || process.env.CARTAZES_REHEARSE_REDIRECTS === '1'
          ? addressHistory(permanent) : { links: permanent, redirects: {} };
        const paths = new Set([...pages, ...Object.keys(redirects), ...Object.keys(links).map(permanentPath)]
          .filter(path => !isGalleryPagination(path)));
        for (const [from, to] of Object.entries(redirects)) {
          if (pages.has(from) || !pages.has(to)) throw new Error(`Redirecionamento inválido: ${from} → ${to}.`);
        }
        for (const [id, to] of Object.entries(links)) {
          if (!pages.has(to)) throw new Error(`Link permanente sem página: ${permanentPath(id)} → ${to}.`);
        }
        const missing = launch ? publishedPaths().filter(path => !isGalleryPagination(path) && !paths.has(path)) : undefined;
        if (missing?.length) throw new Error(`URLs publicadas desapareceram: ${missing.join(', ')}.`);
        const rules = Object.entries(redirects).flatMap(([from, to]) => [`${from} ${to} 301`, `${from.slice(0, -1)} ${to} 301`]);
        if (rules.length > 2000 || rules.some(rule => rule.length > 1000)) throw new Error('Limite de redirecionamentos do Cloudflare excedido.');
        if (rules.length) await writeFile(new URL('_redirects', output), rules.join('\n') + '\n');
        if (!launch) await writeFile(new URL('_headers', output), '/*\n  X-Robots-Tag: noindex\n');
        // Wrangler serves dist. Custom output directories are independent builds.
        if (output.href !== new URL('./dist/', import.meta.url).href) return;
        const dir = new URL('./.astro/', import.meta.url);
        await mkdir(dir, { recursive: true });
        await writeFile(new URL('published-paths.json', dir), JSON.stringify([...paths].sort()));
        await writeFile(new URL('publication-worker.mjs', dir),
          `import { siteWorker } from '../worker.ts';\nexport default siteWorker(${JSON.stringify(links)}, ${JSON.stringify([...pages])}, ${JSON.stringify(launch?.origin)}, ${JSON.stringify(redirects)});\n`);
      },
    },
  }],
});
