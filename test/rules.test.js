import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apply, view, prune, DAY, MAX_OWNED } from '../src/rules.js';

const now = Date.parse('2026-12-27T12:00:00+09:00');
let n = 0;
const id = () => 'id' + ++n;
const make = (rooms = [], who = 'host', extra = {}) =>
  apply(rooms, { action: 'create', title: '내전', start: now + 3600e3, capacity: 10, waitLimit: 10, nick: 'boss' + n, mode: 'play', ...extra }, who, now, id);
const join = (rooms, nick, who, mode = 'play') => apply(rooms, { action: 'join', id: rooms[0].id, nick, mode }, who, now, id);
const act = (rooms, action, entry, who) => apply(rooms, { action, id: rooms[0].id, entry }, who, now, id);
const status = code => e => e.status === code;

test('a room never overfills and the waiting list is capped', () => {
  const rooms = []; make(rooms);
  for (let i = 1; i < 10; i++) join(rooms, 'p' + i, 'u' + i);
  assert.throws(() => join(rooms, 'late', 'x'), status(409));
  for (let i = 0; i < 10; i++) join(rooms, 'w' + i, 'w' + i, 'wait');
  assert.throws(() => join(rooms, 'w-more', 'x', 'wait'), status(409));
  assert.equal(rooms[0].users.length, 10);
});

test('nicknames are unique ignoring case and invisible characters', () => {
  const rooms = []; make(rooms);
  join(rooms, 'Faker', 'a');
  assert.throws(() => join(rooms, ' fa\u{200B}ker ', 'b'), status(409));
  assert.throws(() => join(rooms, '\u{200B}', 'b'), status(400));
  assert.throws(() => join(rooms, 'x'.repeat(17), 'b'), status(400));
});

test('only the owner or the host can cancel, only the host can change the room', () => {
  const rooms = []; make(rooms);
  const { person: { id: member } } = join(rooms, 'a', 'alice');
  assert.throws(() => act(rooms, 'cancel', member, 'bob'), status(403));
  assert.throws(() => act(rooms, 'delete', null, 'alice'), status(403));
  act(rooms, 'cancel', member, 'alice');
  const again = join(rooms, 'a', 'alice');
  act(rooms, 'cancel', again.person.id, 'host');
  act(rooms, 'delete', null, 'host');
  assert.equal(rooms.length, 0);
});

test('move goes from waiting to playing only when a seat is free', () => {
  const rooms = []; make(rooms);
  const ids = [];
  for (let i = 1; i < 10; i++) ids.push(join(rooms, 'p' + i, 'u' + i).person.id);
  const waiting = join(rooms, 'w', 'w', 'wait').person.id;
  assert.throws(() => act(rooms, 'move', waiting, 'w'), status(409));
  act(rooms, 'cancel', ids[0], 'u1');
  act(rooms, 'move', waiting, 'w');
  assert.equal(rooms[0].users.at(-1).nick, 'w');
  assert.equal(rooms[0].waiting.length, 0);
});

test('a player can step back to the end of the waiting list', () => {
  const rooms = []; make(rooms, 'host', { waitLimit: 10 });
  const a = join(rooms, 'a', 'alice').person.id;
  join(rooms, 'w', 'w', 'wait');
  assert.throws(() => act(rooms, 'bench', a, 'bob'), status(403));
  act(rooms, 'bench', a, 'alice');
  assert.deepEqual(rooms[0].waiting.map(p => p.nick), ['w', 'a']);
  assert.equal(rooms[0].users.length, 1);
  assert.throws(() => act(rooms, 'bench', a, 'alice'), status(409));
  assert.equal(rooms[0].waiting.length, 2);

  // The host keeps the room after stepping back.
  act(rooms, 'bench', rooms[0].users[0].id, 'host');
  assert.equal(view(rooms, 'host', now).rooms[0].host, true);
  assert.equal(rooms[0].waiting.at(-1).crown, true);

  for (const waitLimit of [0, 10]) {
    const closed = []; make(closed, 'host', { waitLimit, capacity: 20 });
    for (let i = 0; i < waitLimit; i++) join(closed, 'w' + i, 'w' + i, 'wait');
    assert.throws(() => act(closed, 'bench', closed[0].users[0].id, 'host'), status(409));
    assert.equal(closed[0].users.length, 1);
  }
});

test('bad input and limits are rejected without changing anything', () => {
  const rooms = [];
  for (const capacity of [0, 15, 60]) assert.throws(() => make(rooms, 'h', { capacity }), status(400));
  for (const waitLimit of [5, 60, undefined]) assert.throws(() => make(rooms, 'h', { waitLimit }), status(400));
  assert.throws(() => make(rooms, 'h', { start: now - DAY }), status(400));
  assert.throws(() => make(rooms, 'h', { nick: '' }), status(400));
  assert.throws(() => make(rooms, ''), status(401));
  assert.equal(rooms.length, 0);
  for (let i = 0; i < MAX_OWNED; i++) make(rooms);
  assert.throws(() => make(rooms), status(409));
});

test('a form sent twice does its work once', () => {
  const rooms = [];
  const first = make(rooms, 'host', { token: 't1' });
  assert.equal(make(rooms, 'host', { token: 't1' }).room, first.room);
  const a = join(rooms, 'a', 'alice');
  assert.equal(join(rooms, 'A', 'alice').person.id, a.person.id);
  assert.equal(rooms.length, 1);
  assert.equal(rooms[0].users.length, 2);
  assert.throws(() => join(rooms, 'a', 'bob'), status(409));
});

test('the stored name is trimmed and whole, so it can go back into a cookie', () => {
  const rooms = [];
  make(rooms);
  const { person } = join(rooms, '  a' + '🔥'.repeat(15) + '  ', 'a');
  assert.equal([...person.nick].length, 16);
  assert.doesNotThrow(() => encodeURIComponent(person.nick));
});

test('the waiting limit is a room setting', () => {
  const closed = []; make(closed, 'host', { waitLimit: 0 });
  assert.throws(() => join(closed, 'w', 'w', 'wait'), status(409));

  const rooms = []; make(rooms, 'host', { capacity: 50, waitLimit: 20 });
  for (let i = 0; i < 20; i++) join(rooms, 'w' + i, 'w' + i, 'wait');
  assert.throws(() => join(rooms, 'more', 'x', 'wait'), status(409));
  const { id: roomId, title, start, capacity } = rooms[0];
  const shrink = () => apply(rooms, { action: 'update', id: roomId, title, start, capacity, waitLimit: 10 }, 'host', now, id);
  assert.throws(shrink, status(409));
  assert.equal(rooms[0].waitLimit, 20);
});

test('owner hashes never reach the page and old rooms expire', () => {
  const rooms = []; make(rooms, 'secret-hash');
  const seen = view(rooms, 'other', now);
  assert.ok(!JSON.stringify(seen).includes('secret-hash'));
  assert.equal(seen.rooms[0].host, false);
  assert.equal(view(rooms, 'secret-hash', now).rooms[0].users[0].mine, true);
  assert.equal(prune(rooms, rooms[0].start + DAY - 1).length, 1);
  assert.equal(prune(rooms, rooms[0].start + DAY).length, 0);
});
