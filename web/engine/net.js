// fetch() that goes through the phone's own HTTPS broker, because a page may not read YouTube's answers itself.
import { USER_AGENT } from 'bgutils-js/utils';

export const toB64 = (bytes) => new Promise((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1));
  r.onerror = () => no(r.error);
  r.readAsDataURL(new Blob([bytes]));
});
export function fromB64(b64) {
  const bin = atob(b64), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function bodyBytes(body) {
  if (body == null) return null;
  if (typeof body === 'string') return new TextEncoder().encode(body);
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  if (ArrayBuffer.isView(body)) return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  return new Uint8Array(await new Response(body).arrayBuffer());
}

export function makeFetch(send) {
  let seq = 0; const pending = new Map();
  return {
    reply(id, r) { const p = pending.get(id); if (p) { pending.delete(id); p.ok(r); } },
    async fetch(input, init = {}) {
      const isReq = input instanceof Request, url = String(isReq ? input.url : input), headers = {};
      if (isReq) input.headers.forEach((v, k) => { headers[k] = v; });
      if (init.headers) new Headers(init.headers).forEach((v, k) => { headers[k] = v; });
      headers['user-agent'] ??= USER_AGENT;
      const method = init.method || (isReq ? input.method : 'GET');
      if (method !== 'GET') headers.origin ??= 'https://www.youtube.com';
      let body = init.body;
      if (body == null && isReq && method !== 'GET') body = await input.clone().arrayBuffer();
      const bytes = await bodyBytes(body), b64 = bytes ? await toB64(bytes) : null, signal = init.signal;
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const id = ++seq;
      const r = await new Promise((ok, no) => {
        pending.set(id, { ok });
        signal?.addEventListener('abort', () => { if (pending.delete(id)) no(new DOMException('Aborted', 'AbortError')); });
        send(id, JSON.stringify({ url, method, headers, body: b64 }));
      });
      if (r.error) throw new TypeError(`${r.error} (${new URL(url).hostname})`);
      const res = new Response(r.status === 204 || r.status === 304 ? null : fromB64(r.body), { status: r.status, headers: r.headers });
      Object.defineProperty(res, 'url', { value: r.url || url });
      return res;
    }
  };
}
