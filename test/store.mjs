// Checks the app store edition, and with SHOTS=1 draws the pictures for the store listings. Run EDITION=store node build.mjs first.
import puppeteer from 'puppeteer-core';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import assert from 'node:assert/strict';
const SONG = '/tmp/t/Night shift melody.m4a', draw = !!process.env.SHOTS; fs.copyFileSync(draw ? '/tmp/t/listing.m4a' : '/tmp/t/song.m4a', SONG);
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
const srv = http.createServer((q, r) => {
  const p = q.url.split('?')[0], f = path.join('dist/ui', p === '/' ? 'index.html' : p);
  if (!fs.existsSync(f)) { r.writeHead(p === '/favicon.ico' ? 204 : 404); return r.end(); }
  r.writeHead(200, { 'content-type': mime[path.extname(f)] }); r.end(fs.readFileSync(f));
}).listen(0);
const b = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const curve = (n) => Array.from({ length: 18 }, (_, i) => 0.25 + 0.7 * Math.abs(Math.sin(i * (0.6 + n * 0.37) + n)));

for (const [platform, w, h, scale, dir] of [['android', 432, 864, 2.5, 'fastlane/play/en-US/images/phoneScreenshots'], ['ios', 440, 956, 3, 'fastlane/screenshots/en-US']]) {
  const pg = await (await b.createBrowserContext()).newPage(), errs = [], calls = [];
  pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  const root = platform === 'ios' ? 'On My iPhone/Dingus/' : '', at = (kind) => root + (kind === 'ringtone' ? 'Ringtones' : 'Notifications') + (root ? '' : '/Dingus');
  const tones = [['Kettle, but epic', 'notification'], ['Mom is calling', 'ringtone'], ['Two notes and a clap', 'notification']].map(([name, kind], i) => ({ uri: `x/${i}`, name, kind, folder: at(kind), current: platform === 'android' && !i })).slice(0, platform === 'android' ? 2 : 3); // what fits on the picture
  await pg.exposeFunction('__nat', (m, a) => {
    calls.push(m); a = JSON.parse(a);
    if (m === 'info') return { platform, maxSeconds: platform === 'ios' ? 29.5 : 180 };
    if (m === 'tones') return tones;
    if (m === 'saveBegin') tones.unshift({ uri: 'x/9', name: a.name, kind: a.kind, folder: at(a.kind) });
    return m === 'saveEnd' ? tones[0] : {};
  });
  await pg.evaluateOnNewDocument((shapes) => {
    if (location.protocol === 'http:') localStorage.setItem('dings', JSON.stringify(Object.fromEntries(shapes.map((shape, i) => [`x/${i}`, { shape, people: i === 1 ? ['Mom'] : [] }]))));
    window.DingusNative = { call: (id, m, a) => window.__nat(m, a).then((v) => dingusBridge.reply(id, v)) };
  }, [1, 2, 3].map(curve));
  let n = 0; fs.mkdirSync(dir, { recursive: true });
  const shot = async (name) => { await wait(350); if (draw) await pg.screenshot({ path: `${dir}/${++n}_${name}.png` }); };
  await pg.setViewport({ width: w, height: h, deviceScaleFactor: scale, isMobile: true, hasTouch: true });
  await pg.goto(`http://localhost:${srv.address().port}/`); await wait(300);
  assert.match(await pg.$eval('#home', (e) => e.innerText), /Pick a song/); assert.equal(await pg.$('#url'), null, 'no link field');
  const home = () => shot('home'); await home();

  const pick = await pg.$('#file'); await pick.uploadFile(SONG);
  await pg.waitForFunction(() => document.body.dataset.screen === 'editor', { timeout: 60000 }); await wait(300);
  assert.equal(await pg.$eval('#name', (e) => e.value), 'Night shift melody');
  for (const [id, v] of [['#start', '0:12'], ['#end', '0:34']]) { await pg.click(id); await pg.$eval(id, (e) => { e.value = ''; }); await pg.keyboard.type(v); await pg.keyboard.press('Enter'); await wait(60); }
  await pg.evaluate(() => document.activeElement.blur());
  await pg.click('#play'); await wait(1500); await shot('editor'); await pg.click('#play');
  await pg.click('#save'); await pg.waitForFunction(() => document.body.dataset.screen === 'who', { timeout: 60000 });
  await shot('who'); assert.equal(await pg.$eval('#whoName', (e) => e.textContent), 'Night shift melody is saved.');
  await pg.click('#done'); await wait(200); await pg.click('#toneList .open'); await wait(150); assert.doesNotMatch(await pg.$eval('#extras', (e) => e.innerText), /Watch/);
  await pg.click('#whoBack'); await wait(100); await pg.click('#privacy'); await wait(60); assert.ok(calls.includes('privacy'), 'the privacy policy opens');

  // opened from another app, then given up on
  await pg.evaluate(() => { const f = window.fetch; window.fetch = (u, o) => String(u).includes('/media/shared') ? new Promise(() => {}) : f(u, o); dingusBridge.event('shared-file', { name: 'memo.m4a' }); window.fetch = f; });
  await wait(150); await pg.click('#cancel'); await wait(100); assert.equal(await pg.evaluate(() => document.body.dataset.screen), 'home');
  // a file that is not audio explains itself
  fs.writeFileSync('/tmp/t/notes.txt', 'not a song'); await (await pg.$('#file')).uploadFile('/tmp/t/notes.txt'); await wait(4800);
  assert.match(await pg.$eval('#hint', (e) => e.textContent), /cannot read the audio/); assert.ok(await pg.$eval('#failed', (e) => e.hidden));
  assert.ok(!calls.some((c) => /youtube|video/.test(c)), `calls: ${calls}`); assert.deepEqual(errs, []);
}
srv.close(); await b.close(); console.log('Store edition OK');
