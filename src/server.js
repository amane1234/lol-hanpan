// Node server for a container host (bunny.net Magic Containers). Run exactly one: the rooms live in this process.
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createApp, isRoute, MAX_BODY } from './app.js';

export function openStore(dir) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'state.json');
  let rooms = [];
  try {
    rooms = JSON.parse(readFileSync(file, 'utf8')).rooms;
    if (!Array.isArray(rooms)) throw new Error(file + ' has no room list');
  } catch (e) {
    // A damaged file stops the server instead of being replaced by an empty list.
    if (e.code !== 'ENOENT') throw e;
  }
  const store = {
    rooms,
    save() {
      writeFileSync(file + '.tmp', JSON.stringify({ rooms: store.rooms }));
      renameSync(file + '.tmp', file);
    },
  };
  store.save(); // a volume that cannot be written fails here, not at the first sign-up
  return store;
}

async function serve(req, res, handle) {
  const { headers } = req;
  // bunny.net's CDN reports the address the visitor used in these two headers.
  const scheme = headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
  const url = new URL(scheme + '://' + (headers['cdn-host'] || headers.host) + req.url);
  if (!isRoute(req.method, url.pathname)) return res.writeHead(404).end('Not found');

  let body;
  if (req.method === 'POST') {
    // Stop keeping bytes once over the limit; the app then refuses the request.
    const chunks = [];
    let size = 0;
    for await (const chunk of req) if (size <= MAX_BODY) {
      chunks.push(chunk);
      size += chunk.length;
    }
    body = Buffer.concat(chunks);
  }

  const request = new Request(url, { method: req.method, headers, body });
  const response = await handle(request, headers['x-real-ip'] || req.socket.remoteAddress);
  const out = Object.fromEntries(response.headers);
  let bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length && /\bgzip\b/.test(headers['accept-encoding'] || '')) {
    bytes = gzipSync(bytes);
    out['content-encoding'] = 'gzip';
    out.vary = 'Accept-Encoding';
  }
  out['content-length'] = bytes.length;
  res.writeHead(response.status, out).end(bytes);
}

export function start({ port, dir }) {
  const page = readFileSync(new URL('./page.html', import.meta.url), 'utf8');
  const handle = createApp({ store: openStore(dir), page });
  return createServer((req, res) => serve(req, res, handle).catch(e => {
    console.error(e);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  })).listen(port);
}

if (import.meta.main) {
  const port = Number(process.env.PORT) || 8080;
  start({ port, dir: process.env.DATA_DIR || 'data' });
  console.log('listening on ' + port);
  // As the container's first process, Node ignores SIGTERM without a handler. Saves are synchronous.
  process.on('SIGTERM', () => process.exit(0));
}
