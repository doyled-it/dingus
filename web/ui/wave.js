// Waveform canvas. Only the two knobs and the pill on top can change the cut, and only by dragging them.
// Everywhere else: drag to scroll, pinch to zoom, tap to listen from that point. Tap a flag to open that mark.
import { peakRange, envelope } from './audio.js';

const TOP = 26, FOOT = 52, KNOB = 22, GRAB = 32, SLIP = 9, COL = 6, EDGE = 30, FLAG = 29;

// Smooth closed outline through mirrored heights: the fat wobbly blob.
function blob(g, pts, mid) {
  g.beginPath();
  for (const s of [-1, 1]) {
    const p = s < 0 ? pts : [...pts].reverse();
    p.forEach(([x, a], i) => {
      const y = mid + s * a;
      if (!i) return s < 0 ? g.moveTo(x, y) : g.lineTo(x, y);
      const m = (p[i - 1][0] + x) / 2;
      g.bezierCurveTo(m, mid + s * p[i - 1][1], m, y, x, y);
    });
  }
  g.closePath(); g.fill();
}
const loudness = (pk, a, b) => { const [l, h] = peakRange(pk, a, b); return Math.pow(Math.max(h, -l) / pk.max, 1.35); };

// Small outline for the saved list, as an SVG path.
export function shapeOf(pk, sel, n = 18) {
  const step = (sel.b - sel.a) / n;
  return Array.from({ length: n }, (_, i) => { const t = sel.a + i * step; return +(loudness(pk, t * pk.rate, (t + step) * pk.rate) * envelope(sel, t + step / 2)).toFixed(2); });
}
export function shapePath(v, w, h) {
  const pts = v.map((a, i) => [i / (v.length - 1) * w, 1.5 + a * (h / 2 - 2)]);
  let d = '';
  for (const s of [-1, 1]) (s < 0 ? pts : [...pts].reverse()).forEach(([x, a], i, p) => {
    const y = h / 2 + s * a;
    if (!i) { d += `${s < 0 ? 'M' : 'L'}${x} ${y}`; return; }
    const m = (p[i - 1][0] + x) / 2;
    d += `C${m} ${h / 2 + s * p[i - 1][1]} ${m} ${y} ${x} ${y}`;
  });
  return `${d}Z`;
}

export class Wave {
  constructor(canvas, overview, on) {
    Object.assign(this, { canvas, overview, on, view: { a: 0, b: 1 }, sel: { a: 0, b: 1, fadeIn: 0, fadeOut: 0 }, head: null, dur: 0, marks: [], picked: null });
    this.points = new Map();
    this.g = canvas.getContext('2d'); this.og = overview.getContext('2d');
    const again = () => { this.css = null; this.fills = null; this.ovCache = null; this.resize(); };
    new ResizeObserver(again).observe(canvas); new ResizeObserver(again).observe(overview);
    for (const t of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) canvas.addEventListener(t, (e) => this[t](e));
    canvas.addEventListener('wheel', (e) => {
      if (on.pageScrolls && !e.ctrlKey && Math.abs(e.deltaY) >= Math.abs(e.deltaX)) return; // on the website, a wheel moves the page
      e.preventDefault();
      if (e.ctrlKey || Math.abs(e.deltaY) > Math.abs(e.deltaX)) this.zoom(Math.exp(e.deltaY * 0.002), this.time(e.offsetX));
      else this.scroll(e.deltaX * this.spp);
    }, { passive: false });
    const ov = (e) => {
      if (!this.peaks) return;
      if (e.type === 'pointerdown') overview.setPointerCapture(e.pointerId); else if (!e.buttons) return;
      const c = e.offsetX / overview.clientWidth * this.dur, w = this.view.b - this.view.a;
      this.setView(c - w / 2, c + w / 2);
    };
    overview.addEventListener('pointerdown', ov); overview.addEventListener('pointermove', ov);
  }

  load(peaks, dur) { this.peaks = peaks; this.dur = dur; this.view = { a: 0, b: dur }; this.ovCache = null; this.resize(); }
  get w() { return this.canvas.clientWidth || 1; }
  get h() { return this.canvas.clientHeight || 1; }
  get spp() { return (this.view.b - this.view.a) / this.w; }
  x(t) { return (t - this.view.a) / this.spp; }
  time(x) { return this.view.a + x * this.spp; }

  resize() {
    const r = Math.min(3, devicePixelRatio || 1);
    for (const [c, g] of [[this.canvas, this.g], [this.overview, this.og]]) { c.width = Math.round(c.clientWidth * r); c.height = Math.round(c.clientHeight * r); g.setTransform(r, 0, 0, r, 0, 0); }
    this.draw();
  }

  setView(a, b) {
    // The song may stop a little short of either side, so a cut at its very start or end still has room for its handle.
    const out = EDGE / Math.max(200, this.w), w = Math.min(this.dur / (1 - 2 * out), Math.max(0.05, b - a));
    a = Math.max(-out * w, Math.min(this.dur - w + out * w, a));
    this.view = { a, b: a + w }; this.draw();
  }
  scroll(dt) { this.setView(this.view.a + dt, this.view.b + dt); }
  settle() { // after a scroll: if a cut line ended up right at the side, move over just enough to show its whole handle
    if (this.drag || this.points.size) return;
    const near = [this.sel.a, this.sel.b].map((t) => this.x(t)).filter((x) => x > -4 && x < this.w + 4), l = near.find((x) => x < EDGE), r = near.find((x) => x > this.w - EDGE);
    const dx = l != null ? l - EDGE : r != null ? r - this.w + EDGE : 0;
    if (Math.abs(dx) < 1 || (l != null && r != null)) return;
    const from = this.view.a, span = this.view.b - from, by = dx * this.spp, t0 = performance.now(), ms = matchMedia('(prefers-reduced-motion:reduce)').matches ? 1 : 180;
    const step = () => { if (this.drag || this.points.size) return; const k = Math.min(1, (performance.now() - t0) / ms), a = from + by * (1 - (1 - k) ** 3); this.setView(a, a + span); if (k < 1) requestAnimationFrame(step); };
    step();
  }
  zoom(k, at) {
    const v = this.view, c = (this.sel.a + this.sel.b) / 2; // buttons zoom toward the cut when it is on screen
    at ??= c > v.a && c < v.b ? c : (v.a + v.b) / 2;
    const w = Math.min(this.dur * 1.5, Math.max(0.05, (v.b - v.a) * k)), f = (at - v.a) / (v.b - v.a);
    this.setView(at - f * w, at - f * w + w);
  }
  fit() { const p = (this.sel.b - this.sel.a) * 0.25; this.setView(this.sel.a - p, this.sel.b + p); }
  show(t) { if (t < this.view.a || t > this.view.b) { const w = this.view.b - this.view.a; this.setView(t - w / 2, t + w / 2); } }

  knobs() { // knob centres: never on top of each other, never half off the screen while their line is visible
    const { w } = this; let a = this.x(this.sel.a), b = this.x(this.sel.b);
    if (b - a < KNOB * 2 + 4) { const m = (a + b) / 2; a = m - KNOB - 2; b = m + KNOB + 2; }
    const keep = (k, x) => (x < -4 || x > w + 4 ? k : Math.max(KNOB + 2, Math.min(w - KNOB - 2, k)));
    return [keep(a, this.x(this.sel.a)), keep(b, this.x(this.sel.b))];
  }
  pill() { // the slide-the-whole-cut grip
    const a = Math.max(0, this.x(this.sel.a)), b = Math.min(this.w, this.x(this.sel.b));
    if (b - a <= 84) return null;
    const free = [0.5, 0.35, 0.65, 0.2, 0.8].map((f) => a + (b - a) * f).filter((x) => x - a > 40 && b - x > 40); // step aside for flags
    const flags = this.flags(); return free.find((x) => flags.every((f) => Math.abs(f.x - x) > 48)) ?? (a + b) / 2;
  }

  flags() { // where each flag sits: over its line, or shuffled sideways so that neighbours never cover each other
    const groups = [];
    for (const m of [...this.marks].sort((p, q) => p.a - q.a)) {
      const x = this.x(m.a); if (x < -16 || x > this.w + 16) continue;
      let g = { list: [{ m, at: x }], sum: x };
      for (;;) {
        const n = g.list.length, last = groups.at(-1); if (!last) break;
        if (g.sum / n - (n - 1) / 2 * FLAG - (last.sum / last.list.length + (last.list.length - 1) / 2 * FLAG) >= FLAG) break;
        groups.pop(); g = { list: [...last.list, ...g.list], sum: last.sum + g.sum };
      }
      groups.push(g);
    }
    return groups.flatMap((g) => { const n = g.list.length, half = (n - 1) / 2 * FLAG, mid = n > 1 ? Math.max(half + 16, Math.min(this.w - half - 16, g.sum / n)) : g.sum; return g.list.map((f, i) => ({ ...f, x: mid - half + i * FLAG })); });
  }

  hit(x, y) {
    const p = this.pill(), [ka, kb] = this.knobs();
    if (p != null && y < TOP + 12 && Math.abs(x - p) < 38) return 'move';
    if (y < this.h - FOOT - 4) return 'pan'; // the lines themselves are not handles: too easy to catch by accident
    const da = Math.abs(x - ka), db = Math.abs(x - kb);
    return Math.min(da, db) > GRAB ? 'pan' : da < db ? 'a' : 'b';
  }
  flag(x, y) { // the mark whose flag is under the finger
    if (y > TOP + 16) return null;
    const near = this.flags().map((f) => [Math.abs(f.x - x), f.m]).sort((p, q) => p[0] - q[0])[0];
    return near && near[0] < 24 ? near[1] : null;
  }

  pointerdown(e) {
    if (!this.peaks) return;
    this.canvas.setPointerCapture(e.pointerId);
    this.points.set(e.pointerId, e.offsetX);
    if (this.points.size === 2) {
      if (this.drag && this.drag.mode !== 'pan' && this.drag.moved) return;
      const [p, q] = this.points.values();
      this.drag = null; this.pinch = { gap: Math.max(20, Math.abs(p - q)), w: this.view.b - this.view.a, at: this.time((p + q) / 2) };
      return;
    }
    if (this.points.size > 2) return;
    const mode = this.hit(e.offsetX, e.offsetY);
    this.drag = { mode, y0: e.offsetY, x0: e.offsetX, x: e.offsetX, t0: performance.now(), view: { ...this.view }, sel: { ...this.sel }, grab: mode === 'a' || mode === 'b' ? this.time(e.offsetX) - this.sel[mode] : this.time(e.offsetX), moved: false };
    if (mode !== 'pan') { this.edge(); this.draw(); }
  }

  pointermove(e) {
    if (!this.points.has(e.pointerId)) return;
    this.points.set(e.pointerId, e.offsetX);
    if (this.pinch && this.points.size === 2) {
      const [p, q] = this.points.values(), w = Math.min(this.dur * 1.5, Math.max(0.05, this.pinch.w * this.pinch.gap / Math.max(20, Math.abs(p - q))));
      const a = this.pinch.at - (p + q) / 2 / this.w * w;
      return this.setView(a, a + w);
    }
    const d = this.drag;
    if (!d) return;
    d.x = e.offsetX;
    if (!d.moved && Math.abs(d.x - d.x0) > SLIP) { d.moved = true; if (d.mode !== 'pan') { d.grab += this.time(d.x) - this.time(d.x0); this.on.grab(d.mode); } } // start from here, so nothing jumps
    if (!d.moved) return;
    if (d.mode === 'pan') { const dt = (d.x0 - d.x) * (d.view.b - d.view.a) / this.w; this.setView(d.view.a + dt, d.view.b + dt); }
    else this.apply();
  }

  apply() {
    const d = this.drag, t = this.time(d.x);
    if (d.mode === 'move') this.on.move(d.sel.a + t - d.grab);
    else this.on.trim(d.mode, t - d.grab);
  }

  edge() { // keep scrolling while a knob is held against the side
    const d = this.drag;
    if (!d || d.mode === 'pan') return;
    const over = d.x < 24 ? d.x - 24 : d.x > this.w - 24 ? d.x - this.w + 24 : 0;
    if (d.moved && over) { this.scroll(Math.max(-24, Math.min(24, over)) * this.spp * 0.35); this.apply(); }
    requestAnimationFrame(() => this.edge());
  }

  pointerup(e) {
    this.points.delete(e.pointerId);
    if (this.pinch) { if (!this.points.size) { this.pinch = null; this.settle(); } return; }
    const d = this.drag; this.drag = null;
    if (!d) return;
    if (!d.moved && performance.now() - d.t0 < 400) { const m = this.flag(d.x0, d.y0); if (m) this.on.pick(m); else if (d.mode === 'pan') this.on.tap(this.time(d.x0)); } // tapping a handle does nothing
    else if (d.moved && d.mode !== 'pan') this.on.release(d.mode);
    if (d.moved) this.settle();
    this.draw();
  }
  pointercancel(e) { this.points.delete(e.pointerId); this.pinch = null; const d = this.drag; this.drag = null; if (d?.moved && d.mode !== 'pan') this.on.release(d.mode); this.draw(); }

  draw() { if (!this.queued) { this.queued = true; requestAnimationFrame(() => { this.queued = false; this.paint(); }); } }

  colors() {
    if (!this.css) { const s = getComputedStyle(document.documentElement), v = (n) => s.getPropertyValue(n).trim(); this.css = { blue: v('--blue'), rest: v('--rest'), ink: v('--ink'), pale: v('--pale'), well: v('--well'), plate: v('--plate'), onPlate: v('--on-plate'), white: v('--white'), pupil: v('--pupil') }; }
    return this.css;
  }

  // A lit surface: brighter on top, darker underneath. Rebuilt only when the size changes.
  shade(name, y0, y1, ...stops) {
    const key = `${name}${y0},${y1}`; this.fills ??= {};
    if (this.fills[name]?.key !== key) { const f = this.g.createLinearGradient(0, y0, 0, y1); stops.forEach((s, i) => f.addColorStop(i / (stops.length - 1), s)); this.fills[name] = { key, f }; }
    return this.fills[name].f;
  }
  lift(blur, y, draw) { // draws something that stands off the page
    const { g } = this, r = this.canvas.width / this.w; g.save(); g.shadowColor = 'rgba(106,15,66,.45)'; g.shadowBlur = blur * r; g.shadowOffsetY = y * r; draw(); g.restore();
  }

  paint() {
    if (!this.peaks) return;
    const { g, w, h, sel, peaks: pk } = this, c = this.colors();
    if (w < 10 || h < 40) return;
    const xa = this.x(sel.a), xb = this.x(sel.b), floor = h - FOOT, mid = (TOP + floor) / 2, amp = (floor - TOP) / 2 - 5;
    g.clearRect(0, 0, w, h);
    const step = COL * this.spp, from = Math.floor(this.view.a / step) - 2, n = Math.ceil(w / COL) + 5;
    const raw = Array.from({ length: n + 2 }, (_, i) => { const t = (from - 1 + i) * step; return loudness(pk, (t - step / 2) * pk.rate, (t + step / 2) * pk.rate); });
    const at = (i) => { const t = (from + i) * step; return [this.x(t), 2 + (raw[i] + raw[i + 1] * 2 + raw[i + 2]) / 4 * amp, t]; };
    const pts = Array.from({ length: n }, (_, i) => at(i));

    const clip = (x0, x1, draw) => { if (x1 <= x0) return; g.save(); g.beginPath(); g.rect(x0, 0, x1 - x0, h); g.clip(); draw(); g.restore(); };
    // the track runs through a slot across the screen
    const top = TOP - 6, deep = floor + 6;
    g.fillStyle = c.well; g.fillRect(0, top, w, deep - top);
    g.fillStyle = this.shade('sink', top, top + 14, 'rgba(122,16,76,.34)', 'rgba(122,16,76,0)'); g.fillRect(0, top, w, 14);
    g.fillStyle = 'rgba(255,255,255,.55)'; g.fillRect(0, deep, w, 1.5);
    g.fillStyle = this.shade('rest', mid - amp, mid + amp, '#b03a74', c.rest, '#8a1a50');
    clip(Math.max(0, this.x(0)), Math.min(w, xa), () => blob(g, pts, mid)); clip(Math.max(0, xb), Math.min(w, this.x(this.dur)), () => blob(g, pts, mid));
    if (xb > 0 && xa < w) this.lift(14, 5, () => { g.fillStyle = this.shade('pane', top, deep, '#fffafd', '#ffe6f1'); g.beginPath(); g.roundRect(Math.max(-30, xa), top - 2, Math.min(w + 30, xb) - Math.max(-30, xa), deep - top + 4, 8); g.fill(); }); // the cut sits on its own panel, so it never relies on color alone
    g.fillStyle = this.shade('blue', mid - amp, mid + amp, '#5668f6', '#3347ea', c.blue, '#1c2ba6');
    clip(Math.max(0, xa), Math.min(w, xb), () => blob(g, pts.map(([x, a, t]) => [x, 2 + (a - 2) * envelope(sel, Math.max(sel.a, Math.min(sel.b, t))), t]), mid));

    // time ruler, between the knobs
    const [ka, kb] = this.knobs();
    const tick = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300].find((s) => s / this.spp > 58) || 600;
    g.font = '600 15px Gabarito,system-ui'; g.textAlign = 'center'; g.fillStyle = c.ink;
    for (let k = Math.ceil(this.view.a / tick); k * tick <= this.view.b; k++) {
      const t = k * tick, x = this.x(t), m = Math.floor(t / 60 + 1e-6), s = Math.abs(t - m * 60), dp = tick < 0.1 ? 2 : tick < 1 ? 1 : 0;
      if (t >= 0 && t <= this.dur && x > 20 && x < w - 20 && Math.abs(x - ka) > KNOB + 20 && Math.abs(x - kb) > KNOB + 20) g.fillText(`${m}:${s.toFixed(dp).padStart(dp ? 3 + dp : 2, '0')}`, x, h - 19);
    }

    // marks: a thin line and a numbered flag; a marked portion also gets a bar along the top
    g.font = '700 15px Gabarito,system-ui';
    for (const m of this.marks) {
      const x = this.x(m.a), e = m.b == null ? x : this.x(m.b);
      if (e < -16 || x > w + 16) continue;
      g.fillStyle = m === this.picked ? c.blue : c.plate; g.fillRect(x - 1, TOP + 2, 2, floor - TOP + 4);
      if (m.b != null) { g.fillRect(x, 10, e - x, 4); g.fillRect(e - 1, 10, 2, floor - 4); }
    }
    for (const { m, x, at } of this.flags()) {
      const on = m === this.picked, tw = Math.max(24, g.measureText(m.n).width + 14);
      g.strokeStyle = on ? c.blue : c.plate; g.lineWidth = 2; g.lineCap = 'round'; g.beginPath(); g.moveTo(x, 22); g.lineTo(at, TOP + 5); g.stroke(); // ties a shuffled flag to its line
      g.fillStyle = on ? c.blue : c.white; g.strokeStyle = on ? c.white : c.plate; g.lineWidth = 2.5; g.beginPath(); g.roundRect(x - tw / 2, 2, tw, 21, 7); this.lift(5, 2, () => g.fill()); g.stroke();
      g.fillStyle = on ? c.white : c.plate; g.fillText(m.n, x, 18);
    }

    // playhead
    if (this.head != null) { const x = this.x(this.head); g.fillStyle = c.pupil; g.fillRect(x - 3, TOP - 6, 6, floor - TOP + 12); g.fillStyle = c.white; g.fillRect(x - 1.5, TOP - 6, 3, floor - TOP + 12); }

    // cut lines, knobs and the slide pill
    for (const [x, k, m] of [[xa, ka, 'a'], [xb, kb, 'b']]) {
      const hot = this.drag?.mode === m, y = h - FOOT / 2;
      g.fillStyle = g.strokeStyle = c.plate; g.lineCap = 'round'; g.lineWidth = 6;
      g.beginPath(); g.moveTo(x, TOP + 1); g.lineTo(x, floor); g.lineTo(k, y); g.stroke();
      const r = KNOB + (hot ? 3 : 0);
      this.lift(hot ? 14 : 9, hot ? 7 : 4, () => { g.fillStyle = this.shade('knob', y - KNOB, y + KNOB, '#74305a', '#4c1236', '#2a0519'); g.beginPath(); g.arc(k, y, r, 0, 7); g.fill(); });
      g.strokeStyle = 'rgba(255,255,255,.3)'; g.lineWidth = 1.5; g.beginPath(); g.arc(k, y, r - 1.5, Math.PI * 1.15, Math.PI * 1.85); g.stroke();
      g.strokeStyle = c.onPlate; g.lineWidth = 3; g.lineJoin = 'round'; g.beginPath();
      for (const s of [-1, 1]) { g.moveTo(k + s * 5, y - 5); g.lineTo(k + s * 10, y); g.lineTo(k + s * 5, y + 5); } g.stroke();
    }
    const p = this.pill();
    if (p != null) { this.lift(7, 3, () => { g.fillStyle = this.shade('pill', 2, 22, '#74305a', '#4c1236', '#2a0519'); g.beginPath(); g.roundRect(p - 30, 2, 60, 20, 10); g.fill(); }); g.fillStyle = c.onPlate; for (const o of [-10, 0, 10]) { g.beginPath(); g.arc(p + o, 12, 2.5, 0, 7); g.fill(); } }
    this.paintOverview(c);
  }

  paintOverview(c) {
    const { og: g, overview: o, sel, dur, peaks: pk } = this, w = o.clientWidth, h = o.clientHeight;
    if (w < 10) return;
    this.ovCache ??= Array.from({ length: Math.ceil(w / 4) + 1 }, (_, i) => [i * 4, 1.5 + loudness(pk, i * 4 / w * pk.length, (i + 1) * 4 / w * pk.length) * (h / 2 - 9)]);
    g.clearRect(0, 0, w, h);
    const x0 = sel.a / dur * w, x1 = Math.max(x0 + 3, sel.b / dur * w);
    for (const [a, b, col] of [[0, x0, c.rest], [x1, w, c.rest], [x0, x1, c.blue]]) { g.save(); g.beginPath(); g.rect(a, 0, b - a, h); g.clip(); g.fillStyle = col; blob(g, this.ovCache, h / 2); g.restore(); }
    const va = Math.max(0, this.view.a / dur * w), vw = Math.min(w, Math.max(18, Math.min(dur, this.view.b) / dur * w - va));
    g.strokeStyle = c.plate; g.lineWidth = 3; g.beginPath(); g.roundRect(Math.min(va, w - vw) + 1.5, 1.5, vw - 3, h - 3, Math.min(h, vw) / 2 - 1.5); g.stroke();
    for (const m of this.marks) { g.fillStyle = m === this.picked ? c.blue : c.plate; g.strokeStyle = c.white; g.lineWidth = 2; g.beginPath(); g.arc(Math.max(6, Math.min(w - 6, m.a / dur * w)), 7, 4.5, 0, 7); g.fill(); g.stroke(); }
    if (this.head != null) { g.fillStyle = c.ink; g.fillRect(this.head / dur * w - 1.5, 0, 3, h); }
  }
}
