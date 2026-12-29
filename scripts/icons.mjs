// Draws the launcher icons and the store pictures of them from the same Dingus the app shows. Run with: node scripts/icons.mjs
import puppeteer from 'puppeteer-core'; import fs from 'node:fs';
const html = fs.readFileSync('web/ui/index.html', 'utf8'), defs = html.match(/<defs>[\s\S]*?<\/defs>/)[0];
const art = html.match(/<svg viewBox="4 6 92 84"[^>]*>([\s\S]*?)<\/svg>/)[1];
const css = '.shine{fill:none;stroke:#fff;stroke-opacity:.5;stroke-linecap:round}.pupil{fill:#3b0a28}.smile{fill:none;stroke:#3b0a28;stroke-width:3.5;stroke-linecap:round}.white{fill:#fff6fa}';
const bell = (k) => `<g transform="translate(54 54) scale(${k}) translate(-50 -49.5)">${art}</g>`; // centred on the 108 unit icon canvas
const back = '<radialGradient id="bg" cx=".4" cy=".25" r=".95"><stop offset="0" stop-color="#ffd3e7"/><stop offset=".55" stop-color="#ffb3d6"/><stop offset="1" stop-color="#f08fbd"/></radialGradient>';
const doc = (px, inner) => `<body style="margin:0"><svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 108 108"><style>${css}</style>${defs.replace('</defs>', back + '</defs>')}${inner}</svg>`;
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] }), p = await b.newPage();
const draw = async (px, inner, path, clear) => { await p.setViewport({ width: px, height: px }); await p.setContent(doc(px, inner)); await p.screenshot({ path, omitBackground: clear }); };
const pink = '<rect width="108" height="108" fill="url(#bg)"/>', dir = 'android/res/drawable-xxxhdpi'; fs.mkdirSync(dir, { recursive: true });
await draw(432, bell(0.6), `${dir}/mark.png`, true); await draw(432, pink, `${dir}/mark_back.png`);
await draw(1024, pink + bell(0.94), 'ios/Dingus/Assets.xcassets/AppIcon.appiconset/icon.png');
for (const d of ['fastlane/play/en-US/images', 'fastlane/metadata/android/en-US/images']) {
  fs.mkdirSync(d, { recursive: true }); await draw(512, pink + bell(0.86), `${d}/icon.png`);
  // the wide picture at the top of a store page
  const font = (n, f) => `@font-face{font-family:${n};src:url(data:font/woff2;base64,${fs.readFileSync(`node_modules/${f}`).toString('base64')})}`;
  await p.setViewport({ width: 1024, height: 500 });
  await p.setContent(`<style>${font('Bagel', '@fontsource/bagel-fat-one/files/bagel-fat-one-latin-400-normal.woff2')}body{margin:0;background:radial-gradient(120% 130% at 35% 20%,#ffd3e7,#ffb3d6 55%,#f08fbd);width:1024px;height:500px;display:grid;grid-template-columns:460px 1fr;align-items:center;gap:20px;overflow:hidden}svg{width:390px;margin-left:64px;overflow:visible;transform:rotate(-7deg)}h1{font:400 116px/1 Bagel;letter-spacing:-.02em;color:#2b3fe0;margin:0}${css}</style><svg viewBox="4 6 92 84">${defs}${art}</svg><h1>Get<br>a ding.</h1>`);
  await p.evaluate(() => document.fonts.ready); await p.screenshot({ path: `${d}/featureGraphic.png` });
}
await b.close();
