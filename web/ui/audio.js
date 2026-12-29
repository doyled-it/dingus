// Decoding, peaks, rendering. The preview and the saved file come from the same render.
export const RATE = 44100;
const BLOCK = 128;
const EDGE = 0.004; // shortest fade, so cuts never click

let ctx;
export function context() {
  ctx ??= new (window.AudioContext || window.webkitAudioContext)({ sampleRate: RATE });
  if (ctx.state !== 'running') ctx.resume();
  return ctx;
}

export const decode = (bytes) => new OfflineAudioContext(1, 1, RATE).decodeAudioData(bytes);

export async function buildPeaks(buf, onProgress) {
  const chans = Array.from({ length: Math.min(2, buf.numberOfChannels) }, (_, i) => buf.getChannelData(i));
  const n = Math.ceil(buf.length / BLOCK);
  const lo = new Float32Array(n), hi = new Float32Array(n);
  const step = Math.min(16, Math.max(1, Math.floor(buf.length * chans.length / 4e6))); // sample budget for slow engines
  let max = 1e-6, t = performance.now();
  for (let b = 0; b < n; b++) {
    let l = 0, h = 0;
    const end = Math.min(buf.length, (b + 1) * BLOCK);
    for (const d of chans) for (let i = b * BLOCK; i < end; i += step) { const v = d[i]; if (v < l) l = v; else if (v > h) h = v; }
    lo[b] = l; hi[b] = h;
    if (h > max) max = h; if (-l > max) max = -l;
    if ((b & 1023) === 0 && performance.now() - t > 24) {
      onProgress?.(b / n);
      await new Promise((r) => setTimeout(r));
      t = performance.now();
    }
  }
  const levels = [{ size: BLOCK, lo, hi }];
  while (levels.at(-1).lo.length > 2048) {
    const p = levels.at(-1), m = Math.ceil(p.lo.length / 4);
    const l = new Float32Array(m), h = new Float32Array(m);
    for (let i = 0; i < p.lo.length; i++) { const j = i >> 2; if (p.lo[i] < l[j]) l[j] = p.lo[i]; if (p.hi[i] > h[j]) h[j] = p.hi[i]; }
    levels.push({ size: p.size * 4, lo: l, hi: h });
  }
  return { levels, max, data: chans[0], rate: buf.sampleRate, length: buf.length };
}

export function peakRange(pk, a, b) { // sample range -> [min, max]
  if (b - a < BLOCK * 2) {
    let l = 0, h = 0;
    for (let i = Math.max(0, a | 0), e = Math.min(pk.length, Math.ceil(b)); i < e; i++) { const v = pk.data[i]; if (v < l) l = v; if (v > h) h = v; }
    return [l, h];
  }
  let lv = pk.levels[0];
  for (const c of pk.levels) if (c.size * 2 <= b - a) lv = c;
  let l = 0, h = 0;
  for (let i = Math.max(0, Math.floor(a / lv.size)), e = Math.min(lv.lo.length, Math.ceil(b / lv.size)); i < e; i++) { if (lv.lo[i] < l) l = lv.lo[i]; if (lv.hi[i] > h) h = lv.hi[i]; }
  return [l, h];
}

export function fades(sel) { // clamp so the two fades never overlap
  const len = sel.b - sel.a;
  let i = Math.max(EDGE, sel.fadeIn), o = Math.max(EDGE, sel.fadeOut);
  if (i + o > len) { const k = len / (i + o); i *= k; o *= k; }
  return { i, o };
}

export function envelope(sel, t) {
  const { i, o } = fades(sel);
  return Math.max(0, Math.min(1, (t - sel.a) / i, (sel.b - t) / o));
}

export async function render(buf, sel, loud) {
  const len = Math.max(1, Math.round((sel.b - sel.a) * RATE)), ch = Math.min(2, buf.numberOfChannels);
  const { i, o } = fades(sel), dur = len / RATE;
  const pass = (gain) => {
    const off = new OfflineAudioContext(ch, len, RATE), src = off.createBufferSource(), g = off.createGain();
    src.buffer = buf;
    g.gain.setValueAtTime(0, 0);
    g.gain.linearRampToValueAtTime(gain, i);
    g.gain.setValueAtTime(gain, Math.max(i, dur - o));
    g.gain.linearRampToValueAtTime(0, dur);
    src.connect(g).connect(off.destination);
    src.start(0, sel.a, dur);
    return off.startRendering();
  };
  const out = await pass(1);
  if (!loud) return out;
  let max = 0;
  for (let c = 0; c < ch; c++) { const d = out.getChannelData(c); for (let k = 0; k < len; k++) { const v = d[k] < 0 ? -d[k] : d[k]; if (v > max) max = v; } }
  if (max < 1e-4) return out;
  return pass(0.891 / max); // -1 dBFS
}

export function toPcm16(buf) {
  const ch = buf.numberOfChannels, out = new Int16Array(buf.length * ch);
  for (let c = 0; c < ch; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0, j = c; i < d.length; i++, j += ch) { const v = d[i] * 32767; out[j] = v > 32767 ? 32767 : v < -32768 ? -32768 : Math.round(v); }
  }
  return out;
}

export function formatTime(s) {
  s = Math.max(0, Math.round(s * 10) / 10);
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`;
}

export function parseTime(text) {
  const p = String(text).trim().replace(',', '.').split(':');
  if (!p.length || p.length > 3 || p.some((x) => !/^\d*\.?\d+$|^\d+\.$/.test(x))) return null;
  return p.reduce((a, x) => a * 60 + parseFloat(x), 0);
}
