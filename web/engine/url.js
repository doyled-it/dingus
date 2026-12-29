export const MAX_MINUTES = 15; // decoded audio lives in memory, so long videos load as a window
const ID = /^[\w-]{11}$/;

export function findUrl(text) {
  return String(text || '').match(/(?<![\w.-])(?:https?:\/\/)?(?:[\w-]+\.)?(?:youtube\.com|youtu\.be|youtube-nocookie\.com)\/[^\s"'<>]+/i)?.[0] || null;
}

function parse(text) {
  const found = findUrl(text);
  if (!found) return null;
  try { return new URL(/^https?:/i.test(found) ? found : `https://${found}`); } catch { return null; }
}

export function videoIdFrom(text) {
  const u = parse(text);
  if (!u) return null;
  const parts = u.pathname.split('/').filter(Boolean);
  const id = u.hostname.toLowerCase().endsWith('youtu.be') ? parts[0]
    : parts[0] === 'watch' ? u.searchParams.get('v')
    : ['shorts', 'embed', 'live', 'v', 'e'].includes(parts[0]) ? parts[1] : u.searchParams.get('v');
  return ID.test(id || '') ? id : null;
}

export function startSecondsFrom(text) {
  const u = parse(text);
  const t = u?.searchParams.get('t') || u?.searchParams.get('start') || u?.hash.match(/t=([\dhms]+)/)?.[1];
  if (!t) return 0;
  if (/^\d+$/.test(t)) return +t;
  const m = t.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/);
  return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0;
}

export function planWindow(duration, wanted) {
  const max = MAX_MINUTES * 60;
  if (!duration || duration <= max) return { start: 0, length: duration || max, partial: !duration };
  const start = Math.min(Math.max(0, wanted - 60), duration - max);
  return { start, length: max, partial: true };
}
