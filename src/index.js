import { DurableObject } from 'cloudflare:workers';
import page from './page.html';
import { createApp, isRoute } from './app.js';

export default {
  fetch(request, env) {
    if (!isRoute(request.method, new URL(request.url).pathname)) return new Response('Not found', { status: 404 });
    // Near where Korean visitors enter Cloudflare (LAX). The hint only counts when the object is first created.
    return env.LOBBY.get(env.LOBBY.idFromName('lobby-wnam'), { locationHint: 'wnam' }).fetch(request);
  },
};

// One object holds every room, so requests are applied one at a time and a room cannot overfill.
export class Lobby extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const store = { rooms: [], save: () => ctx.storage.put('state', { rooms: store.rooms }) };
    ctx.blockConcurrencyWhile(async () => {
      let state = await ctx.storage.get('state');
      // First start of the moved object: copy the rooms from the old one. A failure throws, so it is retried.
      const old = env.LOBBY.idFromName('lobby');
      if (!state && !ctx.id.equals(old)) {
        state = (await env.LOBBY.get(old).read()) ?? { rooms: [] };
        await ctx.storage.put('state', state);
      }
      store.rooms = state?.rooms ?? [];
    });
    this.handle = createApp({ store, page });
  }

  read() {
    return this.ctx.storage.get('state');
  }

  fetch(request) {
    return this.handle(request, request.headers.get('CF-Connecting-IP') || 'local');
  }
}
