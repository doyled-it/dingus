// Bundles the shared web code into dist/, which both phone projects ship as assets.
// EDITION=store makes the app store edition: the same editor for files already on the phone, with everything about YouTube left out.
import { build } from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
const store = process.env.EDITION === 'store';
await rm('dist', { recursive: true, force: true });
await mkdir('dist/ui', { recursive: true });
const opts = { bundle: true, minify: true, format: 'iife', platform: 'browser', target: ['chrome100', 'safari16.4'], legalComments: 'none', logLevel: 'warning' };
await build({ ...opts, entryPoints: ['web/ui/main.js'], outfile: 'dist/ui/ui.js', define: { VERSION: JSON.stringify(JSON.parse(await readFile('package.json')).version), STORE: String(store) } });
const html = await readFile('web/ui/index.html', 'utf8');
await writeFile('dist/ui/index.html', store
  ? html.replace(/ *<!--youtube-->[^]*?<!--\/youtube-->\n/g, '').replace(/ *<!--store\n([^]*?) *store-->\n/g, '$1')
  : html.replace(/ *<!--store\n[^]*?store-->\n/g, '').replace(/ *<!--\/?youtube-->\n/g, ''));
if (!store) {
  await mkdir('dist/engine', { recursive: true });
  // The worker travels inside engine.js as text, because a page at a youtube.com origin has nowhere of its own to load it from.
  const worker = (await build({ ...opts, entryPoints: ['web/engine/worker.js'], write: false })).outputFiles[0].text;
  await build({ ...opts, entryPoints: ['web/engine/engine.js'], outfile: 'dist/engine/engine.js', define: { WORKER_SRC: JSON.stringify(worker) } });
  await cp('web/engine/index.html', 'dist/engine/index.html');
}
await cp('web/ui/style.css', 'dist/ui/style.css');
await cp('node_modules/@fontsource/bagel-fat-one/files/bagel-fat-one-latin-400-normal.woff2', 'dist/ui/bagel.woff2');
await cp('node_modules/@fontsource-variable/gabarito/files/gabarito-latin-wght-normal.woff2', 'dist/ui/gabarito.woff2');
