export const DAY = 864e5;
export const SIZES = [10, 20, 30, 40, 50];
export const WAIT_SIZES = [0, 10, 20, 30, 40, 50];
const MAX_ROOMS = 30;
export const MAX_OWNED = 3;

export class Fail extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
const need = (ok, message, status) => { if (!ok) throw new Fail(message, status); };

// Control, zero-width and bidi characters would let two names look identical.
const HIDDEN = /[\p{Cc}\u{200B}\u{200E}\u{200F}\u{202A}-\u{202E}\u{2060}-\u{2069}\u{FEFF}]/gu;
function text(value, max, label) {
  const s = typeof value === 'string' ? value.normalize('NFC').replace(HIDDEN, '').trim() : '';
  need(s, label + ' 입력해 주세요.');
  need([...s].length <= max, `${label} ${max}자 안으로 입력해 주세요.`);
  return s;
}

function details(body, now, earliest) {
  const title = text(body.title, 24, '방 이름을');
  need(Number.isSafeInteger(body.start) && body.start >= earliest && body.start <= now + 366 * DAY,
    '시작 시간을 지금 이후, 1년 안으로 골라 주세요.');
  need(SIZES.includes(body.capacity), '정원은 10명 단위로 50명까지 골라 주세요.');
  need(WAIT_SIZES.includes(body.waitLimit), '대기 인원은 10명 단위로 50명까지 골라 주세요.');
  return { title, start: body.start, capacity: body.capacity, waitLimit: body.waitLimit };
}

// The same sign-up sent twice from one device returns the first one.
function signUp(room, body, who, newId) {
  const nick = text(body.nick, 16, '닉네임을');
  need(body.mode === 'play' || body.mode === 'wait', '신청 방식을 골라 주세요.');
  const play = body.mode === 'play';
  const list = play ? room.users : room.waiting;
  const same = p => p.nick.toLowerCase() === nick.toLowerCase();
  const done = list.find(p => p.owner === who && same(p));
  if (done) return done;
  need(![...room.users, ...room.waiting].some(same), '이미 신청한 닉네임이에요.', 409);
  need(list.length < (play ? room.capacity : room.waitLimit),
    play ? '정원이 찼어요. 대기로 신청해 주세요.' : '대기가 마감됐어요.', 409);
  const person = { id: newId(), nick, owner: who };
  list.push(person);
  return person;
}

export const prune = (rooms, now) => rooms.filter(r => r.start + DAY > now);

/** Changes `rooms` in place. Every check runs before the first change, so a Fail leaves it untouched. */
export function apply(rooms, body, who, now, newId) {
  need(who, '쿠키를 허용한 뒤 새로고침해 주세요.', 401);
  if (body.action === 'create') {
    // The same form sent twice (double tap) opens one room.
    const again = body.token && rooms.find(r => r.host === who && r.token === body.token);
    if (again) return { room: again.id, person: again.users.find(p => p.owner === who) };
    need(rooms.length < MAX_ROOMS, '열린 방이 너무 많아요. 잠시 뒤 다시 시도해 주세요.', 409);
    need(rooms.filter(r => r.host === who).length < MAX_OWNED, `방은 한 기기에서 ${MAX_OWNED}개까지 만들 수 있어요.`, 409);
    const room = { id: newId(), host: who, token: String(body.token ?? '').slice(0, 32), ...details(body, now, now - 5 * 60e3), users: [], waiting: [] };
    const person = signUp(room, body, who, newId);
    person.crown = true;
    rooms.push(room);
    return { room: room.id, person };
  }

  const room = rooms.find(r => r.id === body.id);
  need(room, '방이 없거나 이미 끝났어요.', 404);
  const isHost = room.host === who;

  if (body.action === 'join') return { room: room.id, person: signUp(room, body, who, newId) };
  if (body.action === 'update' || body.action === 'delete') {
    need(isHost, '방장만 할 수 있어요.', 403);
    if (body.action === 'delete') {
      rooms.splice(rooms.indexOf(room), 1);
      return {};
    }
    const next = details(body, now, now - DAY);
    need(next.capacity >= room.users.length, '이미 참가한 인원보다 정원을 줄일 수 없어요.', 409);
    need(next.waitLimit >= room.waiting.length, '이미 대기 중인 인원보다 적게 줄일 수 없어요.', 409);
    Object.assign(room, next);
    return { room: room.id };
  }
  if (body.action === 'cancel' || body.action === 'move' || body.action === 'bench') {
    const from = [room.users, room.waiting].find(list => list.some(p => p.id === body.entry));
    need(from, '이미 취소된 신청이에요.', 404);
    const person = from.find(p => p.id === body.entry);
    need(isHost || person.owner === who, '신청한 기기나 방장만 바꿀 수 있어요.', 403);
    if (body.action === 'move') {
      need(from === room.waiting, '이미 참가 중이에요.', 409);
      need(room.users.length < room.capacity, '아직 빈자리가 없어요.', 409);
      room.users.push(person);
    }
    // Separate from 'move', so a form sent twice cannot send the person straight back.
    if (body.action === 'bench') {
      need(from === room.users, '이미 대기 중이에요.', 409);
      need(room.waiting.length < room.waitLimit, '대기가 마감됐어요.', 409);
      room.waiting.push(person);
    }
    from.splice(from.indexOf(person), 1);
    return { room: room.id };
  }
  throw new Fail('알 수 없는 요청이에요.');
}

/** What one viewer may see: owner hashes become `mine` and `host` flags. */
export function view(rooms, who, now) {
  const people = list => list.map(p => ({ id: p.id, nick: p.nick, crown: !!p.crown, mine: p.owner === who }));
  return {
    now,
    rooms: [...rooms].sort((a, b) => a.start - b.start).map(r => ({
      id: r.id, title: r.title, start: r.start, capacity: r.capacity, waitLimit: r.waitLimit, host: r.host === who,
      users: people(r.users), waiting: people(r.waiting),
    })),
  };
}
