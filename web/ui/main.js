import { context, decode, buildPeaks, render, toPcm16, formatTime, parseTime, RATE } from './audio.js';
import { Wave, shapeOf, shapePath } from './wave.js';
import { call, on } from './native.js';
import { findUrl, videoIdFrom, MAX_MINUTES } from '../engine/url.js';

const $ = (id) => document.getElementById(id);
const icon = (n) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', `#i-${n}`); s.append(u); return s; };
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const KINDS = { ringtone: { len: 25, fadeIn: 0, fadeOut: 1.5, noun: 'ringtone' }, notification: { len: 2.5, fadeIn: 0, fadeOut: 0.3, noun: 'notification' } };
const FADES = [0, 0.3, 0.5, 1, 1.5, 2, 3, 5];
/* global STORE */ // the app store edition: no YouTube code or text at all (see build.mjs)
let info = { platform: 'web', maxSeconds: 180 };
let buf = null, kind = 'ringtone', loud = true, failure = '', lastUrl = '', job = 0, saving = false;

const at = () => document.body.dataset.screen;
function go(name) {
  if (at() === name) return;
  quietSaved();
  document.body.dataset.screen = name;
  if (name === 'home') { $('resume').hidden = !buf; $('resume').lastElementChild.textContent = `Keep cutting ${$('name').value || 'your ding'}`; }
  document.querySelector(`#${name} h1`)?.focus({ preventScroll: true });
  $(name).scrollTop = 0;
}

/* ---------- what this phone remembers about each ding (its outline, who has it) ---------- */

const memo = {
  all() { try { return JSON.parse(localStorage.getItem('dings')) || {}; } catch { return {}; } },
  put(uri, more) { try { const a = this.all(); a[uri] = { ...a[uri], ...more }; localStorage.setItem('dings', JSON.stringify(a)); } catch {} },
  drop(uri) { try { const a = this.all(); delete a[uri]; localStorage.setItem('dings', JSON.stringify(a)); } catch {} },
  give(uri, person) { // one ringtone per person: taking a new one drops the old one
    try { const a = this.all(); for (const k in a) if (a[k].people) a[k].people = a[k].people.filter((p) => p !== person); a[uri] = { ...a[uri], people: [...(a[uri]?.people || []), person] }; localStorage.setItem('dings', JSON.stringify(a)); } catch {}
  }
};

/* ---------- getting audio ---------- */

function hint(text = '', log = '') { failure = log; $('hint').textContent = text; $('failed').hidden = !text || !lastUrl; $('copyLog').hidden = !log; $('copyLog').textContent = 'Copy details'; }
function problem(text, log = '') { clearTimeout(quiet);  go('home'); hint(text, log); }

let began = 0, said = '', trace = [], quiet = 0, slow = 0;
const since = () => ((performance.now() - (trace.t0 || 0)) / 1000).toFixed(1);
const details = (why = '') => [`Dingus ${VERSION}, ${navigator.userAgent}`, lastUrl, ...trace, why].filter(Boolean).join('\n');

function progress(step, f) { // f: 0 to 1, or nothing while there is no telling
  if (step !== said) { $('loadSay').textContent = said = step; trace.push(`${since()} s  ${step}`); } // screen readers hear steps, not every chunk
  let left = '';
  if (f > 0.05 && f < 1) { const s = (performance.now() - began) / 1000; if (s > 2) { const r = s / f - s; if (r > 3) left = `about ${r < 60 ? `${Math.ceil(r / 5) * 5} s` : `${Math.ceil(r / 60)} min`} left`; } }
  $('loadStep').firstElementChild.textContent = step; $('loadStep').lastElementChild.textContent = left;
  $('loading').classList.toggle('wait', f == null);
  if (f == null) $('card').removeAttribute('aria-valuenow'); else $('card').setAttribute('aria-valuenow', Math.round(f * 100));
  $('loading').style.setProperty('--f', Math.min(1, f || 0));
  document.querySelectorAll('#loadBell .pupil').forEach((p, i) => { p.style.transform = `translate(${((f || 0) * 2 - 1) * (i ? 3.4 : 5)}px,${i ? 3 : 4}px)`; }); // he watches it fill
}
function startLoading(title, step) {
  stop(); hint(); said = ''; trace = []; trace.t0 = began = performance.now(); clearTimeout(quiet); clearTimeout(slow);
  $('loadTitle').textContent = title; $('loadBy').textContent = ''; $('loadLog').hidden = true; $('loadLog').textContent = 'Copy details';
  document.querySelectorAll('.art').forEach((i) => { i.hidden = true; i.removeAttribute('src'); });
  let d = ''; for (let i = 0; i < 20; i++) { const h = 26 + 96 * Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.53 + 0.4)); d += `M${i * 15 + 13} ${90 - h / 2}h9v${h}h-9z`; } // a stand-in until the picture arrives
  document.querySelectorAll('#card path').forEach((p) => p.setAttribute('d', d));
  progress(step); go('loading'); return ++job;
}

async function getYoutube(text) {
  if (STORE) return;
  const url = findUrl(text);
  lastUrl = url || '';
  if (!url) { go('home'); hint(text.trim() ? 'That is not a YouTube link.' : 'Paste a YouTube link first.'); $('url').focus(); return; }
  $('url').value = url; $('url').blur();
  const me = startLoading('Finding your video', 'Asking YouTube');
  quiet = setTimeout(() => { if (me !== job) return; call('youtubeCancel').catch(() => {}); job++; problem('The part of Dingus that talks to YouTube did not start. Try again.', details('No answer from the YouTube page')); }, 15000);
  slow = setTimeout(() => { if (me === job && at() === 'loading') $('loadLog').hidden = false; }, 20000);
  try { await call('youtube', { url, job: me }); } catch (e) { if (me === job) problem(e.message); }
}
const mine = (d) => { const ok = at() === 'loading' && (d.job ?? job) === job; if (ok) clearTimeout(quiet); return ok; }; // ignore anything a dropped download still says
if (!STORE) {
const STAGES = { find: 'Asking YouTube', script: 'Reading YouTube\u2019s player', token: 'Passing YouTube\u2019s browser check', open: 'Opening the audio', other: 'Trying another way in', wait: 'Waiting out YouTube\u2019s advert' };
on('yt-log', (d) => trace.push(`${since()} s  ${String(d.text).slice(0, 300)}`));
on('yt-stage', (d) => { if (mine(d) && STAGES[d.name]) progress(STAGES[d.name]); });
on('yt-meta', (d) => { if (!mine(d)) return; if (d.title) $('loadTitle').textContent = d.title; $('loadBy').textContent = d.by || ''; });
on('yt-picture', (d) => { if (mine(d)) document.querySelectorAll('.art').forEach((i) => { i.onload = () => { i.hidden = false; }; i.src = d.src; }); });
on('yt-title', (d) => { if (!mine(d)) return; if (d.title) $('loadTitle').textContent = d.title; began = performance.now(); progress('Downloading'); });
on('yt-progress', (d) => { if (!mine(d)) return; progress('Downloading', d.total ? Math.min(1, d.got / d.total) : null); $('loadStep').firstElementChild.textContent = `${(d.got / 1048576).toFixed(1)}${d.total ? ` of ${(Math.max(d.got, d.total) / 1048576).toFixed(1)}` : ''} MB`; });
on('yt-error', (d) => mine(d) && problem(d.refused ? d.message : `${d.message} Try again, or open a file instead.`, d.refused ? '' : details(d.log || d.message)));
on('yt-done', (d) => mine(d) && open('/media/current', d.title || 'YouTube audio', job, { song: `yt:${videoIdFrom(lastUrl)}`, offset: d.windowStart || 0, from: Math.max(0, (d.wanted || 0) - (d.windowStart || 0)), text: d.short ? `YouTube only handed over ${formatTime(d.short).slice(0, -2)} of this one. Get it again if you need the rest.` : d.partial ? `Long video: this is ${MAX_MINUTES} minutes${d.windowStart ? ` from ${formatTime(d.windowStart).slice(0, -2)}` : ''}. Add &t= to the link to get another part.` : '' }));
on('shared-url', (d) => getYoutube(d.text));
}
const dropDownload = () => { if (!STORE) call('youtubeCancel').catch(() => {}); };
on('shared-file', (d) => { lastUrl = ''; dropDownload(); open('/media/shared', d.name, startLoading(d.name, 'Opening')); });

const length = (src) => new Promise((ok) => { // cheap duration check before decoding everything
  const a = new Audio(); a.preload = 'metadata';
  const end = (v) => { a.removeAttribute('src'); ok(v); };
  a.onloadedmetadata = () => end(a.duration); a.onerror = () => end(NaN); setTimeout(() => end(NaN), 4000); a.src = src;
});

async function open(src, title, me, { from = 0, text = '', song, offset = 0 } = {}) {
  try {
    const got = src === '/media/current'; // already downloaded: leave the picture lit
    progress('Listening to it', got ? 1 : null);
    if (src === '/media/shared') src = await (await fetch(`${src}?${Date.now()}`)).blob();
    if (src instanceof Blob) {
      const u = URL.createObjectURL(src), d = await length(u); URL.revokeObjectURL(u);
      if (d > 20 * 60 && d !== Infinity) throw new Error('That file is over 20 minutes long. Trim it down first.');
    }
    const bytes = src instanceof Blob ? await src.arrayBuffer() : await (await fetch(`${src}?${Date.now()}`)).arrayBuffer();
    if (me !== job) return;
    let b;
    try { b = await decode(bytes); } catch { throw new Error('This phone cannot read the audio in that file.'); }
    if (me !== job) return;
    began = performance.now();
    const pk = await buildPeaks(b, (f) => { if (me === job) progress('Drawing the waveform', got ? 1 : f); });
    if (me !== job) return;
    buf = b; $('editor').classList.toggle('long', b.duration >= 600);
    $('name').value = title.replace(/\.[a-z0-9]{2,4}$/i, '').replace(/\s*[([](official|lyrics?|audio|video|hd|4k|visuali[sz]er)[^)\]]*[)\]]/gi, '').trim().slice(0, 60) || 'Ding';
    cuts = {}; past = []; cue = null; fading(false); note(text); go('editor');
    wave.load(pk, b.duration); loadMarks(song || `file:${title}:${Math.round(b.duration)}`, offset);
    setKind(kind, Math.min(from, Math.max(0, b.duration - 1)));
  } catch (e) { if (me === job) problem(e.message); }
}

/* ---------- editing ---------- */

const sel = { a: 0, b: 1, fadeIn: 0, fadeOut: 0 };
const maxLen = () => Math.min(buf.duration, info.maxSeconds);
const MIN = 0.2;

function note(text, urgent) { $('note').hidden = !text; $('note').setAttribute('role', urgent ? 'alert' : 'status'); $('note').firstElementChild.textContent = text; }
$('note').querySelector('button').onclick = () => { note(''); $('back').focus(); };

const wave = new Wave($('wave'), $('overview'), {
  trim(side, t) { trim(side, t); },
  move(a) { const l = sel.b - sel.a; sel.a = Math.max(0, Math.min(buf.duration - l, a)); sel.b = sel.a + l; sync(); },
  tap(t) { pick(null); listen(t); },
  grab(m) { keep(m); },
  pick(m) { pick(m); hear(m); },
  release(m) { if (player?.cut) preview(m === 'b' ? -2 : 0); }
});
wave.sel = sel;

function trim(side, t) { // pushing past the limit drags the other end along
  const d = buf.duration;
  if (side === 'a') { sel.a = Math.max(0, Math.min(sel.b - MIN, t)); if (sel.b - sel.a > maxLen()) sel.b = sel.a + maxLen(); }
  else { sel.b = Math.min(d, Math.max(sel.a + MIN, t)); if (sel.b - sel.a > maxLen()) sel.a = sel.b - maxLen(); }
  sync();
}

/* ---------- undo: each entry knows how to put one thing back ---------- */

let past = [];
function keep(tag, back) {
  const last = past.at(-1), now = performance.now();
  if (tag !== 'mark' && last?.tag === tag && now - last.at < 1500) { last.at = now; return; } // a run of small nudges is one change
  const old = { ...sel }, k = kind; cue = null; if (!player) wave.head = null;
  past.push({ tag, at: now, back: back || (() => { if (kind !== k) setKind(k); Object.assign(sel, old); wave.show(sel.a); if (player?.cut) preview(); }) });
  if (past.length > 100) past.shift();
  buttons();
}
$('undo').onclick = () => { const p = past.pop(); if (!p) return; p.back(); sync(); buttons(); $('say').textContent = 'Undone'; if (!past.length) $('play').focus({ preventScroll: true }); };

/* ---------- marks: a spot, or a portion, worth finding again ---------- */

let marks = [], song = '', shift = 0, cue = null; // cue: where listening was stopped
const REACT = 0.2; // people press a moment after they hear it
const store = { get() { try { return JSON.parse(localStorage.getItem('marks')) || {}; } catch { return {}; } }, set(v) { try { localStorage.setItem('marks', JSON.stringify(v)); } catch {} } };
function loadMarks(key, offset) {
  song = key; shift = offset;
  marks = (store.get()[key] || []).map((m) => ({ ...m, a: m.a - shift, ...(m.b != null && { b: m.b - shift }) })).filter((m) => m.a >= 0 && (m.b ?? m.a) <= buf.duration + 0.05);
  pick(null); showMarks();
}
function saveMarks() {
  const all = store.get(), away = (all[song] || []).filter((m) => m.a < shift || (m.b ?? m.a) > shift + buf.duration + 0.05); // marks in another part of a long video
  delete all[song]; const list = [...away, ...marks.map((m) => ({ ...m, a: m.a + shift, ...(m.b != null && { b: m.b + shift }) }))];
  if (list.length) all[song] = list;
  for (const k of Object.keys(all).slice(0, -60)) delete all[k]; // the 60 most recent songs
  store.set(all); showMarks();
}
const place = (m) => formatTime(m.a) + (m.b == null ? '' : ` to ${formatTime(m.b)}`);
function showMarks() {
  wave.marks = marks; wave.draw();
  $('marks').replaceChildren(...[...marks].sort((p, q) => p.a - q.a).map((m) => el('li', {}, el('button', { type: 'button', textContent: `Mark ${m.n}, ${place(m)}`, onclick: () => { pick(m); hear(m); $(m.b == null ? 'markStart' : 'markUse').focus(); } }))));
}
function pick(m) {
  if (m) fading(false);
  wave.picked = m; $('markBar').hidden = !m; document.querySelector('.map').hidden = !!m;
  if (m) {
    const spot = m.b == null; $('markAt').textContent = spot ? place(m) : `Mark ${m.n}`; $('markBar').setAttribute('aria-label', `Mark ${m.n}, ${place(m)}`);
    $('markStart').hidden = $('markEnd').hidden = !spot; $('markUse').hidden = spot;
  }
  wave.draw(); if (!m) requestAnimationFrame(() => wave.resize());
}
const hear = (m) => { wave.show(m.a); listen(m.a, m.b); };
const spotNow = () => (player ? Math.max(0, (wave.head ?? 0) - REACT) : cue);
$('mark').onclick = () => {
  const t = spotNow(), m = t == null ? { a: sel.a, b: sel.b } : { a: t };
  const same = marks.find((o) => Math.abs(o.a - m.a) < 0.05 && Math.abs((o.b ?? -1) - (m.b ?? -1)) < 0.05);
  if (same) return pick(same);
  m.n = marks.reduce((x, o) => Math.max(x, o.n), 0) + 1; marks.push(m);
  keep('mark', () => { marks = marks.filter((o) => o !== m); if (wave.picked === m) pick(null); saveMarks(); });
  saveMarks(); if (!player) pick(m); // while it plays, stay out of the way
  $('say').textContent = `Mark ${m.n}, ${place(m)}`; buttons();
};
$('markGone').onclick = () => { const m = wave.picked; marks = marks.filter((o) => o !== m); keep('mark', () => { marks.push(m); saveMarks(); pick(m); }); pick(null); saveMarks(); $('undo').focus({ preventScroll: true }); $('say').textContent = `Mark ${m.n} removed`; };
$('markShut').onclick = () => { pick(null); $('mark').focus({ preventScroll: true }); };
const MARKED = { markStart: (m) => { const l = sel.b - sel.a; sel.a = Math.min(m.a, buf.duration - MIN); if (sel.b - sel.a < MIN || sel.b - sel.a > maxLen()) sel.b = Math.min(buf.duration, sel.a + l); }, // past the end: the cut moves along
  markEnd: (m) => { const l = sel.b - sel.a; sel.b = Math.max(m.a, MIN); if (sel.b - sel.a < MIN || sel.b - sel.a > maxLen()) sel.a = Math.max(0, sel.b - l); },
  markUse: (m) => { sel.a = m.a; sel.b = Math.min(m.b, m.a + maxLen()); } };
for (const id in MARKED) $(id).onclick = () => { stop(); keep(id); MARKED[id](wave.picked); sync(); wave.fit(); preview(id === 'markEnd' ? -2 : 0); };

function buttons() { // what Undo and Mark would do right now
  const spot = !!player || cue != null;
  $('undo').disabled = !past.length;
  if ($('mark').dataset.spot === String(spot)) return;
  $('mark').dataset.spot = spot; $('mark').lastElementChild.textContent = spot ? 'Mark spot' : 'Mark cut';
}

function fading(on) { $('editor').classList.toggle('fading', on); $('fades').setAttribute('aria-expanded', on); }
$('fades').onclick = () => { const on = !$('editor').classList.contains('fading'); if (on) pick(null); fading(on); };

let cuts = {}; // each kind keeps its own cut of this song
function setKind(k, from) {
  if (from == null) cuts[kind] = { ...sel }; cue = null;
  const p = KINDS[k], kept = from == null && cuts[k];
  from ??= sel.a; kind = k;
  if (kept) Object.assign(sel, kept); else {
  sel.a = from; sel.b = Math.min(buf.duration, from + Math.min(p.len, maxLen()));
  if (sel.b - sel.a < Math.min(p.len, buf.duration)) sel.a = Math.max(0, sel.b - p.len);
  sel.fadeIn = p.fadeIn; sel.fadeOut = p.fadeOut;
  }
  document.querySelectorAll('.kinds button').forEach((b) => { b.setAttribute('aria-checked', b.dataset.kind === k); b.tabIndex = b.dataset.kind === k ? 0 : -1; });
  $('save').textContent = `Save ${p.noun}`;
  stop(); sync(); wave.fit();
}

function sync() {
  const live = document.activeElement;
  if (live !== $('start')) $('start').value = formatTime(sel.a);
  if (live !== $('end')) $('end').value = formatTime(sel.b);
  for (const f of ['fadeIn', 'fadeOut']) $(f).value = String(sel[f]);
  if (!player) label('Ding', sel.b - sel.a);
  wave.draw();
}

for (const f of ['fadeIn', 'fadeOut']) {
  $(f).append(...FADES.map((v) => new Option(v ? `${v} s` : 'off', String(v))));
  $(f).onchange = () => { keep(f); sel[f] = +$(f).value; sync(); replay(f === 'fadeOut' ? 'b' : 'a'); };
}
$('loud').onchange = () => { loud = !!$('loud').value; replay('a'); };
for (const [id, side] of [['start', 'a'], ['end', 'b']]) {
  $(id).addEventListener('focus', () => $(id).select());
  $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') $(id).blur(); });
  $(id).addEventListener('change', () => { const t = parseTime($(id).value); if (t != null) { keep(id); trim(side, t); wave.show(sel[side]); replay(side); } });
  $(id).addEventListener('blur', () => setTimeout(sync));
}
document.querySelectorAll('[data-nudge]').forEach((b) => {
  const [id, d] = b.dataset.nudge.split(','), side = id === 'start' ? 'a' : 'b';
  let timer = 0, held = false, x = 0, y = 0; const step = () => { keep(b.dataset.nudge); trim(side, sel[side] + d * 0.1); wave.show(sel[side]); };
  b.addEventListener('click', () => { if (!held) { step(); replay(side); } held = false; }); // on letting go, so a brush past does nothing
  b.addEventListener('pointerdown', (e) => { held = false; x = e.clientX; y = e.clientY; clearTimeout(timer); timer = setTimeout(function again() { held = true; step(); timer = setTimeout(again, 60); }, 450); });
  b.addEventListener('pointermove', (e) => { if (timer && !held && Math.hypot(e.clientX - x, e.clientY - y) > 10) { clearTimeout(timer); timer = 0; } });
  b.addEventListener('contextmenu', (e) => e.preventDefault());
  for (const t of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(t, () => { clearTimeout(timer); timer = 0; if (held && t !== 'pointerleave') replay(side); });
});
const replay = (side) => { if (player?.cut) preview(side === 'b' ? -2 : 0); };
document.querySelectorAll('.kinds button').forEach((b) => {
  b.onclick = () => { if (b.dataset.kind !== kind) setKind(b.dataset.kind); };
  b.onkeydown = (e) => { if (/^Arrow/.test(e.key)) { e.preventDefault(); const o = b.nextElementSibling || b.previousElementSibling; o.focus(); o.click(); } };
});
$('zoomIn').onclick = () => wave.zoom(0.5); $('zoomOut').onclick = () => wave.zoom(2);
$('name').onkeydown = (e) => { if (e.key === 'Enter') $('name').blur(); };

/* ---------- the bell plays it ---------- */

let player = null, token = 0;
function label(word, seconds) {
  const text = `${word} ${seconds.toFixed(1)} s`;
  if ($('playText').textContent === text) return;
  $('playText').textContent = text;
  const w = $('playText').getComputedTextLength() || 140;
  $('playLabel').setAttribute('transform', `translate(${(300 - w - 25) / 2} 112)`);
  if (!player) $('play').setAttribute('aria-label', `Play it as it will ring, ${seconds.toFixed(1)} seconds`);
}
function eyes(f) { // idle: pointing nowhere useful. Playing: following the sound.
  const [ax, ay, bx, by] = f == null ? [6, 6, -3, -5] : [(f * 2 - 1) * 9.5, 3, (f * 2 - 1) * 6.5, 2];
  $('pupilA').setAttribute('transform', `translate(${ax} ${ay})`); $('pupilB').setAttribute('transform', `translate(${bx} ${by})`);
}
function shake(b) { b.classList.remove('ding'); void b.offsetWidth; b.classList.add('ding'); }
function stop() {
  token++; cue = player && !player.cut && wave.head < player.until - 0.05 ? wave.head : null; // stopped partway through listening: remember the spot
  if (player) { player.src.onended = null; try { player.src.stop(); } catch {} player = null; }
  $('play').classList.remove('on'); wave.head = cue; buttons(); eyes(); label('Ding', sel.b - sel.a); wave.draw();
}
function run(buffer, { loop = false, cut = false, offset = 0, base = 0, until = buffer.duration }) {
  const c = context(), src = c.createBufferSource();
  src.buffer = buffer; src.loop = loop; src.connect(c.destination); if (loop) src.start(0, offset); else src.start(0, offset, until - offset);
  const me = player = { src, loop, cut, until, t0: c.currentTime - offset, base, dur: buffer.duration };
  let lap = 0, was = null; wave.head = base + offset; buttons();
  $('play').classList.add('on'); $('play').setAttribute('aria-label', 'Stop'); shake($('play'));
  src.onended = () => { if (player === me) stop(); };
  (function tick() {
    if (player !== me) return;
    const t = c.currentTime - me.t0, p = loop ? t % me.dur : t, n = loop ? Math.floor(t / me.dur) : 0;
    if (n > lap) { lap = n; shake($('play')); } // one shake each time it comes round
    wave.head = base + p;
    if (!cut && !wave.points.size && was <= wave.view.b && wave.head > wave.view.b) { const w = wave.view.b - wave.view.a; wave.setView(wave.head - w * 0.08, wave.head + w * 0.92); } // turn the page
    was = wave.head; label('Stop', p); eyes(p / me.dur); wave.draw(); requestAnimationFrame(tick);
  })();
}
async function preview(offset = 0) { // the exact audio that will be saved: a ringtone repeats as it would on a call, a notification sounds once
  stop(); const me = token; context();
  const s = { ...sel }, r = await render(buf, s, loud);
  if (me === token) run(r, { cut: true, loop: kind === 'ringtone', offset: offset < 0 ? Math.max(0, r.duration + offset) : offset, base: s.a });
}
function listen(t, until = buf.duration) { stop(); context(); run(buf, { offset: Math.max(0, Math.min(buf.duration - 0.05, t)), until }); }
$('play').onclick = () => (player ? stop() : preview());
document.addEventListener('visibilitychange', () => { if (document.hidden) { stop(); quietSaved(); reallyDelete(); } else loadTones(); }); // ringtones may have changed in Settings

function bell() { // the mascot's own ding
  const c = context(), t = c.currentTime + 0.01, out = c.createGain(); out.gain.value = 0.35; out.connect(c.destination);
  [[1, 1, 1.6], [2.01, 0.5, 1.1], [2.98, 0.35, 0.8], [4.2, 0.22, 0.4], [5.43, 0.12, 0.25]].forEach(([k, v, d]) => {
    const o = c.createOscillator(), g = c.createGain(); o.frequency.value = 1318 * k;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v * 0.5, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(g).connect(out); o.start(t); o.stop(t + d);
  });
}
$('mascot').onclick = () => { shake($('mascot')); bell(); };

/* ---------- saving ---------- */

const b64 = (bytes) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = () => no(r.error); r.readAsDataURL(new Blob([bytes])); });

$('save').onclick = async () => {
  if (saving) return;
  saving = true; stop(); note(''); $('save').setAttribute('aria-busy', 'true'); $('save').textContent = 'Saving...';
  $('editor').inert = true;
  const cut = { ...sel }, as = kind, peaks = wave.peaks, me = job, from = song; // what was on screen when Save was pressed
  try {
    const name = $('name').value.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/^\.+/, '').replace(/\s+/g, ' ').trim() || 'Ding';
    const r = await render(buf, cut, loud), pcm = toPcm16(r);
    await call('saveBegin', { name, kind: as, rate: RATE, channels: r.numberOfChannels });
    for (let i = 0; i < pcm.length; i += 524288) await call('saveChunk', { b64: await b64(pcm.subarray(i, i + 524288)) });
    const tone = await call('saveEnd');
    memo.put(tone.uri, { shape: shapeOf(peaks, cut), people: [], video: !STORE && from.startsWith('yt:') ? from.slice(3) : '' });
    loadTones(); if (at() === 'editor' && me === job) who(tone, true);
  } catch (e) { note(`Not saved. ${e.message}`, true); }
  saving = false; $('editor').inert = false; $('save').removeAttribute('aria-busy'); $('save').textContent = `Save ${KINDS[kind].noun}`;
};

/* ---------- who gets it ---------- */

let tone = null, fresh = false;
function who(t, isNew) {
  tone = t; fresh = isNew;
  const ring = t.kind === 'ringtone', ios = info.platform === 'ios';
  $('who').classList.toggle('old', !isNew);
  $('whoBack').setAttribute('aria-label', isNew ? 'Back to the editor' : 'Back');
  $('whoName').textContent = isNew ? `${t.name} is saved.` : t.name;
  $('whoWhere').textContent = `In Files, look in ${t.folder}.`;
  $('result').textContent = '';
  const pick = $('pick'); pick.classList.toggle('steps', ios);
  if (ios) {
    pick.replaceChildren(
      el('ol', {}, ...[ 'Tap the button below.', 'Choose Use as Ringtone.', ring ? 'For one person, open them in Contacts, tap Edit, then Ringtone.' : 'Open a person in Contacts, tap Edit, then Text Tone.' ].map((s) => el('li', {}, el('span', { textContent: s })))),
      act('share', el('button', { type: 'button', className: 'go', textContent: 'Hand it to iPhone' })));
  } else {
    const people = memo.all()[t.uri]?.people || [];
    pick.replaceChildren(
      act('default', el('button', { type: 'button', className: `arch${t.current ? ' set' : ''}` }, icon(t.current ? 'check' : ring ? 'phone' : 'chat'), el('span', { textContent: ring ? 'Everyone who calls' : 'Every notification' }))),
      ring ? act('contact', el('button', { type: 'button', className: `arch${people.length ? ' set' : ''}` }, icon(people.length ? 'check' : 'person'), el('span', { textContent: named(people) || 'One person' })))
        : texts(el('button', { type: 'button', className: 'arch' }, icon('person'), el('span', { textContent: 'One person\u2019s texts' }))));
  }
  const row = (method, i, title, small) => act(method, el('button', { type: 'button' }, icon(i), el('span', {}, title, el('small', { textContent: small }))));
  const used = [t.current ? (ring ? 'everyone who calls' : 'every notification') : '', ...(memo.all()[t.uri]?.people || [])].filter(Boolean), video = memo.all()[t.uri]?.video;
  const bin = el('button', { type: 'button', onclick: () => remove(t) }, icon('bin'), el('span', {}, 'Delete this ding', el('small', { textContent: used.length ? `In use for ${named(used)}` : 'You get a moment to undo' })));
  const watch = STORE ? '' : el('button', { type: 'button', onclick: async () => { $('result').textContent = ''; try { await call('video', { video }); } catch (e) { $('result').textContent = e.message; } } }, icon('video'), el('span', {}, 'Watch on YouTube', el('small', { textContent: 'The video this came from' })));
  $('extras').replaceChildren(...(!STORE && video && !isNew ? [watch] : []), row('copy', 'folder', 'Copy to a folder or drive', 'Proton Drive, Google Drive and others'), ...(ios ? [] : [row('share', 'share', 'Share to an app', 'If your drive is not listed')]), ...(isNew ? [] : [bin]));
  go('who');
}
const named = (p) => (p.length > 2 ? `${p[0]} and ${p.length - 1} more` : p.join(' and '));
function texts(button) { // the steps come first, because the settings screen will cover them
  act('messages', button); const leave = button.onclick;
  button.onclick = () => {
    $('result').textContent = `On the next screen: tap Conversations, pick the person, tap Sound, then choose ${tone.name}.`;
    button.lastChild.textContent = 'Open message settings'; button.onclick = async () => { const s = $('result').textContent; await leave(); if (!$('result').textContent) $('result').textContent = s; };
    $('result').scrollIntoView({ block: 'nearest' });
  };
  return button;
}
function act(method, button) {
  button.onclick = async () => {
    if (button.disabled) return;
    button.disabled = true; $('result').textContent = '';
    try {
      const r = await call(method, { uri: tone.uri, kind: tone.kind, name: tone.name });
      $('result').textContent = r?.message || '';
      if (r?.set) {
        if (method === 'default') tone.current = true;
        if (r.who) { memo.give(tone.uri, r.who); button.lastChild.textContent = named(memo.all()[tone.uri]?.people || [r.who]); $('result').textContent = `${r.message} Tap again to add someone else.`; }
        button.classList.add('set'); button.querySelector('svg use')?.setAttribute('href', '#i-check');
        loadTones();
      }
    } catch (e) { $('result').textContent = e.message; }
    button.disabled = false; button.focus({ preventScroll: true });
    if ($('result').textContent) $('result').scrollIntoView({ block: 'nearest' });
  };
  return button;
}
$('done').onclick = () => go('home');
$('whoBack').onclick = () => go(fresh && buf ? 'editor' : 'home');

/* ---------- the saved list ---------- */

let heard = null, asks = 0; // the saved ding that is playing
function quietSaved() {
  asks++;
  const h = heard; heard = null; if (!h) return;
  try { h.src?.stop(); } catch {}
  h.li.classList.remove('live'); h.button.classList.remove('on'); h.button.setAttribute('aria-label', `Play ${h.name}`); h.button.querySelector('use').setAttribute('href', '#i-play');
  h.lit?.style.removeProperty('clip-path');
}
async function hearSaved(t, li, button) {
  const again = heard?.button === button; stop(); quietSaved(); $('toneSay').textContent = ''; if (again) return;
  const me = heard = { li, button, name: t.name, lit: li.querySelector('.now') }, ask = asks, c = context();
  button.classList.add('on'); button.setAttribute('aria-label', `Stop ${t.name}`); button.querySelector('use').setAttribute('href', '#i-stop');
  try {
    const r = await fetch(`/media/saved?uri=${encodeURIComponent(t.uri)}`); if (!r.ok) throw new Error();
    const b = await c.decodeAudioData(await r.arrayBuffer()); if (ask !== asks) return;
    me.src = c.createBufferSource(); me.src.buffer = b; me.src.connect(c.destination); me.src.onended = () => { if (heard === me) quietSaved(); }; me.src.start();
    const t0 = c.currentTime; (function tick() { if (heard !== me) return; me.lit?.style.setProperty('clip-path', `inset(0 ${100 - Math.min(100, (c.currentTime - t0) / b.duration * 100)}% 0 0)`); requestAnimationFrame(tick); })();
  } catch { if (ask === asks) { quietSaved(); $('toneSay').textContent = `${t.name} would not play. It may have been moved or deleted in Files.`; } }
}

let going = null; // a ding on its way out: hidden at once, deleted a little later, so Undo is only a matter of not doing it
function remove(t) {
  reallyDelete(); going = { t, timer: setTimeout(reallyDelete, 8000) };
  $('gone').hidden = false; $('gone').firstElementChild.textContent = `${t.name} is deleted.`; go('home'); loadTones();
}
async function reallyDelete() {
  const g = going; if (!g || g.done) return;
  g.done = true; clearTimeout(g.timer); $('gone').hidden = true;
  try { await call('delete', { uri: g.t.uri }); memo.drop(g.t.uri); } catch (e) { $('toneSay').textContent = `${g.t.name} was not deleted. ${e.message}`; }
  if (going === g) going = null; loadTones();
}
$('unGone').onclick = () => { const g = going; if (!g || g.done) return; clearTimeout(g.timer); going = null; $('gone').hidden = true; loadTones(); };

async function loadTones() {
  try {
    const list = (await call('tones')).filter((t) => t.uri !== going?.t.uri), notes = memo.all();
    quietSaved();
    $('tones').hidden = !list.length && !$('toneSay').textContent;
    $('toneList').replaceChildren(...list.map((t) => {
      const m = notes[t.uri] || {}, ring = t.kind === 'ringtone';
      const has = [t.current ? (ring ? 'Everyone who calls' : 'Every notification') : '', ...(m.people || [])].filter(Boolean).join(', ') || (ring ? 'Ringtone' : 'Notification');
      const b = el('button', { type: 'button', className: 'open', onclick: () => who(t, false) }, el('span', { textContent: t.name }));
      b.firstChild.append(el('small', { textContent: has }));
      if (m.shape) { // pale all along, with the played part drawn over it
        const s = icon('x'); s.setAttribute('viewBox', '0 0 92 42'); s.innerHTML = '';
        for (const k of ['was', 'now']) { const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', shapePath(m.shape, 92, 42)); p.setAttribute('class', k); s.append(p); }
        b.append(s);
      }
      const play = el('button', { type: 'button', className: 'hear', ariaLabel: `Play ${t.name}` }, icon('play')), li = el('li', {}, b, play);
      play.onclick = () => hearSaved(t, li, play);
      return li;
    }));
  } catch { $('tones').hidden = true; }
}

/* ---------- home ---------- */

if (!STORE) {
$('urlForm').onsubmit = (e) => { e.preventDefault(); getYoutube($('url').value); };
$('url').oninput = () => hint();
$('paste').onclick = async () => { try { const { text } = await call('paste'); hint(); if (text) $('url').value = findUrl(text) || text.trim(); else { lastUrl = ''; hint('Nothing is copied yet. Copy a link in YouTube first.'); } } catch (e) { hint(e.message); } };
$('retry').onclick = () => getYoutube(lastUrl);
}
if (STORE) $('privacy').onclick = async () => { try { await call('privacy'); } catch (e) { hint(e.message); } };
$('openFile').onclick = () => $('file').click();
$('file').onchange = () => { const f = $('file').files[0]; $('file').value = ''; if (f) { lastUrl = ''; open(f, f.name, startLoading(f.name, 'Opening')); } };
$('copyLog').onclick = async () => { try { await call('copyText', { text: failure }); $('copyLog').textContent = 'Copied'; } catch (e) { hint(e.message); } };
$('loadLog').onclick = async () => { try { await call('copyText', { text: details('Still going') }); $('loadLog').textContent = 'Copied'; } catch {} };
$('cancel').onclick = () => { job++; dropDownload(); go('home'); };
$('back').onclick = () => { stop(); go('home'); }; // closing keeps the cut
$('resume').onclick = () => { go('editor'); wave.resize(); };
on('back', () => {
  if (at() === 'home') return false;
  ({ editor: $('back'), loading: $('cancel'), who: $('whoBack') })[at()].click();
  return true;
});

(async () => {
  try { info = await call('info'); } catch {}
  document.documentElement.classList.add(info.platform);
  eyes(); await loadTones(); call('ready').catch(() => {});
})();
