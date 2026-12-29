import puppeteer from 'puppeteer-core';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import assert from 'node:assert/strict';
const shots = process.env.SHOTS || '/tmp/t';
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
const srv = http.createServer((q, r) => {
  const p = q.url.split('?')[0];
  const f = p === '/media/current' || p === '/media/saved' && q.url.includes(encodeURIComponent('content://x/')) ? '/tmp/t/song.m4a' : path.join('dist/ui', p === '/' ? 'index.html' : p);
  if (p === '/part') { const f = fs.readFileSync('/tmp/t/song.m4a'); let at = 0, init = 0, seen = 0, from = 0; while (at < f.length) { if (f.toString('latin1', at + 4, at + 8) === 'moof') { init ||= at; if (++seen === 21) from = at; } at += f.readUInt32BE(at); } r.writeHead(200); return r.end(Buffer.concat([f.subarray(0, init), f.subarray(from)])); }
  if (p === '/favicon.ico') { r.writeHead(204); return r.end(); }
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': mime[path.extname(f)] || 'audio/mp4' }); r.end(fs.readFileSync(f));
}).listen(0);
const url = `http://localhost:${srv.address().port}/`;
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', ...(process.env.JITLESS ? ['--js-flags=--jitless'] : [])] });
const pg = await b.newPage(); const errs = [];
pg.on('pageerror', (e) => errs.push(e.message)); pg.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
pg.on('response', (r) => r.status() === 404 && console.log('404', r.url()));
const saved = { chunks: [] }; const calls = [];
await pg.exposeFunction('__nat', (m, a) => {
  calls.push(m); a = JSON.parse(a);
  if (m === 'info') return { platform: process.env.PLATFORM || 'android', maxSeconds: process.env.PLATFORM === 'ios' ? 29.5 : 180 };
  if (m === 'tones') return saved.done ? [saved.done] : [];
  if (m === 'saveBegin') { saved.meta = a; saved.chunks = []; return {}; }
  if (m === 'saveChunk') { saved.chunks.push(Buffer.from(a.b64, 'base64')); return {}; }
  if (m === 'saveEnd') return saved.done = { uri: 'content://x/1', name: saved.meta.name, kind: saved.meta.kind, folder: saved.meta.kind === 'ringtone' ? 'Ringtones/Dingus' : 'Notifications/Dingus' };
  if (m === 'default') { saved.done.current = true; return { message: 'Everyone who calls gets this one.', set: true }; }
  if (m === 'contact') return { message: 'Set for Rosa.', set: true, who: 'Rosa' };
  if (m === 'copy') return null;
  if (m === 'delete') { saved.deleted = a.uri; saved.done = null; return null; }
  if (m === 'video') { saved.video = a.video; return null; }
  if (m === 'paste') return { text: 'Check this https://youtu.be/dQw4w9WgXcQ?si=abc' };
  return {};
});
await pg.evaluateOnNewDocument(() => { window.DingusNative = { call: (id, m, a) => (m === 'copyText' && (window.__last = JSON.parse(a).text), window.__nat(m, a).then((v) => dingusBridge.reply(id, v))) }; });
const size = (w, h) => pg.setViewport({ width: w, height: h, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = (n) => pg.screenshot({ path: `${shots}/${n}.png` });
const val = (id) => pg.$eval(id, (e) => e.value);
const secs = (t) => { const [m, s] = t.split(':'); return m * 60 + +s; };

const fits = async (n) => { // nothing past the sides, no overlapping controls, nothing under 44 px, page itself never scrolls sideways
  const o = await pg.evaluate(() => { const m = document.querySelector('#' + document.body.dataset.screen), W = innerWidth, out = [];
    if (m.scrollWidth > m.clientWidth + 1) out.push('scrolls sideways ' + m.scrollWidth);
    const c = [...m.querySelectorAll('button,input,select,canvas,h1:not(.hush),h2,label,p')].filter((e) => e.offsetParent && !e.closest('ul.hush') && e.checkVisibility({ visibilityProperty: true }) && e.getBoundingClientRect().width);
    for (const e of c) { const r = e.getBoundingClientRect(), n = e.id || e.textContent.trim().slice(0, 20) || e.ariaLabel;
      if (r.right > W + 1 || r.left < -1) out.push(`off the side: ${n}`);
      if (e.tagName === 'BUTTON' && (r.width < 43 || r.height < 35.5)) out.push(`small: ${n} ${r.width | 0}x${r.height | 0}`);
      if ((e.tagName === 'BUTTON' || e.id === 'start' || e.id === 'end') && e.scrollWidth > e.clientWidth + 1) out.push(`text spills: ${n}`); }
    const b = c.filter((e) => /BUTTON|INPUT|SELECT|CANVAS/.test(e.tagName));
    for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) { if (b[i].closest('#note') || b[j].closest('#note') || b[j].classList.contains('hear')) continue; /* play sits inside its row on purpose */ const p = b[i].getBoundingClientRect(), q = b[j].getBoundingClientRect(), x = Math.min(p.right, q.right) - Math.max(p.left, q.left), y = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top); if (x > 6 && y > 2) out.push(`overlap: ${b[i].id || b[i].textContent.trim()} / ${b[j].id || b[j].textContent.trim()} ${x | 0}x${y | 0}`); }
    return [...new Set(out)]; });
  if (o.length) { console.log('LAYOUT', n, o); process.exitCode = 1; }
};
const scrolls = () => pg.evaluate(() => { const m = document.querySelector('#' + document.body.dataset.screen); return m.scrollHeight - m.clientHeight; });


const dark = (v) => pg.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: v ? 'dark' : 'light' }]);
await dark(0); await size(412, 915); await pg.goto(url); await wait(300); await shot('home'); await fits('home');
await pg.click('#mascot'); await pg.click('#get'); assert.match(await pg.$eval('#hint', (e) => e.textContent), /Paste a YouTube link/);
await pg.click('#paste'); await wait(100); assert.equal(await val('#url'), 'https://youtu.be/dQw4w9WgXcQ?si=abc');
await pg.click('#get'); await wait(100);
// the loading page: before anything is known, with the video known, downloading; nothing may jump between them
const ART = 'data:image/jpeg;base64,' + fs.readFileSync('/tmp/t/art.jpg').toString('base64');
const place = () => pg.evaluate(() => ['card', 'loadTitle', 'loadStep', 'cancel'].map((i) => Math.round(document.getElementById(i).getBoundingClientRect().top)).join());
await wait(500); assert.equal(await pg.$eval('#loadTitle', (e) => e.textContent), 'Finding your video'); await shot('loading-0'); await fits('loading start'); const p0 = await place();
await pg.evaluate((src) => { dingusBridge.event('yt-stage', { name: 'find' }); dingusBridge.event('yt-meta', { title: 'Night shift melody (Official Video)', by: 'The Late Buses' }); dingusBridge.event('yt-picture', { src }); }, ART); await wait(500); await shot('loading-1');
await pg.evaluate(() => { dingusBridge.event('yt-title', { title: 'Night shift melody (Official Video)' }); dingusBridge.event('yt-progress', { got: 2.0e6, total: 3.3e6 }); });
await wait(500); assert.equal(await place(), p0, 'the page does not jump'); assert.match(await pg.$eval('#loadStep', (e) => e.textContent), /1\.9 of 3\.1 MB/); await shot('loading'); await fits('loading');
for (const [n, w, h] of [['side', 844, 390], ['side-small', 667, 375], ['small', 360, 640], ['tiny', 320, 568], ['tablet', 800, 1280]]) { await size(w, h); await pg.evaluate(() => { document.getElementById('loadLog').hidden = false; }); await wait(350); await shot('loading-' + n); await fits('loading ' + n); if (await scrolls() > 0) { console.log('LAYOUT loading', n, 'scrolls', await scrolls()); process.exitCode = 1; } }
await pg.evaluate(() => { document.getElementById('loadLog').hidden = true; }); await size(412, 915);
let t0 = Date.now(); await pg.evaluate(() => dingusBridge.event('yt-done', { title: 'Night shift melody (Official Video)', wanted: 72, windowStart: 0 }));
await pg.waitForFunction(() => document.body.dataset.screen === 'editor', { timeout: 60000 }); console.log('decode + waveform for 3:34:', Date.now() - t0, 'ms');
await wait(300); assert.equal(await val('#name'), 'Night shift melody'); assert.ok(Math.abs(secs(await val('#start')) - 72) < 0.06, 'honours t= in link');
await shot('editor'); await fits('editor'); console.log('editor scrolls by', await scrolls(), 'px at 412x915');
// touch: knob, slide pill, pan, tap
const box = await (await pg.$('#wave')).boundingBox(), a0 = secs(await val('#start')), b0 = secs(await val('#end')), span = (b0 - a0) * 1.5, px = (t) => box.x + (t - (a0 - (b0 - a0) * 0.25)) / span * box.width;
const drag = async (x0, x1, y) => { await pg.touchscreen.touchStart(x0, y); for (let i = 1; i <= 8; i++) await pg.touchscreen.touchMove(x0 + (x1 - x0) * i / 8, y); await pg.touchscreen.touchEnd(); await wait(80); };
const foot = box.y + box.height - 26, mid = box.y + box.height / 2;
await drag(px(b0), px(b0) - 50, foot); let end = secs(await val('#end')); assert.ok(end > b0 - 50 / box.width * span - 0.1 && end < b0 - 36 / box.width * span + 0.1, `knob drag ${b0} -> ${end}`);
let pill = (px(a0) + px(end)) / 2; await drag(pill, pill + 40, box.y + 12); assert.ok(secs(await val('#start')) > a0 + 2 && Math.abs(secs(await val('#end')) - secs(await val('#start')) - (end - a0)) < 0.12, 'pill slides the whole cut');
let s1 = await val('#start'); await drag(px(a0 + 12), px(a0 + 12) + 80, mid); assert.equal(await val('#start'), s1, 'dragging the wave only scrolls');
await pg.touchscreen.tap(box.x + 20, mid); await wait(200); assert.ok(await pg.$eval('#play', (e) => e.classList.contains('on')), 'tap listens'); await pg.click('#play');
for (const [id, v] of [['#start', '1:15.5'], ['#end', '95']]) { await pg.click(id); await pg.$eval(id, (e) => { e.value = ''; }); await pg.keyboard.type(v); await pg.keyboard.press('Enter'); await wait(60); }
assert.equal(await val('#start'), '1:15.5'); assert.equal(await val('#end'), '1:35.0');
await pg.click('[data-nudge="start,1"]'); await wait(50); assert.equal(await val('#start'), '1:15.6'); await pg.click('[data-nudge="start,-1"]');
// fades live behind one key; opening them moves nothing else
{ const tops = () => pg.evaluate(() => ['wave', 'play', 'save'].map((i) => Math.round(document.getElementById(i).getBoundingClientRect().top)).join()), p = await tops(); await pg.click('#fades'); await wait(120); assert.equal(await tops(), p); await shot('fades'); await fits('fades');
  for (const [w, h] of [[844, 390], [667, 375], [360, 640], [320, 568]]) { await size(w, h); await wait(200); await fits(`fades ${w}`); await shot(`fades-${w}`); } await size(412, 915); await wait(150); await pg.click('#fades'); await wait(60); }
// accidents: none of these may change the cut
{ const cut = async () => `${await val('#start')} ${await val('#end')}`, before = await cut(), X = async (id) => { const v = await pg.evaluate((i) => { const w = document.querySelector('#wave').getBoundingClientRect(); return w.left; }, id); return v; };
  await pg.evaluate(() => document.activeElement.blur()); const W = box.width, la = box.x + W / 6, lb = box.x + W * 5 / 6; await pg.click('#play'); await pg.click('#play'); await pg.evaluate(() => { document.querySelector('.kinds [data-kind=notification]').click(); document.querySelector('.kinds [data-kind=ringtone]').click(); }); await wait(100); assert.equal(await cut(), before, 'kind switch keeps the cut');
  await drag(la, la + 60, mid); assert.equal(await cut(), before, 'swiping along the start line only scrolls'); await drag(la + 60, la, mid);
  await drag(lb + 2, lb - 50, mid); assert.equal(await cut(), before, 'same for the end line'); await drag(lb - 50, lb + 2, mid);
  await pg.touchscreen.tap(la, foot); await pg.touchscreen.tap(lb, foot); await drag(lb, lb - 7, foot); assert.equal(await cut(), before, 'tapping or brushing a knob does nothing');
  const n = await (await pg.$('[data-nudge="end,1"]')).boundingBox(); await drag(n.x + 20, n.x + 20 + 70, n.y + 20); assert.equal(await cut(), before, 'brushing a plus button does nothing');
  await drag(lb, lb - 40, foot); assert.notEqual(await cut(), before); await pg.click('#undo'); await wait(60); assert.equal(await cut(), before, 'undo puts it back'); }
// marks
{ const list = () => pg.$$eval('#marks button', (b) => b.map((x) => x.textContent)), playing = () => pg.$eval('#play', (e) => e.classList.contains('on')), text = (q) => pg.$eval(q, (e) => e.innerText.replace(/\s+/g, ' '));
  assert.equal(await text('#mark'), 'Mark cut'); await pg.touchscreen.tap(box.x + box.width / 2, mid); await wait(700); assert.ok(await playing()); assert.equal(await text('#mark'), 'Mark spot'); await pg.click('#mark'); assert.ok(await playing(), 'marking does not stop the sound'); await wait(500); await pg.click('#mark'); await shot('marks-playing'); await pg.click('#play'); await wait(60);
  assert.equal((await list()).length, 2); assert.equal(await text('#mark'), 'Mark spot', 'the stopped spot can still be marked'); await pg.click('#mark'); await wait(80); assert.equal((await list()).length, 3); assert.ok(!(await pg.$eval('#markBar', (e) => e.hidden)));
  await wait(200); await shot('mark-bar'); await fits('mark bar'); await pg.click('#markGone'); await wait(60); assert.equal((await list()).length, 2); await pg.click('#undo'); await wait(60); assert.equal((await list()).length, 3, 'undo brings a mark back'); await pg.click('#markGone'); await wait(60);
  const t1 = (await list())[0].match(/, (.*)/)[1], s0 = await val('#start'), e0 = await val('#end');
  const fx = await pg.evaluate(() => 0); await pg.$eval('#marks button', (b) => b.click()); await wait(200); assert.ok(await playing(), 'opening a mark plays it'); await pg.click('#markStart'); await wait(200); assert.equal(await val('#start'), t1); assert.equal(await val('#end'), e0); await pg.click('#undo'); await wait(60); assert.equal(await val('#start'), s0); await pg.click('#play'); await pg.click('#markShut'); await wait(80);
  await pg.evaluate(() => document.querySelector('.kinds [data-kind=notification]').click()); await wait(60); await pg.evaluate(() => document.querySelector('.kinds [data-kind=ringtone]').click()); await wait(60);
  assert.equal(await text('#mark'), 'Mark cut'); await pg.click('#mark'); await wait(60); assert.match((await list()).join(), /1:15\.5 to 1:35\.0/); assert.equal(await text('#markUse'), 'Use this cut'); await shot('mark-cut'); await fits('mark cut'); await pg.click('#markShut'); await wait(60);
  // tapping the flag itself opens it
  await wait(100); await pg.touchscreen.tap(box.x + box.width / 6, box.y + 12); await wait(150); assert.ok(!(await pg.$eval('#markBar', (e) => e.hidden)), 'flag opens'); assert.equal(await val('#start'), '1:15.5'); await pg.click('#play');
  for (const [w, h] of [[844, 390], [667, 375], [360, 640], [320, 568]]) { await size(w, h); await wait(250); await fits(`mark bar ${w}`); await shot(`mark-bar-${w}`); } await size(412, 915); await pg.click('#markShut'); await wait(100);
  await pg.$eval('#marks li:nth-child(2) button', (b) => b.click()); for (const [w, h] of [[667, 375], [360, 640], [320, 568]]) { await size(w, h); await wait(250); await fits(`spot bar ${w}`); await shot(`spot-bar-${w}`); } await size(412, 915); await wait(150); await shot('spot-bar'); assert.ok(await pg.$eval('#markAt', (e) => e.scrollWidth <= e.clientWidth), 'cutshort: the mark time fits'); await pg.evaluate(() => { document.querySelector('#play.on')?.click(); }); await pg.click('#markShut'); await wait(100);
  // a notification sounds once and stops by itself, a ringtone keeps going
  await pg.click('.kinds [data-kind=notification]'); await pg.click('#play'); await wait(1200); assert.ok(await playing()); await wait(1900); assert.ok(!(await playing()), 'notification plays once'); assert.equal(await text('#mark'), 'Mark cut'); await pg.click('.kinds [data-kind=ringtone]'); await wait(60); } await pg.click('#zoomIn'); await pg.click('#zoomOut');
await pg.click('#play'); await wait(900); assert.equal(await pg.$eval('#play', (e) => e.getAttribute('aria-label')), 'Stop'); await shot('playing'); await pg.click('#play');
// sizes, themes, big text
for (const [n, w, h, d] of [['side', 844, 390], ['side-dark', 844, 390, 1], ['side-small', 740, 360], ['side-se', 667, 375], ['small', 360, 640], ['tiny', 320, 568], ['dark', 412, 915, 1]]) { await dark(d); await size(w, h); await wait(300); await shot(`editor-${n}`); await fits(`editor ${n}`); console.log(n, 'scroll', await scrolls()); }
await dark(0);
const zoomText = async (p) => { await pg.evaluate((k) => { document.querySelectorAll('.tz').forEach((e) => e.remove()); if (k === 1) return; const s = document.createElement('style'); s.className = 'tz'; let css = ''; for (const r of [...document.styleSheets].flatMap((x) => [...x.cssRules])) if (r.style?.fontSize?.endsWith('px')) css += `${r.selectorText}{font-size:${parseFloat(r.style.fontSize) * k}px!important}`; s.textContent = css; document.head.append(s); }, p); };
await size(412, 915); await zoomText(1.5); await wait(300); await shot('editor-bigtext'); await fits('editor 150% text'); await zoomText(2); await wait(200); await shot('editor-hugetext'); await fits('editor 200% text'); await zoomText(1);
// close keeps the cut
await pg.click('#back'); await wait(100); assert.match(await pg.$eval('#resume', (e) => e.innerText), /Keep cutting Night shift/); await pg.click('#resume'); await wait(100); assert.equal(await val('#start'), '1:15.5');
// save, and check the actual samples
t0 = Date.now(); await pg.click('#save'); await pg.waitForFunction(() => document.body.dataset.screen === 'who', { timeout: 60000 }); console.log('render + hand over 19.5 s:', Date.now() - t0, 'ms');
await wait(300); await shot('who'); await fits('who');
const raw = Buffer.concat(saved.chunks), pcm = new Int16Array(raw.buffer, raw.byteOffset, raw.length / 2);
assert.equal(pcm.length, Math.round(19.5 * 44100) * 2); let max = 0; for (const v of pcm) max = Math.max(max, Math.abs(v)); assert.ok(Math.abs(max / 32767 - 0.891) < 0.02, `peak ${max / 32767}`); assert.ok(Math.abs(pcm[0]) < 50 && Math.abs(pcm.at(-1)) < 50, 'starts and ends silent');
if (process.env.PLATFORM === 'ios') { await size(844, 390); await wait(200); await shot('who-side'); await fits('who side'); await size(320, 568); await wait(200); await fits('who tiny'); }
else {
  await pg.click('#pick button:nth-child(1)'); await wait(150); assert.match(await pg.$eval('#result', (e) => e.textContent), /Everyone who calls/); await shot('who-set');
  await pg.click('#pick button:nth-child(2)'); await wait(150); await size(844, 390); await wait(200); await shot('who-side'); await fits('who side'); await size(740, 360); await wait(200); await fits('who side small'); await size(320, 568); await wait(200); await fits('who tiny'); await size(412, 915); await zoomText(2); await wait(200); await fits('who 200%'); await zoomText(1); await dark(1); await wait(200); await shot('who-dark'); await dark(0);
  await pg.click('#done'); await wait(200); assert.match(await pg.$eval('#toneList', (e) => e.innerText), /Everyone who calls, Rosa/); await shot('home-list'); await fits('home list');
  await size(320, 568); await wait(200); await fits('home tiny'); await size(844, 390); await wait(200); await shot('home-side'); await fits('home side'); await size(412, 915); await dark(1); await wait(200); await shot('home-dark'); await dark(0); await zoomText(2); await wait(200); await fits('home 200%'); await zoomText(1);
  // notification path
  { // the saved list: hear it, find its video, delete it and change your mind
    const cls = () => pg.$eval('#toneList .hear', (e) => e.classList.contains('on')), rows = () => pg.$$eval('#toneList li', (l) => l.length), xt = () => pg.$eval('#extras', (e) => e.innerText);
    await pg.click('#toneList .hear'); await wait(1800); assert.ok(await cls(), 'plays'); assert.match(await pg.$eval('#toneList .now', (e) => e.style.clipPath), /inset/); await shot('home-playing'); await pg.click('#toneList .hear'); await wait(60); assert.ok(!(await cls()), 'stops');
    await pg.click('#toneList .hear'); await wait(900); await pg.click('#toneList .open'); await wait(150); assert.ok(!(await cls()), 'leaving the list stops it');
    assert.match(await pg.$eval('#pick', (e) => e.innerText), /Rosa/); assert.match(await xt(), /Watch on YouTube[\s\S]*Delete this ding\s+In use for everyone who calls and Rosa/); await shot('who-old'); await fits('who old'); await size(412, 832); await wait(150); console.log('who old scroll at 412x832', await scrolls());
    for (const [w, h] of [[844, 390], [667, 375], [412, 832], [320, 568]]) { await size(w, h); await wait(200); await fits(`who old ${w}`); await shot(`who-old-${w}`); } await size(412, 915); await wait(150);
    await pg.click('#extras button:first-child'); await wait(60); assert.equal(saved.video, 'dQw4w9WgXcQ', 'opens the video it came from');
    await pg.click('#extras button:last-child'); await wait(200); assert.equal(await rows(), 0); assert.ok(!calls.includes('delete')); await shot('home-deleted'); await fits('home deleted'); await pg.click('#unGone'); await wait(150); assert.equal(await rows(), 1, 'undo keeps it'); assert.ok(!saved.deleted);
    await pg.click('#toneList .open'); await wait(100); await pg.click('#whoBack'); await wait(100); }
  await pg.click('#resume'); await pg.click('[data-kind=notification]'); await wait(100); await pg.click('[data-kind=ringtone]'); await wait(100); assert.deepEqual([await val('#start'), await val('#end')], ['1:15.5', '1:35.0'], 'each kind keeps its cut'); await pg.click('[data-kind=notification]'); await wait(200); await shot('editor-notification'); await fits('editor notification'); await pg.click('#save'); await pg.waitForFunction(() => document.body.dataset.screen === 'who'); await wait(200); await shot('who-notification'); assert.equal(saved.meta.kind, 'notification'); await pg.click('#pick button:nth-child(2)'); await wait(80); assert.match(await pg.$eval('#result', (e) => e.textContent), /tap Conversations/); assert.ok(!calls.includes('messages')); await fits('who texts'); await pg.click('#pick button:nth-child(2)'); await wait(80); assert.ok(calls.includes('messages')); assert.match(await pg.$eval('#pick', (e) => e.innerText), /Every notification/);
  assert.equal(await pg.evaluate(() => dingusBridge.back()), true); assert.equal(await pg.evaluate(() => dingusBridge.back()), true); assert.equal(await pg.evaluate(() => dingusBridge.back()), false);
  // deleting for real happens when the moment to undo has passed
  await pg.click('#toneList .open'); await wait(100); const keep = saved.done; await pg.evaluate(() => { const s = window.setTimeout; window.setTimeout = (f, ms) => s(f, ms === 8000 ? 300 : ms); document.querySelector('#extras button:last-child').click(); window.setTimeout = s; }); await wait(600); assert.equal(saved.deleted, keep.uri); assert.equal(await pg.evaluate((u) => JSON.parse(localStorage.getItem('dings'))[u], keep.uri), undefined); assert.ok(await pg.$eval('#gone', (e) => e.hidden));
  // sharing in: a bad link explains itself on the home screen, a new link replaces the running one
  await pg.evaluate(() => dingusBridge.event('shared-url', { text: 'just words' })); await wait(80); assert.match(await pg.$eval('#hint', (e) => e.innerText), /not a YouTube link/);
  await pg.evaluate(() => { dingusBridge.event('shared-url', { text: 'https://youtu.be/aaaaaaaaaaa' }); dingusBridge.event('shared-url', { text: 'https://youtu.be/bbbbbbbbbbb' }); dingusBridge.event('yt-done', { title: 'old one', job: 1 }); }); await wait(200); assert.equal(await pg.$eval('#loadTitle', (e) => e.textContent), 'Finding your video'); assert.equal(await val('#url'), 'https://youtu.be/bbbbbbbbbbb'); assert.equal(await pg.evaluate(() => document.body.dataset.screen), 'loading'); await pg.click('#cancel');
  await pg.evaluate(() => { const f = window.fetch; window.fetch = (u, o) => String(u).includes('/media/shared') ? new Promise(() => {}) : f(u, o); dingusBridge.event('shared-file', { name: 'voice memo from Rosa.m4a' }); window.fetch = f; }); await wait(400); await shot('loading-file'); await fits('loading file'); await pg.click('#cancel');
  // the hidden YouTube page never answers: say so instead of waiting for ever
  await pg.evaluate(() => { const s = window.setTimeout; window.setTimeout = (f, ms) => s(f, ms === 15000 ? 300 : ms); dingusBridge.event('shared-url', { text: 'https://youtu.be/ccccccccccc' }); window.setTimeout = s; }); await wait(500); assert.match(await pg.$eval('#hint', (e) => e.innerText), /did not start/); assert.equal(await pg.evaluate(() => document.body.dataset.screen), 'home');
  // only part of the song came through: say so in the editor
  await pg.evaluate(() => { dingusBridge.event('shared-url', { text: 'https://youtu.be/ddddddddddd' }); dingusBridge.event('yt-done', { title: 'Short one', short: 65 }); }); await pg.waitForFunction(() => document.body.dataset.screen === 'editor'); await wait(300); assert.match(await pg.$eval('#note', (e) => e.innerText), /only handed over 1:05 of this one/); await shot('editor-short'); await fits('editor short'); await pg.click('#back');
  // marks belong to the song: gone on another one, back when it is opened again
  const again = async (id) => { await pg.evaluate((v) => { dingusBridge.event('shared-url', { text: `https://youtu.be/${v}` }); dingusBridge.event('yt-done', { title: 'Song' }); }, id); await pg.waitForFunction(() => document.body.dataset.screen === 'editor'); await wait(200); return pg.$$eval('#marks button', (b) => b.length); };
  assert.equal(await again('eeeeeeeeeee'), 0); assert.equal(await again('dQw4w9WgXcQ'), 3); assert.ok(await pg.$eval('#undo', (e) => e.disabled)); await pg.click('#back');
  // failure
  await pg.click('#get'); await wait(100); await pg.evaluate(() => dingusBridge.event('yt-error', { message: 'YouTube did not hand over the audio.', log: 'stream: x' })); await wait(200); await shot('home-error'); await pg.click('#copyLog'); assert.match(await pg.evaluate(() => window.__last), /Asking YouTube[\s\S]*stream: x/); await fits('home error'); const [m, h] = await pg.evaluate(() => [document.querySelector('#mascot').getBoundingClientRect().bottom, document.querySelector('#home h1').getBoundingClientRect().top]); assert.ok(h > m - 14, `mascot over headline ${m} ${h}`);
}
const d = await pg.evaluate(async () => (await new OfflineAudioContext(1, 1, 44100).decodeAudioData(await (await fetch('/part')).arrayBuffer())).duration); assert.ok(Math.abs(d - 114) < 1);
assert.deepEqual(errs, []); console.log('UI OK', [...new Set(calls)].join(' ')); await b.close(); srv.close();
