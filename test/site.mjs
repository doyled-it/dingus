// Checks the website: the demo works by touch, mouse and keyboard, and nothing spills over the sides. Run node site/build.mjs build/site first.
import puppeteer from 'puppeteer-core';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import assert from 'node:assert/strict';
const dir = process.argv[2] || 'build/site', mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.webp': 'image/webp', '.png': 'image/png' };
const srv = http.createServer((q, r) => { let f = path.join(dir, q.url === '/' ? 'index.html' : q.url.split('?')[0]); if (!path.extname(f) && fs.existsSync(`${f}.html`)) f += '.html'; // as Cloudflare does
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': mime[path.extname(f)] }); r.end(fs.readFileSync(f)); }).listen(0);
const url = `http://localhost:${srv.address().port}/`, wait = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] }), pg = await b.newPage(), errs = [];
pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => m.type() === 'error' && errs.push(m.text())); pg.on('response', (r) => r.status() >= 400 && errs.push(`${r.status()} ${r.url()}`));
const text = (q) => pg.$eval(q, (e) => e.textContent), on = () => pg.$eval('#bell', (e) => e.classList.contains('on')), box = async () => (await pg.$('#wave')).boundingBox();
const open = async (w, h, touch) => { await pg.setViewport({ width: w, height: h, isMobile: touch, hasTouch: touch }); await pg.goto(url); await pg.waitForSelector('html.ready'); await wait(300); };

for (const [w, h] of [[320, 640], [360, 740], [412, 832], [768, 1024], [900, 700], [1100, 800], [1440, 900], [1920, 1080]]) {
  await open(w, h, w < 800); const o = await pg.evaluate(() => [...document.querySelectorAll('a,button,h1,h2,p,img,output,code,label')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && !e.closest('legend,.skip') && (r.right > innerWidth + 1 || r.left < -1); }).map((e) => e.textContent.trim().slice(0, 30) || e.id || e.tagName));
  assert.deepEqual(o, [], `spills at ${w}`); assert.ok(await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `scrolls sideways at ${w}`); assert.ok(await pg.$eval('.go', (e) => e.getBoundingClientRect().bottom < innerHeight), `main button on the first screen at ${w}`);
}
// mouse: drag the end handle, hear it, change to a notification that stops by itself
await open(1440, 900); await pg.$eval('.track', (e) => e.scrollIntoView({ block: 'center' })); let k = await box();
const span = Math.max(18, k.width / 60), px = (t) => k.x + ((t - 16) / span + 0.5) * k.width, foot = k.y + k.height - 26; // see fit() in demo.js
await pg.mouse.move(px(20), foot); await pg.mouse.down(); await pg.mouse.move(px(17), foot, { steps: 8 }); await pg.mouse.up(); await wait(80);
const end = +(await text('#end')).slice(2); assert.ok(end > 16.5 && end < 17.6, `handle drags to ${end}`);
await pg.click('#bell'); await wait(700); assert.ok(await on()); assert.match(await text('#word'), /^Stop [01]\.\d s$/); await pg.click('#bell'); assert.ok(!(await on()));
await pg.click('.kinds label:nth-of-type(2)'); await wait(100); assert.equal(await text('#word'), 'Ding 1.5 s'); await pg.click('#bell'); await wait(2300); assert.ok(!(await on()), 'a notification sounds once');
const y = await pg.evaluate(() => scrollY); await pg.mouse.move(k.x + 300, k.y + 80); await pg.mouse.wheel({ deltaY: 200 }); await wait(300); assert.ok(await pg.evaluate(() => scrollY) > y, 'the wheel still moves the page');
// keyboard only
await open(1100, 800); await pg.focus('[data-nudge="a,-1"]'); await pg.keyboard.press('Enter'); await wait(60); assert.equal(await text('#start'), '0:11.9'); await pg.focus('#bell'); await pg.keyboard.press('Space'); await wait(400); assert.ok(await on()); await pg.keyboard.press('Space');
// touch: sideways moves the handle, up and down moves the page
await open(412, 832, true); await pg.$eval('.track', (e) => e.scrollIntoView({ block: 'center' })); await wait(200); k = await box(); const s0 = await pg.evaluate(() => scrollY), swipe = async (x0, y0, dx, dy) => { await pg.touchscreen.touchStart(x0, y0); for (let i = 1; i <= 12; i++) { await pg.touchscreen.touchMove(x0 + dx * i / 12, y0 + dy * i / 12); await wait(16); } await pg.touchscreen.touchEnd(); await wait(250); };
await swipe(200, k.y + 200, 0, -170); assert.ok(await pg.evaluate(() => scrollY) > s0 + 80, 'a finger on the track still scrolls the page');
k = await box(); const e0 = +(await text('#end')).slice(2), sp = Math.max(18, k.width / 60); await swipe(k.x + ((e0 - 16) / sp + 0.5) * k.width, k.y + k.height - 26, -60, 0); assert.ok(+(await text('#end')).slice(2) < e0 - 1, 'and sideways it moves the handle');
for (const f of ['privacy.html', 'store-privacy.html', 'store-support.html']) { await pg.goto(url + f); assert.match(await text('h1'), /Privacy|Support/); assert.doesNotMatch(await text('main'), /DEVELOPER|CONTACT|undefined/); assert.ok(await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); }
for (const f of ['store-privacy.html', 'store-support.html']) { const h = fs.readFileSync(`${dir}/${f}`, 'utf8'); assert.ok(!/youtube|f-?droid|github/i.test(h), `${f} is about the store app only`); assert.deepEqual([...h.matchAll(/<a [^>]*href="([^"]+)/g)].map((m) => m[1]).filter((l) => !/^(store-(privacy|support)|mailto:.+)$/.test(l)), [], `${f} leads nowhere else`); }
assert.deepEqual(errs, []); console.log('Website OK'); await b.close(); srv.close();
