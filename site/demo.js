// The app's own waveform and sound code, with a made-up song in it.
import { Wave } from '../web/ui/wave.js';
import { buildPeaks, context, formatTime, render } from '../web/ui/audio.js';
import { song } from './song.js';

const $ = (id) => document.getElementById(id), MIN = 0.5, MAX = 28;
const KINDS = { ringtone: { a: 12, b: 20, fadeIn: 0, fadeOut: 0.3 }, notification: { a: 12, b: 13.5, fadeIn: 0, fadeOut: 0.3 } };
const sel = { ...KINDS.ringtone }, cuts = {};
let kind = 'ringtone', buf, wave, player = null, turn = 0;

class Track extends Wave { pill() { return null; } } // the bell stands where the slide grip would be

/* the bell: his eyes follow the music, or you */
const EYES = [[$('eyeA'), 126, 60, 9.5], [$('eyeB'), 170, 56, 6.5]], art = $('bell').querySelector('svg');
function look(x, y) { // a point on the page, or nothing for his usual face
  const box = art.getBoundingClientRect(), k = 300 / box.width;
  for (const [eye, cx, cy, r] of EYES) {
    let dx = eye === EYES[0][0] ? 6 : -3, dy = eye === EYES[0][0] ? 6 : -5;
    if (x != null) { dx = (x - box.left) * k - cx; dy = (y - box.top) * k - cy; const d = Math.hypot(dx, dy) || 1, m = Math.min(r, d); dx *= m / d; dy *= m / d; }
    eye.setAttribute('transform', `translate(${dx} ${dy})`);
  }
}
if (matchMedia('(hover:hover)').matches) addEventListener('pointermove', (e) => { if (!player) look(e.clientX, e.clientY); }, { passive: true });

function label(word, s) {
  const text = `${word} ${s.toFixed(1)} s`; if ($('word').textContent === text) return;
  $('word').textContent = text; const w = $('word').getComputedTextLength() || 140;
  $('label').setAttribute('transform', `translate(${(300 - w - 25) / 2} 112)`);
  if (!player) $('bell').setAttribute('aria-label', `Play this ${kind}, ${s.toFixed(1)} seconds`);
}
const shake = () => { $('bell').classList.remove('ding'); void $('bell').offsetWidth; $('bell').classList.add('ding'); };

function stop() {
  turn++; if (player) { player.src.onended = null; try { player.src.stop(); } catch {} player = null; }
  $('bell').classList.remove('on'); wave.head = null; look(); label('Ding', sel.b - sel.a); wave.draw();
}
function run(buffer, { loop = false, offset = 0, base = 0 }) {
  const c = context(), src = c.createBufferSource(), g = c.createGain(); g.gain.value = 0.55; // a web page should not shout
  src.buffer = buffer; src.loop = loop; src.connect(g).connect(c.destination); src.start(0, offset);
  const me = player = { src }, t0 = c.currentTime - offset; let lap = 0;
  $('bell').classList.add('on'); $('bell').setAttribute('aria-label', 'Stop'); shake();
  src.onended = () => { if (player === me) stop(); };
  (function tick() {
    if (player !== me) return;
    const t = c.currentTime - t0, p = loop ? t % buffer.duration : Math.min(t, buffer.duration), n = loop ? Math.floor(t / buffer.duration) : 0;
    if (n > lap) { lap = n; shake(); }
    wave.head = base + p; label('Stop', p); const box = wave.canvas.getBoundingClientRect(); look(box.left + wave.x(wave.head), box.top + box.height / 2);
    wave.draw(); requestAnimationFrame(tick);
  })();
}
async function preview(offset = 0) { // the same render the app saves: a ringtone repeats, a notification sounds once
  stop(); const me = turn; context(); const s = { ...sel }, r = await render(buf, s, true);
  if (me === turn) run(r, { loop: kind === 'ringtone', offset: Math.max(0, offset < 0 ? r.duration + offset : offset), base: s.a });
}

function trim(side, t) {
  if (side === 'a') { sel.a = Math.max(0, Math.min(sel.b - MIN, t)); sel.b = Math.min(sel.b, sel.a + MAX); }
  else { sel.b = Math.min(buf.duration, Math.max(sel.a + MIN, t)); sel.a = Math.max(sel.a, sel.b - MAX); }
  sync();
}
function sync() { $('start').textContent = formatTime(sel.a); $('end').textContent = formatTime(sel.b); if (!player) label('Ding', sel.b - sel.a); wave.draw(); }
const fit = () => { const w = Math.min(buf.duration, Math.max(sel.b - sel.a + 10, wave.w / 60)), m = (sel.a + sel.b) / 2; wave.setView(m - w / 2, m + w / 2); };

async function begin() {
  buf = song(new OfflineAudioContext(1, 1, 44100));
  wave = new Track($('wave'), document.createElement('canvas'), {
    pageScrolls: true, trim, move() {}, grab() {}, pick() {}, tap(t) { stop(); context(); run(buf, { offset: Math.max(0, Math.min(buf.duration - 0.1, t)) }); },
    release(side) { if (player) preview(side === 'b' ? -2 : 0); }
  });
  wave.sel = sel; wave.load(await buildPeaks(buf), buf.duration); fit(); sync();
  new ResizeObserver(fit).observe($('wave'));
  $('bell').onclick = () => (player ? stop() : preview());
  document.querySelectorAll('[data-nudge]').forEach((b) => { const [side, d] = b.dataset.nudge.split(','); b.onclick = () => { trim(side, sel[side] + d * 0.1); wave.show(sel[side]); if (player) preview(side === 'b' ? -2 : 0); }; });
  document.querySelectorAll('[name=kind]').forEach((r) => { r.onchange = () => { cuts[kind] = { ...sel }; kind = r.value; Object.assign(sel, cuts[kind] || KINDS[kind]); stop(); sync(); fit(); }; });
  document.addEventListener('visibilitychange', () => { if (document.hidden && player) stop(); });
  document.fonts.ready.then(() => { $('word').textContent = ''; sync(); wave.resize(); });
  document.documentElement.classList.add('ready');
}
(window.requestIdleCallback || setTimeout)(begin);
