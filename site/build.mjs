// Builds the website into a folder: node site/build.mjs build/site
// site/release.json says what is out (the Release workflow writes it) and site/stores.json where the store pages are.
// The F-Droid repository is made and signed by the Release workflow and kept with the GitHub release; here it is fetched, checked and unpacked.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
const out = process.argv[2] || 'build/site', site = 'https://dingus.doyled-it.com';
const json = async (f) => JSON.parse(await readFile(f, 'utf8'));
const now = await json(process.env.RELEASE_JSON || 'site/release.json'), stores = await json(process.env.STORES_JSON || 'site/stores.json');
const has = { released: !!now.version, unreleased: !now.version, play: !!stores.googlePlay, appstore: !!stores.appStore, noappstore: !stores.appStore };
const files = `https://github.com/doyled-it/dingus/releases/download/v${now.version}`, repo = `${site}/fdroid/repo?fingerprint=${now.fingerprint}`;
const words = { SITE: site, APK_URL: `${files}/Dingus-${now.version}.apk`, VERSION: now.version, APK_SIZE: `${Math.round(now.bytes / 1000)} KB`, FDROID_APP: repo.replace(/^https/, 'fdroidrepos'), FDROID_WEB: repo, PLAY_URL: stores.googlePlay, APP_STORE_URL: stores.appStore };

await rm(out, { recursive: true, force: true });
if (has.released) {
  let tar;
  if (process.env.REPO_TAR) tar = await readFile(process.env.REPO_TAR);
  else { const r = await fetch(`${files}/fdroid-repo.tar.gz`); if (!r.ok) throw new Error(`The F-Droid repository of ${now.version} did not download: ${r.status}`); tar = Buffer.from(await r.arrayBuffer()); }
  if (createHash('sha256').update(tar).digest('hex') !== now.repoSha256) throw new Error('The F-Droid repository is not the one that was released.');
  await mkdir(`${out}/fdroid`, { recursive: true });
  execFileSync('tar', ['-xz', '-C', `${out}/fdroid`], { input: tar });
}

const app = await readFile('web/ui/index.html', 'utf8'), one = (id) => app.match(new RegExp(`<symbol id="${id}"[^]*?</symbol>`))[0];
const defs = `<svg width="0" height="0" aria-hidden="true" style="position:absolute">${one('i-minus')}${one('i-plus')}${app.match(/<defs>[^]*?<\/defs>/)[0]}</svg>`; // the bell's colors come from the app
await mkdir(`${out}/img`, { recursive: true });
let html = (await readFile('site/index.html', 'utf8')).replace('<!--defs-->', defs)
  .replace(/ *<!--if (\w+)-->\n([^]*?) *<!--\/if-->\n/g, (_, k, body) => { if (!(k in has)) throw new Error(`Unknown condition ${k}`); return has[k] ? body : ''; })
  .replace(/\b(SITE|APK_URL|VERSION|APK_SIZE|FDROID_APP|FDROID_WEB|PLAY_URL|APP_STORE_URL)\b/g, (w) => { if (!words[w]) throw new Error(`${w} is not set`); return words[w].replaceAll('&', '&amp;'); });
await writeFile(`${out}/index.html`, html);
await build({ entryPoints: ['site/demo.js'], bundle: true, minify: true, format: 'iife', target: ['chrome100', 'safari16.4', 'firefox110'], outfile: `${out}/demo.js`, logLevel: 'warning' });
for (const f of ['privacy.html', '404.html', 'site.css']) await cp(`site/${f}`, `${out}/${f}`);
// The two pages that the store listings link to. They are about the store app and lead nowhere else.
const contact = stores.contact ? `<a href="mailto:${stores.contact}">${stores.contact}</a>` : 'the contact address on the app\u2019s store page';
for (const f of ['store-privacy.html', 'store-support.html']) await writeFile(`${out}/${f}`, (await readFile(`site/${f}`, 'utf8')).replaceAll('DEVELOPER', stores.developer).replaceAll('CONTACT', contact));
await cp('site/img', `${out}/img`, { recursive: true });
await cp('fastlane/play/en-US/images/icon.png', `${out}/icon.png`); await cp('fastlane/play/en-US/images/featureGraphic.png', `${out}/share.png`);
await cp('node_modules/@fontsource/bagel-fat-one/files/bagel-fat-one-latin-400-normal.woff2', `${out}/bagel.woff2`);
await cp('node_modules/@fontsource-variable/gabarito/files/gabarito-latin-wght-normal.woff2', `${out}/gabarito.woff2`);
console.log(`Website in ${out}: ${has.released ? `version ${now.version}` : 'nothing released yet'}`);
