// Builds the website into a folder: node site/build.mjs build/site
// What the page says about downloads depends on the environment: VERSION, APK_URL, APK_BYTES, FDROID (fingerprint), PLAY_URL, APP_STORE_URL.
import { build } from 'esbuild';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
const out = process.argv[2] || 'build/site', e = process.env, site = (e.SITE || 'https://dingus.doyled-it.com').replace(/\/$/, '');
const has = { released: !!(e.VERSION && e.APK_URL && e.FDROID), play: !!e.PLAY_URL, appstore: !!e.APP_STORE_URL };
Object.assign(has, { unreleased: !has.released, noappstore: !has.appstore });
const repo = `${site}/fdroid/repo?fingerprint=${e.FDROID}`;
const words = { SITE: site, APK_URL: e.APK_URL, VERSION: e.VERSION, APK_SIZE: `${Math.round(e.APK_BYTES / 1000)} KB`, FDROID_APP: repo.replace(/^https/, 'fdroidrepos'), FDROID_WEB: repo, PLAY_URL: e.PLAY_URL, APP_STORE_URL: e.APP_STORE_URL };

const app = await readFile('web/ui/index.html', 'utf8'), one = (id) => app.match(new RegExp(`<symbol id="${id}"[^]*?</symbol>`))[0];
const defs = `<svg width="0" height="0" aria-hidden="true" style="position:absolute">${one('i-minus')}${one('i-plus')}${app.match(/<defs>[^]*?<\/defs>/)[0]}</svg>`; // the bell's colors come from the app
await mkdir(`${out}/img`, { recursive: true });
let html = (await readFile('site/index.html', 'utf8')).replace('<!--defs-->', defs)
  .replace(/ *<!--if (\w+)-->\n([^]*?) *<!--\/if-->\n/g, (_, k, body) => { if (!(k in has)) throw new Error(`Unknown condition ${k}`); return has[k] ? body : ''; })
  .replace(/\b(SITE|APK_URL|VERSION|APK_SIZE|FDROID_APP|FDROID_WEB|PLAY_URL|APP_STORE_URL)\b/g, (w) => { if (!words[w]) throw new Error(`${w} is not set`); return words[w].replaceAll('&', '&amp;'); });
await writeFile(`${out}/index.html`, html);
await build({ entryPoints: ['site/demo.js'], bundle: true, minify: true, format: 'iife', target: ['chrome100', 'safari16.4', 'firefox110'], outfile: `${out}/demo.js`, logLevel: 'warning' });
for (const f of ['privacy.html', 'store-privacy.html', '404.html', 'site.css']) await cp(`site/${f}`, `${out}/${f}`);
await cp('site/img', `${out}/img`, { recursive: true });
await cp('fastlane/play/en-US/images/icon.png', `${out}/icon.png`); await cp('fastlane/play/en-US/images/featureGraphic.png', `${out}/share.png`);
await cp('node_modules/@fontsource/bagel-fat-one/files/bagel-fat-one-latin-400-normal.woff2', `${out}/bagel.woff2`);
await cp('node_modules/@fontsource-variable/gabarito/files/gabarito-latin-wght-normal.woff2', `${out}/gabarito.woff2`);
console.log(`Website in ${out}: ${has.released ? `version ${e.VERSION}` : 'nothing released yet'}`);
