import { DurableObject } from 'cloudflare:workers';
import page from './page.html';
import { render } from './render.js';
import { apply, view, prune, Fail } from './rules.js';

export default {
  fetch(request, env) {
    // Anything else (bots, /robots.txt) ends here and never uses the Durable Object.
    const route = request.method + ' ' + new URL(request.url).pathname;
    if (!['GET /', 'HEAD /', 'POST /api'].includes(route)) return new Response('Not found', { status: 404 });
    // The hint only counts when the object is first created; it cannot move afterwards.
    return env.LOBBY.get(env.LOBBY.idFromName('lobby'), { locationHint: 'apac-ne' }).fetch(request);
  },
};

const HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  // No script-src: the page has no script and the browser is told to run none.
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};
const DONE = { create: 'created', update: 'saved', delete: 'deleted', cancel: 'cancelled', move: 'moved' };

const hex = bytes => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
const randomHex = size => hex(crypto.getRandomValues(new Uint8Array(size)));
const newId = () => randomHex(8);
const hash = async s => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const cookie = (request, name) => new RegExp('(?:^|;\\s*)' + name + '=([^;]*)').exec(request.headers.get('Cookie') || '')?.[1] ?? '';
const deviceKey = request => /^[0-9a-f]{32}$/.exec(cookie(request, 'k'))?.[0];
const lastNick = request => { try { return decodeURIComponent(cookie(request, 'n')); } catch { return ''; } };
const setCookie = (url, name, value) =>
  `${name}=${value}; Path=/; Max-Age=34560000; HttpOnly; SameSite=Lax${url.protocol === 'https:' ? '; Secure' : ''}`;

// One object holds every room, so requests are applied one at a time and a room cannot overfill.
export class Lobby extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.hits = new Map();
    ctx.blockConcurrencyWhile(async () => {
      this.rooms = (await ctx.storage.get('state'))?.rooms ?? [];
    });
  }

  // shortcut: counted in memory, resets when the object sleeps; use a rate limiting binding if abused.
  limited(ip) {
    const now = Date.now();
    if (this.hits.size > 5000) this.hits.clear();
    const recent = (this.hits.get(ip) || []).filter(t => now - t < 60e3);
    recent.push(now);
    this.hits.set(ip, recent);
    return recent.length > 30;
  }

  // The Worker above lets through only the page itself and the form post.
  fetch(request) {
    const url = new URL(request.url);
    if (request.method === 'POST') return this.submit(request, url);
    // A "done" message is shown only on arrival from our own page, not to a friend who opens a copied address.
    const own = request.headers.get('Referer')?.startsWith(url.origin + '/');
    return this.page(request, url, { selected: url.searchParams.get('room'), msg: own ? url.searchParams.get('msg') : null });
  }

  async submit(request, url) {
    const refuse = (error, status, state) => this.page(request, url, { error, ...state }, status);
    if (request.headers.get('Origin') !== url.origin ||
      !request.headers.get('Content-Type')?.startsWith('application/x-www-form-urlencoded'))
      return refuse('허용되지 않은 요청이에요.', 403);
    if (this.limited(request.headers.get('CF-Connecting-IP') || 'local'))
      return refuse('요청이 너무 잦아요. 1분 뒤 다시 시도해 주세요.', 429);
    const raw = await request.text();
    if (raw.length > 2000) return refuse('요청을 읽지 못했어요.', 400);
    const values = Object.fromEntries(new URLSearchParams(raw));
    // In an entry's sheet the pressed button is named after the action and holds the entry id.
    for (const action of ['move', 'cancel']) if (values[action]) Object.assign(values, { action, entry: values[action] });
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
      this.rooms = prune(this.rooms, Date.now());
      result = apply(this.rooms, body, who, Date.now(), newId);
    } catch (e) {
      if (!(e instanceof Fail)) throw e;
      return refuse(e.message, e.status, { values, selected: values.id });
    }
    await this.ctx.storage.put('state', { rooms: this.rooms });
    // Redirect, so reloading the result does not send the form again.
    const msg = DONE[values.action] ?? (values.mode === 'wait' ? 'waiting' : 'joined');
    const headers = new Headers({ Location: `/?${result.room ? 'room=' + result.room + '&' : ''}msg=${msg}` });
    // Remember the name as it was stored (trimmed and checked), to fill it in next time.
    if (result.person) headers.set('Set-Cookie', setCookie(url, 'n', encodeURIComponent(result.person.nick)));
    return new Response(null, { status: 303, headers });
  }

  async page(request, url, state, status = 200) {
    const headers = new Headers(HEADERS);
    let key = deviceKey(request);
    if (!key) {
      key = randomHex(16);
      headers.set('Set-Cookie', setCookie(url, 'k', key));
    }
    const now = Date.now();
    this.rooms = prune(this.rooms, now);
    const body = render(view(this.rooms, await hash(key), now), { ...state, nick: lastNick(request), token: newId(), origin: url.origin });
    return new Response(page.replace('__BODY__', () => body), { status, headers });
  }
}
