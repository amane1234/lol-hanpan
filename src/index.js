import { DurableObject } from 'cloudflare:workers';
import page from './page.html';
import { createApp, isRoute } from './app.js';

export default {
  fetch(request, env) {
    if (!isRoute(request.method, new URL(request.url).pathname)) return new Response('Not found', { status: 404 });
    // The hint only counts when the object is first created; it cannot move afterwards.
    return env.LOBBY.get(env.LOBBY.idFromName('lobby'), { locationHint: 'apac-ne' }).fetch(request);
  },
};

// One object holds every room, so requests are applied one at a time and a room cannot overfill.
export class Lobby extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const store = { rooms: [], save: () => ctx.storage.put('state', { rooms: store.rooms }) };
    ctx.blockConcurrencyWhile(async () => {
      store.rooms = (await ctx.storage.get('state'))?.rooms ?? [];
    });
    this.handle = createApp({ store, page });
  }

  fetch(request) {
    return this.handle(request, request.headers.get('CF-Connecting-IP') || 'local');
  }
}
