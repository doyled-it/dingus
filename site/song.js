// "Night shift melody": a made-up tune, so the page has something of its own to cut. Quiet, building, loud, quiet again.
const RATE = 22050, BEAT = 0.5; // 120 beats a minute: a bar is 2 seconds
const hz = (n) => 440 * 2 ** ((n - 69) / 12);

export function song(ctx) {
  const len = 32 * RATE, d = new Float32Array(len);
  const note = (at, n, vol, ring, tone) => { // a plucked note; tone is how much of each overtone it has
    const i0 = Math.round(at * RATE), end = Math.min(len, i0 + Math.round(ring * 3.2 * RATE)), w = 2 * Math.PI * hz(n) / RATE;
    for (let i = i0; i < end; i++) {
      const t = (i - i0) / RATE, e = vol * Math.min(1, t / 0.004) * Math.exp(-t / ring), p = w * (i - i0);
      let s = Math.sin(p); for (let k = 0; k < tone.length; k++) s += tone[k] * Math.sin(p * (k + 2)) * Math.exp(-t * (k + 1) * 3);
      d[i] += s * e;
    }
  };
  const kick = (at, vol) => { let p = 0; for (let i = 0, o = Math.round(at * RATE); i < 0.28 * RATE && o + i < len; i++) { const t = i / RATE; p += 2 * Math.PI * (48 + 110 * Math.exp(-t * 34)) / RATE; d[o + i] += Math.sin(p) * vol * Math.exp(-t * 13); } };
  let seed = 7; const noise = () => { seed = (seed * 16807) % 2147483647; return seed / 1073741823.5 - 1; };
  const clap = (at, vol) => { for (let i = 0, o = Math.round(at * RATE); i < 0.16 * RATE && o + i < len; i++) { const t = i / RATE; d[o + i] += noise() * vol * (Math.exp(-t * 30) + 0.7 * Math.exp(-Math.abs(t - 0.018) * 260)); } };

  const pluck = [0.5, 0.24, 0.1], bell = [0.1, 0.45, 0, 0.2], bass = [0.55, 0.3, 0.12];
  const chords = [[57, 60, 64, 69], [53, 57, 60, 65], [48, 55, 60, 64], [55, 59, 62, 67]], low = [33, 29, 36, 31];
  const tune = [[0, 76], [0.75, 74], [1.5, 72], [2, 74], [2.5, 76], [3.5, 69], [4, 72], [4.75, 74], [5.5, 72], [6, 69], [7, 67], [8, 76], [8.75, 79], [9.5, 81], [10, 79], [10.5, 76], [11.5, 74], [12, 74], [12.75, 76], [13.5, 74], [14, 71], [15, 67]];
  for (let bar = 0; bar < 16; bar++) {
    const c = chords[bar % 4], at = bar * 2, loud = bar >= 6 && bar < 12, build = bar >= 4 && bar < 6, vol = loud ? 0.17 : build ? 0.14 : bar >= 12 ? 0.11 * (17 - bar) / 5 : 0.07 + bar * 0.012;
    for (let i = 0; i < 8; i++) note(at + i * BEAT / 2, c[[0, 2, 1, 3, 2, 1, 3, 2][i]] + (loud ? 12 : 0), vol, 0.28, pluck);
    if (build) for (let i = 0; i < 4 * (bar - 3); i++) clap(at + i * 2 / (4 * (bar - 3)), 0.05 + 0.02 * i);
    if (loud) {
      for (let b = 0; b < 4; b++) { kick(at + b * BEAT, 0.62); note(at + b * BEAT + BEAT / 2, low[bar % 4] + 12, 0.34, 0.2, bass); if (b % 2) clap(at + b * BEAT, 0.2); }
      for (const n of c) note(at, n, 0.08, 0.9, pluck);
    }
  }
  for (let r = 0; r < 2; r++) for (const [b, n] of tune) if (12 + r * 8 + b * BEAT < 24) note(12 + r * 8 + b * BEAT, n, 0.3, 0.34, bell);
  for (const [b, n] of tune.slice(0, 11)) note(24 + b, n - 12, 0.12, 0.5, bell);

  const b = ctx.createBuffer(1, len, RATE), out = b.getChannelData(0);
  for (let i = 0; i < len; i++) out[i] = Math.tanh(d[i] * 1.1) * Math.min(1, (len - i) / RATE); // rounds off the loudest hits and lets the end go
  return b;
}
