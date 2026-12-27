import { test } from 'node:test';
import assert from 'node:assert/strict';
import { render } from '../src/render.js';

const now = Date.parse('2026-12-27T12:00:00+09:00');
const nasty = '"><script>x</script>\'&';
const person = { id: 'p1', nick: nasty, crown: true, mine: true };
const data = {
  now,
  rooms: [{ id: 'r1', title: nasty, start: now + 3600e3, capacity: 10, waitLimit: 10, host: true, users: [person], waiting: [] }],
};

test('nothing a user typed reaches the page as markup', () => {
  const values = { action: 'create', title: nasty, start: nasty, nick: nasty };
  for (const state of [{}, { error: nasty, values }, { error: nasty, values: { ...values, action: 'join' } }, { msg: nasty, nick: nasty }]) {
    const html = render(data, { token: 't', origin: 'http://x', ...state });
    assert.ok(!html.includes('<script'), JSON.stringify(state));
    assert.ok(!html.includes('"><'+'script'));
  }
});

test('only the host or the owner gets cancel forms', () => {
  const other = { now, rooms: [{ ...data.rooms[0], host: false, users: [{ ...person, mine: false }] }] };
  const html = render(other, { token: 't', origin: 'http://x' });
  assert.ok(!html.includes('name="cancel"') && !html.includes('value="delete"'));
  assert.ok(render(data, { token: 't', origin: 'http://x' }).includes('name="cancel"'));
});

test('a player can be moved to waiting only while it has room', () => {
  const draw = waitLimit => render({ now, rooms: [{ ...data.rooms[0], waitLimit }] }, { token: 't', origin: 'http://x' });
  assert.ok(draw(10).includes('name="bench"'));
  assert.ok(!draw(0).includes('name="bench"'));
});

const page = state => render(data, { token: 't', origin: 'http://x', ...state });

test('a link to a room that is gone says so', () => {
  assert.ok(page({ selected: 'old' }).includes('끝났거나 없어요. 다른 방'));
  assert.ok(!page({ selected: 'r1' }).includes('끝났거나'));
  assert.ok(render({ now, rooms: [] }, { selected: 'old', token: 't', origin: 'http://x' }).includes('끝났거나 없어요.</p>'));
});

test('only the listed done messages are shown', () => {
  assert.ok(page({ msg: 'joined' }).includes('참가했어요!'));
  assert.ok(!page({ msg: 'constructor' }).includes('role="status"'));
});

test('a form that failed is shown under the message, not at the end', () => {
  const html = page({ error: 'x', values: { action: 'create', title: '' } });
  assert.ok(html.indexOf('id="new"') < html.indexOf('class="card"'));
  assert.ok(page({}).indexOf('id="new"') > html.indexOf('class="card"') - 100);
  assert.ok(!html.includes('id="new" popover'));
});
