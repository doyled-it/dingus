// One promise-based bridge for both phones. Android: DingusNative; iPhone: webkit handler.
let n = 0;
const waiting = new Map(), handlers = {};

export function call(method, args = {}) {
  return new Promise((ok, no) => {
    const id = ++n;
    waiting.set(id, { ok, no });
    const json = JSON.stringify(args);
    if (window.DingusNative) DingusNative.call(id, method, json);
    else if (window.webkit?.messageHandlers?.dingus) webkit.messageHandlers.dingus.postMessage({ id, method, json });
    else { waiting.delete(id); no(new Error('This only works inside the app.')); }
  });
}
export const on = (type, fn) => { handlers[type] = fn; };

window.dingusBridge = {
  reply(id, value, error) {
    const p = waiting.get(id);
    waiting.delete(id);
    if (p) error ? p.no(new Error(error)) : p.ok(value);
  },
  event(type, data) { handlers[type]?.(data); },
  back: () => handlers.back?.() ?? false
};
