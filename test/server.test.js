import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { start, openStore } from '../src/server.js';

const newDir = () => mkdtempSync(join(tmpdir(), 'hanpan-'));
async function run(dir) {
  const server = start({ port: 0, dir });
  await once(server, 'listening');
  return { server, base: 'http://127.0.0.1:' + server.address().port };
}
// What bunny.net's CDN adds in front of the container.
const cdn = { 'CDN-Host': 'lobby.example', 'X-Forwarded-Proto': 'https', Cookie: 'k=' + 'a'.repeat(32) };
const post = (base, body, origin = 'https://lobby.example') => fetch(base + '/api', {
  method: 'POST', redirect: 'manual', headers: { ...cdn, Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded' }, body,
});
const room = new URLSearchParams({
  action: 'create', title: '서버 시험', capacity: '10', waitLimit: '10', nick: '방장', mode: 'play',
  start: new Date(Date.now() + 36e5 * 11).toISOString().slice(0, 16),
});

test('a room made through the CDN is stored and survives a restart', async t => {
  const dir = newDir();
  let { server, base } = await run(dir);
  t.after(() => server.close());
  const made = await post(base, room);
  assert.equal(made.status, 303);
  assert.match(made.headers.get('set-cookie'), /^n=.*; Secure$/);

  const id = /room=(\w+)/.exec(made.headers.get('location'))[1];
  const join = new URLSearchParams({ action: 'join', id, nick: '둘째', mode: 'play' });
  for (let i = 0; i < 2; i++) {
    const joined = await post(base, join);
    assert.equal(joined.status, 200);
    assert.match(joined.headers.get('set-cookie'), /^n=%.*; Secure$/);
    const html = await joined.text();
    assert.ok(html.includes('참가했어요!') && html.includes('2 / 10명') && html.includes('value="둘째"'));
  }
  server.close();

  ({ server, base } = await run(dir));
  const page = await fetch(base + '/', { headers: cdn });
  assert.equal(page.headers.get('content-encoding'), 'gzip');
  assert.equal(page.headers.get('cache-control'), 'private, no-store');
  const html = await page.text();
  assert.ok(html.includes('서버 시험') && html.includes('https://lobby.example/?room='));
});

test('other sites, big bodies and unknown addresses are refused', async t => {
  const { server, base } = await run(newDir());
  t.after(() => server.close());
  assert.equal((await post(base, room, 'https://evil.example')).status, 403);
  assert.equal((await post(base, 'title=' + 'x'.repeat(300000))).status, 400);
  assert.equal((await fetch(base + '/robots.txt')).status, 404);
  assert.equal((await fetch(base + '//evil.example/')).status, 404);
});

test('a damaged state file is kept, not overwritten', () => {
  const dir = newDir();
  writeFileSync(join(dir, 'state.json'), '{"rooms":');
  assert.throws(() => openStore(dir));
  assert.equal(readFileSync(join(dir, 'state.json'), 'utf8'), '{"rooms":');
});
