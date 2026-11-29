import { defineConfig } from 'astro/config';
import { mkdir, writeFile } from 'node:fs/promises';
import { collectionPath, filmPath, readCollections, readFilms } from './src/lib/archive.ts';

const site = process.env.CARTAZES_SITE_URL || undefined;

export default defineConfig({
  site,
  trailingSlash: 'always',
  build: { inlineStylesheets: 'never' },
  integrations: [{
    name: 'cartazes-publication-worker',
    hooks: {
      'astro:build:done': async ({ dir: output }) => {
        // Wrangler serves dist. Custom output directories are independent builds.
        if (output.href !== new URL('./dist/', import.meta.url).href) return;
        const ids = Object.fromEntries([
          ...readFilms().map(film => [film.public_id, filmPath(film.slug)]),
          ...readCollections().map(collection => [collection.public_id, collectionPath(collection.slug)]),
        ]);
        const dir = new URL('./.astro/', import.meta.url);
        await mkdir(dir, { recursive: true });
        await writeFile(new URL('publication-worker.mjs', dir),
          `import { siteWorker } from '../worker.ts';\nexport default siteWorker(${JSON.stringify(ids)});\n`);
      },
    },
  }],
});
