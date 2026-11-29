import { defineConfig } from 'astro/config';
import { mkdir, writeFile } from 'node:fs/promises';
import { permanentLinks } from './src/lib/archive.ts';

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
        const dir = new URL('./.astro/', import.meta.url);
        await mkdir(dir, { recursive: true });
        await writeFile(new URL('publication-worker.mjs', dir),
          `import { siteWorker } from '../worker.ts';\nexport default siteWorker(${JSON.stringify(permanentLinks())});\n`);
      },
    },
  }],
});
