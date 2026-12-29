// Runs the real engine bundle in Chrome against a stand-in YouTube (real UMP/SABR framing, real AAC segments).
// It proves the plumbing, not that YouTube itself accepts the requests.
import puppeteer from 'puppeteer-core'; import http from 'node:http'; import fs from 'node:fs'; import assert from 'node:assert/strict';
import { CompositeBuffer, UmpWriter } from 'googlevideo/ump'; import { concatenateChunks } from 'googlevideo/utils';
import { UMPPartId, MediaHeader, NextRequestPolicy, StreamProtectionStatus, FormatInitializationMetadata, VideoPlaybackAbrRequest } from 'googlevideo/protos';
import { videoIdFrom, startSecondsFrom, planWindow } from '../web/engine/url.js';

for (const [u, id, t] of [['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s', 'dQw4w9WgXcQ', 90], ['look: https://youtu.be/dQw4w9WgXcQ?si=x&t=42', 'dQw4w9WgXcQ', 42], ['m.youtube.com/watch?list=a&v=dQw4w9WgXcQ', 'dQw4w9WgXcQ', 0],
  ['https://www.youtube.com/shorts/dQw4w9WgXcQ?feature=share', 'dQw4w9WgXcQ', 0], ['https://music.youtube.com/watch?v=dQw4w9WgXcQ', 'dQw4w9WgXcQ', 0], ['https://notyoutube.com/watch?v=dQw4w9WgXcQ', null, 0], ['https://example.com/?u=youtu.be', null, 0]])
  { assert.equal(videoIdFrom(u), id, u); assert.equal(startSecondsFrom(u), t, u); }
assert.deepEqual(planWindow(7200, 3600), { start: 3540, length: 900, partial: true }); assert.deepEqual(planWindow(200, 100), { start: 0, length: 200, partial: false });

const file = fs.readFileSync('/tmp/t/song.m4a'); const segs = []; let init = 0;
for (let p = 0; p < file.length;) { const n = file.readUInt32BE(p), k = file.toString('latin1', p + 4, p + 8); if (k === 'moof') { init ||= p; const m = file.readUInt32BE(p + n); segs.push(file.subarray(p, p + n + m)); p += n + m; } else p += n; }
const head = file.subarray(0, init), SEG = 5000, DUR = segs.length * SEG;
const VID = 'dQw4w9WgXcQ', fmt = { itag: 140, lastModified: '1700000000', xtags: '' };
let mode = 'ok', hits = {}, sawToken = null, refusals = 0;
const trustAt = () => ({ slowtrust: 4, never: 99, notoken: 99 }[mode] || 1); // which run of the browser check YouTube believes
function sabr(body) {
  const q = VideoPlaybackAbrRequest.decode(body), buf = new CompositeBuffer(), w = new UmpWriter(buf);
  sawToken = q.streamerContext?.poToken?.length || 0;
  const range = q.bufferedRanges[0], long = mode === 'long', count = long ? 720 : segs.length, done = range ? Math.round(+range.startTimeMs / SEG) + Math.round(+range.durationMs / SEG) : long ? Math.floor(+q.clientAbrState.playerTimeMs / SEG) : 0;
  w.write(UMPPartId.NEXT_REQUEST_POLICY, NextRequestPolicy.encode({ backoffTimeMs: sawToken === 80 ? 0 : 150, videoId: VID }).finish());
  w.write(UMPPartId.STREAM_PROTECTION_STATUS, StreamProtectionStatus.encode({ status: sawToken === 80 ? 1 : done >= 12 ? 3 : 2, maxRetries: 9 }).finish());
  const put = (h, bytes) => { const id = Math.floor(Math.random() * 250); w.write(UMPPartId.MEDIA_HEADER, MediaHeader.encode({ headerId: id, videoId: VID, itag: 140, lmt: fmt.lastModified, formatId: fmt, segmentLengthBytes: String(bytes.length), ...h }).finish()); w.write(UMPPartId.MEDIA, new Uint8Array(Buffer.concat([Buffer.from([id]), bytes]))); w.write(UMPPartId.MEDIA_END, new Uint8Array([id])); };
  if (!q.initializationFormatIds.length) {
    w.write(UMPPartId.FORMAT_INITIALIZATION_METADATA, FormatInitializationMetadata.encode({ videoId: VID, formatId: fmt, mimeType: 'audio/mp4; codecs="mp4a.40.2"', endSegmentNum: String(count), endTimeMs: String(count * SEG), endTimeTicks: String(count * SEG), endTimeTimescale: '1000' }).finish());
    put({ isInitializationSegment: true, segmentNum: 0, segmentByteRangeStart: '0', startMs: '0', durationMs: '0' }, head);
  }
  for (let i = done; i < Math.min(done + 4, sawToken === 80 ? count : 12); i++) // not trusted: the first minute only
    put({ isInitializationSegment: false, segmentNum: i + 1, segmentByteRangeStart: String(1000 + i), startMs: String(i * SEG), durationMs: String(SEG) }, segs[i % segs.length]);
  return Buffer.from(concatenateChunks(buf.chunks));
}
// an hour-long plain file: header, index, then the same segments over and over
const longSegs = Array.from({ length: 720 }, (_, i) => segs[i % segs.length]), sidx = Buffer.alloc(32 + 720 * 12); sidx.writeUInt32BE(sidx.length, 0); sidx.write('sidx', 4); sidx.writeUInt32BE(1, 12); sidx.writeUInt32BE(1000, 16); sidx.writeUInt16BE(720, 30);
longSegs.forEach((s, i) => { sidx.writeUInt32BE(s.length, 32 + i * 12); sidx.writeUInt32BE(SEG, 36 + i * 12); }); const longFile = Buffer.concat([head, sidx, ...longSegs]);
const afmt = (o) => ({ itag: 140, mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 130000, lastModified: '1700000000', contentLength: String(file.length), audioQuality: 'AUDIO_QUALITY_MEDIUM', approxDurationMs: String(DUR), audioSampleRate: '44100', audioChannels: 2, ...o });
function answer(q) {
  const u = new URL(q.url), body = q.body ? Buffer.from(q.body, 'base64') : null, p = u.pathname; hits[p] = (hits[p] || 0) + 1;
  const J = (o) => [200, { 'content-type': 'application/json' }, Buffer.from(JSON.stringify(o))], T = (s) => [200, { 'content-type': 'text/plain' }, Buffer.from(s)];
  if (p === '/oembed') return J({ title: 'Test Song', author_name: 'Test Band' });
  if (p.endsWith('/maxresdefault.jpg')) return [404, {}, Buffer.alloc(0)];
  if (p.startsWith('/vi/')) return [200, { 'content-type': 'image/jpeg' }, Buffer.from([255, 216, 255, 217])];
  if (p === '/') return T(`<html><script>ytcfg.set({"EVENT_ID":"abc"});window.ytAtN({ 'R': {"bgChallenge":{"interpreterUrl":{"privateDoNotAccessOrElseTrustedResourceUrlWrappedValue":"//www.google.com/js/th/x.js"},"program":"prog","globalName":"trayride"}} })</script>`);
  if (p === '/js/th/x.js') return T(`globalThis.ran=(globalThis.ran||0)+1;globalThis.trayride={a:(prog,cb)=>{cb((done,args)=>{args[2].push(async()=>async(id)=>new Uint8Array(globalThis.ran>=${trustAt()}?80:120).fill(7));done("answer")},()=>{},()=>{},()=>{});return [()=>"sync"]}}`);
  if (p.endsWith('/GenerateIT')) return J(['aW50ZWdyaXR5', 43200, 3600, 'ZmFsbGJhY2s']);
  if (p === '/iframe_api') return T('var u="https:\\/\\/www.youtube.com\\/s\\/player\\/deadbeef\\/www-widgetapi.vflset\\/x.js"');
  if (p.endsWith('/base.js')) return T('var _yt_player={};(function(g){var window=this;g.x=1;})(_yt_player);');
  if (p.endsWith('/player')) {
    const c = JSON.parse(body).context.client.clientName;
    if (c === 'VISIONOS' && mode === 'hang') return null;
    if (c === 'VISIONOS' && !['quick', 'plainlong', 'gone', 'flaky', 'quick403'].includes(mode) || c === 'TVHTML5' && !['tv', 'gone', 'quick403'].includes(mode) || c === 'WEB_REMIX' && !['nosabr', 'gone'].includes(mode)) return J({ playabilityStatus: { status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm you\u2019re not a bot' } });
    if (mode === 'bot') return J({ playabilityStatus: { status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm you\u2019re not a bot' } });
    if (mode === 'gone') return J({ playabilityStatus: { status: 'ERROR', reason: 'This video is unavailable' } });
    return J({ adPlacements: mode === 'tv' ? [{ adPlacementRenderer: { config: { adPlacementConfig: { kind: 'AD_PLACEMENT_KIND_START' } }, renderer: { instreamVideoAdRenderer: { skipOffsetMilliseconds: 1000, playerVars: 'length_seconds=30' } } } }] : [], playabilityStatus: { status: 'OK' }, videoDetails: { videoId: VID, title: 'Test Song', lengthSeconds: String(/long$/.test(mode) ? 3600 : DUR / 1000), author: 'x', channelId: 'y', viewCount: '1', thumbnail: { thumbnails: [] } },
      playerConfig: { audioConfig: {}, streamSelectionConfig: {}, mediaCommonConfig: { mediaUstreamerRequestConfig: { videoPlaybackUstreamerConfig: 'YWJj' } } },
      streamingData: { expiresInSeconds: '20000', serverAbrStreamingUrl: 'https://rr1.googlevideo.com/videoplayback?sabr=1&expire=9999999999', formats: [], adaptiveFormats: c === 'WEB' ? [afmt({ itag: 251, mimeType: 'audio/webm; codecs="opus"', bitrate: 160000 }), afmt()] : [afmt({ ...(/^plainlong/.test(mode) && { contentLength: String(longFile.length), initRange: { start: '0', end: String(head.length - 1) }, indexRange: { start: String(head.length), end: String(head.length + sidx.length - 1) } }), url: `https://rr1.googlevideo.com/direct?expire=9999999999&ip=1.2.3.4&c=${c}` })] } });
  }
  if (p === '/videoplayback') return mode === 'nosabr' ? [403, {}, Buffer.alloc(0)] : [200, { 'content-type': 'application/vnd.yt-ump' }, sabr(new Uint8Array(body))];
  if (p === '/direct' && (mode === 'quick403' && u.searchParams.get('c') === 'VISIONOS' || mode === 'flaky' && hits[p] > 2 && refusals++ < 2)) return [403, {}, Buffer.alloc(0)];
  if (p === '/direct') { const [, a, b] = q.headers.range.match(/bytes=(\d+)-(\d+)/); return [206, {}, (mode === 'plainlong' ? longFile : file).subarray(+a, +b + 1)]; }
  return J({});
}
const srv = http.createServer((q, r) => { r.writeHead(200, { 'content-type': q.url === '/' ? 'text/html' : 'text/javascript' }); r.end(q.url === '/' ? fs.readFileSync('dist/engine/index.html') : q.url.includes('engine.js') ? fs.readFileSync('dist/engine/engine.js') : ''); }).listen(0);
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', ...(process.env.JITLESS ? ['--js-flags=--jitless'] : [])] });
const pg = await b.newPage(); pg.on('pageerror', (e) => console.log('PAGE', e.message));
const events = [], chunks = []; const hosts = new Set();
await pg.exposeFunction('__http', (json) => { const q = JSON.parse(json); hosts.add(new URL(q.url).hostname); const a = answer(q); if (!a) return new Promise(() => {}); const [status, headers, body] = a; return { status, headers, body: body.toString('base64'), url: q.url }; });
await pg.exposeFunction('__ev', (j) => { const e = JSON.parse(j); if (e.type === 'begin') chunks.length = 0; events.push(e); }); await pg.exposeFunction('__chunk', (c) => { chunks.push(Buffer.from(c, 'base64')); });
await pg.evaluateOnNewDocument(() => { window.DingusEngine = { http: (id, j) => __http(j).then((r) => dingusEngine.reply(id, r)), event: (j) => __ev(j), chunk: (c) => __chunk(c) }; });
await pg.goto(`http://localhost:${srv.address().port}/`);
const go = async (m, u = `https://youtu.be/${VID}`) => { mode = m; await pg.evaluate(() => dingusEngine.cancel()); events.length = chunks.length = 0; hits = {}; refusals = 0; const t = Date.now(); await pg.evaluate((x) => dingusEngine.fetch(x, 7), u); await new Promise((r) => setTimeout(r, 200)); const l = events.findLast((x) => !['meta', 'picture', 'log'].includes(x.type)); console.log(m, Date.now() - t, 'ms', JSON.stringify(l), JSON.stringify(hits)); return l; };
let e = await go('quick'); assert.equal(e.type, 'done'); assert.ok(Buffer.concat(chunks).equals(file), 'quick bytes match'); assert.equal(hits['/s/player/deadbeef/player_es6.vflset/en_US/base.js'], undefined, 'no player script on the quick route'); assert.ok(events.some((x) => x.type === 'meta' && x.by === 'Test Band') && events.some((x) => x.type === 'picture' && x.src.startsWith('data:image/jpeg;base64,')));
e = await go('ok'); assert.equal(e.type, 'done'); assert.equal(e.title, 'Test Song'); assert.equal(sawToken, 80); let got = Buffer.concat(chunks); assert.ok(got.equals(Buffer.concat([head, ...segs])), 'SABR bytes match the source file'); fs.writeFileSync('/tmp/t/sabr.m4a', got);
e = await go('long', `https://youtu.be/${VID}?t=2000`); assert.equal(e.type, 'done'); assert.equal(e.windowStart, 1940); assert.ok(!e.short); { const n = Buffer.concat(chunks).toString('latin1').split('moof').length - 1; assert.ok(n >= 180 && n <= 196, `15 minutes of a long video, got ${n * 5} s`); }
e = await go('plainlong', `https://youtu.be/${VID}?t=2002`); assert.equal(e.type, 'done'); assert.equal(e.windowStart, 1940); assert.ok(Buffer.concat(chunks).equals(Buffer.concat([head, ...longSegs.slice(388, 568)])), 'exactly the wanted 15 minutes');
await pg.reload(); e = await go('slowtrust'); assert.equal(e.type, 'done'); assert.ok(!e.short, 'the check is run again until it is believed'); assert.ok(Buffer.concat(chunks).equals(Buffer.concat([head, ...segs])), 'whole song after a late yes'); console.log(events.filter((x) => x.type === 'log').map((x) => x.text).join(' | '));
await pg.reload(); e = await go('never'); assert.equal(e.type, 'done'); assert.equal(e.short, 60, 'keeps the first minute when it is never believed'); assert.ok(Buffer.concat(chunks).equals(Buffer.concat([head, ...segs.slice(0, 12)]))); await pg.reload();
e = await go('flaky'); assert.equal(e.type, 'done'); assert.ok(Buffer.concat(chunks).equals(file), 'carries on from the same byte after a refusal'); assert.ok(events.some((x) => x.type === 'log' && /403 from googlevideo.com\/direct, VISIONOS, for IPv4/.test(x.text)));
e = await go('tv'); assert.equal(e.type, 'done'); assert.ok(Buffer.concat(chunks).equals(file)); assert.ok(events.some((x) => x.name === 'wait'), 'waits for the advert');
e = await go('quick403'); assert.equal(e.type, 'done'); assert.ok(Buffer.concat(chunks).equals(file), 'TV route after the quick one is refused');
e = await go('nosabr'); assert.equal(e.type, 'done'); assert.ok(Buffer.concat(chunks).equals(file), 'fallback bytes match');
await pg.evaluate(() => { dingusEngine.limits.find = 1200; }); e = await go('hang'); assert.equal(e.type, 'done', 'a silent route is dropped and the next one works');
e = await go('bot'); assert.equal(e.type, 'error'); assert.match(e.message, /VPN/); assert.match(e.log, /quick, .*not a bot/);
const wk = await pg.evaluate(() => { const W = window.Worker; window.Worker = function () { throw new Error('workers are off'); }; dingusEngine.cancel(); return !!W; }); e = await go('quick'); assert.equal(e.type, 'done', 'works without workers'); e = await go('ok'); assert.equal(e.type, 'done');
e = await go('gone'); assert.equal(e.type, 'error'); assert.equal(e.refused, true); assert.equal(e.message, 'This video is unavailable');
e = await go('ok', 'https://example.com/x'); assert.equal(e.refused, true);
// a second download must silence the first one completely
mode = 'quick403'; events.length = chunks.length = 0; await pg.evaluate((v) => { dingusEngine.fetch(v, 1); return new Promise((r) => setTimeout(r, 300)); }, `https://youtu.be/${VID}`); mode = 'ok'; const mark = events.length;
await pg.evaluate((v) => dingusEngine.fetch(v, 2), `https://youtu.be/${VID}`); await new Promise((r) => setTimeout(r, 9000)); assert.ok(events.slice(mark).every((x) => x.type === 'log' || x.job === 2), 'old download went quiet'); assert.ok(Buffer.concat(chunks).equals(Buffer.concat([head, ...segs])), 'no mixing');
console.log('hosts used:', [...hosts].join(' ')); console.log('ENGINE OK'); await b.close(); srv.close();
