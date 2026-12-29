// The heavy half of the YouTube fetcher. Runs in a worker so parsing YouTube's scripts never freezes the screen,
// and so a stuck attempt can simply be ended. Everything it needs from outside goes through postMessage.
import Innertube, { Constants, Platform, UniversalCache, YTNodes, Log } from 'youtubei.js/web';
import { SabrStream } from 'googlevideo/sabr-stream';
import { base64ToU8, buildSabrFormat, EnabledTrackTypes } from 'googlevideo/utils';
import { USER_AGENT } from 'bgutils-js/utils';
import { makeFetch, toB64 } from './net.js';
import { planWindow } from './url.js';

Log.setLevel(Log.Level.NONE);
Platform.shim.eval = async (data) => new Function(data.output)();
const net = makeFetch((id, json) => self.postMessage({ http: id, json }));
const nativeFetch = net.fetch;
Platform.shim.fetch = nativeFetch;

let asks = 0; const asked = new Map();
const mint = (videoId, insist) => new Promise((ok, no) => { asked.set(++asks, { ok, no }); self.postMessage({ mint: asks, videoId, insist }); });
const tell = (job, type, data) => self.postMessage({ event: { type, ...data, job: job.n } });
const stage = (name) => self.postMessage({ stage: name });
const hand = async (bytes) => self.postMessage({ chunk: await toB64(bytes) });

// The saved copy of the parsed player is a shortcut, never something to wait on.
const soon = (p, ms) => Promise.race([Promise.resolve(p).catch(() => undefined), new Promise((r) => setTimeout(r, ms))]);
class Shelf { constructor() { this.c = new UniversalCache(true); this.m = new Map(); } get cache_dir() { return ''; }
  async get(k) { return this.m.get(k) ?? soon(this.c.get(k), 1500); } async set(k, v) { this.m.set(k, v); soon(this.c.set(k, v), 1500); } async remove(k) { this.m.delete(k); soon(this.c.remove(k), 1500); } }

let full = null, light = null;
const getInnertube = () => { stage('script'); return full ??= Innertube.create({ cache: new Shelf(), fetch: nativeFetch, user_agent: USER_AGENT, enable_session_cache: false }).catch((e) => { full = null; throw e; }); };

// Only for the visitor id that player requests carry: no player script, no config.
const getLight = () => light ??= Innertube.create({ fetch: nativeFetch, user_agent: USER_AGENT, retrieve_player: false, retrieve_innertube_config: false, enable_session_cache: false }).catch((e) => { light = null; throw e; });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const note = (text) => self.postMessage({ note: text });

function playerRequest(yt, videoId, reload) {
  const ctx = { contentPlaybackContext: {
    vis: 0, splay: false, signatureTimestamp: yt.session.player?.signature_timestamp } };
  if (reload) ctx.reloadPlaybackContext = reload;
  return new YTNodes.NavigationEndpoint({ watchEndpoint: { videoId } }).call(yt.actions, {
    playbackContext: ctx, contentCheckOk: true, racyCheckOk: true, client: 'WEB', parse: true
  });
}

const sabrInfo = async (yt, pr) => ({
  serverAbrStreamingUrl: await yt.session.player?.decipher(pr.streaming_data?.server_abr_streaming_url),
  videoPlaybackUstreamerConfig: pr.player_config?.media_common_config
    .media_ustreamer_request_config?.video_playback_ustreamer_config
});

class Refused extends Error {} // YouTube said no; trying another route will not help

function checkPlayable(pr) {
  const s = pr.playability_status;
  if (s?.status !== 'OK') {
    const e = new Error(s?.reason || `YouTube answered ${s?.status || 'nothing'}`);
    throw s?.status === 'ERROR' ? new Refused(e.message) : e;
  }
  if ((pr.video_details || pr.basic_info)?.is_live) throw new Refused('Live streams have no finished audio to cut.');
}

// AAC in MP4 (every phone decodes it), the original language rather than a dub, best bitrate.
function pickAudio(formats) {
  const ok = formats.filter((f) => f.mimeType?.includes('audio/mp4') && !f.isDrc && !f.isVb);
  const orig = ok.filter((f) => f.isOriginal);
  return (orig.length ? orig : ok).sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0];
}

async function viaSabr(job, videoId, startSec) {
  const yt = await getInnertube(); stage('open');
  const pr = await playerRequest(yt, videoId);
  checkPlayable(pr);
  const duration = pr.video_details?.duration || 0, win = planWindow(duration, startSec);
  stage('token'); let token = await mint(videoId, !!win.start); stage('open'); // jumping ahead only works once trusted
  const info = await sabrInfo(yt, pr);
  if (!info.serverAbrStreamingUrl || !info.videoPlaybackUstreamerConfig) throw new Error('No streaming address');
  const c = yt.session.context.client;
  const stream = job.stream = new SabrStream({
    videoId, ...info, fetchFunction: nativeFetch, poToken: token,
    formats: (pr.streaming_data?.adaptive_formats || []).map(buildSabrFormat),
    clientInfo: { clientName: parseInt(Constants.CLIENT_NAME_IDS[c.clientName]), clientVersion: c.clientVersion },
    callbacks: {
      onMintPoToken: async () => { const t = token || await mint(videoId); token = null; return base64ToU8(t); }, // asked again whenever YouTube is not convinced
      onReloadPlayerResponse: async (rc) => sabrInfo(yt, await playerRequest(yt, videoId, rc))
    }
  });
  const { audioStream, selectedFormats } = stream.start({
    audioFormat: pickAudio,
    enabledTrackTypes: EnabledTrackTypes.AUDIO_ONLY,
    isPostLiveDvr: !!pr.video_details?.is_post_live_dvr,
    startTimeMs: win.start * 1000, maxRetries: 4, stallDetectionMs: 15000
  });
  let sps = 0; stream.on('streamProtectionStatusUpdate', (s) => { if (s.status !== sps) note(`stream check: ${sps = s.status}`); }); // 1 trusted, 2 about a minute only, 3 nothing more
  tell(job, 'title', { title: pr.video_details?.title || '', duration });
  const expected = (selectedFormats.audioFormat.contentLength || 0) * (duration ? win.length / duration : 1);
  const reader = audioStream.getReader(), facts = { title: pr.video_details?.title, windowStart: win.start, partial: win.partial };
  let got = 0, until = win.start; // until: how far into the video the audio reaches
  stream.on('trackStateUpdate', (t) => { if (Number.isFinite(t.buffered)) until = t.buffered / 1000; });
  try {
    for (;;) {
      const full = win.partial && until >= win.start + win.length; // then only what is already queued
      const next = await Promise.race([reader.read(), full ? sleep(300).then(() => ({ done: true })) : sleep(QUIET).then(() => { throw new Error(`stream went quiet at ${Math.round(until)} s of audio`); })]);
      if (next.done) break;
      if (until < win.start) throw new Error('YouTube sent a different part of the video');
      got += next.value.byteLength;
      await hand(next.value);
      tell(job, 'progress', { got, total: expected });
      if (full && until > win.start + win.length + 60) break;
    }
    if (win.partial) stream.abort().catch(() => {});
  } catch (e) {
    stream.abort().catch(() => {});
    if (until - win.start < 15) throw e;
    note(e.message); return { ...facts, short: Math.round(until - win.start) }; // a minute of a song is still a ringtone
  }
  if (!got) throw new Error('YouTube sent no audio');
  return facts;
}
const QUIET = 20000;

/* ---------- plain addresses ---------- */

// Clients that yt-dlp uses today without a token (its _base.py is the place to look when these stop working).
const VISION = Constants.CLIENTS.VISIONOS;
const CLIENTS = {
  vision: { id: '101', clientName: 'VISIONOS', clientVersion: VISION.VERSION, deviceMake: VISION.DEVICE_MAKE, deviceModel: VISION.DEVICE_MODEL, osName: VISION.OS_NAME, osVersion: VISION.OS_VERSION, userAgent: VISION.USER_AGENT },
  tv: { id: '7', clientName: 'TVHTML5', clientVersion: '5.20260707', deviceMake: 'Samsung', deviceModel: 'UKS9800', osName: 'Tizen', osVersion: '2.4.0', userAgent: 'Mozilla/5.0 (SMART-TV; Linux; Tizen 2.4.0) AppleWebKit/538.1 (KHTML, like Gecko) Version/2.4.0 TV Safari/538.1' }
};

async function ask(yt, { id, ...client }, videoId, player) {
  const { hl, gl, visitorData } = yt.session.context.client;
  const r = await nativeFetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': client.userAgent, 'x-goog-visitor-id': visitorData, 'x-youtube-client-name': id, 'x-youtube-client-version': client.clientVersion },
    body: JSON.stringify({ context: { client: { hl, gl, visitorData, ...client } }, videoId, contentCheckOk: true, racyCheckOk: true, playbackContext: { contentPlaybackContext: { html5Preference: 'HTML5_PREF_WANTS', ...(player && { signatureTimestamp: player.signature_timestamp }) } } }) });
  if (!r.ok) throw new Error(`YouTube answered ${r.status}`);
  const pr = await r.json(), s = pr.playabilityStatus;
  checkPlayable({ playability_status: s, video_details: { is_live: pr.videoDetails?.isLive } });
  const ok = (pr.streamingData?.adaptiveFormats || []).filter((f) => f.mimeType?.startsWith('audio/mp4') && !f.isDrc && !f.isVb && (f.url || f.signatureCipher || f.cipher));
  const orig = ok.filter((f) => !f.audioTrack || /\.4$/.test(f.audioTrack.id)), f = (orig.length ? orig : ok).sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0];
  if (!f) throw new Error('No plain address');
  return { url: player ? await player.decipher(f.url, f.signatureCipher, f.cipher) : f.url, init: Number(f.initRange?.end), index: [Number(f.indexRange?.start), Number(f.indexRange?.end)], size: Number(f.contentLength) || 0, headers: { 'user-agent': client.userAgent }, title: pr.videoDetails?.title || '', duration: Number(pr.videoDetails?.lengthSeconds) || 0, wait: adSeconds(pr) };
}
// YouTube refuses these addresses until the advert in front of the video could have been skipped.
function adSeconds(pr) {
  let s = 0;
  const seen = (r) => { if (r) s += r.skipOffsetMilliseconds != null ? r.skipOffsetMilliseconds / 1000 : Number(new URLSearchParams(r.playerVars || '').get('length_seconds')) || 0; };
  for (const p of pr.adPlacements || []) if (p.adPlacementRenderer?.config?.adPlacementConfig?.kind === 'AD_PLACEMENT_KIND_START') seen(p.adPlacementRenderer.renderer?.instreamVideoAdRenderer);
  for (const a of pr.adSlots || []) if (a.adSlotRenderer?.adSlotMetadata?.triggerEvent === 'SLOT_TRIGGER_EVENT_BEFORE_CONTENT') {
    const c = a.adSlotRenderer.fulfillmentContent?.fulfilledLayout?.playerBytesAdLayoutRenderer?.renderingContent; seen(c?.instreamVideoAdRenderer);
    for (const l of c?.playerBytesSequentialLayoutRenderer?.sequentialLayouts || []) seen(l.playerBytesAdLayoutRenderer?.renderingContent?.instreamVideoAdRenderer);
  }
  return s;
}

// Fetches one address in ranges. A refusal is often temporary: wait, take a fresh address if there is a way to, carry on from the same byte.
async function pull(job, a, startSec, again, waits) {
  const win = planWindow(a.duration, startSec);
  if (!a.size) throw new Error('YouTube gave no file size');
  if (a.wait) { stage('wait'); await sleep(Math.min(a.wait, 35) * 1000 + 500); }
  tell(job, 'title', { title: a.title, duration: a.duration });
  const size = a.size, STEP = 1 << 20, marks = [[0, size]];
  if (win.partial) { // the header, then only the wanted minutes
    if (!(a.index[1] > 0)) throw new Error('No index for a long video');
    marks[0] = [0, a.index[1] + 1];
  }
  let head = win.partial ? new Uint8Array(0) : null, at = 0, end = marks[0][1], from = 0, miss = 0;
  while (at < end) {
    const r = await nativeFetch(a.url, { headers: { ...a.headers, range: `bytes=${at}-${Math.min(at + STEP, end) - 1}` } });
    const part = r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
    if (part?.length) {
      at += part.length;
      if (!head) { await hand(part); tell(job, 'progress', { got: at - from, total: end - from }); continue; }
      const all = new Uint8Array(head.length + part.length); all.set(head); all.set(part, head.length); head = all;
      if (at < end) continue;
      const cut = readIndex(head, a.index, win); await hand(head.slice(0, a.init + 1));
      head = null; at = from = cut.from; end = Math.min(cut.to, size);
      continue;
    }
    if (miss >= waits.length) throw new Error(`Audio server answered ${r.status} at ${(at / 1048576).toFixed(1)} MB, ${miss + 1} tries`);
    await sleep(waits[miss++]);
    if (again) { const b = await again(); if (b.size === size) a = b; } // same file, new address
  }
  return { title: a.title, windowStart: win.start, partial: win.partial };
}
// The sidx box lists every few seconds of the file with its length in bytes.
function readIndex(bytes, [start, end], win) {
  const v = new DataView(bytes.buffer, start, end - start + 1), long = v.getUint8(8) === 1, scale = v.getUint32(16);
  if (v.getUint32(4) !== 0x73696478) throw new Error('No index in the file');
  let p = long ? 36 : 28, pos = end + 1 + (long ? Number(v.getBigUint64(28)) : v.getUint32(24)), t = 0, from = 0, to = 0;
  for (let n = v.getUint16(p + 2), i = 0; i < n; i++) {
    const q = p + 4 + i * 12, size = v.getUint32(q) & 0x7fffffff, d = v.getUint32(q + 4) / scale;
    if (t + d > win.start && !from) { from = pos; win.start = t; }
    if (t < win.start + win.length) to = pos + size;
    t += d; pos += size;
  }
  if (!from) throw new Error('That part is not in the file');
  return { from, to };
}

async function viaQuick(job, videoId, startSec) { // no player script, no token
  const get = async () => ask(await getLight(), CLIENTS.vision, videoId).catch((e) => { throw new Error(e.message); }); // never final: this client lacks some videos that others have
  return pull(job, await get(), startSec, get, [400, 1500, 3000]);
}
async function viaTv(job, videoId, startSec) { // player script, no token
  const yt = await getInnertube(); stage('open');
  return pull(job, await ask(yt, CLIENTS.tv, videoId, yt.session.player), startSec, null, [3000, 4000, 6000]);
}
async function viaDirect(job, videoId, startSec) { // YouTube Music's address: player script and token
  const yt = await getInnertube(); stage('open');
  const info = await yt.getBasicInfo(videoId, { client: 'YTMUSIC' });
  checkPlayable(info);
  const f = info.chooseFormat({ type: 'audio', quality: 'best', format: 'mp4' });
  stage('token'); const token = await mint(videoId, true); stage('open');
  return pull(job, { url: `${await f.decipher(yt.session.player)}&pot=${token}`, size: Number(f.content_length) || 0, title: info.basic_info.title || '', duration: info.basic_info.duration || 0, init: Number(f.init_range?.end), index: [Number(f.index_range?.start), Number(f.index_range?.end)] }, startSec, null, [1500]);
}

const ROUTES = { quick: viaQuick, tv: viaTv, direct: viaDirect, stream: viaSabr };
self.onmessage = async ({ data: m }) => {
  if (m.reply) return net.reply(m.reply, m.r);
  if (m.minted) { const a = asked.get(m.minted); asked.delete(m.minted); return m.error ? a?.no(new Error(m.error)) : a?.ok(m.token); }
  if (!m.run) return;
  const job = { n: m.n };
  try { self.postMessage({ done: await ROUTES[m.run](job, m.videoId, m.startSec) }); }
  catch (e) { self.postMessage({ failed: e?.message || String(e), refused: e instanceof Refused }); }
};
self.postMessage({ up: true });
