// Request handling shared by the Cloudflare Worker (index.js) and the Node server (server.js).
import { render } from './render.js';
import { apply, view, prune, Fail } from './rules.js';

export const MAX_BODY = 2000;
// Anything else (bots, /robots.txt) is refused before it reaches the stored rooms.
export const isRoute = (method, pathname) => ['GET /', 'HEAD /', 'POST /', 'POST /api'].includes(method + ' ' + pathname);

const HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  // No script-src: the page has no script and the browser is told to run none.
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};
const DONE = { create: 'created', update: 'saved', delete: 'deleted', cancel: 'cancelled', move: 'moved', bench: 'benched' };

const hex = bytes => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
const randomHex = size => hex(crypto.getRandomValues(new Uint8Array(size)));
const newId = () => randomHex(8);
const hash = async s => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const cookie = (request, name) => new RegExp('(?:^|;\\s*)' + name + '=([^;]*)').exec(request.headers.get('Cookie') || '')?.[1] ?? '';
const deviceKey = request => /^[0-9a-f]{32}$/.exec(cookie(request, 'k'))?.[0];
const lastNick = request => { try { return decodeURIComponent(cookie(request, 'n')); } catch { return ''; } };
const setCookie = (url, name, value) =>
  `${name}=${value}; Path=/; Max-Age=34560000; HttpOnly; SameSite=Lax${url.protocol === 'https:' ? '; Secure' : ''}`;

/**
 * `store` holds `rooms` and writes them with `save()`; `page` is the HTML shell.
 * The returned function answers one request that passed isRoute(); `ip` is the visitor's address.
 */
export function createApp({ store, page }) {
  const hits = new Map();

  // shortcut: counted in memory, resets on restart or when the object sleeps; use the host's rate limiting if abused.
  function limited(ip) {
    const now = Date.now();
    if (hits.size > 5000) hits.clear();
    const recent = (hits.get(ip) || []).filter(t => now - t < 60e3);
    recent.push(now);
    hits.set(ip, recent);
    return recent.length > 30;
  }

  async function show(request, url, state, status = 200) {
    const headers = new Headers(HEADERS);
    let key = deviceKey(request);
    if (!key) {
      key = randomHex(16);
      headers.set('Set-Cookie', setCookie(url, 'k', key));
    }
    const who = await hash(key);
    const now = Date.now();
    store.rooms = prune(store.rooms, now);
    const body = render(view(store.rooms, who, now), { ...state, nick: state.nick ?? lastNick(request), token: newId(), origin: url.origin });
    return new Response(page.replace('__BODY__', () => body), { status, headers });
  }

  async function submit(request, url, ip) {
    const refuse = (error, status, state) => show(request, url, { error, ...state }, status);
    if (request.headers.get('Origin') !== url.origin ||
      !request.headers.get('Content-Type')?.startsWith('application/x-www-form-urlencoded'))
      return refuse('허용되지 않은 요청이에요.', 403);
    if (limited(ip)) return refuse('요청이 너무 잦아요. 1분 뒤 다시 시도해 주세요.', 429);
    const raw = await request.text();
    if (raw.length > MAX_BODY) return refuse('요청을 읽지 못했어요.', 400);
    const values = Object.fromEntries(new URLSearchParams(raw));
    // In an entry's sheet the pressed button is named after the action and holds the entry id.
    for (const action of ['move', 'bench', 'cancel']) if (values[action]) Object.assign(values, { action, entry: values[action] });
    const key = deviceKey(request);
    const who = key ? await hash(key) : '';
    const body = {
      ...values,
      start: Date.parse(values.start + ':00+09:00'),
      capacity: Number(values.capacity),
      waitLimit: Number(values.waitLimit),
    };
    let result;
    try {
      // apply() is synchronous, so two sign-ups cannot both take the last seat.
      store.rooms = prune(store.rooms, Date.now());
      result = apply(store.rooms, body, who, Date.now(), newId);
    } catch (e) {
      if (!(e instanceof Fail)) throw e;
      return refuse(e.message, e.status, { values, selected: values.id });
    }
    await store.save();
    const msg = DONE[values.action] ?? (values.mode === 'wait' ? 'waiting' : 'joined');
    // Answer with the new page to save a round trip. create and delete change the address, so they still redirect.
    // shortcut: reloading a 200 result asks to send the form again; go back to redirecting if that bites.
    const response = values.action === 'create' || values.action === 'delete'
      ? new Response(null, { status: 303, headers: { Location: `/?${result.room ? 'room=' + result.room + '&' : ''}msg=${msg}` } })
      : await show(request, url, { selected: result.room, msg, nick: result.person?.nick });
    // Remember the name as it was stored (trimmed and checked), to fill it in next time.
    if (result.person) response.headers.append('Set-Cookie', setCookie(url, 'n', encodeURIComponent(result.person.nick)));
    return response;
  }

  return function handle(request, ip) {
    const url = new URL(request.url);
    if (request.method === 'POST') return submit(request, url, ip);
    // A "done" message is shown only on arrival from our own page, not to a friend who opens a copied address.
    const own = request.headers.get('Referer')?.startsWith(url.origin + '/');
    return show(request, url, { selected: url.searchParams.get('room'), msg: own ? url.searchParams.get('msg') : null });
  };
}
