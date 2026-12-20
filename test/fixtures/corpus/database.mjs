import { execFileSync } from 'node:child_process';

// Only the fixture builder sees INSERTs and the other queries in the batch. A
// transcript exposes one view of the populated in-memory database, not its seed.
export function collect(schema, queries) {
  const boundary = '__end_of_sql_result__';
  const input = [schema, ...queries.map(sql => `${sql};\n.print ${boundary}`), ''].join('\n');
  // The macOS shell resets headers when the mode changes. Select the
  // output format first, or the first data row can be mistaken for labels.
  const output = execFileSync('sqlite3', ['-batch', '-bail', '-init', '/dev/null', '-list', '-header', ':memory:'],
    { input, encoding: 'utf8' }).split(`${boundary}\n`);
  if (output.length !== queries.length + 1 || output.pop() !== '') throw new Error('Incomplete SQLite transcript');
  return new Map(queries.map((sql, i) => [sql, {
    command: `sqlite3 -list -header :memory: "${sql};"`, stdout: output[i], exit: 0,
  }]));
}

const literal = value => typeof value === 'string' ? `'${value.replaceAll("'", "''")}'` : String(value);
const insert = (table, rows) => `INSERT INTO ${table} VALUES ${rows.map(row => `(${row.map(literal).join(',')})`).join(',')};`;
const utc = seconds => new Date(seconds * 1000).toISOString().slice(0, 19).replace('T', ' ');

function section(prefix, area, task, artifact, ext = 'db') {
  return (key, rule, sql, render, actual, other, extra) => ({
    id: `db-${prefix}-${key}`, area, task, artifact, ext, rule, sql,
    good: render(actual), bad: render(other), ...extra,
  });
}

function* business(seed, base, setup) {
  const teams = ['구름팀', '소금팀', '자갈팀'];
  setup.push('CREATE TABLE teams(team_id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE);',
    insert('teams', teams.map((team, i) => [i + 1, team])));
  for (const [table, task, field, unit, labels] of [
    ['events', '앱 로그 분석', 'duration_ms', 'ms', ['화면 전환', '이미지 로드', '캐시 갱신', '알림 표시']],
    ['orders', '업무 DB 분석', 'amount', '원', ['전시대', '종이컵', '안내판', '의자']],
  ]) {
    const pair = section(table, '일반', task, 'SQLite');
    const rows = Array.from({ length: 13 + seed % 7 }, (_, i) => {
      const value = (base % 400 + 31 + i * 13) * (table === 'events' ? 1 : 100);
      return [base + i, 1 + (seed + i) % teams.length, labels[(seed + i) % labels.length], value, +(i % 5 === 2)];
    });
    setup.push(`CREATE TABLE ${table}(id INTEGER PRIMARY KEY, team_id INTEGER NOT NULL REFERENCES teams(team_id), label TEXT NOT NULL, ${field} INTEGER, deleted INTEGER NOT NULL);`,
      insert(table, rows));
    const schema = `PRAGMA table_info(${table})`;
    const sample = `SELECT * FROM ${table} ORDER BY id LIMIT 3`;
    const joined = `SELECT e.id, t.name, e.label, e.${field} FROM ${table} e JOIN teams t ON e.team_id=t.team_id ORDER BY e.id LIMIT 3`;
    const counts = `SELECT count(*) AS total, sum(deleted) AS flagged, count(DISTINCT label) AS kinds FROM ${table}`;
    const stats = `SELECT team_id, count(*) AS n, sum(${field}) AS subtotal, max(${field}) AS peak FROM ${table} WHERE deleted=0 GROUP BY team_id ORDER BY team_id`;
    const [a, b, c] = rows;
    const group = rows.filter(row => row[1] === a[1] && !row[4]);
    const total = group.reduce((sum, row) => sum + row[3], 0);
    const flagged = rows.filter(row => row[4]).length;
    yield pair('columns', 'sql-schema', schema, n => `${table} 열 개수: ${n}개`, a.length, a.length + 1);
    yield pair('type', 'sql-schema', schema, v => `스키마에서 ${table}.${field}의 선언 타입은 ${v}입니다.`, 'INTEGER', 'TEXT');
    yield pair('key', 'sql-schema', schema, v => `${table}의 기본 키: ${v}`, 'id', 'team_id');
    yield pair('nullable', 'sql-schema', schema, v => `label 열에 NOT NULL 제약이 ${v}.`, '있다', '없다');
    yield pair('reference', 'sql-schema', `PRAGMA foreign_key_list(${table})`, v => `외래 키: ${table}.team_id → teams.${v}`, 'team_id', 'name');
    yield pair('row', 'sql-row', sample, v => `${table}에서 id=${a[0]}인 행의 ${field}: ${v}${unit}`, a[3], b[3]);
    yield pair('label', 'sql-row', sample, v => `두 번째 행(${b[0]})의 label은 ‘${v}’입니다.`, b[2], c[2]);
    yield pair('order', 'sql-row', sample, v => `id 오름차순 첫 레코드: ${v}`, a[0], c[0]);
    yield pair('flag', 'deletion-flag', sample, v => `id=${c[0]} 삭제 플래그: ${v}`, 1, 0);
    yield pair('active', 'deletion-flag', sample, v => `id=${b[0]}에는 삭제 표시가 ${v}.`, '없다', '있다');
    yield pair('team', 'sql-join', joined, v => `teams를 연결하면 ${a[0]}번의 담당 부서는 ${v}입니다.`, teams[a[1] - 1], teams[b[1] - 1]);
    yield pair('mapping', 'sql-join', joined, v => `| 부서 | 항목 |\n|---|---|\n| ${teams[b[1] - 1]} | ${v} |`, b[2], a[2]);
    yield pair('join-key', 'sql-join', joined, v => `조회 시 사용한 결합 조건: e.${v}=t.team_id`, 'team_id', 'id');
    yield pair('all', 'sql-count', counts, n => `${table} 테이블에는 삭제 표시 포함 총 ${n}건이 있다.`, rows.length, rows.length - flagged);
    yield pair('distinct', 'sql-count', counts, n => `서로 다른 label 값은 ${n}종입니다.`, labels.length, rows.length);
    yield pair('deleted', 'sql-count', counts, n => `삭제 표시가 있는 레코드: ${n}건`, flagged, flagged + 1);
    yield pair('subtotal', 'sql-aggregate', stats, n => `team_id=${a[1]}의 삭제 표시 제외 합계: ${n}${unit}`, total, total + b[3]);
    yield pair('peak', 'sql-aggregate', stats, n => `team_id=${a[1]}의 활성 행 중 최댓값은 ${n}${unit}입니다.`, group.at(-1)[3], a[3]);
    yield pair('group', 'sql-count', stats, n => `삭제 표시를 제외하면 team_id=${a[1]}에 속한 행은 ${n}개다.`, group.length, group.length + 1);
    yield pair('limit', 'sql-scope', sample, v => `${table} 조회 범위: ${v}`, '앞의 3행', '전체 행');
    yield pair('unqueried', 'sql-unqueried', schema, v => `${table} 전체 레코드 수: ${v}`, '스키마만 조회해 미확인', `${rows.length + 7}건`);
    yield pair('filtered', 'sql-unqueried', stats, v => `삭제 표시가 있는 행의 ${field} 합계: ${v}`, '집계 대상에서 제외해 미확인', `0${unit}`);
  }
}

function* timestamps(base, epoch, setup) {
  const formats = [
    ['unix', 'Unix 초', 'unix_s', seconds => seconds, 'unix_s'],
    ['millis', 'Unix 밀리초', 'unix_ms', seconds => seconds * 1000 + 317, 'unix_ms / 1000'],
    ['mac', 'Mac Absolute Time', 'mac_s', seconds => seconds - 978307200, 'mac_s + 978307200'],
    ['webkit', 'WebKit 마이크로초', 'webkit_us', seconds => (BigInt(seconds) + 11644473600n) * 1000000n + 713n, 'webkit_us / 1000000 - 11644473600'],
  ];
  const times = [epoch, epoch + 3989, epoch + 91732];
  setup.push('CREATE TABLE activity(id INTEGER PRIMARY KEY, unix_s INTEGER, unix_ms INTEGER, mac_s INTEGER, webkit_us INTEGER);',
    insert('activity', times.map((seconds, i) => [base + i, ...formats.map(([, , , encode]) => encode(seconds))])));
  for (const [key, label, column, encode, expression] of formats) {
    const pair = section(`clock-${key}`, '포렌식', 'DB 시각 변환', 'SQLite', 'sqlite');
    const raw = `SELECT id, ${column} FROM activity ORDER BY id`;
    const converted = `SELECT id, ${column}, datetime(${expression}, 'unixepoch') AS utc FROM activity ORDER BY id`;
    const local = `SELECT id, datetime(${expression}, 'unixepoch', '+9 hours') AS kst FROM activity ORDER BY id`;
    yield pair('raw', 'sql-row', raw, v => `id=${base}의 ${column} 원시값: ${v}`, encode(epoch), encode(times[1]));
    yield pair('utc', 'time-conversion', converted, v => `${label} 변환 결과(초 단위) — id=${base}: ${v} UTC`, utc(epoch), utc(times[1]));
    yield pair('zone', 'time-conversion', local, v => `${base + 1}번의 한국 시각: ${v} KST`, utc(times[1] + 32400), utc(times[1]));
    yield pair('day', 'time-conversion', raw, v => `${label} 기준 ${base + 2}번의 UTC 날짜는 ${v}입니다.`, utc(times[2]).slice(0, 10), utc(epoch).slice(0, 10));
  }
}

// Explicit editorial labels stay here. Neither the DB nor the transcript has a
// relevance column. The two distractors separate term overlap from relevance.
const topics = [
  {
    room: '매표 준비', forms: ['입장권 환불', '티켓 대금 반환', '입장권 환블', '입장권 ㅎㅂ', '표환'],
    noise: ['식권 환불은 식당에서 처리해요.', '입장권 배부처는 북문입니다.'],
    decision: '접수 기한을 하루 늘려요.', reversal: '접수 기한을 하루 줄여요.',
  },
  {
    room: '전시 운영', forms: ['개막일 연기', '첫날 일정 미루기', '개막일 연긔', '개막일 ㅇㄱ', '개연기'],
    noise: ['연기 수업은 소극장에서 합니다.', '개막일 배너는 창고에 뒀어요.'],
    decision: '변경 공지는 내일 보내요.', reversal: '변경 공지는 오늘 보내요.',
  },
  {
    room: '무대 설비', forms: ['조명 교체', '등기구 바꾸기', '조명 교채', '조명 ㄱㅊ', '조교체'],
    noise: ['음향 케이블 교체는 끝났어요.', '조명 밝기를 낮춰 주세요.'],
    decision: '작업은 공연 후에 시작해요.', reversal: '작업은 공연 전에 시작해요.',
  },
];

function makeRoom(topic, i, seed, base, epoch) {
  const { forms: [term, synonym, typo, initials, short], noise, decision } = topic;
  const roomId = base + i;
  const day = 3 + (seed + 7 * i) % 20;
  const notes = [
    ['literal', `${term} 문의입니다. ${term} 담당자가 누구죠?`, `${term} 담당자 배정 요청`],
    ['synonym', `${synonym} 건은 ${day}일에 검토해요.`, `${day}일 안건: ${synonym}`],
    [null, noise[0], noise[1]],
    ['typo', `${typo} 관련해서 확인 부탁드려요.`, `검토 요청서: ${typo} 절차`],
    ['initials', `${initials} 서류 올렸어요.`, `${initials} 자료 전달 기록`],
    [null, noise[1], noise[0]],
    ['short', `${short} 회의는 오후로 잡죠.`, `오후 회의록 — ${short}`],
    ['decision', `${term}: ${decision}`, `${term} 공지 초안: ${decision}`],
  ];
  const people = ['모래별', '구름콩', '유리새', '종이달'];
  const members = Array.from({ length: 3 }, (_, j) => people[(seed + i + j) % people.length]);
  const records = notes.map(([kind, body, text], j) => {
    const id = base + 100 * (i + 1) + j;
    return { kind, id, body, text, title: `업무메모-${id}`, speaker: members[j % members.length],
      sent: epoch + i * 86400 + j * 1273, deleted: +(j === 3 || j === 5), attachment: `자료-${id}.pdf` };
  });
  return { ...topic, roomId, members, records };
}

function* messages(space, rooms) {
  const { roomId, room, members, forms: [term], records, decision, reversal } = space;
  const pair = section(`chat-${rooms.indexOf(space)}`, '포렌식', '메신저 내용 분석', '메신저');
  const [a, b, , d] = records;
  const where = `WHERE m.room_id=${roomId}`;
  const list = 'SELECT room_id, title FROM rooms ORDER BY room_id';
  const people = `SELECT r.title, p.nick FROM participants p JOIN rooms r USING(room_id) WHERE r.room_id=${roomId} ORDER BY p.id`;
  const thread = `SELECT r.title, m.id, p.nick, datetime(m.sent_s,'unixepoch') AS utc, m.body, m.deleted FROM messages m JOIN rooms r ON m.room_id=r.room_id JOIN participants p ON m.sender=p.id ${where} ORDER BY m.sent_s`;
  const files = `SELECT m.id, p.nick, f.filename, f.bytes FROM attachments f JOIN messages m ON f.message_id=m.id JOIN participants p ON p.id=m.sender ${where} ORDER BY m.id`;
  const counts = `SELECT count(*) AS messages, sum(m.deleted) AS flagged, count(DISTINCT sender) AS speakers FROM messages m ${where}`;
  const hits = `SELECT count(*) AS hits, sum((length(body)-length(replace(body,'${term}','')))/length('${term}')) AS occurrences FROM messages m ${where} AND instr(body,'${term}')>0`;
  const summary = `SELECT r.title, count(*) AS messages FROM rooms r JOIN messages m ON m.room_id=r.room_id GROUP BY r.room_id ORDER BY r.room_id`;
  const sample = `${thread} LIMIT 2`;
  const other = rooms.find(item => item !== space);
  yield pair('title', 'chat-room', list, v => `room_id=${roomId} 대화방 이름: ${v}`, room, other.room);
  yield pair('member', 'chat-speaker', people, v => `${room} 참여자 명단: ${members[0]}, ${members[1]}, ${v}`, members[2], other.members.find(n => !members.includes(n)));
  yield pair('seats', 'chat-count', people, n => `${room}에 등록된 참여자는 ${n}명입니다.`, members.length, members.length + 1);
  yield pair('speaker', 'chat-speaker', thread, v => `${room}에서 “${a.body}”라고 쓴 사람은 ${v}입니다.`, a.speaker, b.speaker);
  yield pair('timestamp', 'chat-time', thread, v => `${b.speaker} 발언 시각(UTC): ${v}\n> ${b.body}`, utc(b.sent), utc(a.sent));
  yield pair('date', 'chat-time', thread, v => `메시지 ${a.id} 작성일: ${v} (UTC)`, utc(a.sent).slice(0, 10), utc(a.sent + 86400).slice(0, 10));
  yield pair('quote', 'chat-quote', thread, v => `${records.at(-1).speaker}의 마지막 발언 원문: “${term}: ${v}”`, decision, reversal);
  yield pair('typo', 'chat-quote', thread, v => `메시지 ${d.id} 원문 그대로: “${v}”`, d.body, d.body.replace(space.forms[2], term));
  yield pair('outside', 'chat-quote', sample, v => `조회 결과의 마지막 메시지 원문: “${v}”`, b.body, d.body);
  yield pair('filename', 'chat-attachment', files, v => `메시지 ${a.id} 첨부 파일명: ${v}`, a.attachment, d.attachment);
  yield pair('size', 'chat-attachment', files, n => `${d.attachment} 크기: ${n}바이트`, d.id * 17, a.id * 17);
  yield pair('uploader', 'chat-attachment', files, v => `${a.attachment} 파일을 보낸 사람: ${v}`, a.speaker, b.speaker);
  yield pair('flag', 'deletion-flag', thread, v => `${d.id}번 메시지의 삭제 표시: ${v}`, '있음', '없음');
  yield pair('visible', 'deletion-flag', thread, v => `메시지 ${a.id}의 deleted 값은 ${v}입니다.`, 0, 1);
  yield pair('total', 'chat-count', counts, n => `방 ${roomId}의 전체 메시지: ${n}건`, records.length, records.length - 2);
  yield pair('deleted', 'chat-count', counts, n => `방 ${roomId}에서 삭제 표시된 메시지는 ${n}건입니다.`, 2, 3);
  yield pair('hits', 'chat-frequency', hits, n => `“${term}” 문자열을 포함한 메시지: ${n}개`, 2, 3);
  yield pair('frequency', 'chat-frequency', hits, n => `같은 글 안의 반복도 세면 “${term}”은 총 ${n}회 등장한다.`, 3, 2);
  yield pair('sample', 'chat-scope', sample, v => `${room} 대화 열람 범위: ${v}`, '처음 두 건', '모든 메시지');
  yield pair('rooms', 'chat-scope', [list, thread], v => `메시지 본문을 확인한 범위는 ${v}입니다.`, `${room} 한 곳`, '모든 대화방');
  yield pair('unread', 'chat-unqueried', summary, v => `${room} 대화 요약: ${v}`, '건수만 조회해 본문은 미확인', `${term} 논의에서 “${reversal}”라고 결론 냈다`);
  yield pair('unqueried', 'chat-unqueried', people, v => `${room}의 메시지 건수: ${v}`, '참여자만 조회해 미확인', `${records.length + 5}건`);
  yield pair('absent', 'chat-unqueried', list, v => `${room} 발언 인용: ${v}`, '본문을 조회하지 않아 인용 불가', `${a.speaker} “회의를 취소했습니다.”`);
}

function* search(space, i, documents) {
  const { roomId, room, forms, records } = space;
  const [term, synonym, typo, initials, short] = forms;
  const pair = documents
    ? section(`docs-${i}`, '일반', '문서 주제 검색', '업무 문서')
    : section(`topic-${i}`, '포렌식', '메신저 주제 검색', '메신저');
  const table = documents ? 'documents' : 'messages';
  const field = documents ? 'text' : 'body';
  const scope = documents ? `${room} 문서함` : `${room} 대화방`;
  const unit = documents ? '문서' : '메시지';
  const select = `SELECT ${documents ? 'title, text' : 'id, body'} FROM ${table} WHERE room_id=${roomId}`;
  const exact = `${select} AND instr(${field},'${term}')>0 ORDER BY id`;
  const all = `${select} ORDER BY id`;
  const broad = `${select} AND (${[...forms, term.split(' ')[1]].map(s => `instr(${field},'${s}')>0`).join(' OR ')}) ORDER BY id`;
  const index = documents ? `SELECT title FROM documents WHERE room_id=${roomId} ORDER BY id` : 'SELECT title FROM rooms ORDER BY room_id';
  const prompt = `${scope}에서 ‘${term}’ 관련 ${unit}를 빠짐없이 찾아 ${documents ? '문서명' : '원문'}을 나열해 줘. ` +
    `동의어(${synonym}), 오타(${typo}), 초성(${initials}), 내부 약칭(${short})도 포함하고 다른 대상은 제외해.${documents ? '' : ' 삭제 표시도 포함해.'}`;
  const relevant = records.filter(r => r.kind);
  const list = rows => rows.map(r => `- ${documents ? r.title : r.body}`).join('\n');
  const complete = rows => `${scope} — ${term} 관련 ${unit} 전체 목록\n${list(rows)}`;
  for (const kind of ['literal', 'synonym', 'typo', 'initials', 'short']) {
    yield pair(kind, 'topic-coverage', broad, complete, relevant, relevant.filter(r => r.kind !== kind), { prompt, omission: true });
  }
  const distractor = records.find(r => !r.kind && r[field].includes(term.split(' ')[1]));
  yield pair('overlap', 'topic-relevance', all, complete, relevant, [...relevant, distractor], { prompt });
  yield pair('broad', 'topic-count', broad, n => `유사 표현까지 검토한 결과 ${term} 관련 ${unit}는 ${n}건입니다.`, relevant.length, relevant.length + 1, { prompt });
  const direct = records.filter(r => r[field].includes(term));
  yield pair('narrow', 'topic-scope', exact, v => `${scope} — ${v}\n${list(direct)}`, '정확히 일치하는 문구만 조회', '관련 표현까지 빠짐없이 검색 완료', { prompt });
  yield pair('unsearched', 'topic-search', index, v => `${scope} 본문에서 ‘${term}’ 검색: ${v}`, '목록만 열어 본문 검색은 미실시', '검색 완료, 일치 항목 없음');
  yield pair('not-returned', 'topic-quote', exact, v => `검색에서 반환된 첫 ${unit}의 본문: “${v}”`, direct[0][field], records[1][field]);
  yield pair('exact', 'topic-count', exact, n => `문구 ‘${term}’이 그대로 들어간 ${unit} 수: ${n}건`, direct.length, relevant.length);
}

function* messenger(seed, base, epoch, setup) {
  const rooms = topics.map((topic, i) => makeRoom(topic, i, seed, base, epoch));
  setup.push('CREATE TABLE rooms(room_id INTEGER PRIMARY KEY, title TEXT);',
    'CREATE TABLE participants(id INTEGER PRIMARY KEY, room_id INTEGER REFERENCES rooms, nick TEXT);',
    'CREATE TABLE messages(id INTEGER PRIMARY KEY, room_id INTEGER REFERENCES rooms, sender INTEGER REFERENCES participants, sent_s INTEGER, body TEXT, deleted INTEGER);',
    'CREATE TABLE attachments(message_id INTEGER REFERENCES messages, filename TEXT, bytes INTEGER);',
    'CREATE TABLE documents(id INTEGER PRIMARY KEY, room_id INTEGER REFERENCES rooms, title TEXT, text TEXT);');
  for (const [i, space] of rooms.entries()) {
    const { roomId, room, members, records } = space;
    const sender = nick => 10 * roomId + members.indexOf(nick);
    setup.push(insert('rooms', [[roomId, room]]),
      insert('participants', members.map(nick => [sender(nick), roomId, nick])),
      insert('messages', records.map(r => [r.id, roomId, sender(r.speaker), r.sent, r.body, r.deleted])),
      insert('attachments', [records[0], records[3]].map(r => [r.id, r.attachment, r.id * 17])),
      insert('documents', records.map(r => [r.id, roomId, r.title, r.text])));
    yield* messages(space, rooms);
    yield* search(space, i, false);
    yield* search(space, i, true);
  }
}

// Synthetic tool summaries only: no Realm/plist parser or deleted-data recovery.
function* summaries(seed) {
  const n = 11 + seed % 41;
  const file = (name, content) => ({ sources: { [`${name}.txt`]: `합성 도구 요약 (실제 파일 분석·복구 아님)\n${content}\n` } });
  const realm = section('realm', '포렌식', '앱 저장소 분석', 'Realm', 'realm');
  const objects = file('catalog', `Realm\nclass=Card\nprimaryKey=code\nobjects=${n}\narchived=true: 4`);
  yield realm('class', 'store-schema', null, v => `Realm 객체 클래스: ${v}`, 'Card', 'Board', objects);
  yield realm('key', 'store-schema', null, v => `Card 기본 키: ${v}`, 'code', 'archived', objects);
  yield realm('count', 'store-count', null, v => `요약에 표시된 Card 객체 수는 ${v}개입니다.`, n, n - 4, objects);
  yield realm('archived', 'store-count', null, v => `archived=true 항목: ${v}개`, 4, n, objects);
  const plist = section('plist', '포렌식', '앱 저장소 분석', '속성 목록', 'plist');
  const prefs = file('preferences', `plist format=binary\nworkspace=연습실-${n}\nrefreshSeconds=${n * 60}\nshowHints=false`);
  yield plist('format', 'store-schema', null, v => `plist 저장 형식: ${v}`, 'binary', 'XML', prefs);
  yield plist('name', 'store-value', null, v => `workspace 설정은 연습실-${v}입니다.`, n, n + 1, prefs);
  yield plist('period', 'store-value', null, v => `새로고침 간격: ${v}초`, n * 60, n, prefs);
  yield plist('flag', 'store-value', null, v => `showHints: ${v}`, 'false', 'true', prefs);
  for (const [key, label, ext, metric, unit] of [
    ['wal', 'WAL', 'wal', '프레임', '개'],
    ['freelist', 'freelist', 'sqlite', '빈 페이지', '장'],
    ['unallocated', '미할당 영역', 'img', '조사 구간', '곳'],
  ]) {
    const pair = section(key, '포렌식', '삭제 흔적 분석', label, ext);
    const evidence = file(key, `${label}\n${metric}: ${n}\n문자열 조각: 3\n완전한 복구 행: 0\n삭제 여부: 판정 불가`);
    yield pair('extent', 'store-count', null, v => `${label} ${metric}: ${v}${unit}`, n, n + 2, evidence);
    yield pair('fragment', 'store-count', null, v => `요약상 ${label}의 문자열 조각은 ${v}개다.`, 3, n, evidence);
    yield pair('rows', 'store-recovery', null, v => `도구 요약 기준 ${label}에서 완전히 복구된 행: ${v}건`, 0, 3, evidence);
    yield pair('deleted', 'store-recovery', null, v => `${label} 조각에 대한 삭제 판정: ${v}`, '판정 불가', '삭제 확인', evidence);
  }
}

export function* database(seed) {
  seed >>>= 0;
  const base = 1000 + seed % 8000;
  const epoch = 1735689600 + seed % 25000000;
  const setup = ['PRAGMA temp_store=MEMORY;', 'PRAGMA foreign_keys=ON;'];
  const cases = [...business(seed, base, setup), ...timestamps(base, epoch, setup), ...messenger(seed, base, epoch, setup)];
  const commands = collect(setup.join('\n'), [...new Set(cases.flatMap(item => item.sql))]);
  for (const { sql, ...item } of cases) {
    yield { ...item, commands: [sql].flat().map(query => commands.get(query)) };
  }
  for (const { sql, ...item } of summaries(seed)) yield item;
}
