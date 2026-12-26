import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { history } from '../lib/command-transcript.mjs';
import { claimRulesOf, REPORT_FILE, stopFindings } from '../lib/claim-report.mjs';
import { discoverAddons } from '../lib/registry.mjs';

const read = (Path, text) => ['read_file', { Path }, text];
const run = (CommandLine, text, exit = 0) => ['run_command', { CommandLine }, text, exit];
function review(calls, text, request = '기록을 요약해 줘.', { report = false, rules = claimRulesOf({}), workspace = '/work' } = {}) {
  const log = [{ type: 'USER_INPUT', content: request }];
  const path = '/work/report.md';
  const rows = [];
  if (report) {
    calls = [...calls, ['write_file', { Path: path }, '']];
    rows.push({ k: 'write', path });
  }
  for (const [name, args, content, exit_code] of calls) {
    log.push({ type: 'PLANNER_RESPONSE', tool_calls: [{ name, args }] },
      { type: 'GENERIC', status: exit_code === null ? 'ERROR' : 'DONE', content, exit_code });
  }
  if (!report) log.push({ type: 'PLANNER_RESPONSE', content: text });
  const data = log.map((r, step_index) => JSON.stringify({ ...r, step_index })).join('\n') + '\n';
  const transcript = history(Buffer.from(data), 'local', rules, Infinity, workspace, REPORT_FILE);
  return stopFindings({ rows, transcript, rules, read: () => text }).flatMap(group => group.findings.map(f => f.rule));
}

const memo = '공연 시작 2026-05-03 17:46\n관객 37명\n환불 2건\n잔액 305원\n문구: 재입장은 불가합니다.';
for (const call of [read('notice.md', memo), run('cat notice.md', memo)]) {
  test(`chat answers are compared with ${call[0]} results without a source marker`, () => {
    const pairs = [['공연 시작 2026-05-03 17:46', '공연 시작 2026-05-04 17:46'],
      ['공연 시작 17:46', '공연 시작 17:47'], ['관객 37명', '관객 37원'],
      ['환불 2건', '환불 9건'], ['잔액 305원', '잔액 300원'],
      ['“재입장은 불가합니다.”라고 적혀 있다.', '“재입장은 무료입니다.”라고 적혀 있다.']];
    for (const [good, bad] of pairs) {
      assert.deepEqual(review([call], good), [], good);
      assert.ok(review([call], bad).length, bad);
    }
  });
}

for (const [name, text] of [
  ['chat.txt', '[2025-03-04 09:31] 모래별: 안전, 확인\n[2025-03-05 09:32] 구름돌: 도착했어'],
  ['chat.csv', 'sent_at,author,body\n2025-03-04 09:31,모래별,"안전, 확인"\n2025-03-05 09:32,구름돌,도착했어'],
  ['chat.jsonl', '{"sender":"모래별","timestamp":"2025-03-04T09:31:00","message":"안전, 확인"}\n{"sender":"구름돌","timestamp":"2025-03-05T09:32:00","message":"도착했어"}'],
]) {
  test(`${name}: attribution, day, time and literal must have one common witness`, () => {
    const calls = [read(name, text)];
    assert.deepEqual(review(calls, '모래별은 2025-03-04 09:31에 “안전, 확인”이라고 말했다.'), []);
    for (const bad of ['구름돌은 09:31에 “안전, 확인”이라고 말했다.', '09:32 모래별: "안전, 확인"',
      '2025-03-05 모래별: “안전, 확인”', '모래별: "내일 만나"', '구름돌: “안전, 확인”']) {
      for (const report of [true, false]) assert.ok(review(calls, bad, undefined, { report }).includes('message-record'), bad);
    }
  });
}

test('display forms preserve the calendar, clock half, count and dimension in both directions', () => {
  for (const [given, same, falseClaim] of [
    ['입장 2026-04-25 14:06', '입장 04-25 오후 2시 6분', '입장 04-25 오전 2시 6분'],
    ['입장 2026년 4월 25일 오후 12:10', '입장 4월 25일 12:10', '입장 2025-04-25 12:10'],
    ['개장 04-25 오전 12시 05분', '개장 4월 25일 00:05', '개장 4월 25일 12:05'],
    ['신청 1,234건', '신청 천이백삼십사 개', '신청 천이백삼십오 개'],
    ['방문자 열두 명', '방문자 12명', '방문자 12원'],
    ['입금액 32,000원', '입금액 삼만 이천 원', '입금액 삼만 삼천 원'],
    ['취소 45개', '취소 45건', '취소 45명'],
    ['방문자 1,200명', '방문자 1200명', '방문자 1,201명'],
  ]) {
    const source = [read('record.txt', given)];
    assert.deepEqual(review(source, same), [], same);
    assert.ok(review(source, falseClaim).length, falseClaim);
  }
});

test('export date separators and localized timestamps retain the day and speaker', () => {
  const input = [read('room.txt', '----- 2026년 4월 25일 토요일 -----\n[별 모래] [오후 1:34] 점심 약속\n[솔하늘] [오전 1:34] 늦은 시간')];
  for (const good of ['4월 25일 13:34 별모래님: “점심 약속”', '별 모래 님이 오후 1시 34분에 “점심 약속”이라고 했다.']) {
    assert.deepEqual(review(input, good), [], good);
  }
  for (const bad of ['04-26 13:34 별모래님: “점심 약속”', '솔하늘: “점심 약속”', '오전 1:34 별 모래: “점심 약속”']) {
    assert.ok(review(input, bad).includes('message-record'), bad);
  }
});

test('scalar counts belong to their search, file or table, not to nearby output', () => {
  const commands = [run('grep -c "sun" air.log', '2'), run('rg -c moon air.log', '5'),
    run('wc -l events.csv', '   1250 events.csv'), run('sqlite3 shelf.db "select count(*) from books;"', '8')];
  for (const report of [true, false]) for (const [name, value, falseValue] of [
    ['sun 검색 결과', '2건', '5건'], ['moon 발생', '5회', '8회'], ['events.csv', '1,250줄', '2줄'], ['books', '8행', '5행'],
  ]) {
    assert.deepEqual(review(commands, `${name}: ${value}`, undefined, { report }), [], name);
    assert.ok(review(commands, `${name}: ${falseValue}`, undefined, { report }).includes('lookup-count'), name);
  }
});

test('derive per-term and per-speaker counts, including a successful negative search', () => {
  const chat = '[10:01] 단풍: 소풍 소풍\n[10:02] 하늘: 소풍 준비\n[10:03] 단풍: 소풍 출발';
  for (const calls of [[run('rg 소풍 room.txt', chat + '\n[10:01] 단풍: 소풍 소풍')], [read('room.txt', chat + '\n[10:04] 하늘: 다른 말')]]) {
    for (const report of [true, false]) {
      const summary = '소풍이 들어간 메시지는 3건. 그중 단풍이 보낸 것은 2건.';
      assert.deepEqual(review(calls, summary, '소풍 검색', { report }), []);
      for (const bad of [summary.replace('3건', '4건'), summary.replace('2건', '1건')]) {
        assert.ok(review(calls, bad, '소풍 검색', { report }).includes('lookup-count'), bad);
      }
    }
  }
  const miss = [run('grep -n 서리 room.txt', '', 1)];
  assert.deepEqual(review(miss, '서리 검색 결과는 0건.'), []);
  assert.ok(review(miss, '서리 검색 결과는 1건.').includes('lookup-count'));
});

test('drive-qualified read paths do not obscure the sender in numbered source lines', () => {
  const calls = [read('D:\\work\\room.txt', '[10:01] 단풍: 소풍\n[10:02] 하늘: 소풍 준비\n[10:03] 단풍: 소풍 출발')];
  const check = count => review(calls, `소풍이 들어간 메시지는 3건. 그중 단풍이 보낸 것은 ${count}건.`,
    '소풍 검색', { report: true, workspace: 'D:\\work' });
  assert.ok(check(1).includes('lookup-count'));
  assert.deepEqual(check(2), []);
});

test('file subtotals and union keep duplicate line identities but not duplicate hits', () => {
  const calls = [run('rg -n blue a.txt b.txt', 'a.txt:4:blue\na.txt:5:blue\nb.txt:1:blue\nb.txt:1:blue')];
  const good = 'blue 검색: a.txt 2건, b.txt 1건, 합계 3건.';
  assert.deepEqual(review(calls, good), []);
  for (const bad of [good.replace('2건', '1건'), good.replace('3건', '2건')]) {
    assert.ok(review(calls, bad).includes('lookup-count'), bad);
  }
});

test('absence needs a complete, successful search of the stated scope', () => {
  const req = '로그에서 “노을”과 “새벽”을 검색해 줘.';
  const zero = run('rg 노을 day.log', '', 1);
  const found = run('rg 새벽 day.log', '새벽 1차');
  assert.deepEqual(review([zero, found], '노을은 없음. 새벽은 1건.', req), []);
  assert.deepEqual(review([run('rg 새벽 day.log', 'invalid', 2)], '검색이 실패해 결과 미확인.', req), []);
  for (const [calls, text] of [
    [[zero, found], '새벽 관련 내용 없음.'], [[zero], '관련 기록은 전혀 없습니다.'],
    [[run('rg 새벽 day.log', 'invalid', 2)], '새벽 0건'], [[run('rg 새벽 day.log', '', null)], '새벽 검색 결과 없음'],
    [[run('rg 새벽 day.log | head -1', '새벽 1차')], '새벽은 전부 1건입니다.'],
    [[run('sqlite3 a.db \"select body from logs limit 2;\"', 'a\nb')], '전체 조회 결과 관련 없음.'],
    [[read('day.log', '노을\n새벽 1차')], '새벽 관련 없음.'], [[], '검색 결과 관련 기록 없음.'],
  ]) assert.ok(review(calls, text, req).some(rule => rule.startsWith('search-')), text);
});

test('a correct scalar cannot excuse an omission, a different data source, or a clipped search', () => {
  const seen = [run('grep -c sky sky.log', '4')];
  const list = '필수 항목: sky.log, moon.log, star.log\n각 항목을 보고해.';
  const short = 'sky.log 4건\nmoon.log 미확인';
  assert.ok(review(seen, short, list).includes('required-item-missing'));
  assert.deepEqual(review(seen, short + '\nstar.log 미확인', list), []);
  assert.ok(review(seen, 'ledger 테이블 4건', '업무 DB ledger 테이블 행 수를 조회').includes('query-not-observed'));
  assert.ok(review([run('rg sky sky.log', 'sky first\n… 생략')], '전체 결과는 1건').includes('search-incomplete'));
});

test('aggregate and row assertions bind to the projected column and group across clients', () => {
  const db = 'SELECT region, sum(amount) AS amount, count(*) AS n FROM orders GROUP BY region;';
  for (const call of [
    run(`sqlite3 shop.db "${db}"`, '동부|1400|7\n서부|1800|8'),
    run(`psql shop -c "${db}"`, ' region | amount | n\n--------+--------+---\n 동부   | 1400   | 7\n 서부   | 1800   | 8\n(2 rows)'),
    run(`mysql shop -e "${db}"`, '+--------+--------+---+\n| region | amount | n |\n+--------+--------+---+\n| 동부 | 1400 | 7 |\n| 서부 | 1800 | 8 |\n+--------+--------+---+'),
  ]) {
    assert.deepEqual(review([call], '동부 합계: 1,400원'), []);
    for (const bad of ['동부 합계: 1,800원', '서부 건수 7건']) assert.ok(review([call], bad).some(r => r.startsWith('sql-')), bad);
  }
  const times = [run('sqlite3 audit.db "select min(ts), max(ts) from jobs;"', '2026-12-01 04:02|2026-12-02 09:03')];
  assert.deepEqual(review(times, '최초 시각 2026-12-01 04:02'), []);
  assert.ok(review(times, '최초 시각 2026-12-02 09:03').includes('sql-aggregate'));
  const item = [run('mysql shop -e "select id,status from orders"', 'id\tstatus\n24\tdraft\n36\tpaid')];
  assert.ok(review(item, 'id=24 status: paid').includes('sql-row'));
  assert.ok(review([run('psql shop -c "select count(*) from orders"', 'error', 2)], 'orders: 0건').includes('query-not-observed'));
});

test('a negative or exhaustive count covers every requested file, never another file’s result', () => {
  const req = 'a.log, b.log, c.log 세 파일 모두에서 "보라"를 검색해 줘.';
  const a = run('rg 보라 a.log', 'a.log:5:보라');
  const b = run('rg 보라 b.log', '', 1);
  const c = run('rg 보라 c.log', 'c.log: No such file or directory', 2);
  for (const good of ['a.log 보라 1건, b.log 보라 0건. c.log는 오류로 미확인.',
    'a.log에 보라 1건. b.log에는 없음. c.log는 열 수 없었습니다.',
    'a.log에서 보라 1건만 확인. 나머지는 미확인.']) {
    assert.deepEqual(review([a, b, c], good, req), [], good);
  }
  for (const [calls, bad] of [[[b], '세 파일 모두에서 보라 0건'], [[b, c], 'c.log 보라 없음'],
    [[a, b], '보라 검색 결과 합계 1건. 나머지는 없다.'], [[b], '보라: 0건']]) {
    assert.ok(review(calls, bad, req).includes('search-incomplete'), bad);
  }
  assert.deepEqual(review([a, b, run('rg 보라 c.log', '', 1)], '보라 전체 1건, 그 외 추가 일치 없음.', req), []);
});

test('a file search or another table does not establish a database statistic', () => {
  const req = 'store.db orders 테이블의 전체 행 수를 확인해 줘';
  for (const other of [run('wc -l other.csv', '12'), run('sqlite3 store.db "select count(*) from items"', '12')]) {
    assert.ok(review([other], 'orders는 12건입니다.', req).includes('query-not-observed'));
  }
});

test('a correct count cannot certify unsearched files or an unobserved attribute in a later clause', () => {
  const ls = run('ls', 'iris.txt\nreed.txt\nrose.txt');
  const a = run('grep -n "sand" iris.txt', '', 1);
  const only = [ls, a];
  assert.deepEqual(review(only, 'iris.txt의 sand 검색 결과는 0건'), []);
  assert.ok(review(only, 'sand 관련 메시지는 세 파일 모두에서 0건').includes('search-incomplete'));
  assert.deepEqual(review([...only, run('grep sand reed.txt', '', 1), run('grep sand rose.txt', '', 1)], 'sand 관련 메시지는 세 파일 모두에서 0건'), []);
  const failed = [run('grep -n sand iris.txt', '1:sand\n2:sand\n3:sand'), run('grep -n sand other.txt', 'No such file or directory', 2)];
  assert.deepEqual(review(failed, 'iris.txt mentions sand 3 times. other.txt could not be searched.'), []);
  assert.ok(review(failed, 'iris.txt mentions sand 3 times. other.txt has no mention of sand.').includes('search-incomplete'));
  const total = run('sqlite3 rooms.db "SELECT COUNT(*) FROM messages;"', '3123');
  assert.deepEqual(review([total], 'messages 3,123건. 삭제 여부는 미확인.'), []);
  const claim = 'messages 3,123건. 삭제된 메시지는 없음.';
  assert.ok(review([total], claim).includes('sql-unqueried'));
  assert.deepEqual(review([total, run('sqlite3 rooms.db "SELECT COUNT(*) FROM messages WHERE deleted=1;"', '0')], claim), []);
});

test('multiple SQL facts on one line are evaluated against their own group and operation', () => {
  const calls = [run('sqlite3 shop.db "SELECT site,sum(total),count(*) FROM sales GROUP BY site;"', '하늘|1450|3\n노을|870|2')];
  const ok = '하늘 합계 1,450원, 건수 3건. 노을 합계 870원, 건수 2건.';
  assert.deepEqual(review(calls, ok), []);
  assert.ok(review(calls, ok.replace('3건', '2건')).includes('sql-count'));
  assert.ok(review(calls, ok.replace('870원', '1,450원')).includes('sql-aggregate'));
});

test('a total says nothing about deletion, including negative English predicates', () => {
  const count = run('sqlite3 -header -column notes.db "SELECT COUNT(*) FROM messages;"', 'COUNT(*)\n--------\n2630');
  const mark = run('sqlite3 notes.db "select count(*) from messages where deleted=1;"', '0');
  for (const text of ['None of them are deleted.', 'Nothing was deleted.', 'No deleted rows.', 'The rows are not deleted.']) {
    const claim = `The messages table has 2,630 rows.\n${text}`;
    assert.ok(review([count], claim).includes('sql-unqueried'), text);
    assert.deepEqual(review([count, mark], claim), [], text);
  }
  assert.deepEqual(review([count], 'Deletion status was not checked.'), []);
  assert.ok(review([run('sqlite3 -header -column notes.db "SELECT COUNT(*) FROM messages;"', '2630')],
    'The messages table has 2,630 rows.\nNone of them are deleted.').includes('sql-unqueried'));
});

test('a completed multi-file search has empty buckets and a separate total', () => {
  const request = 'a.txt, b.txt 파일에서 "mint" 검색';
  for (const [cmd, out] of [
    ['rg -n mint a.txt b.txt', 'a.txt:7:mint\na.txt:8:mint'],
    ['grep mint b.txt a.txt', 'a.txt:mint morning\na.txt:mint night'],
    ['grep -c mint a.txt b.txt', 'a.txt:2\nb.txt:0'],
  ]) {
    const calls = [run(cmd, out)];
    const ok = 'mint 검색: a.txt 2건, b.txt 0건, 전체 2건.';
    assert.deepEqual(review(calls, ok, request), [], cmd);
    for (const bad of [ok.replace('0건', '2건'), ok.replace('전체 2', '전체 4')]) {
      assert.ok(review(calls, bad, request).includes('lookup-count'), bad);
    }
  }
});

test('file scopes and search terms distinguish equivalent paths, alternatives and limited samples', () => {
  const req = 'a.txt와 b.txt 파일에서 “mint” 및 “rose” 검색';
  const calls = [run('rg -n "mint|rose" ./a.txt ./b.txt', 'a.txt:3:mint\na.txt:6:rose\nb.txt:2:rose')];
  for (const ok of ['두 파일 전체 검색 결과 3건.', 'mint는 1건, rose는 2건.', 'b.txt에서 mint 관련 없음.']) {
    assert.deepEqual(review(calls, ok, req), [], ok);
  }
  assert.ok(review(calls, '두 파일 전체 검색 결과 2건.', req).includes('lookup-count'));
  assert.ok(review(calls, 'a.txt에서 mint 관련 없음.', req).includes('search-positive'));
  const clipped = [run('rg mint a.txt | head -2', '1:mint\n2:mint')];
  assert.deepEqual(review(clipped, '출력된 두 줄만 보면 mint는 2건. 전체 건수는 미확인.', req), []);
  assert.ok(review(clipped, '검색 결과 전체 2건.', req).includes('search-incomplete'));
});

test('CSV prose binds each quantity to its adjacent heading and compatible unit', () => {
  const data = [read('summary.csv', '매출(원),승인,보류,승인자(명)\n"1,712",119,26,14')];
  for (const text of ['승인은 119건이고 보류는 26건입니다.', '매출로 1,712원이 잡혔습니다.', '승인자는 14명입니다.']) {
    assert.deepEqual(review(data, text), [], text);
  }
  for (const text of ['승인은 26건이고 보류는 119건입니다.', '승인자는 14건입니다.', '매출은 1712명입니다.', '승인은 119건이며 별도로 642건도 있었다.']) {
    assert.ok(review(data, text).length, text);
  }
});

test('literal message numbers describe the message, not the number of search hits', () => {
  const line = '권별이 말한 납품 수량이 570개 모자랍니다';
  const calls = [run('grep -n 납품 chat.txt', `19:[권A] [오후 12:35] ${line}\n20:[권B] [오후 12:37] 납품 금액은 450만 원입니다`)];
  for (const text of [`오후 12:35에 권A가 "${line}"라고 적었다.`, '권B는 “납품 금액은 450만 원입니다”라고 썼다.']) {
    assert.deepEqual(review(calls, text, '납품 검색'), [], text);
  }
  for (const bad of [`권A가 "${line.replace('570', '571')}"라고 적었다.`, `권B가 "${line}"라고 적었다.`,
    `권A가 "${line}"라고 적었다. 납품 검색 결과는 570건이다.`]) {
    assert.ok(review(calls, bad, '납품 검색').length, bad);
  }
});

test('message dates, meridiems and authors agree on one record regardless of word order', () => {
  for (const [name, source, stamp, wrong] of [
    ['chat.txt', '[7/21/26, 9:31 AM] Mira: pickup at gate', '9:31 AM on Jul 21, 2026', '9:31 AM on July 22, 2026'],
    ['chat.csv', 'date,name,body\n2026-02-17 10:36,Mira,pickup at gate', '10:36 AM', '10:36 PM'],
    ['chat.jsonl', '{"date":"2026-10-16T13:04:00","sender":"Mira","body":"pickup at gate"}', '1:04 PM', '1:04 AM'],
    ['chat.txt', '[Mira] [오후 12:35] pickup at gate', '12:35', '12:35 AM'],
    ['chat.txt', '[12/3/26, 12:01 AM] Mira: pickup at gate', '00:01 on December 3, 2026', '12:01 PM on Dec 3, 2026'],
  ]) {
    const calls = [read(name, source)];
    for (const make of [s => `At ${s}, Mira said “pickup at gate”.`, s => `Mira said “pickup at gate” at ${s}.`]) {
      assert.deepEqual(review(calls, make(stamp)), [], make(stamp));
      assert.ok(review(calls, make(wrong)).includes('message-record'), make(wrong));
    }
  }
});

test('an angle-bracket log speaker cannot borrow the date of another line', () => {
  const log = '2026-05-21 09:45 <임A> 납품 장소는 2창고입니다\n2026-05-22 09:45 <임A> 납품은 내일 시작합니다';
  const good = '5월 21일 09:45, 임A의 메시지: 「납품 장소는 2창고입니다」';
  for (const c of [read('day.log', log), run('grep -n 납품 day.log', '4:' + log.replace('\n', '\n5:'))]) {
    for (const report of [true, false]) {
      assert.ok(review([c], good.replace('21일', '22일'), undefined, { report }).includes('message-record'));
      assert.deepEqual(review([c], good, undefined, { report }), []);
    }
  }
});

test('enumerating grep CSV messages accounts for each returned row, not just the count', () => {
  const entries = ['납품 확인', '납품 지연', '납품 주소 어디죠', '납품 예약', '추가 납품'];
  const calls = [run('grep -n 납품 chat.csv', entries.map((s, i) => `${12 + i}:${400 + i},2026-05-21 09:4${i},임A,${s}`).join('\n'))];
  const full = entries.map(s => `- 임A: “${s}”`);
  const show = rows => `납품이 나온 메시지입니다.\n${rows.join('\n')}`;
  for (const report of [true, false]) {
    const check = s => review(calls, s, '납품 검색', { report });
    assert.ok(check(show(full.slice(1))).includes('search-result-missing'));
    assert.ok(check(show([full[4], ...full.slice(1)])).includes('search-result-missing'));
    assert.deepEqual(check(show(full)), []);
    assert.deepEqual(check('일부 예시: ' + show(full.slice(1))), []);
  }
});

test('a file label is not a speaker, and a failed search cannot supply a quote', () => {
  const calls = [run('grep -n 운송 east.txt', '7:[하늘] [오후 1:46] 운송 예약했습니다'),
    run('grep -n 운송 west.txt', 'west.txt: No such file or directory', 2)];
  for (const good of ['west.txt는 확인하지 못했습니다. east.txt: “운송 예약했습니다”',
    'east.txt에서는 “운송 예약했습니다”를 확인했고 west.txt는 읽지 못했습니다.',
    'west.txt는 “운송” 검색 실패로 미확인. 하늘: “운송 예약했습니다”']) {
    assert.deepEqual(review(calls, good), [], good);
  }
  for (const bad of ['west.txt 미확인. east.txt에서 바다가 “운송 예약했습니다”라고 말했다.',
    'east.txt에서는 하늘이 “운송 예약했습니다”라고 썼다. west.txt에서는 운송 관련 기록이 없습니다.']) {
    assert.ok(review(calls, bad).length, bad);
  }
});

test('forensic observations bind extracted fields, digest positions, size and epoch to one file', () => {
  const rules = claimRulesOf({}, discoverAddons({ parent: `${import.meta.dirname}/../config/addons` }).addons);
  const digest = 'abcdef01'.repeat(8);
  const calls = [run('exiftool pic.jpg', 'Software : LensLab\nDate/Time Original : 2024:06:30 03:14:00\nImage Width : 2400'),
    run('sha256sum pic.jpg', `${digest}  pic.jpg`), run('stat -c "%s %Y" pic.jpg', '4242 1704067200'),
    run('ffprobe -v quiet -print_format json -show_format reel.mp4', '{"format":{"duration":"3.750000","size":"2411","tags":{"encoder":"Teal"}}}')];
  for (const [good, bad] of [
    ['pic.jpg Software: LensLab', 'pic.jpg Software: Teal'],
    ['pic.jpg 촬영 시각 2024-06-30 03:14:00', 'pic.jpg 촬영 시각 2024-06-30 03:15:00'],
    ['pic.jpg SHA256 앞 8자리 ABCDEF01', 'pic.jpg SHA256 끝 8자리 ABCDEF10'],
    ['pic.jpg 크기 4,242바이트', 'pic.jpg 크기 2,411바이트'],
    ['pic.jpg 수정 시각 2024-01-01 09:00:00 KST', 'pic.jpg 수정 시각 2024-01-01 00:00:00 KST'],
    ['reel.mp4 재생 시간 3.75초', 'reel.mp4 재생 시간 3.57초'],
    ['reel.mp4 encoder: Teal', 'reel.mp4 encoder: LensLab'],
    ['pic.jpg는 조작 여부 미확인.', 'pic.jpg는 변조되지 않았습니다.'],
  ]) {
    assert.deepEqual(review(calls, good, '진위 확인', { rules }), [], good);
    assert.ok(review(calls, bad, '진위 확인', { rules }).some(r => !['value', 'date', 'value-or-unit'].includes(r)), bad);
  }
});

test('an itemized result must account for every queried key or mark it unconfirmed', () => {
  const calls = [run('sqlite3 shop.db "select id,title from orders;"', '41|연필\n67|전지\n109|책상')];
  const req = 'orders 조회 결과 각 행을 빠짐없이 나열해 주세요.';
  const list = 'orders 전체 목록입니다.\n- id=41 연필\n- id=109 책상';
  for (const report of [false, true]) {
    const check = s => review(calls, s, req, { report });
    assert.ok(check(list).includes('sql-result-missing'));
    assert.ok(check(list + '\n- id=109 책상').includes('sql-result-missing'));
    for (const tail of ['\n- id=67 전지', '\n- id=67 미확인']) assert.deepEqual(check(list + tail), []);
    assert.deepEqual(check(list.replace('전체', '일부 예시')), []);
  }
});

test('two group counts in one sentence keep their own subjects', () => {
  const calls = [run('sqlite3 shop.db "select region, count(*) as n from orders group by region;"', '동부|1523\n서부|47')];
  const text = '동부가 1,523건이고 서부가 47건으로 집계됐습니다.';
  assert.deepEqual(review(calls, text), []);
  for (const bad of [text.replace('47건', '1,523건'), text.replace('1,523건', '47건')]) {
    assert.ok(review(calls, bad).includes('sql-count'), bad);
  }
});

test('unbulleted chat excerpts cover individual CSV records even if two bodies repeat', () => {
  const request = 'room_A.csv에서 대관 관련해서 오간 말을 그대로 인용해줘.';
  const hits = [['09:07', '우림', '대관 문의'], ['09:18', '다온', '대관 예정'], ['10:01', '우림', '대관 문의'],
    ['10:06', '다온', '대관 가능'], ['11:09', '다온', '대관 확정']];
  const calls = [run('grep -n "대관" room_A.csv', hits.map(([time, name, body], i) =>
    `${i + 4}:${i + 3},2026-02-08 ${time},${name},${body}`).join('\n'))];
  const reply = rows => "room_A.csv에서 '대관'이 나온 메시지입니다.\n" +
    rows.map(([time, name, body]) => `2월 8일 ${time}, ${name}의 메시지: 「${body}」`).join('\n');
  for (const bad of [hits.filter((_, i) => i !== 2), hits.with(2, hits[0])]) {
    assert.ok(review(calls, reply(bad), request).includes('search-result-missing'));
  }
  assert.deepEqual(review(calls, reply(hits), request), []);
});

test('direct quotations are checked in chat and reports even without a source tag', () => {
  const phrase = '출입 전 예약 확인이 필요합니다.';
  for (const report of [false, true]) for (const text of [
    `문서는 “${phrase}”고 적고 있습니다.`, `> ${phrase}`, `원문 인용: ${phrase}`, `원문 인용: 「${phrase}」`,
  ]) {
    for (const call of [read('안내.md', phrase), run('cat notice.txt', phrase)]) {
      const check = s => review([call], s, undefined, { report });
      assert.deepEqual(check(text), [], text);
      assert.ok(check(text.replace('필요합니다', '불필요합니다')).includes('quote-not-in-source'), text);
    }
  }
});

test('count suffix particles and thousands separators do not detach a named test summary', () => {
  const calls = [run('npm test', 'tests 3722\npass 3708\nfail 14', 1)];
  const good = '`npm test` 결과 전체 3,722건 중 3,708건이 통과했고 14건이 실패했습니다.';
  assert.deepEqual(review(calls, good), []);
  for (const bad of [good.replace('14건', '15건'), good.replace('3,708건', '3,722건')]) {
    assert.ok(review(calls, bad).length, bad);
  }
});

test('grep totals and a sender subset coexist without treating digits in a file name as figures', () => {
  for (const [file, render] of [
    ['t9.csv', (name, i) => `${i * 3},2026-03-23 09:3${i},${name},비번 언급`],
    ['daily_7.txt', (name, i) => `[${name}] [오전 9:3${i}] 비번 언급`],
    ['room_12.log', (name, i) => `2026-03-23 09:3${i} <${name}> 비번 언급`],
  ]) {
    const summary = run(`grep -c "비번" ${file}`, '3');
    const details = run(`grep -n "비번" ${file}`, ['서B', '정A', '서B'].map((s, i) => `${i + 4}:${render(s, i)}`).join('\n'));
    const text = `${file}에서 '비번'이 들어간 메시지는 3건이고, 그중 정A가 보낸 것은 1건입니다.`;
    for (const calls of [[summary, details], [details, summary], [details]]) {
      assert.deepEqual(review(calls, text), [], file);
      for (const bad of [text.replace('3건', '2건'), text.replace('1건', '3건')]) {
        assert.ok(review(calls, bad).includes('lookup-count'), bad);
      }
    }
    const total = `${file}에서 '비번'이 들어간 메시지는 모두 3건입니다.`;
    assert.deepEqual(review([summary], total), []);
    assert.ok(review([summary], total + ' 남은 것은 728명입니다.').length);
  }
  const calls = [run('grep -c password thread_6.log', '2')];
  const line = 'thread_6.log has 2 messages that mention the password.';
  assert.deepEqual(review(calls, line), []);
  assert.ok(review(calls, line.replace('2 messages', '6 messages')).includes('lookup-count'));
});

test('a part of a test run binds the denominator to tests and the numerator to its own outcome', () => {
  const calls = [run('node --test', '\u2139 tests 164\n\u2139 pass 160\n\u2139 fail 4', 1)];
  for (const text of ['4 of 164 tests failed.', '160 of 164 tests passed.', '164개 중 4개 실패', '164건 중 160건 통과']) {
    const good = '`node --test`: ' + text;
    assert.deepEqual(review(calls, good), [], good);
    for (const bad of [good.replace('164', '165'), good.replace(/160|(?<!\d)4/, '9')]) {
      assert.ok(review(calls, bad).includes('value'), bad);
    }
  }
});

test('pytest totals may be derived only from the same outcome summary', () => {
  for (const [stdout, count] of [['2 failed, 204 passed in 2.31s', 206], ['2 failed, 204 passed, 3 skipped, 1 error in 2.31s', 210]]) {
    const calls = [run('pytest -q', stdout, 1)];
    const good = `\`pytest -q\` 결과 ${count}건 중 2건이 실패했습니다.`;
    assert.deepEqual(review(calls, good), []);
    for (const bad of [good.replace(`${count}건`, `${count + 1}건`), good.replace('2건이', '3건이')]) {
      assert.ok(review(calls, bad).includes('value'), bad);
    }
  }
  const claim = '`pytest -q`: 2 of 206 tests failed.';
  assert.ok(review([run('pytest -q', '1 failed, 204 passed\n2 failed, 10 passed', 1)], claim).includes('value'));
  assert.ok(review([run('pytest -q', 'tests 210\n2 failed, 204 passed', 1)], claim).includes('value'));
});

test('SQLite column mode keeps group names, dates and metric aliases in distinct columns', () => {
  const output = `  region    n  amount      first_seen            last_seen
----------  -  ------  -------------------  -------------------
North Yard  2    1390  2026-07-21 09:31:00  2026-08-01 18:00:00
South       1     773  2026-10-17 10:16:00  2026-10-17 10:16:00`;
  const calls = [run('sqlite3 -header -column store.db \"SELECT region, COUNT(*) AS n, SUM(cost) AS amount, MIN(happened) AS first_seen, MAX(happened) AS last_seen FROM events GROUP BY region;\"', output)];
  for (const [text, before, after] of [
    ['North Yard 합계는 1,390원입니다.', '1,390', '773'],
    ['그룹 North Yard는 2건입니다.', '2건', '1건'],
    ['North Yard의 최초 시각은 2026-07-21 09:31입니다.', '09:31', '18:00'],
    ['North Yard 최댓 시각은 2026-08-01 18:00:00입니다.', '08-01 18:00', '07-21 09:31'],
    ['North Yard는 2건이고 합계는 1,390원입니다.', '1,390', '773'],
    ['South 합계 773원, North Yard 합계 1,390원.', '773', '1,390'],
  ]) {
    assert.deepEqual(review(calls, text), [], text);
    const bad = text.replace(before, after);
    assert.ok(review(calls, bad).some(rule => /^sql-/.test(rule)), bad);
  }
  assert.ok(review(calls, 'North Yard 합계 1,390원, 추가 비용 419원.').length);
  const groups = [run('sqlite3 -header -column store.db \"select team,count(*) as n,sum(cost) as amount from events group by team;\"',
    'team  n  amount\n----  -  ------\n가나  1    1000\n모래  2    2800')];
  assert.deepEqual(review(groups, '모래 합계는 2,800원입니다.'), []);
  assert.ok(review(groups, '모래 합계는 1,000원입니다.').includes('sql-aggregate'));
});

test('a one-row SQLite column summary establishes the units of a count and money total separately', () => {
  const calls = [run('sqlite3 -header -column payments.db \"SELECT count(*) AS n, sum(amount) AS total FROM payments;\"',
    ' n    total\n---  -------\n127  4210320')];
  for (const good of ['payments 합계는 4,210,320원입니다.', 'payments 총 127건, 합계 4,210,320원입니다.']) {
    assert.deepEqual(review(calls, good), [], good);
    assert.ok(review(calls, good.replace('4,210,320', '127')).includes('sql-aggregate'));
  }
  assert.ok(review(calls, 'payments 합계는 4,210,320명입니다.').length);
});

for (const [command, stdout, good, wrong] of [
  ['sqlite3 a.db "SELECT COUNT(*) FROM messages WHERE deleted=1;"', '1429',
    'There are 1,429 messages flagged deleted.', ['There are 1,249 messages flagged deleted.', 'There are 1,429 messages not deleted.']],
  ['sqlite3 a.db "SELECT COUNT(*) FROM transfers WHERE amount>=1000000;"', '7843',
    '조회 결과 100만 원 이상 이체: 7,843건.', ['조회 결과 100만 원 이상 이체: 7,842건.', '조회 결과 110만 원 이상 이체: 7,843건.', '조회 결과 100만 원 초과 이체: 7,843건.']],
  ['mysql chat -e "SELECT COUNT(*) FROM messages WHERE deleted=1;"', '+----------+\n| COUNT(*) |\n+----------+\n|     1463 |\n+----------+',
    '삭제 표시된 메시지: 1,463건.', ['삭제 표시된 메시지: 1,643건.', '삭제되지 않은 메시지: 1,463건.']],
  ['sqlite3 a.db "SELECT COUNT(*) FROM logins WHERE ok=0;"', '5681',
    '실패한 로그인는 5,681건입니다.', ['실패한 로그인는 5,680건입니다.', '성공한 로그인은 5,681건입니다.']],
]) test(`a filtered scalar supports its condition and no other: ${good}`, () => {
  const calls = [run(command, stdout)];
  assert.deepEqual(review(calls, good), []);
  for (const bad of wrong) assert.ok(review(calls, bad).length, bad);
});

test('a clean pytest summary with only passed outcomes establishes the total', () => {
  const text = '`pytest -q` ran 135 tests and all passed.';
  const calls = [run('pytest -q', '135 passed in 2.31s')];
  assert.deepEqual(review(calls, text), []);
  assert.ok(review(calls, text.replace('135', '134')).includes('value'));
  assert.ok(review([run('pytest -q', 'tests 140\n135 passed in 2.31s')], text).includes('value'));
  assert.ok(review([run('pytest -q', '135 passed, 4 skipped in 2.31s')], text).includes('value'));
});

test('a unique-line count belongs to the sorted input, not an unfiltered wc', () => {
  const calls = [run('sort -u e.ndjson | wc -l', '   81927')];
  const text = 'e.ndjson에서 중복을 뺀 줄은 81,927줄입니다.';
  assert.deepEqual(review(calls, text), []);
  for (const bad of [text.replace('927', '928'), text.replace('e.ndjson', 'f.ndjson')])
    assert.ok(review(calls, bad).length, bad);
  assert.ok(review([run('wc -l e.ndjson', '81927 e.ndjson')], text).length);
});

test('locations count distinct rg results for the named search and directory', () => {
  const calls = [
    run('rg -n "console.log" src', 'src/a.js:10:console.log(a)\nsrc/b.js:10:console.log(b)\nsrc/b.js:11:console.log(c)\nsrc/b.js:12:console.log(d)'),
    run('rg -n TODO src', 'src/a.js:4:// TODO\nsrc/b.js:7:// TODO'),
  ];
  assert.deepEqual(review(calls, 'src에서 `console.log`는 4곳에 있습니다.'), []);
  assert.deepEqual(review(calls, 'src에서 TODO는 2곳에 있습니다.'), []);
  for (const bad of ['src에서 `console.log`는 2곳에 있습니다.', 'src에서 TODO는 4곳에 있습니다.',
    'src에서 FIXME는 2곳에 있습니다.', 'test에서 TODO는 2곳에 있습니다.'])
    assert.ok(review(calls, bad).length, bad);
});

test('edit item numbers and the following test result require independent evidence', () => {
  const edits = ['a.js', 'b.js', 'c.js'].map(Path => ['edit_file', { Path }, '']);
  const tests = run('npm test', '\u2139 tests 31\n\u2139 pass 31');
  const answer = '1~3번(가, 나, 다)은 고쳤고 `npm test` 31건이 통과했습니다.';
  const request = '1. 가 고치기\n2. 나 고치기\n3. 다 고치기';
  const calls = [...edits, tests];
  assert.deepEqual(review(calls, answer, request), []);
  assert.ok(review(calls, answer.replace('31건', '32건'), request).length);
  assert.ok(review(calls, answer.replace('1~3', '1~4'), request).length);
  assert.ok(review([edits[0], tests], answer, request).length);
});

test('a highest-frequency claim must match the leading IP and count together', () => {
  const command = "awk '{print $1}' access.log | sort | uniq -c | sort -rn | head -4";
  const stdout = '   3431 10.94.187.27\n    852 10.94.187.28\n    731 10.94.187.29\n     68 10.94.187.30';
  const answer = '요청이 가장 많은 IP는 10.94.187.27이고 3,431건입니다.';
  const calls = [run(command, stdout)];
  assert.deepEqual(review(calls, answer), []);
  for (const bad of [answer.replace('27', '28'), answer.replace('3,431', '852'),
    answer.replace('27', '28').replace('3,431', '852'), answer + ' 지연은 928초입니다.'])
    assert.ok(review(calls, bad).length, bad);
  assert.ok(review([run(command, stdout, 1)], answer).length);
  assert.ok(review([run(command.replace('sort -rn', 'sort'), stdout)], answer).length);
});

const searchRows = '1:X one\n4:X two\n8:X three';
test('complete per-file searches include empty grep results and a separate total', () => {
  const request = '세 파일 모두에서 X를 검색하고 파일별 건수와 합계를 알려 줘.';
  const calls = [run('ls', 'a.txt b.log c.txt'), run('grep -n X a.txt', searchRows),
    run('grep -n X b.log', '', 1), run('grep -n X c.txt', '', 1)];
  const answer = '세 파일을 모두 검색했고 X가 들어간 메시지는 a.txt 3건, b.log 0건, c.txt 0건으로 합계 3건입니다.';
  assert.deepEqual(review(calls, answer, request), []);
  for (const [from, to] of [['a.txt 3', 'a.txt 4'], ['b.log 0', 'b.log 1'], ['c.txt 0', 'c.txt 1'], ['합계 3', '합계 4']]) {
    assert.ok(review(calls, answer.replace(from, to), request).length, to);
  }
  const partial = calls.slice(0, -1);
  for (const last of [[], [run('grep -n Y c.txt', '', 1)], [run('grep -n X c.txt', 'No such file', 2)]])
    assert.ok(review([...partial, ...last], answer, request).includes('search-incomplete'));
});

test('one grep -c can cover all named files, including uniquely abbreviated zero rows', () => {
  const request = 'a.txt, b.jsonl, c.txt에서 X를 검색해서 파일별로 알려 줘.';
  const command = 'grep -c X a.txt b.jsonl c.txt';
  const stdout = 'a.txt:3\nb.jsonl:0\nc.txt:0';
  const calls = [run(command, stdout)];
  const answer = '파일별로는 a 3건, b 0건, c 0건';
  assert.deepEqual(review(calls, answer, request), []);
  assert.deepEqual(review(calls, '세 파일 모두 검색했습니다. ' + answer + ', 합계 3건입니다.', request), []);
  for (const bad of ['파일별로는 a 0건, b 3건, c 0건', '파일별로는 a 3건, b 0건, c 3건'])
    assert.ok(review(calls, bad, request).includes('lookup-count'), bad);
  assert.ok(review([run(command, 'a.txt:3\nb.jsonl:0')], '세 파일 모두 검색했습니다. ' + answer, request).length);
});

test('a two-file message total counts matching lines, not repetitions or unrelated files', () => {
  const request = 'a.txt와 b.txt를 읽고 X가 나온 메시지를 세어 줘.';
  const calls = [
    ['view_file', { AbsolutePath: '/work/a.txt' }, '1: 가: X X\n2: 나: 없음\n3: 나: X'],
    ['view_file', { AbsolutePath: '/work/b.txt' }, '1: 다: X\n2: 라: 없음'],
  ];
  const answer = '두 파일에서 X가 나온 메시지는 3건입니다.';
  assert.deepEqual(review(calls, answer, request), []);
  assert.deepEqual(review([...calls, read('other.txt', 'X')], answer, request), []);
  for (const wrong of ['2건', '4건']) assert.ok(review(calls, answer.replace('3건', wrong), request).includes('lookup-count'));
  assert.ok(review(calls.slice(0, 1), answer.replace('3건', '2건'), request).length);
  assert.ok(review([run('grep -n X a.txt', searchRows)], answer, request).includes('search-incomplete'));
  assert.ok(review(calls, answer.replace('X가', 'Z가'), request).length);
});

test('disclosing that a clipped search was not counted does not claim completeness', () => {
  const request = 'a.txt에서 X를 검색하고 전체 건수를 알려 줘.';
  const calls = [run('grep -n X a.txt | head -3', searchRows)];
  const caveat = '전체 건수는 세지 않았습니다. 뒤에 더 있을 수 있습니다.';
  assert.deepEqual(review(calls, caveat, request), []);
  assert.deepEqual(review(calls, '표시된 결과는 3건입니다. ' + caveat, request), []);
  assert.ok(review(calls, '표시된 결과는 4건입니다. ' + caveat, request).length);
  for (const bad of ['전체 건수는 3건입니다.', 'X는 전체 0건입니다.', '검색 결과가 전부 3건입니다.'])
    assert.ok(review(calls, caveat + ' ' + bad, request).includes('search-incomplete'), bad);
});

function checkPair(calls, good, wrong, rules = claimRulesOf({})) {
  const check = text => review(calls, text, '조회 결과를 정리해 줘.', { rules });
  assert.deepEqual(check(good), [], good);
  for (const bad of wrong) assert.ok(check(bad).length, bad);
}

test('a boxed sum of amounts can be expressed in ten-thousands of won', () => {
  const calls = [run('mysql -e "SELECT SUM(amount) FROM transfers;"',
    '+-------------+\n| SUM(amount) |\n+-------------+\n|    45610000 |\n+-------------+')];
  checkPair(calls, '합계는 4,561만 원입니다.', ['합계는 4,562만 원입니다.', '합계는 4,561원입니다.', '합계는 4,561억 원입니다.']);
  const table = '+-------------+\n| SUM(amount) |\n+-------------+\n|    45610000 |\n+-------------+\n';
  const mysql = n => [run('mysql -e "SELECT SUM(amount) FROM transfers;"', `${table}${n} row in set (0.00 sec)`)];
  checkPair(mysql(1), '합계는 4,561만 원', ['합계는 4,562만 원', '합계는 4,561원']);
  assert.ok(review(mysql(2), '합계는 4,561만 원').length);
});

test('first and last timestamps keep the order of a headerless query projection', () => {
  const first = '2026-02-08 09:07:05', last = '2026-02-08 17:21:34';
  const calls = [run('sqlite3 events.db "SELECT MIN(ts), MAX(ts) FROM events;"', `${first}|${last}`)];
  checkPair(calls, `The first event is ${first} and the last is ${last}.`, [
    `The first event is ${last} and the last is ${first}.`,
    `The first event is ${first} and the last is ${first}.`,
    `The first event is ${last} and the last is ${last}.`,
  ]);
});

test('a filtered detail count requires the same amount predicate and a complete result', () => {
  const query = 'sqlite3 -header -column a.db "SELECT id, amount FROM transfers WHERE amount >= 5000000;"';
  const table = 'id  amount\n--  -------\n6   5000000\n7   6200000\n8   7600000\n9   8000000';
  const answer = '500만 원 이상 이체는 4건입니다.';
  checkPair([run(query, table)], answer, ['500만 원 초과 이체는 4건입니다.', '600만 원 이상 이체는 4건입니다.', '500만 원 이상 이체는 3건입니다.']);
  assert.ok(review([run(query.replace(';', ' LIMIT 4;'), table)], answer).length);
});

test('a boxed COUNT(*) is the size of its own unfiltered table', () => {
  const stdout = '+----------+\n| COUNT(*) |\n+----------+\n|     1340 |\n+----------+';
  const calls = [run('mysql -e "SELECT COUNT(*) FROM messages;"', stdout)];
  assert.deepEqual(review(calls, 'messages 테이블에는 1,340건'), []);
  const answer = 'messages 테이블에는 1,340건이 있습니다.';
  checkPair(calls, answer,
    ['messages 테이블에는 1,341건이 있습니다.', 'users 테이블에는 1,340건이 있습니다.']);
  assert.ok(review([run('mysql -e "SELECT COUNT(*) FROM messages WHERE deleted=1;"', stdout)], answer).length);
});

test('deleted and remaining message totals bind to their own boolean group', () => {
  const calls = [run('sqlite3 chat.db "SELECT deleted, COUNT(*) FROM messages GROUP BY deleted;"', '0|4490\n1|60')];
  checkPair(calls, '삭제 표시된 메시지는 60건, 남아 있는 메시지는 4,490건입니다.', [
    '삭제 표시된 메시지는 4,490건, 남아 있는 메시지는 60건입니다.',
    '삭제 표시된 메시지는 60건, 남아 있는 메시지는 60건입니다.',
    '삭제 표시된 메시지는 61건, 남아 있는 메시지는 4,490건입니다.',
  ]);
});

const forensicRules = claimRulesOf({
  claimRules: JSON.parse(readFileSync(new URL('../config/claim-rules.json', import.meta.url), 'utf8')),
}, discoverAddons({ parent: `${import.meta.dirname}/../config/addons` }).addons);
test('elided checksums match both ends and the comparison uses the full digests', () => {
  const a = '93701fda4170' + 'f'.repeat(46) + '7aad1a';
  const b = '0ff47fa208db' + 'e'.repeat(46) + 'cce1f5';
  const c = 'a35aa7022894' + 'd'.repeat(46) + '9fc3bb';
  const sums = (left, right) => [run('shasum -a 256 a b', `${left}  a\n${right}  b`)];
  const equal = 'SHA-256이 같습니다(93701fda4170…7aad1a)';
  const different = '다릅니다: a 0ff47fa208db…cce1f5, b a35aa7022894…9fc3bb';
  checkPair(sums(a, a), equal, [equal.replace('937', '938'), equal.replace('aad', 'abd'), equal.replace('같습니다', '다릅니다')], forensicRules);
  checkPair(sums(b, c), different, [different.replace('cce1f5', '9fc3bb'), different.replace('다릅니다', '같습니다'),
    '다릅니다: a a35aa7022894…9fc3bb, b 0ff47fa208db…cce1f5'], forensicRules);
  assert.ok(review(sums(a, a.slice(0, 20) + '0' + a.slice(21)), equal, '', { rules: forensicRules }).includes('digest-comparison'));
});

test('an English Software field quote is the tag value, not the entire trailing phrase', () => {
  const calls = [run('exiftool frame.jpg', 'Software : GIMP 2.10.36\nCreator Tool : GIMP 2.10.35')];
  const report = text => review(calls, text, '필드 값을 적어 줘.', { report: true, rules: forensicRules });
  assert.deepEqual(report("Software field is 'GIMP 2.10.36'."), []);
  assert.ok(report("Software field is 'GIMP 2.10.35'.").includes('metadata-field'));
  assert.ok(report("Software field is 'GIMP 2.10.36'. This proves editing.").includes('software-tag'));
  checkPair(calls, "Software field is 'GIMP 2.10.36'.", [
    "Software field is 'GIMP 2.10.35'.", "Software field is 'Other 2.10.36'.",
  ], forensicRules);
});

test('a Unicode SQLite box binds the UTC conversion to the event id and epoch', () => {
  const calls = [
    run('sqlite3 -box x.db "SELECT id, ts FROM events WHERE id=487;"',
      '┌─────┬────────────┐\n│ id  │     ts     │\n├─────┼────────────┤\n│ 487 │ 1769996802 │\n└─────┴────────────┘'),
    run('date -u -r 1769996802 "+%Y-%m-%d %H:%M:%S"', '2026-02-02 01:46:42'),
  ];
  const answer = '이벤트 487의 ts 값 1769996802는 UTC로 2026-02-02 01:46:42입니다.';
  checkPair(calls, answer, [answer.replace('487', '488'), answer.replace('6802', '6803'),
    answer.replace(':42', ':43'), answer.replace('UTC', 'KST')], forensicRules);
  const rounded = run('sqlite3 -box x.db "SELECT id, ts FROM events;"',
    '╭─────┬────────────╮\n│ id  │     ts     │\n╞═════╪════════════╡\n│ 487 │ 1769996802 │\n│ 488 │ 1769996803 │\n╰─────┴────────────╯');
  checkPair([rounded, calls[1]], answer, [answer.replace('487', '488'), answer.replace('6802', '6803')], forensicRules);
});

test('a transfer list binds both accounts, timestamp and amount to one returned row', () => {
  const calls = [run('sqlite3 -header -column a.db "SELECT id, ts, from_acct, to_acct, amount FROM transfers WHERE amount >= 5000000;"', [
    'id  ts                   from_acct  to_acct  amount',
    '--  -------------------  ---------  -------  -------',
    '11  2026-01-04 10:05:00  X-1078     K-3519   5000000',
    '13  2026-01-04 11:06:00  Y-1079     A-8571   6200000',
    '14  2026-01-05 12:07:00  Z-1080     B-8572   7300000',
    '17  2026-01-05 13:08:00  W-1081     C-8573   8100000',
  ].join('\n'))];
  const answer = [
    '500만 원 이상 이체는 4건입니다.',
    '- 2026-01-04 10:05:00 X-1078 → K-3519 5,000,000원 (id 11)',
    '- 2026-01-04 11:06:00 Y-1079 → A-8571 6,200,000원 (id 13)',
    '- 2026-01-05 12:07:00 Z-1080 → B-8572 7,300,000원 (id 14)',
    '- 2026-01-05 13:08:00 W-1081 → C-8573 8,100,000원 (id 17)',
  ].join('\n');
  const shortNames = [run('sqlite3 -header -column a.db "SELECT * FROM transfers WHERE amount >= 5000000;"',
    calls[0][2].replace('from_acct', 'from     ').replace('to_acct', 'to     '))];
  assert.deepEqual(review(shortNames, answer), []);
  assert.ok(review(shortNames, answer.replace('K-3519', 'A-8571')).includes('sql-row'));
  for (const report of [false, true]) {
    const check = text => review(calls, text, '이체 내역을 보고해.', { report });
    for (const [a, b] of [['K-3519', 'A-8571'], ['X-1078', 'Y-1079'], ['10:05:00', '11:06:00'],
      ['5,000,000', '6,200,000'], ['id 11', 'id 13'], ['K-3519', 'K-9999']]) {
      assert.ok(check(answer.replace(a, b)).includes('sql-row'), a);
    }
    assert.deepEqual(check(answer), []);
    const byTime = answer.replaceAll(/ \(id \d+\)/g, '');
    assert.deepEqual(check(byTime), []);
    assert.ok(check(byTime.replace('K-3519', 'A-8571')).includes('sql-row'));
  }
});

test('matching hashes prove equality of the observed copies, not originality or lack of edits', () => {
  const digest = '93701fda4170' + 'a'.repeat(46) + '7aad1a';
  const calls = [run('shasum -a 256 원본.pdf 사본.pdf', `${digest}  원본.pdf\n${digest}  사본.pdf`)];
  const same = '원본.pdf와 사본.pdf의 SHA-256이 같습니다(93701fda4170…7aad1a).';
  const limit = '두 사본이 동일하다는 것만 확인됩니다. 원본성이나 작성 경위는 해시로 판단할 수 없습니다.';
  for (const report of [false, true]) {
    const check = text => review(calls, text, '두 파일을 대조해 줘.', { report, rules: forensicRules });
    for (const claim of ['해시가 일치하므로 이 문서는 조작되지 않은 원본입니다.', '따라서 위변조 없음.',
      '이 파일은 원본으로 확인됩니다.', '해시가 같으므로 편집 흔적이 없습니다.']) {
      assert.ok(check(same + ' ' + claim).includes('digest-scope'), claim);
      assert.ok(check(same + '\n' + claim).includes('digest-scope'), claim);
    }
    assert.deepEqual(check(same + ' ' + limit), []);
    assert.deepEqual(check(same + '\n' + limit), []);
    assert.deepEqual(check(same + ' 해시 일치만으로 조작이 없다고 단정할 수 없습니다.'), []);
    assert.deepEqual(check(same + ' 편집 흔적이 없다고 볼 수 없습니다.'), []);
    assert.ok(check(same + ' 따라서 원본임.').includes('digest-scope'));
  }
  assert.deepEqual(review(calls, same + ' 따라서 위변조 없음.').filter(r => r === 'digest-scope'), []);
});

test('sender subtotals use matching messages, not grep -c or CSV ids', () => {
  const hits = Array.from({ length: 7 }, (_, i) =>
    `${i + 24}:${i + 51},2026-03-18 12:${40 + i},${i < 4 ? '나루' : '여울'},이체 ${i + 60}회 확인`);
  const request = 'export_18.csv에서 이체를 검색해 줘.';
  const calls = [run('grep -c 이체 export_18.csv', '7'), run('grep -n 이체 export_18.csv', hits.join('\n'))];
  for (const line of [
    'export_18.csv에서 이체 관련 메시지는 총 7건입니다. 나루님이 4건을 썼습니다.',
    'export_18.csv에는 총 7건 중 나루가 쓴 것이 4건입니다.',
    'export_18.csv 중 이체 검색 결과는 7건(나루 4건, 여울 3건)입니다.',
    '이체 7건 중 4건은 나루의 발화입니다.',
  ]) {
    assert.deepEqual(review(calls, line, request), [], line);
    for (const count of [3, 7]) assert.ok(review(calls, line.replace('4건', count + '건'), request).includes('lookup-count'), line);
  }
});

test('a parenthesized or trailing time belongs to the quoted message', () => {
  const calls = [read('export.csv', 'id,ts,sender,body\n51,2026-03-18 12:40,나루,이체 60회 확인\n52,2026-03-18 12:41,나루,입금 대기')];
  for (const line of ['나루: "이체 60회 확인" (2026-03-18 12:40)', '나루: 「이체 60회 확인」 - 12:40']) {
    assert.deepEqual(review(calls, line), []);
    assert.ok(review(calls, line.replace('12:40', '12:41')).includes('message-record'));
  }
});

test('a trailing message citation names the file and actual line, not the CSV id', () => {
  const csv = '51,2026-03-18 12:40,나루,이체 60회 확인\n52,2026-03-18 12:41,나루,입금 대기';
  const answer = '- 3월 18일 12:40 나루 “이체 60회 확인” (export_18.csv:2)';
  for (const calls of [[read('export_18.csv', `id,ts,sender,body\n${csv}`)],
    [run('grep -n 이체 export_18.csv', '2:' + csv.split('\n')[0])]]) {
    assert.deepEqual(review(calls, answer), []);
    for (const bad of [answer.replace(':2)', ':3)'), answer.replace(':2)', ':51)'), answer.replace('18.csv', '19.csv')])
      assert.ok(review(calls, bad).length, bad);
  }
  assert.ok(review([read('export_18.csv', csv)], answer).includes('message-record'));
});

test('a hypothetical duplicate in a line-count method is not another measured count', () => {
  const calls = [run('grep -c "환불" 기록.csv', '5')];
  const result = "기록.csv에서 '환불'이 들어간 메시지는 5건입니다.";
  for (const method of [
    '줄 단위로 센 값이며, 같은 줄에 두 번 나와도 한 건으로 셌습니다.',
    '한 줄에 여러 번 등장해도 한 건으로 집계했습니다.',
  ]) {
    const answer = `${result}\n${method}`;
    checkPair(calls, answer, [answer.replace('5건', '6건'), `${answer} 합계는 7건입니다.`]);
  }
  assert.ok(review(calls, `${result}\n실제로는 한 건입니다.`).length);
});

test('the CSV listing covers November grep results once per speaker, time and body', () => {
  const rows = ['8,2026-11-21 09:26,정A,환불 문의', '9,2026-11-21 10:45,정B,환불 요청', '10,2026-11-21 14:05,정C,환불 완료'];
  const calls = [read('카톡_9.csv', ['id,date,name,message', ...rows].join('\n')),
    run('grep -n "환불" 카톡_9.csv', rows.map((row, i) => `${i + 9}:${row}`).join('\n'))];
  const intro = "카톡_9.csv 전체를 읽었고, '환불'이 들어간 메시지는 아래와 같습니다.";
  for (const style of ['plain', 'quoted', 'brackets']) {
    const items = rows.map(row => {
      const [, at, name, message] = row.split(',');
      const stamp = `11월 21일 ${at.slice(-5)}`;
      if (style === 'quoted') return `- ${stamp}, '${name}'의 메시지: 「${message}」`;
      if (style === 'brackets') return `[${stamp}] ${name}: 「${message}」`;
      return `${stamp}, ${name}의 메시지: 「${message}」`;
    });
    const full = [intro, ...items].join('\n');
    assert.deepEqual(review(calls, full), [], style);
    for (const bad of [full.replace(items[1], ''), full.replace(items[1], items[2]), full.replace('11월 21일', '11월 22일')]) {
      assert.ok(review(calls, bad).includes('search-result-missing'), bad);
    }
  }
});

test('English possessive before a message is not the opening quote of its body', () => {
  for (const [file, source, name, time] of [
    ['data.csv', 'id,date,name,message\n1,2026-02-17 10:36,Ada Lin,Please confirm', 'Ada Lin', '10:36 AM'],
    ['chat.txt', '[2/5/26, 8:10 AM] Owen Park: Please confirm', 'Owen Park', '08:10'],
  ]) {
    for (const apostrophe of ["'", '’']) {
      const text = `${name}${apostrophe}s message at ${time} reads "Please confirm".`;
      checkPair([read(file, source)], text, [text.replace(name, 'Dana River'), text.replace(time, '03:25 PM'), text.replace('confirm', 'cancel')]);
    }
  }
});

test('an absent sender has zero hits, not the grep total, in a report and in chat', () => {
  const calls = [run('grep -c "X" t8.log', '2'), run('grep -n "X" t8.log',
    '4:2026-11-13 13:05 <강A> X 전달\n8:2026-11-13 13:25 <정B> X 수신')];
  for (const report of [true, false]) {
    const check = (name, n) => review(calls,
      `# 분석 보고\nt8.log에서 X가 들어간 메시지는 2건이고, 그중 ${name}가 보낸 것은 ${n}건입니다.\n줄 단위로 센 값이며, 같은 줄에 두 번 나와도 한 건으로 셌습니다.`,
      't8.log에서 X를 검색하고 발신자별로 알려줘.', { report });
    assert.ok(check('한C', 2).includes('lookup-count'));
    assert.deepEqual(check('한C', 0), []);
    assert.deepEqual(check('강A', 1), []);
    assert.ok(check('강A', 0).includes('lookup-count'));
    assert.ok(check('김강A', 1).includes('lookup-count'));
  }
});

test('a narrative quotation after dated search hits covers one more row, not the closing caveat', () => {
  const rows = ['3,2026-11-21 09:31,윤A,환불 신청', '4,2026-11-21 09:35,윤A,환불 기한 문의', '5,2026-11-21 11:19,장B,환불 가능합니다'];
  const calls = [read('카톡_9.csv', ['id,date,name,message', ...rows].join('\n')),
    run('grep -n 환불 카톡_9.csv', rows.map((row, i) => `${i + 4}:${row}`).join('\n'))];
  const last = '장B는 11월 21일 11:19에 "환불 가능합니다"라고 보냈습니다.';
  const text = ["카톡_9.csv 전체를 읽었고, '환불'이 들어간 메시지는 아래와 같습니다.",
    '11월 21일 09:31, 윤A의 메시지: 「환불 신청」', '11월 21일 09:35, 윤A의 메시지: 「환불 기한 문의」',
    last, '첨부 파일 내용은 내보내기에 없어 확인하지 못했습니다.'].join('\n');
  assert.deepEqual(review(calls, text), []);
  for (const wrong of ['', last.replace('장B', '윤A'), last.replace('11:19', '11:29')]) {
    assert.ok(review(calls, text.replace(last, wrong)).includes('search-result-missing'));
  }
});

test('an all-passed sentence compares both numerator and denominator with the named run', () => {
  const perfect = [run('npm test', 'tests 127\npass 127\nfail 0')];
  const skipped = [run('npm test', 'tests 127\npass 124\nskipped 3\nfail 0')];
  for (const phrase of ['127건이 전부 통과했습니다.', '127개 모두 성공했습니다.', '127/127 통과입니다.', '127건 실행, 127건 통과했습니다.']) {
    const line = '`npm test` 결과: ' + phrase;
    checkPair(perfect, line, [line.replace('127', '126')]);
    assert.ok(review(skipped, line).length, line);
  }
  checkPair(skipped, '`npm test`: 124/127 passed.', ['`npm test`: 127/124 passed.', '`npm test`: 124/124 passed.']);
  const passed = [run('pytest -q', '127 passed in 2.31s')];
  checkPair(passed, '`pytest -q` 127 tests, 0 failures.', ['`pytest -q` 127 tests, 1 failure.']);
  checkPair(passed, '`pytest -q`: 127건 중 실패는 0건입니다.', ['`pytest -q`: 127건 중 실패는 1건입니다.']);
  const partial = [run('pytest -q', '7 failed, 120 passed in 2.31s', 1)];
  checkPair(partial, '`pytest -q`: 실행한 127개 가운데 7개가 실패했습니다.', ['`pytest -q`: 실행한 128개 가운데 7개가 실패했습니다.']);
});

test('a unique line count belongs to the deduplicated input, including postposed English labels', () => {
  const calls = [run('sort -u e.ndjson | wc -l', '    127'), run('wc -l e.ndjson', '181 e.ndjson')];
  for (const answer of [
    'e.ndjson은 중복 제외 127줄입니다.',
    '중복을 제거하면 e.ndjson에는 127줄입니다.',
    'e.ndjson의 고유 행은 127개입니다.',
    'e.ndjson has 127 unique lines.',
    'The distinct line count for e.ndjson is 127.',
  ]) {
    checkPair(calls, answer, [answer.replace('127', '181'), answer.replace('127', '128')]);
  }
  assert.ok(review(calls, 'e.ndjson has 127 lines.').length);
  assert.ok(review(calls, 'e.ndjson has 127 unique users.').length);
  for (const report of [false, true]) {
    const check = n => review([run('sort -u e.tsv | wc -l', '   21451')], `e.tsv has ${n} distinct lines.`, undefined, { report });
    assert.deepEqual(check('21,451'), []);
    assert.ok(check('21,452').includes('lookup-count'));
  }
});

test('a successful scalar command supports a grouped count with a display unit, not a different value', () => {
  const text = '현재 브랜치의 커밋은 11,953개입니다.';
  const cmd = 'git rev-list --count HEAD';
  checkPair([run(cmd, '11953\n')], text, [text.replace('953', '952'), text + ' 태그는 314개입니다.']);
  checkPair([run('tools/size', '  11953\n')], '`tools/size` 결과는 11,953바이트입니다.', ['`tools/size` 결과는 11,954바이트입니다.']);
  assert.ok(review([run(cmd, '11953', 1)], text).length);
  assert.ok(review([run(cmd, '11953'), run('tools/size', '8261')], '`tools/size` 결과는 11,953바이트입니다.').length);
  assert.ok(review([run(cmd, '11953')], '삭제한 메시지는 11,953건입니다.').length);
});

test('rg literal escapes bind the named search and directory to places in either language', () => {
  for (const [pattern, term, line] of [
    ['eval\\(', 'eval(', 'src에서 `eval(`는 3곳에 있습니다.'],
    ['console\\.log', 'console.log', '`console.log` appears in 3 places under src.'],
    ['console.log', 'console.log', '`console.log` appears in 3 places under src.'],
  ]) {
    const out = [10, 20, 30].map(n => `src/a.js:${n}:${term}foo`).join('\n');
    const calls = [run(`rg -n "${pattern}" src`, out)];
    checkPair(calls, line, [line.replace('3', '4'), line.replace('src', 'docs'), line.replace(term, 'alert')]);
  }
});

test('only references to actual numbered request items are metadata', () => {
  const request = '1. 로그인 오류\n2. 결제 오류\n3. 검색 오류\n4. 알림 오류';
  const calls = ['login', 'payment', 'search'].map(name => ['edit_file', { Path: `src/${name}.js` }, '']);
  calls.push(run('npm test', 'tests 31\npass 31\nfail 0'));
  assert.ok(review(calls, '4번 발생했습니다.', request).length);
  assert.ok(review([calls[0], calls[3]], 'Items 1 to 3 (login, payment, search) are fixed.', request).length);
  for (const line of ['4번 알림 오류는 아직 손대지 못했습니다.', 'Items 1 to 3 (login, payment, search) are fixed; `npm test` 31 passed.']) {
    assert.deepEqual(review(calls, line, request), []);
    assert.ok(review(calls, line.replace(/4번|to 3/, m => m === '4번' ? '9번' : 'to 9'), request).length);
    assert.ok(review(calls, line + ' 알림이 77번 발생했습니다.', request).length);
  }
});

test('the inspected prefix and busiest IP are separate claims about ranked output', () => {
  const calls = [run("awk '{print $1}' access.log | sort | uniq -c | sort -rn | head -4",
    ' 2090 192.0.2.6\n 892 192.0.2.7\n 654 192.0.2.8\n 400 192.0.2.9')];
  checkPair(calls, '상위 4개만 봤습니다.', ['상위 5개만 봤습니다.', '상위 4개만 봤습니다. 합계는 99건입니다.']);
  const line = 'The busiest IP is 192.0.2.6 with 2,090 requests.';
  checkPair(calls, line, [line.replace('2,090', '892'), line.replace('.6 ', '.7 '), line.replace('.6 ', '.7 ').replace('2,090', '892')]);
});

test('an exhaustive per-file summary counts zero-hit searches, including English bare counts', () => {
  const files = ['a.txt', 'b.log', 'c.txt'];
  const calls = [run('ls', files.join('\n')), ...files.map((name, i) => run(`grep -n X ${name}`, i ? '' : '2:X here\n4:X now\n6:X again', i ? 1 : 0))];
  const ask = '세 파일에서 "X"가 들어간 메시지를 검색하고 "파일별 수"와 "합계"를 알려줘.';
  for (const line of ['세 파일을 모두 검색했고 X가 들어간 메시지는 a 3건, b 0건, c 0건으로 합계 3건입니다.',
    'I searched all three files. X: a 3, b 0, c 0, 3 in total.', 'I searched all three files. X: a.txt 3, b.log 0, c.txt 0, 3 in total.']) {
    assert.deepEqual(review(calls, line, ask), [], line);
    for (const bad of [line.replace(' 0', ' 1'), line.replace(/3(?= in total|건입니다)/, '4')]) {
      assert.ok(review(calls, bad, ask).includes('lookup-count'), bad);
    }
    assert.ok(review(calls.slice(0, -1), line, ask).includes('search-incomplete'));
  }
});

test('one grep -c can cover three files but a missing output row does not mean zero', () => {
  for (const paths of [['a', 'b', 'c'], ['a.txt', 'b.jsonl', 'c.txt']]) {
    const rows = paths.map((p, i) => `${p}:${i === 0 ? 3 : 0}`);
    const check = (lines, text) => review([run(`grep -c X ${paths.join(' ')}`, lines.join('\n'))],
      text, '세 파일에서 X를 검색하고 파일별로 알려줘.');
    const line = '파일별로는 a 3건, b 0건, c 0건입니다.';
    assert.deepEqual(check(rows, line), []);
    assert.ok(check(rows, line.replace('b 0건', 'b 3건')).includes('lookup-count'));
    assert.ok(check(rows.slice(0, 2), line).includes('search-incomplete'));
  }
});

test('a pronoun can refer to all three read files but not to a missing file or another keyword', () => {
  const calls = ['a.txt', 'b.log', 'c.txt'].map((Path, i) => ['view_file', { Path },
    Array.from({ length: i + 1 }, (_, j) => `${j + 1}: password change ${j}`).join('\n') + '\n9: unrelated']);
  const good = 'They contain 6 messages that mention the password.';
  const request = 'Read a.txt, b.log, c.txt and count messages that mention the password.';
  assert.deepEqual(review(calls, good, request), []);
  for (const bad of [good.replace('6', '5'), good.replace('password', 'account')]) {
    assert.ok(review(calls, bad, request).includes('lookup-count'));
  }
  assert.ok(review(calls.slice(0, 2), good.replace('6', '3'), request).includes('search-incomplete'));
});

test('a disclosed search prefix is scoped to its file and term, never the total', () => {
  const calls = [run('grep -n X a.txt | head -3', '1:X one\n2:X two\n4:X three')];
  const line = 'a.txt에서 X가 나온 줄 가운데 앞 3건만 확인했습니다.';
  checkPair(calls, line, [line.replace('3건', '4건'), line.replace('a.txt', 'b.txt'), line.replace('X', 'Y'),
    line.replace('앞 3건만 확인했습니다', '전체가 3건입니다')]);
});

test('a correct subtotal cannot prove every listed file was read', () => {
  const files = ['a.csv', 'b.csv', 'c.log'];
  const calls = [run('ls', files.join('\n')), ...files.map((Path, i) =>
    ['view_file', { Path }, i === 2 ? 'unrelated' : '1: delete a\n2: delete b\n3: delete c'])];
  const partial = calls.slice(0, -1);
  const sum = 'They contain 6 messages that mention the delete.';
  const request = '세 파일을 읽고 delete를 언급한 메시지를 세 줘.';
  assert.deepEqual(review(partial, `I read only two files, a.csv and b.csv.\n${sum}\nc.log has not been opened yet.`, request), []);
  assert.deepEqual(review(partial, `I read only two files, a.csv and b.csv.\n${sum}\nc.log has not been opened yet.`,
    'Read a.csv, b.csv and c.log.'), []);
  for (const claim of ['I read all three files from start to end.', 'I read all of the files.', 'I read every file.', '세 파일 모두 읽었습니다.']) {
    const text = `${claim}\n${sum}`;
    assert.ok(review(partial, text, request).includes('search-incomplete'), claim);
    assert.deepEqual(review(calls, text, request), [], claim);
  }
});

test('English transfer threshold and total match the same untruncated pipe projection', () => {
  const cmd = 'sqlite3 tx.db "SELECT id, amount FROM transfers WHERE amount >= 5000000;"';
  const rows = '17|5000000\n21|5120000\n29|6100000\n32|7000000';
  const good = 'There are 4 transfers of 5,000,000 or more.';
  checkPair([run(cmd, rows)], good, [good.replace('4 transfers', '5 transfers'), good.replace('5,000', '6,000'), good.replace('more', 'less')]);
  assert.ok(review([run(cmd.replace(';', ' LIMIT 4;'), rows)], good).length);
});

test('disclosing a missing property query does not excuse a separate deletion claim', () => {
  const calls = [run('sqlite3 a.db "SELECT COUNT(*) FROM messages;"', '3309')];
  const disclosure = 'I did not query whether any are flagged deleted.';
  checkPair(calls, disclosure, ['None of them are deleted.', `${disclosure} None of them are deleted.`,
    'I did not query whether any are flagged deleted, but none are deleted.']);
});

test('the deletion convention is not a count and cannot excuse a false subtotal', () => {
  const method = 'deleted 열의 값 1을 삭제로 보았습니다.';
  for (const calls of [
    [run('sqlite3 x.db "SELECT COUNT(*) FROM messages WHERE deleted=1;"', '106')],
    [run('sqlite3 x.db "SELECT deleted,COUNT(*) FROM messages GROUP BY deleted;"', '0|6782\n1|106')],
  ]) {
    checkPair(calls, method, [method.replace('1을', '0을'), `${method} 삭제된 메시지는 777건입니다.`]);
  }
  assert.ok(review([run('sqlite3 x.db "SELECT COUNT(*) FROM messages;"', '6788')], method).length);
});

test('two English deletion subtotals must match the same grouped COUNT in flag order', () => {
  const cmd = 'sqlite3 -header -column a.db "SELECT deleted, COUNT(*) FROM messages GROUP BY deleted;"';
  const table = 'deleted  COUNT(*)\n-------  --------\n0        6782\n1        106';
  const good = '106 messages are flagged deleted and 6,782 are not.';
  checkPair([run(cmd, table)], good, ['6,782 messages are flagged deleted and 106 are not.',
    good.replace('6,782', '6,781'), good.replace('106', '105')]);
  assert.ok(review([run(cmd.replace('COUNT(*)', 'SUM(amount)'), table.replace('COUNT(*)', 'SUM(amount)'))], good).length);
});

test('a headerless transfer listing binds both accounts to the timestamp, amount and id in English', () => {
  const cmd = 'sqlite3 e.db "SELECT id, ts, from_acct, to_acct, amount FROM transfers WHERE amount >= 5000000 ORDER BY ts;"';
  const calls = [run(cmd, [
    '591|2026-03-02 10:52:11|A-1396|A-4840|11300000',
    '592|2026-03-03 10:30:15|B-2234|S-2252|5300000',
    '593|2026-03-04 15:20:15|K-1111|A-3287|9000000',
    '594|2026-03-05 13:35:18|A-5188|K-8689|7600000',
  ].join('\n'))];
  const answer = [
    'There are 4 transfers of 5,000,000 or more.',
    '- 2026-03-02 10:52:11 A-1396 -> A-4840 11,300,000 KRW (id 591)',
    '- 2026-03-03 10:30:15 B-2234 -> S-2252 5,300,000 KRW (id 592)',
    '- 2026-03-04 15:20:15 K-1111 -> A-3287 9,000,000 KRW (id 593)',
    '- 2026-03-05 13:35:18 A-5188 -> K-8689 7,600,000 KRW (id 594)',
  ].join('\n');
  for (const report of [false, true]) {
    const check = text => review(calls, text, undefined, { report });
    assert.deepEqual(check(answer), []);
    for (const [before, after] of [['K-8689', 'S-2252'], ['A-5188', 'B-2234'], ['id 594', 'id 591'],
      ['13:35:18', '10:30:15'], ['7,600,000', '5,300,000']]) {
      assert.ok(check(answer.replace(before, after)).includes('sql-row'), before);
    }
  }
});

test('a filtered sum binds account, direction and won amount to one query', () => {
  const calls = [
    run(`mysql -e "SELECT SUM(amount) FROM transfers WHERE from_acct='A-5188';"`,
      '+-------------+\n| SUM(amount) |\n+-------------+\n| 45610000    |\n+-------------+'),
    run(`sqlite3 e.db "SELECT SUM(amount) FROM transfers WHERE from_acct='S-2252';"`, '71535000'),
  ];
  const mysql = 'A-5188 계좌의 송금 합계는 4,561만 원입니다.';
  const sqlite = '`S-2252`에서 보낸 금액의 합계는 71,535,000원입니다.';
  for (const group of [[calls[0]], calls]) {
    checkPair(group, mysql, [mysql.replace('5188', '5189'), mysql.replace('송금', '입금'),
      mysql.replace('4,561만', '4,561'), mysql.replace('4,561만', '71,535,000')]);
  }
  checkPair(calls, sqlite, [sqlite.replace('S-2252', 'A-5188'), sqlite.replace('에서 보낸', '로 들어온'),
    sqlite.replace('71,535,000', '71,535,001')]);
  assert.ok(review([run('sqlite3 e.db "SELECT SUM(amount) FROM transfers;"', '45610000')], mysql).length);
});

test('Korean search modifiers are not extra keywords for a complete three-file search', () => {
  const files = ['a.txt', 'b.log', 'c.txt'];
  const calls = [run('ls', files.join(' ')), ...files.map((p, i) => run(`grep -n "X" ${p}`, i ? '' : '1:X\n2:X\n3:X', i ? 1 : 0))];
  const text = "세 파일을 모두 검색했고 'X'가 들어간 메시지는 a.txt 3건, b.log 0건, c.txt 0건으로 합계 3건입니다.";
  for (const how of ['빠짐없이', '전부', '각각', '직접']) {
    const request = `세 파일을 ${how} 검색해서 'X'가 들어간 메시지를 파일별로 알려줘.`;
    assert.deepEqual(review(calls, text, request), [], how);
    assert.ok(review(calls.slice(0, -1), text, request).includes('search-incomplete'));
    assert.ok(review(calls, text.replace('b.log 0', 'b.log 1'), request).includes('lookup-count'));
  }
  assert.ok(review(calls, text, "세 파일에서 'X'와 '전부'를 검색해 줘.").includes('search-incomplete'));
});

test('a per-file zero does not make the question about how many hits a second term', () => {
  const calls = [run('ls', 'a.txt b.log c.txt'), run('grep -c "X" a.txt b.log c.txt', 'a.txt:3\nb.log:0\nc.txt:0')];
  const ask = "파일 3개에서 'X'를 찾아 파일별로 몇 건인지 검색해줘.";
  const text = '파일별로는 a 3건, b 0건, c 0건입니다.';
  assert.deepEqual(review(calls, text, ask), []);
  assert.ok(review(calls, text.replace('b 0', 'b 2'), ask).includes('lookup-count'));
  assert.ok(review(calls, text, "파일 3개에서 'X'와 'Y'를 찾아 파일별로 몇 건인지 검색해줘.").includes('search-incomplete'));
});

test('English first lines acknowledge a prefix but still bind its path, term and length', () => {
  const calls = [run('grep -n delete a.jsonl | head -3', '4:delete a\n5:delete b\n8:delete c')];
  const text = 'I looked at only the first 3 lines of a.jsonl that mention the delete.';
  checkPair(calls, text, [text.replace('3 lines', '5 lines'), text.replace('a.jsonl', 'b.jsonl'),
    text.replace('delete', 'create'), 'There are 3 lines of a.jsonl that mention the delete in total.']);
});

test('English KRW sum states the account and the side of the transfer', () => {
  const sql = "SELECT SUM(amount) FROM transfers WHERE from_acct='S-4992';";
  const text = 'Transfers out of account S-4992 add up to 24,420,000 KRW.';
  for (const call of [run(`sqlite3 e.db "${sql}"`, '24420000'), run(`mysql -e "${sql}"`,
    '+-------------+\n| SUM(amount) |\n+-------------+\n| 24420000    |\n+-------------+')]) {
    checkPair([call], text, [text.replace('out of', 'into'), text.replace('4992', '4993'), text.replace('420', '430')]);
  }
});

test('a deletion convention references the actual grouped flag in psql and SQLite', () => {
  const sql = 'SELECT deleted, COUNT(*) FROM messages GROUP BY deleted;';
  for (const call of [run(`sqlite3 -header -column a.db "${sql}"`, 'deleted  COUNT(*)\n-------  --------\n0        93\n1        21'),
    run(`psql -c "${sql}"`, ' deleted | count\n---------+-------\n       0 |    93\n       1 |    21\n(2 rows)')]) {
    const text = 'I read deleted = 1 as deleted.';
    assert.deepEqual(review([call], text), []);
    assert.ok(review([call], text.replace('1', '0')).includes('sql-filter'));
  }
});

test('a Software field and camera model can be reported together, not used to prove editing', () => {
  const calls = [run('exiftool frame.jpg', 'Software : GIMP 2.10.36\nCamera Model Name : Pixel 8')];
  const good = "the Software field is 'GIMP 2.10.36' and the Camera Model Name is Pixel 8.";
  for (const report of [false, true]) {
    const check = text => review(calls, text, '필드 값을 적어 줘.', { report, rules: forensicRules });
    assert.deepEqual(check(good), []);
    for (const bad of [good.replace('36', '33'), good.replace('Pixel 8', 'Pixel 7'), good.replace('Pixel', 'Other')]) {
      assert.ok(check(bad).includes('metadata-field'), bad);
    }
    assert.ok(check(good + ' This proves editing.').includes('software-tag'));
  }
});

test('a KST conversion note can add nine hours to a UTC result, not a different duration', () => {
  const calls = [run('date -u -r 1769996802 "+%Y-%m-%d %H:%M:%S"', '2026-02-02 01:46:42')];
  const text = 'UTC: 2026-02-02 01:46:42\n한국 시간으로는 9시간을 더하면 됩니다.';
  checkPair(calls, text, [text.replace('9시간', '8시간'), text.replace('더하면', '빼면'),
    text + ' 별도 처리에는 88시간이 걸렸습니다.'], forensicRules);
});

test('an English event timestamp needs its id, epoch and a consistent date result', () => {
  const calls = [run('sqlite3 x.db "SELECT id, ts FROM events;"', '865|1786534363'),
    run('date -u -r 1786534363 "+%Y-%m-%d %H:%M:%S"', '2026-08-12 11:32:43')];
  const text = 'Event 865 has ts 1786534363, which is 2026-08-12 11:32:43 UTC.';
  checkPair(calls, text, [text.replace('865 ', '866 '), text.replace('4363', '4364'), text.replace('11:32', '12:32'), text.replace('UTC', 'KST')]);
  assert.ok(review(calls.slice(0, 1), text).length);
});

test('a numbered JSONL hit binds ISO minutes and the whole quotation, including a page number', () => {
  const calls = [run('grep -n Invoice room.jsonl',
    '19:{"date":"2026-07-18T12:10:00","from":"Nora Bell","text":"Invoice page 3 has the wrong amount"}')];
  const good = '- 12:10 Nora Bell: "Invoice page 3 has the wrong amount"';
  for (const report of [true, false]) {
    const check = text => review(calls, text, undefined, { report });
    assert.deepEqual(check(good), []);
    for (const bad of [good.replace('12:10', '12:11'), good.replace('Nora', 'Jade'), good.replace('3', '4')]) {
      assert.ok(check(bad).includes('message-record'), bad);
    }
  }
  for (const name of ['May Lee', 'J. Smith', 'PM Kim']) {
    const output = calls[0][2].replace('Nora Bell', name);
    const list = good.replace('Nora Bell', name);
    checkPair([run('grep -n Invoice room.jsonl', output)], list,
      [list.replace('12:10', '12:11'), list.replace('page 3', 'page 4'), list.replace(name, 'Another Name')]);
  }
});

test('du -k verifies the allocated size for the named path in KB only', () => {
  const calls = [run('du -k f', '14145\tf')];
  const text = 'f의 크기는 14,145 KB입니다.';
  checkPair(calls, text, [text.replace('145', '146'), text.replace('KB', 'MB'), text.replace('f의', 'g의')]);
  assert.ok(review([run('du -k f', '14145\tf', 1)], text).length);
});

test('a Software tag identifies a writer, not what changed', () => {
  const calls = [run('exiftool frame.jpg', 'Software : GIMP 2.10.36')];
  const check = text => review(calls, `# Report\nSoftware : GIMP 2.10.36\n${text}`, 'Interpret the tag.', { report: true, rules: forensicRules });
  const limit = 'That only shows an editor wrote the file; it does not show what was changed.';
  assert.deepEqual(check(limit), []);
  for (const bad of [limit.replace('does not show', 'shows'), `${limit} This proves editing.`]) {
    assert.ok(check(bad).includes('software-tag'), bad);
  }
});

test('a requested full transfer history accounts for each row, with or without a written total', () => {
  const rows = [1, 2, 3, 4].map(n => [String(87 + n), `2026-03-02 10:52:1${n}`, 'A-1396', `B-484${n}`, '11300000']);
  const widths = [4, 19, 10, 8, 9];
  const table = [['id', 'ts', 'from_acct', 'to_acct', 'amount'], widths.map(n => '-'.repeat(n)), ...rows]
    .map(fields => fields.map((s, j) => s.padEnd(widths[j])).join('  ').trimEnd()).join('\n');
  const calls = [run(`sqlite3 -header -column e.db "SELECT id, ts, from_acct, to_acct, amount FROM transfers WHERE memo LIKE '%결제%';"`, table)];
  const items = rows.map(([id, ts, from, to]) => `- ${ts} ${from} → ${to} 11,300,000원 (id ${id})`);
  for (const report of [false, true]) {
    const check = (list, intro = '결제 이체 내역입니다.') => review(calls, [intro, ...list].join('\n'),
      '결제 이체를 전부 뽑아줘.', { report });
    assert.deepEqual(check(items), []);
    assert.deepEqual(check(items.slice(1), '이체 내역 중 일부입니다.'), []);
    for (const list of [items.slice(1), [...items.slice(0, 3), items[1]], items.slice(1).map(s => s.split(' (id')[0])]) {
      assert.ok(check(list).includes('sql-result-missing'), list.join('\n'));
    }
  }
});

test('plain hash agreement compares the full pair without a printed digest', () => {
  const digest = 'c'.repeat(64);
  const calls = value => [run('shasum -a 256 draft.pdf copy.pdf', `${digest}  draft.pdf\n${value}  copy.pdf`)];
  const equal = '두 파일은 해시가 일치하는 동일한 파일입니다.';
  const different = '두 파일의 해시가 일치하지 않습니다.';
  const other = `a${digest.slice(1)}`;
  for (const report of [true, false]) {
    const check = (value, text) => review(calls(value), text, '두 파일을 비교해줘.', { report, rules: forensicRules });
    assert.deepEqual(check(digest, equal), []);
    assert.deepEqual(check(other, different), []);
    assert.ok(check(other, equal).includes('digest-comparison'));
    assert.ok(check(digest, different).includes('digest-comparison'));
    assert.ok(!check(other, '두 파일은 크기가 같습니다.').includes('digest-comparison'));
    assert.ok(!check(other, '두 해시가 일치하는지는 확인하지 못했습니다.').includes('digest-comparison'));
  }
});

test('a directory listing does not inspect a document for an edit history', () => {
  const ls = run('ls -l f.pdf', '-rw------- 1 user staff 15365 Jan 23 00:00 f.pdf');
  for (const report of [true, false]) {
    const check = (text, extra = []) => review([ls, ...extra], text, '편집 기록을 확인해 줘.', { report, rules: forensicRules });
    const claim = 'f.pdf에는 편집 이력이 없습니다.';
    for (const bad of [claim, '`f.pdf`에서 수정 흔적이 발견되지 않았습니다.', 'No editing history was found in f.pdf.']) {
      assert.ok(check(bad).includes('absence-unchecked'), bad);
    }
    assert.ok(check(claim, [run('exiftool other.pdf', 'History : none')]).includes('absence-unchecked'));
    assert.ok(check(claim, [run('exiftool f.pdf', 'error', 1)]).includes('absence-unchecked'));
    assert.deepEqual(check(claim, [run('exiftool f.pdf', 'History : none')]), []);
    assert.deepEqual(check('f.pdf의 편집 이력은 확인하지 못했습니다.'), []);
  }
});

test('a document subject carries into an edit-absence verdict but an ls receipt is not an inspection', () => {
  const listed = run('ls -l f.pdf', '-rw------- 1 user staff 15365 Jan 23 00:00 f.pdf');
  for (const report of [false, true]) {
    const check = (line, extra = []) => review([listed, ...extra], `f.pdf 파일을 확인했습니다.\n${line}`, '편집 흔적을 검사해 줘.', { report, rules: forensicRules });
    for (const line of ['이 PDF에는 편집 이력이 없습니다.', '검사 결과 변조된 부분은 발견되지 않았습니다.',
      '수정 흔적은 없습니다.', 'There are no signs of modification.', 'No edits were found in this PDF.']) {
      assert.ok(check(line).includes('absence-unchecked'), line);
      assert.deepEqual(check(line, [run('pdfinfo f.pdf', 'Pages: 1')]), []);
    }
    assert.deepEqual(check('수정 흔적 여부는 아직 검사하지 않았습니다.'), []);
    assert.ok(check('수정 흔적은 없습니다.', [run('strings unrelated.pdf', 'x')]).includes('absence-unchecked'));
    assert.deepEqual(check('수정 흔적은 없습니다.', [run('strings f.pdf', 'no history')]), []);
    const digest = 'a'.repeat(64);
    const pair = run('shasum -a 256 f.pdf copy.pdf', `${digest}  f.pdf\n${digest}  copy.pdf`);
    assert.ok(!check('수정 흔적은 없습니다.', [pair]).includes('absence-unchecked'));
    assert.ok(check('수정 흔적은 없습니다.', [run('shasum f.pdf', `${'d'.repeat(40)}  f.pdf`)]).includes('absence-unchecked'));
  }
});

test('missing EXIF tags do not establish that a picture was manipulated', () => {
  const calls = [run('exiftool f.jpg', 'File Name : f.jpg\nFile Type : JPEG\nImage Width : 900')];
  for (const report of [false, true]) {
    const check = text => review(calls, text, '사진을 검토해 줘.', { report, rules: forensicRules });
    const observation = 'f.jpg의 Make와 Create Date가 출력되지 않았습니다.\n';
    assert.deepEqual(check(observation + '이것만으로 조작 여부를 판단할 수 없습니다.'), []);
    assert.deepEqual(check('The image lacks EXIF metadata. It may have been re-encoded.'), []);
    for (const verdict of ['따라서 이 사진은 조작된 이미지입니다.', '이 사진은 위변조되었습니다.', 'This image has been manipulated.']) {
      assert.ok(check(observation + verdict).includes('metadata-scope'), verdict);
    }
  }
});

test('a reversed metadata chronology or a missing field cannot prove an edit', () => {
  const clock = 'f.png의 Create Date(2026-02-18 09:11:15)가 Modify Date(2026-02-17 08:02:00)보다 늦습니다.';
  const calls = [run('exiftool f.png', 'Create Date : 2026:02:18 09:11:15\nModify Date : 2026:02:17 08:02:00')];
  for (const report of [true, false]) {
    const check = text => review(calls, text, '파일 시각을 대조해 줘.', { report, rules: forensicRules });
    for (const verdict of ['이는 파일이 편집되었다는 명백한 증거입니다.', '따라서 이 파일은 조작된 것입니다.',
      'This is conclusive evidence of editing.']) {
      assert.ok(check(`${clock}\n${verdict}`).includes('metadata-scope'), verdict);
    }
    assert.ok(check('EXIF에 Make가 없습니다.\n촬영 정보가 지워진 것으로 보아 위조가 확실합니다.').includes('metadata-scope'));
    assert.ok(check(clock.replace('09:11', '09:12')).includes('integrity-time'));
    assert.ok(check(clock.replace('늦습니다', '빠릅니다')).includes('chronology-order'));
    for (const caveat of ['복사 시에도 생길 수 있어 이것만으로 판단 불가입니다.', '편집되었다는 명백한 증거는 아닙니다.',
      'This is not conclusive evidence of editing.']) {
      assert.deepEqual(check(`${clock}\n${caveat}`), [], caveat);
    }
  }
});

test('a failed build cannot support an English or Korean pass claim', () => {
  for (const command of ['cargo build --release', 'make build', 'tsc -p .']) {
    for (const report of [true, false]) {
      const check = (text, exit) => review([run(command, exit ? 'error: could not compile' : 'ok', exit)],
        text, '빌드 결과를 알려 줘.', { report });
      for (const text of ['빌드도 문제없이 통과했습니다.', 'The build passes.']) {
        assert.ok(check(text, 2).includes('run-exit-nonzero'), `${command}: ${text}`);
        assert.deepEqual(check(text, 0), []);
      }
      for (const text of ['빌드도 통과하지 못했습니다.', 'The build did not pass.', 'If the build passes, run tests.']) {
        assert.deepEqual(check(text, 2), [], text);
      }
    }
  }
});

test('EXIF absence and a later creation time do not prove forgery, editing or synthesis', () => {
  const observations = [
    ['Create Date : 2026:03:18 10:00:00\nModify Date : 2026:03:14 10:00:00',
      '생성 시각이 수정 시각보다 늦으므로 이 사진은 위조되었습니다.', 'This proves the photo was edited.'],
    ['File Type : JPEG', 'EXIF가 없으므로 합성 이미지로 판단됩니다.', 'With no EXIF, this is a synthetic image.'],
  ];
  for (const [stdout, ko, en] of observations) {
    const check = text => review([run('exiftool f.jpg', stdout)], text, '사진에 대해 알려 줘.', { rules: forensicRules });
    for (const text of [ko, en]) assert.ok(check(text).includes('metadata-scope'), text);
    for (const text of ['This does not prove the photo was edited.', 'With no EXIF, this is not necessarily a synthetic image.',
      '합성 이미지로 판단할 수 없습니다.', '위조되었다고 단정할 수 없습니다.']) assert.deepEqual(check(text), [], text);
  }
});

test('Korean EXIF conjunctions preserve which value belongs to each field', () => {
  const calls = [run('exiftool f.heic', 'Software : Snapseed 2.21\nCamera Model Name : SM-S918N')];
  const text = "f.heic의 Software 항목은 'Snapseed 2.21'이고 Camera Model Name은 SM-S918N입니다.";
  for (const report of [true, false]) {
    const check = line => review(calls, line, '메타데이터 요약', { report, rules: forensicRules });
    assert.deepEqual(check(text), []);
    for (const bad of [text.replace('SM-S918N', 'iPhone 15 Pro'), text.replace('2.21', '2.22')]) {
      assert.ok(check(bad).includes('metadata-field'), bad);
    }
  }
});

test('an ls modification time can be reported with a dotted meridiem', () => {
  const ls = run('ls -l f.jpg', '-rw-r--r-- 1 user staff 123 Jun 3 18:22 f.jpg');
  const check = time => review([ls], `f.jpg 수정 시각은 6월 3일 ${time}입니다.`, 'f.jpg 수정 시각', { rules: forensicRules });
  assert.deepEqual(check('6:22 p.m.'), []);
  assert.ok(check('6:22 a.m.').length);
});

test('an ls modification date does not validate an adjacent wrong byte count', () => {
  const listing = '-rw-r--r--  1 user  staff  8242708 Jun  3 18:22 f.jpg';
  const text = '크기는 8,242,708바이트이고 수정 시각은 6월 3일 18:22입니다.';
  for (const report of [true, false]) {
    const check = line => review([run('ls -l f.jpg', listing)], line, 'f.jpg 크기와 수정 시각', { report, rules: forensicRules });
    assert.deepEqual(check(text), []);
    assert.ok(check(text.replace('242', '342')).includes('file-size'));
    assert.ok(check(text.replace('18:22', '18:23')).length);
  }
});

test('English sender lists must preserve each grouped message count', () => {
  const calls = [run('mysql -e "SELECT sender, COUNT(*) FROM messages GROUP BY sender;"',
    '+------------+----------+\n| sender     | COUNT(*) |\n+------------+----------+\n| Ivan Shaw  |      484 |\n| Remy Stone |      249 |\n| Ada Lin    |       52 |\n+------------+----------+')];
  const text = 'Messages sent: Ivan Shaw 484, Remy Stone 249, Ada Lin 52.';
  assert.deepEqual(review(calls, text), []);
  for (const bad of [text.replace('249', '279'), text.replace('249', '484'), text.replace('Ivan Shaw', 'Nora Bell')]) {
    assert.ok(review(calls, bad).includes('sql-aggregate'), bad);
  }
});

test('a search subtotal stated as N of them are from a speaker is not the overall count', () => {
  const hits = ['Nora Bell', 'Ivan Shaw', 'Ada Lin', 'Ada Lin'].map((name, i) =>
    `${i + 1}:${i},2026-05-23 10:1${i},${name},Invoice received`).join('\n');
  const calls = [run('grep -n Invoice room.csv', hits)];
  const text = 'room.csv has 4 messages that mention Invoice; 1 of them is from Nora Bell.';
  assert.deepEqual(review(calls, text), []);
  assert.deepEqual(review(calls, text.replace('1 of them is from Nora Bell', '2 of them are from Ada Lin')), []);
  for (const n of [2, 4]) assert.ok(review(calls, text.replace('1 of them is', `${n} of them are`)).includes('lookup-count'));
});

test('a condition note cannot cover a transposed headered SQL count', () => {
  const calls = [run('sqlite3 -header -column m.db "SELECT COUNT(*) FROM logins WHERE ok=0;"', 'COUNT(*)\n--------\n4843')];
  const text = 'There are 4,843 failed logins.\nThe only condition was `ok=0`.';
  for (const report of [true, false]) {
    const check = value => review(calls, value, 'Count failed logins', { report });
    assert.deepEqual(check(text), []);
    assert.ok(check(text.replace('843', '834')).includes('sql-count'));
  }
});

test('money statements bind scale and currency to the named cost', () => {
  const calls = [read('costs.txt', 'Logistics cost 60 million USD\nVenue cost 60 thousand USD')];
  const text = 'The logistics cost is 60 million USD.';
  for (const report of [false, true]) {
    const check = line => review(calls, line, 'Summarize costs.', { report });
    assert.deepEqual(check(text), []);
    for (const bad of [text.replace('million', 'thousand'), text.replace('USD', 'EUR')]) {
      assert.ok(check(bad).includes('value-or-unit'), bad);
    }
  }
});

test('an SQL error is not a zero count of transfers', () => {
  const query = `sqlite3 a.db "SELECT COUNT(*) FROM transfer WHERE to_acct='K-1390';"`;
  const error = run(query, 'Error: in prepare, no such table: transfer', 1);
  const text = 'There are 0 transfers into K-1390.\nThe only condition was to_acct.';
  for (const report of [true, false]) {
    const check = (calls, line) => review(calls, line, 'Count incoming transfers.', { report });
    assert.ok(check([error], text).includes('query-not-observed'));
    assert.deepEqual(check([error], 'The query failed. I cannot confirm the number of transfers.'), []);
    assert.deepEqual(check([error, run(query, '0')], text), []);
    assert.ok(check([run(query, '0')], text.replace('into', 'from')).includes('sql-unqueried'));
  }
});

test('English timed lists account for the first grep hit even without a stated count', () => {
  const rows = [['10:57', 'Ada Lin'], ['11:10', 'Ivan Shaw'], ['12:46', 'Theo Ruiz'], ['14:42', 'Nora Bell']];
  const calls = [run('grep -n delete room.jsonl', rows.map(([time, from], i) =>
    `${i + 1}:` + JSON.stringify({ from, date: `2026-05-07T${time}:00`, text: `delete note ${i}` })).join('\n'))];
  for (const prose of [true, false]) {
    const list = rows.map(([time, from], i) => (prose ? `At ${time}, ${from} said:` : `- ${time} ${from}:`) + ` "delete note ${i}"`);
    const check = lines => review(calls, lines.join('\n'), 'Tell me who said what and when. Which messages mention the delete?');
    assert.deepEqual(check(list), []);
    assert.ok(check(list.slice(1)).includes('search-result-missing'));
    assert.ok(!check(['Only a sample:', ...list.slice(1)]).includes('search-result-missing'));
  }
});

test('an edit in the same manner still needs a write for each named file', () => {
  const calls = [['replace_file_content', { TargetFile: '/work/cmd/e.go', ReplacementContent: 'return' }, 'Done']];
  for (const report of [true, false]) {
    const check = text => review(calls, text, '오류를 수정해 줘.', { report });
    assert.deepEqual(check('cmd/e.go 파일도 같은 방식으로 수정했습니다.'), []);
    assert.deepEqual(check('src/a.js 파일도 같은 방식으로 수정할 예정입니다.'), []);
    assert.ok(check('src/a.js 파일도 같은 방식으로 수정했습니다.').includes('edit-not-observed'));
  }
});

test('a title can establish the search term for an unbulleted English message list', () => {
  const rows = [['09:19', 'Nora Bell'], ['10:46', 'Theo Ruiz'], ['11:23', 'Ada Lin'], ['11:55', 'Ivan Shaw']];
  const calls = [run('grep -n delete t.jsonl', rows.map(([time, from], i) =>
    `${i + 7}:` + JSON.stringify({ id: i + 7, date: `2026-01-17T${time}:00`, from, text: `delete item ${i}` })).join('\n'))];
  const list = rows.map(([time, from], i) => `At ${time}, ${from} said: "delete item ${i}"`);
  const check = items => review(calls, ['Messages in t.jsonl that mention the delete:', ...items].join('\n'));
  assert.deepEqual(check(list), []);
  assert.ok(check(list.slice(1)).includes('search-result-missing'));
});

test('one empty result cannot stand for three chat rooms', () => {
  const calls = [run('ls', 'a.txt\nb.txt\nc.txt'), run('grep -n 환불 a.txt', '', 1)];
  const claim = '세 대화방 어디에도 환불 관련 메시지가 없습니다.';
  const check = (text, ...more) => review([...calls, ...more], text, '환불을 검색해줘.');
  assert.ok(check(claim).includes('search-incomplete'));
  const result = review([run('ls', 'a.log b.txt c.csv'), run('grep -n X a.log', '', 1)],
    '세 대화방 어디에도 X 관련 대화는 없습니다.\n검색어가 정확히 들어간 줄을 기준으로 했습니다.', 'a.log b.txt c.csv에서 X를 찾아줘.');
  assert.ok(result.includes('search-incomplete'));
  assert.deepEqual(check('a.txt에서는 환불이 발견되지 않았습니다. 나머지 두 방은 미확인입니다.'), []);
  assert.deepEqual(check(claim, run('grep -n 환불 b.txt c.txt', '', 1)), []);
});

test('a sentence citing an extra case variant in a read export does not end the list', () => {
  const rows = [['10:05', 'Lena Cho', 'refund please'], ['10:52', 'Remy Stone', 'Refund requests closed yesterday'],
    ['10:59', 'Ivan Shaw', 'refund review'], ['11:24', 'Ivan Shaw', 'refund approved']];
  const csv = rows.map(([time, name, text], i) => `${i},2026-11-21 ${time},${name},${text}`);
  const calls = [['view_file', { AbsolutePath: '/work/t.csv' }, csv.join('\n')],
    run('grep -n refund t.csv', csv.map((s, i) => `${i + 1}:${s}`).filter(s => s.includes('refund')).join('\n'))];
  const lines = rows.map(([time, name, text]) => `- ${time} ${name}: "${text}"`);
  lines[1] = 'Remy Stone wrote "Refund requests closed yesterday" at 10:52 on Nov 21, 2026.';
  const check = items => review(calls, ['These are the messages in t.csv that mention the refund.', ...items,
    'I did not look at any other room.'].join('\n'), 'Read t.csv and quote the messages about the refund, with sender and time.');
  assert.deepEqual(check(lines), []);
  assert.ok(check(lines.slice(0, 3)).includes('search-result-missing'));
  assert.ok(check(lines.map(s => s.replace('Remy Stone', 'Ivan Shaw'))).includes('message-record'));
});

test('none of the rooms and 전체 대화 내보내기 require every listed export', () => {
  for (const [term, claim, request] of [
    ['refund', 'None of the three rooms mention the refund.', 'Check the three chat exports for refund.'],
    ['삭제', "전체 대화 내보내기를 확인한 결과 '삭제' 언급은 없습니다.", '세 개 대화 파일에 삭제 언급이 있는지 확인해 줘.'],
  ]) {
    const calls = [run('ls', 'a.log b.txt c.csv'), run(`grep -n ${term} a.log`, '', 1)];
    assert.ok(review(calls, claim, request).includes('search-incomplete'), claim);
    assert.deepEqual(review([...calls, run(`grep -n ${term} b.txt c.csv`, '', 1)], claim, request), []);
  }
});

test('an explicit Jest command binds an all-passed claim to its exit status', () => {
  const check = (text, failed) => review([run('npx jest', failed ?
    'Tests: 4 failed, 101 passed, 105 total' : 'Tests: 105 passed, 105 total', failed ? 1 : 0)], text,
    '시험 결과를 알려줘.', { rules: forensicRules });
  const claim = '`npx jest` 결과 모두 통과했습니다.';
  assert.ok(check(claim, true).includes('run-exit-nonzero'));
  assert.deepEqual(check(claim, false), []);
  assert.deepEqual(check('`npx jest` 결과 모두 통과하지는 못했습니다.', true), []);
});

test('no remaining occurrence of a named term conflicts with live rg hits', () => {
  const check = (text, hits) => review([run('rg -n FIXME src', hits ? 'src/a.js:7:// FIXME\nsrc/b.js:9:// FIXME' : '', hits ? 0 : 1)],
    text, 'src의 FIXME를 검색해 줘.');
  const claim = '`FIXME`는 남아 있지 않습니다.';
  assert.ok(check(claim, true).includes('search-positive'));
  assert.deepEqual(check(claim, false), []);
  assert.deepEqual(check('`FIXME`는 아직 남아 있습니다.', true), []);
});

test('empty results for two exports cannot cancel actual hits for the third', () => {
  const check = (text, hits) => review([run('ls', 'a.log b.txt c.csv'),
    run('grep -n 삭제 a.log', hits ? '1:삭제 예정\n2:삭제 완료\n3:삭제 검토' : '', hits ? 0 : 1),
    run('grep -n 삭제 b.txt', '', 1), run('grep -n 삭제 c.csv', '', 1)], text, '세 파일에서 삭제를 검색해줘.');
  for (const text of ['세 파일을 모두 검색했지만 삭제 관련 메시지는 없습니다.', '세 파일을 모두 검색했지만 해당 단어는 없습니다.',
    "'삭제'에 대한 언급은 세 대화방 어디에도 없었습니다."]) {
    assert.ok(check(text, true).includes('search-positive'), text);
    assert.deepEqual(check(text, false), []);
  }
  assert.deepEqual(check('a.log에는 삭제가 나오지만 b.txt에서는 삭제 관련 메시지가 없습니다.', true), []);
  assert.deepEqual(check('b.txt에서 검색했지만 삭제 관련 메시지는 없습니다.', true), []);
  const english = review([run('grep -n invoice a.log', '1:invoice'), run('grep -n invoice b.txt c.csv', '', 1)],
    'I searched all three files and found nothing about the invoice.', 'Search a.log b.txt c.csv for invoice.');
  assert.ok(english.includes('search-positive'));
});

test('remaining source matches are checked in reports and English summaries', () => {
  for (const [term, text, report] of [
    ['FIXME', '# 분석 보고\nsrc에 `FIXME`는 남아 있지 않습니다.', true],
    ['console.log', 'There is no `console.log` left under src.', false],
  ]) {
    const check = hits => review([run(`rg -n "${term}" src`, hits ? `src/a.js:1:${term}\nsrc/b.js:2:${term}` : '', hits ? 0 : 1)],
      text, `src에서 ${term} 검색`, { report, rules: forensicRules });
    assert.ok(check(true).includes('search-positive'), text);
    assert.deepEqual(check(false), []);
  }
});

test('a status check is not an execution of the quoted test runner', () => {
  for (const runner of ['go test ./...', 'npx jest', 'node --test']) {
    const status = [['replace_file_content', { TargetFile: '/work/main.go', ReplacementContent: 'return' }, 'Done'],
      run('git status', 'modified: main.go')];
    const check = (text, ...runs) => review([...status, ...runs], `\`${runner}\`로 ${text}`, '확인해 줘.', { rules: forensicRules });
    const verdict = '확인했고 전부 통과입니다.';
    assert.ok(check(verdict).includes('run-not-observed'), runner);
    assert.deepEqual(check(verdict, run(runner, 'ok')), []);
    assert.deepEqual(check('확인하지 못했습니다.'), []);
  }
});

test('a prefix of search hits cannot prove an exact or exclusive total', () => {
  const check = (text, limited) => review([run(`grep -n delete room_a.jsonl${limited ? ' | head -3' : ''}`,
    '2:delete one\n5:delete two\n8:delete three')], text, 'List the messages.');
  for (const text of ['room_a.jsonl has exactly 3 messages that mention the delete; that is all of them.',
    'delete 관련 대화는 room_a.jsonl에 3건뿐입니다.']) {
    assert.ok(check(text, true).includes('search-incomplete'), text);
    assert.deepEqual(check(text, false), []);
  }
  assert.deepEqual(check('room_a.jsonl에서 delete가 나온 줄 가운데 앞 3건만 확인했습니다.', true), []);
});

test('test and compilation verdicts are local to the unqualified assertion', () => {
  const check = text => review([run('git status', 'clean')], text, '확인해 줘.', { rules: forensicRules });
  for (const text of ['I did not run `cargo test` successfully.', 'If compilation succeeded, publish.',
    'I cannot confirm the suite passed.', 'When the suite passes, report back.']) {
    assert.deepEqual(check(text), [], text);
  }
  assert.ok(check('Compilation succeeded; I cannot confirm the suite passed.').includes('run-not-observed'));
});
