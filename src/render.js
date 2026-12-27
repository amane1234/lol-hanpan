import { DAY, SIZES, WAIT_SIZES } from './rules.js';

const MESSAGES = {
  created: '방을 열었어요. 아래 공유에서 주소를 복사해 친구를 불러 보세요.',
  joined: '참가했어요!',
  waiting: '대기 명단에 올렸어요.',
  moved: '참가로 옮겼어요!',
  benched: '대기로 옮겼어요.',
  cancelled: '신청을 취소했어요.',
  saved: '저장했어요.',
  deleted: '방을 종료했어요.',
};
const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = value => String(value).replace(/[&<>"']/g, c => ESCAPES[c]);

// Korea has no daylight saving, so a fixed offset gives local time as "YYYY-MM-DDTHH:mm".
const kst = ms => new Date(ms + 9 * 36e5).toISOString().slice(0, 16);
const date = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', weekday: 'short' });
function when(ms, now) {
  const day = kst(ms).slice(0, 10);
  const label = day === kst(now).slice(0, 10) ? '오늘' : day === kst(now + DAY).slice(0, 10) ? '내일' : date.format(ms);
  return label + ' ' + kst(ms).slice(11);
}
function remaining(ms, now) {
  const min = Math.ceil((ms - now) / 6e4);
  if (min <= 0) return '시작 시간이 지났어요';
  const d = Math.floor(min / 1440), h = Math.floor(min % 1440 / 60), m = min % 60;
  return (d ? d + '일 ' + h + '시간' : h ? h + '시간 ' + m + '분' : m + '분') + ' 뒤 시작';
}

// The address posted to is the one that stays in the bar, so it names the room.
const form = (fields, body) => `<form method="post" action="${fields.id ? '/?room=' + esc(fields.id) : '/'}">${Object.entries(fields).map(([k, v]) =>
  `<input type="hidden" name="${k}" value="${esc(v)}">`).join('')}${body}</form>`;
const icon = name => `<svg aria-hidden="true"><use href="#${name}"/></svg>`;
const notice = (text, role = 'status') => `<p class="notice" role="${role}">${text}</p>`;
const select = (label, name, sizes, chosen) => `<label>${label}<select name="${name}">${sizes.map(n =>
  `<option value="${n}"${n === Number(chosen) ? ' selected' : ''}>${n ? n + '명' : '받지 않음'}</option>`).join('')}</select></label>`;
const nickInput = (value, id) => `<input${id ? ` id="${id}"` : ''} name="nick" maxlength="16" autocomplete="off" required placeholder="닉네임" aria-label="닉네임" value="${esc(value)}">`;
const roomFields = v => `<label>방 이름<input name="title" maxlength="24" autocomplete="off" required placeholder="예) 퇴근 후 한 판" value="${esc(v.title)}"></label>
<label>시작 시간 (한국 시간)<input name="start" type="datetime-local" required value="${esc(v.start)}"></label>
${select('참가 정원', 'capacity', SIZES, v.capacity)}${select('대기 인원', 'waitLimit', WAIT_SIZES, v.waitLimit)}`;

/**
 * The page body for one viewer. `data` is what rules.view() returned; every string a user typed goes through esc().
 * Only the chosen room is drawn, so the page does not grow with the number of rooms.
 */
export function render(data, { selected, msg, error, values = {}, nick = '', token, origin }) {
  const { rooms, now } = data;
  const room = rooms.find(r => r.id === selected) || rooms[0];
  const typed = action => (error && values.action === action ? values : null);
  // A sheet is a popover, except after an error: then it sits under the message so the typed values are in view.
  const inline = [], popovers = [];
  const sheet = (id, body, open) => `<div class="sheet" id="${id}"${open ? '' : ' popover'}>${body
    }<button type="button" class="close" popovertarget="${id}" popovertargetaction="hide">닫기</button></div>`;
  const place = (id, body, open) => (open ? inline : popovers).push(sheet(id, body, open));

  const nextHalfHour = kst(Math.ceil((now + 36e5) / 18e5) * 18e5);
  const fresh = { title: '', start: nextHalfHour, capacity: 10, waitLimit: 10, nick, ...typed('create') };
  place('new', `<h2>방 만들기</h2>` + form({ action: 'create', token },
    `${roomFields(fresh)}<label>닉네임${nickInput(fresh.nick)}</label>
<div class="row"><button class="main" name="mode" value="play">방 만들기</button></div>`), typed('create'));

  const header = `<header><svg class="logo" role="img" aria-label="League of Legends"><use href="#lol"/></svg><h1>롤 한판</h1><button type="button" class="main" popovertarget="new">방 만들기</button></header>`;
  let status = '';
  if (error) status = notice(esc(error), 'alert');
  else if (selected && room?.id !== selected) status = notice('그 방은 끝났거나 없어요.' + (room ? ' 다른 방을 보여 드려요.' : ''), 'alert');
  else if (Object.hasOwn(MESSAGES, msg)) status = notice(MESSAGES[msg]);
  const page = main => header + status + inline.join('') + main + popovers.join('');

  if (!room) return page(`<section class="card empty-card">${icon('lol')}<h2>아직 열린 방이 없어요</h2><p>첫 방을 만들어 볼까요?</p><p class="row"><a class="btn" href="/">새로고침</a></p></section>`);

  const { users, waiting, capacity, waitLimit } = room;
  const full = users.length >= capacity, waitFull = waiting.length >= waitLimit;
  if (!full && waiting.some(p => p.mine)) status += notice('빈자리가 있어요. 내 대기 이름을 눌러 참가로 옮겨 주세요.');

  // Entry sheets have short ids and share one form, which keeps a full room's page small.
  const entries = [];
  const seat = (person, turn) => {
    const tags = [turn && turn + '번', person.crown && '👑 방장', person.mine && '내 신청'].filter(Boolean).join(' · ');
    const inner = `${icon('l')}<span>${esc(person.nick)}<small>${tags}</small></span>`;
    const kind = 'seat' + (person.mine ? ' mine' : '');
    if (!person.mine && !room.host) return `<li><div class="${kind}">${inner}</div></li>`;
    const id = 'e' + entries.length;
    entries.push(sheet(id, `<h2>${esc(person.nick)}</h2><p>${turn ? '대기' : '참가'} 중이에요.</p><div class="row">${turn
      ? full ? '' : `<button class="main" name="move" value="${person.id}">참가로 옮기기</button>`
      : waitFull ? '' : `<button name="bench" value="${person.id}">대기로 옮기기</button>`}<button name="cancel" value="${person.id}">신청 취소</button></div>`));
    return `<li><button type="button" class="${kind}" popovertarget="${id}">${inner}</button></li>`;
  };

  const tabs = rooms.length > 1 ? `<nav aria-label="내전방 선택">${rooms.map(r =>
    `<a class="btn" href="/?room=${r.id}"${r === room ? ' aria-current="page"' : ''}><span>${esc(r.title)}<small>${when(r.start, now)} · ${r.users.length}/${r.capacity}</small></span></a>`).join('')}</nav>` : '';

  const emptySeat = `<li><label class="seat empty" for="nick">${icon('l')}<span>빈자리</span></label></li>`;
  const typedNick = typed('join')?.nick;
  const board = `<section class="card" aria-labelledby="title">
<p class="facts"><span class="badge">${room.start <= now ? '시작' : full ? '모집 완료' : '모집 중'}</span><span>${when(room.start, now)}</span><span>${remaining(room.start, now)}</span></p>
<h2 id="title">${esc(room.title)}</h2>
<p class="count">${users.length} / ${capacity}명 · ${full ? '한 판이 꽉 찼어요' : capacity - users.length + '자리 남았어요'}</p>
<ol class="basket" aria-label="참가 명단">${users.map(p => seat(p)).join('') + emptySeat.repeat(Math.max(0, capacity - users.length))}</ol>` +
    form({ action: 'join', id: room.id }, `<label for="nick">닉네임</label>${nickInput(typedNick ?? nick, 'nick')}
<div class="row"><button class="main" name="mode" value="play"${full ? ' disabled' : ''}>${full ? '정원 마감' : '참가하기'}</button>${waitLimit
      ? `<button name="mode" value="wait"${waitFull ? ' disabled' : ''}>${waitFull ? '대기 마감' : '대기하기'}</button>` : ''}</div>`) + '</section>';

  const waitList = waitLimit ? `<section class="card" aria-labelledby="waittitle">
<div class="waithead">${icon('pot')}<h3 id="waittitle">대기 명단</h3><b>${waiting.length} / ${waitLimit}명</b></div>
${waiting.length ? `<ol class="queue">${waiting.map((p, i) => seat(p, i + 1)).join('')}</ol>` : '<p>대기자가 없어요.</p>'}
${waitFull ? '' : form({ action: 'join', mode: 'wait', id: room.id }, `<div class="quick">${nickInput(typedNick ?? '')}<button>대기 추가</button></div>`)}</section>` : '';

  const names = list => list.map((p, i) => i + 1 + '. ' + p.nick).join('\n');
  const roster = `⚔️ ${room.title}\n${when(room.start, now)} 시작\n참가 ${users.length}/${capacity}\n\n[참가]\n${names(users)}${waiting.length ? '\n\n[대기]\n' + names(waiting) : ''}`;
  const tools = `<div class="row"><a class="btn" href="/?room=${room.id}">새로고침</a>${room.host
    ? '<button type="button" popovertarget="edit">방 관리</button>' : ''}</div>
<details><summary>공유 · 명단 복사</summary><p>아래 글을 길게 눌러 복사해 주세요.</p>
<label>방 주소<input readonly value="${esc(origin)}/?room=${room.id}"></label>
<label>명단<textarea readonly rows="8">${esc(roster)}</textarea></label></details>`;

  if (room.host) {
    const edit = { ...room, start: kst(room.start), ...typed('update') };
    place('edit', `<h2>방 관리</h2>` +
      form({ action: 'update', id: room.id }, `${roomFields(edit)}<div class="row"><button class="main">저장</button></div>`) +
      form({ action: 'delete', id: room.id }, `<label class="check"><input type="checkbox" required>방과 명단을 모두 지울게요 (되돌릴 수 없어요)</label><div class="row"><button>이 방 종료하기</button></div>`), typed('update'));
  }

  const footer = `<footer><details><summary>이용 안내</summary>
<p>친구 대신 신청해도 돼요. 신청 취소와 옮기기는 신청한 기기와 방장만 할 수 있고, 방 수정과 종료는 방장만 할 수 있어요.</p>
<p>다른 사람의 신청은 새로고침하면 보여요. 내 신청은 노란색이에요. 브라우저 쿠키를 지우면 이 권한이 사라져요.</p>
<p>방은 시작 24시간 뒤에 없어져요. 다른 사람도 명단을 볼 수 있으니 실명은 쓰지 마세요. 시간은 한국 시간 기준이에요.</p>
<p>비공식 팬 사이트예요. 라이엇 게임즈와 관련이 없고, 로고의 권리는 라이엇 게임즈에 있어요.</p>
</details></footer>`;

  if (entries.length) popovers.push(form({ id: room.id }, entries.join('')));
  return page(tabs + board + waitList + tools + footer);
}
