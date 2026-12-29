// The page half of the YouTube fetcher. It has its own web view, at a youtube.com origin, with exactly one native
// ability: an HTTPS broker limited to YouTube hosts. It cannot see contacts, files or the editor.
// This half stays light: it relays requests, solves YouTube's browser check (which needs a page), and watches the clock.
import { BotGuardClient } from 'bgutils-js/botguard';
import { WebPoMinter } from 'bgutils-js/webpo';
import { buildURL, getHeaders, parseLooseJSON } from 'bgutils-js/utils';
import { makeFetch } from './net.js';
import { videoIdFrom, startSecondsFrom } from './url.js';

const REQUEST_KEY = 'O43z0dpjhgX20SCx4KAo';
const host = window.DingusEngine // Android
  || { http: (id, json) => webkit.messageHandlers.engine.postMessage({ type: 'http', id, json }), // iOS
       event: (json) => webkit.messageHandlers.engine.postMessage({ type: 'event', json }),
       chunk: (b64) => webkit.messageHandlers.engine.postMessage({ type: 'chunk', b64 }) };
const send = (type, data = {}) => host.event(JSON.stringify({ type, ...data }));

// Longest silence allowed in each step before moving on, in milliseconds. Any sign of life restarts the clock.
const limits = { up: 8000, find: 15000, script: 45000, token: 20000, open: 20000, wait: 45000, download: 40000 };

/* ---------- requests: one numbering for the page's own and the worker's ---------- */

let seq = 0; const routes = new Map();
function post(json, back) { // keeps a line for the details whenever an answer is not a good one
  const n = ++seq, t = performance.now(), u = new URL(JSON.parse(json).url);
  routes.set(n, (r) => {
    if (r.error || r.status >= 400) send('log', { text: `${r.error || r.status} from ${u.hostname.replace(/^.*(googlevideo\.com)$/, '$1')}${u.pathname}${u.searchParams.get('c') ? `, ${u.searchParams.get('c')}` : ''}${u.searchParams.get('ip') ? `, for IPv${u.searchParams.get('ip').includes(':') ? 6 : 4}` : ''}, ${Math.round(performance.now() - t)} ms` });
    back(r);
  });
  host.http(n, json);
}
const own = makeFetch((id, json) => post(json, (r) => own.reply(id, r)));

/* ---------- YouTube's browser check ---------- */

// Runs YouTube's own check, in a real browser page as YouTube does. Its verdict varies from run to run: a long token means
// "not convinced", and such a token gets about a minute of audio. YouTube's player then runs the check again, and so does this.
const TRUSTED = 120, RUNS = 10;
let puzzle = null, minter = null, runs = 0;
async function getPuzzle() {
  const page = await (await own.fetch('https://www.youtube.com/', { headers: { accept: '*/*', 'accept-language': 'en-US,en;q=0.7' } })).text();
  const cfg = page.match(/ytcfg\.set\(({.+?})\);/s)?.[1];
  if (!cfg) throw new Error('YouTube home page had no config');
  const att = page.match(/window\.ytAtN\(\s*({[\s\S]*?})\s*\)/)?.[1];
  if (!att) throw new Error('YouTube home page had no attestation challenge');
  const { bgChallenge } = parseLooseJSON(att).R;
  if (!bgChallenge) throw new Error('Attestation challenge was empty');
  const src = bgChallenge.interpreterUrl.privateDoNotAccessOrElseTrustedResourceUrlWrappedValue;
  return { config: JSON.parse(cfg), bgChallenge, code: await (await own.fetch(`https:${src}`)).text(), at: Date.now() };
}
async function runCheck() {
  if (!puzzle || Date.now() - puzzle.at > 600000) puzzle = await getPuzzle();
  const { config, bgChallenge, code } = puzzle;
  window.yt = { config_: config };
  new Function(code)();
  const bg = await BotGuardClient.create({ program: bgChallenge.program, globalName: bgChallenge.globalName, globalObject: globalThis });
  const signal = [];
  const answer = await bg.snapshot({ webPoSignalOutput: signal });
  const [integrityToken, estimatedTtlSecs, mintRefreshThreshold, websafeFallbackToken] =
    await (await own.fetch(buildURL('GenerateIT', true), { method: 'POST', headers: getHeaders(), body: JSON.stringify([REQUEST_KEY, answer]) })).json();
  const m = await WebPoMinter.create({ integrityToken, estimatedTtlSecs, mintRefreshThreshold, websafeFallbackToken }, signal);
  m.until = Date.now() + Math.max(60, (estimatedTtlSecs || 3600) - 300) * 1000;
  return m;
}
let line = Promise.resolve();
const getToken = (videoId, insist) => line = line.catch(() => {}).then(async () => { // one check at a time
  if (minter && Date.now() > minter.until) minter = null;
  let m = minter, word = m && await m.mintAsWebsafeString(videoId);
  while ((!m || word.length > TRUSTED) && runs < RUNS) {
    runs++;
    try { m = await runCheck(); } catch (e) { puzzle = null; throw e; }
    word = await m.mintAsWebsafeString(videoId);
    send('log', { text: `browser check ${runs}: ${word.length > TRUSTED ? 'not trusted' : 'trusted'} (${word.length})` });
    if (!insist) break; // the stream can start with this one and ask again
  }
  if (!m) throw new Error('No answer to the browser check');
  minter = m; // an untrusted one is run again next time, until the runs are used up
  return word;
});

/* ---------- the worker ---------- */

let worker = null, inline = false;
function start(onMessage) { // resolves when the worker says it is up
  const mine = {}; const src = WORKER_SRC;
  const receive = (m) => {
    if (m.http) post(m.json, (r) => mine.post({ reply: m.http, r }));
    else if (m.note) send('log', { text: m.note });
    else if (m.mint) getToken(m.videoId, m.insist).then((token) => mine.post({ minted: m.mint, token }), (e) => mine.post({ minted: m.mint, error: e?.message || String(e) }));
    mine.listen(m);
  };
  mine.listen = onMessage;
  if (inline) { // some web views refuse workers: same code, on this thread
    const self = { postMessage: (m) => setTimeout(() => { if (!mine.dead) receive(m); }) };
    mine.post = (data) => { if (!mine.dead) self.onmessage({ data }); }; mine.end = () => { mine.dead = true; };
    new Function('self', src)(self);
  } else {
    const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' })), w = new Worker(url);
    w.onmessage = (e) => receive(e.data); w.onerror = (e) => { e.preventDefault(); onMessage({ broken: e.message || 'worker error' }); };
    mine.post = (m) => w.postMessage(m); mine.end = () => { mine.dead = true; w.terminate(); URL.revokeObjectURL(url); };
  }
  return mine;
}
function end() { worker?.end(); worker = null; }

// Runs one route to its end, or to a silence that is too long.
function attempt(route, job, videoId, startSec) {
  return new Promise((ok, no) => {
    let step = worker ? 'find' : 'up', timer, over = false; runs = 0;
    const finish = (f, v) => { if (over) return; over = true; clearTimeout(timer); f(v); };
    const alive = () => { clearTimeout(timer); timer = setTimeout(() => { if (resting) return alive(); end(); finish(no, Object.assign(new Error(`no answer for ${limits[step] / 1000} s at "${step}"`), { up: step === 'up' })); }, limits[step]); };
    const go = () => { step = 'find'; alive(); worker.post({ run: route, n: job.n, videoId, startSec }); };
    const listen = (m) => {
      if (over || job.cancelled) return;
      if (m.broken) { const up = step === 'up'; end(); return finish(no, Object.assign(new Error(m.broken), { up })); }
      if (m.up) return go();
      if (m.stage) { step = m.stage; send('stage', { name: step, job: job.n }); }
      if (m.event) { if (m.event.type === 'title') step = 'download'; send(m.event.type, m.event); }
      if (m.chunk) host.chunk(m.chunk);
      if (m.done) return finish(ok, m.done);
      if (m.failed) return finish(no, Object.assign(new Error(m.failed), { refused: m.refused }));
      alive();
    };
    job.stop = () => finish(no, new Error('Cancelled'));
    job.pulse = () => { if (!over) alive(); };
    alive();
    try { if (worker) { worker.listen = listen; go(); } else worker = start(listen); }
    catch (e) { end(); finish(no, Object.assign(e, { up: true })); }
  });
}

/* ---------- what the app calls ---------- */

async function describe(job, id) { // title and picture, so the person sees at once that it is the right video
  try {
    const o = await (await own.fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`)).json();
    if (!job.cancelled) send('meta', { title: o.title || '', by: o.author_name || '', job: job.n });
  } catch {}
}
async function picture(job, id) {
  try {
    let r; for (const size of ['maxresdefault', 'hqdefault']) { r = await own.fetch(`https://i.ytimg.com/vi/${id}/${size}.jpg`); if (r.ok) break; }
    if (!r.ok) return;
    const f = new FileReader(); f.onload = () => { if (!job.cancelled) send('picture', { src: String(f.result).replace(/^data:[^;,]*/, 'data:image/jpeg'), job: job.n }); }; f.readAsDataURL(await r.blob());
  } catch {}
}

let current = null, resting = false; // resting: the app is out of sight and the phone may have cut its network
window.dingusEngine = {
  limits,
  rest(on) { resting = on; current?.pulse?.(); },
  reply(id, r) { const f = routes.get(id); routes.delete(id); current?.pulse?.(); f?.(r); },
  cancel() { if (current && !current.over) { current.cancelled = true; end(); current.stop?.(); } current = null; }, // ending the worker ends everything it was doing
  async fetch(url, n) {
    this.cancel();
    const job = current = { n }, log = [], t0 = performance.now(), say = (type, data) => { if (!job.cancelled) send(type, { ...data, job: n }); };
    const id = videoIdFrom(url), startSec = startSecondsFrom(url);
    if (!id) return say('error', { message: 'That is not a YouTube video link.', refused: true, log: '' });
    describe(job, id); picture(job, id);
    for (const route of ['quick', 'tv', 'direct', 'stream']) {
      for (let again = 0; again < 2; again++) {
        try {
          say('begin'); say('stage', { name: route === 'quick' ? 'find' : 'other' });
          const r = await attempt(route, job, id, startSec);
          job.over = true;
          return say('done', { ...r, wanted: startSec });
        } catch (e) {
          if (job.cancelled) return;
          log.push(`${route}${inline ? ' (inline)' : ''}, ${((performance.now() - t0) / 1000).toFixed(1)} s: ${e?.message || e}`);
          if (e.refused) { job.over = true; return say('error', { message: e.message, refused: true, log: log.join('\n') }); }
          if (e.up && !inline) { inline = true; continue; } // the worker never started: once more without it
          break;
        }
      }
    }
    job.over = true;
    say('error', { message: /not a bot|sign in/i.test(log.join()) ? 'YouTube wants a sign-in from this network, which often happens on a VPN.' : /UnknownHost|Unable to resolve|offline|network connection/i.test(log.at(-1)) ? 'The connection dropped.' : 'YouTube did not hand over the audio.', log: log.join('\n') });
  }
};
addEventListener('error', (e) => send('log', { text: `page: ${e.message}` }));
send('ready');
