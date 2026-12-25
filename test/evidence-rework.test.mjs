// A finished report worked out again from its sources (lib/evidence/rework.mjs): a right one gets no word, one
// wrong place is told on its own line. All names and figures are invented.
import assert from 'node:assert/strict';
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { sandbox } from '../fixtures/kit.mjs';
import { reworkEntries } from '../lib/evidence/rework.mjs';

const comma = (n) => n.toLocaleString('en-US');
const LOTS = Array.from({ length: 8 }, (_, i) => ({ id: `GH-${310 + i * 7}`, sold: 3 + (i % 4), who: ['해오름', '은방울', '들국화'][i % 3] })), price = (i, k) => 7130 + i * 1310 + k * 370;
const SALES = LOTS.flatMap((lot, i) => [...Array.from({ length: lot.sold }, (_, k) => `S-${1000 + i * 10 + k},${lot.id},${lot.who},${price(i, k)},${k ? '완납' : '미납'},2039-09-1${k} 1${k}:20`), ...(i % 4 === 1 ? [`S-${1009 + i * 10},${lot.id},${lot.who},9100,완납,2039-09-18 09:00`] : [])]);
const CHAT = ['--------------- 2039년 9월 11일 일요일 ---------------', ...LOTS.map((lot, i) => `[${lot.who}] [오전 ${i + 1}:05] 피해신고 ${lot.id} / 신고액 ${comma(40000 + i * 13000)}원입니다. 사진은 아직 없습니다.`)];
const REQUEST = '기간: 2039-09-10 00:00 이상 2039-09-17 00:00 미만 (KST)\n\n1. 온실별 판매 건수와 판매액\n2. 신고 메시지\n3. 습도계 고장 여부\n4. 많이 판 온실\n';
const sum = (i) => LOTS[i] && Array.from({ length: LOTS[i].sold }, (_, k) => price(i, k)).reduce((a, b) => a + b, 0), count = LOTS.reduce((a, l) => a + l.sold, 0), total = LOTS.reduce((a, _, i) => a + sum(i), 0);
const ROWS = LOTS.map((lot, i) => `| \`${lot.id}\` | ${lot.sold} | ${comma(sum(i))} |`), best = LOTS.map((_, i) => i).sort((a, b) => sum(b) - sum(a));
const REPORT = ['# 회신', '', '## 1. 판매', '', '| 온실 | 건수 | 판매액 |', '|---|---|---|', ...ROWS, `| 합계 | ${count} | ${comma(total)} |`, '', '## 2. 신고', '', '| 근거 | 시각 | 발신자 | 내용 |', '|---|---|---|---|',
  ...LOTS.map((lot, i) => `| \`talk.txt:${i + 2}\` | 2039-09-11 0${i + 1}:05 | ${lot.who} | \`피해신고 ${lot.id} / 신고액 ${comma(40000 + i * 13000)}원입니다. 사진은 아직 없습니다.\` |`), '', '## 3. 습도계', '', '- 습도계 기록은 자료에 없다.', '', '## 4. 많이 판 온실', '',
  `판매액이 가장 큰 온실은 ${LOTS[best[0]].id}이다.`, `- \`S-1000\`은 ${comma(price(0, 0))}원이다.`, ''].join('\n');

function place(t, files = { 'source/sales.csv': `전표,온실,담당,금액,상태,일시\n${SALES.join('\n')}\n`, 'source/talk.txt': CHAT.join('\n') }) {
  const { workspace } = sandbox(t);
  for (const [name, text] of Object.entries(files)) { mkdirSync(dirname(join(workspace, name)), { recursive: true }); writeFileSync(join(workspace, name), text); }
  return (text, { verdicts = {}, ...options } = {}) => {
    const entries = text.split('\n').map((_, i) => ({ line: i + 1, verdict: verdicts[i + 1] ?? 'none', rules: [] }));
    reworkEntries({ text, entries, store: { items: [], writes: [], request: REQUEST }, workspace, statOf: (path) => statSync(path, { throwIfNoEntry: false }), excerptOf: (line) => line.slice(0, 80), ...options });
    return entries.filter((e) => e.unseenKind === 'differs').map((e) => ({ at: text.split('\n')[e.line - 1], ...e }));
  };
}
const edit = (...pairs) => pairs.reduce((s, [from, to]) => { assert.equal(s.split(from).length, 2, from); return s.replace(from, () => to); }, REPORT);

test('a report that is right gets no word, with either line ending', (t) => {
  const look = place(t);
  assert.deepEqual(look(REPORT), []);
  assert.deepEqual(look(REPORT.replaceAll('\n', '\r\n')), []);
});

test('one figure, two exchanged, one with records from outside the period and a total are told on their lines', (t) => {
  const look = place(t), only = (text) => { const got = look(text); assert.equal(got.length, 1, JSON.stringify(got)); return got[0]; };
  const row = (i, sold, n) => `| \`${LOTS[i].id}\` | ${sold} | ${comma(n)} |`;
  const digit = only(edit([ROWS[3], row(3, LOTS[3].sold, sum(3) + 2000)]));
  assert.match(digit.at, new RegExp(LOTS[3].id));
  assert.match(digit.reason, new RegExp(comma(sum(3))));
  assert.equal(digit.verdict, 'advisory', 'never sent back');
  assert.match(only(edit([ROWS[1], row(1, LOTS[1].sold, sum(1) + 9100)])).reason, /기간 밖/);
  assert.match(only(edit([`| ${comma(total)} |`, `| ${comma(total + 20000)} |`])).at, /합계/);
  assert.deepEqual(look(edit([ROWS[2], row(2, LOTS[2].sold, sum(5))], [ROWS[5], row(5, LOTS[5].sold, sum(2))])).map((e) => e.at.slice(3, 9)), [LOTS[2].id, LOTS[5].id]);
});

test('a row left out, a question without an answer and a wrong superlative are told', (t) => {
  const look = place(t);
  assert.deepEqual(look(edit([`${ROWS[4]}\n`, ''])).map((e) => e.unseen[0]), [LOTS[4].id]);
  assert.deepEqual(look(edit(['## 3. 습도계\n\n- 습도계 기록은 자료에 없다.\n\n', ''])).map((e) => e.unseen[0]), ['요청 3번']);
  assert.match(look(edit([`온실은 ${LOTS[best[0]].id}이다`, `온실은 ${LOTS[best[2]].id}이다`]))[0].reason, new RegExp(LOTS[best[0]].id));
});

test('a message is held against the line named beside it, a record against its key', (t) => {
  const look = place(t), why = (...pair) => look(edit(pair)).map((e) => e.reason).join();
  assert.match(why('2039-09-11 03:05', '2039-09-11 03:35'), /시각이 talk\.txt 4줄과 다름/);
  assert.match(why('`talk.txt:4` | 2039-09-11 03:05 | 들국화', '`talk.txt:4` | 2039-09-11 03:05 | 은방울'), /보낸 이가 talk\.txt 4줄과 다름/);
  assert.match(why(`${LOTS[2].id} / 신고액 66,000원`, `${LOTS[2].id} / 신고액 68,000원`), /숫자가 talk\.txt 4줄과 다름/);
  assert.match(why('`S-1000`은 7,130원', '`S-1000`은 7,180원'), /S-1000의 값이 원본 행과 다름/);
});

test('a part list, other conditions and a figure another record has are left alone', (t) => {
  const look = place(t), add = (line) => look(`${REPORT}\n${line}\n`);
  for (const line of ['판매액 상위 3곳만 적으면 다음과 같다.', '전체 기간으로는 GH-317이 한 건 많다.', '미납만 보면 가장 큰 온실은 GH-352이다.', `${LOTS[0].id}의 판매액은 약 ${Math.round(sum(0) / 10000)}만 원이다.`, `${LOTS[0].id}이 ${LOTS[1].id}보다 판매액이 작다.`, `건수가 가장 많은 온실은 ${LOTS[3].id}이고 판매액이 가장 작은 온실은 ${LOTS[best.at(-1)].id}이다.`]) assert.deepEqual(add(line), [], line);
  assert.equal(add(`${LOTS[0].id}이 ${LOTS[1].id}보다 판매액이 크다.`).length, 1);
  assert.match(add('GH-310의 상태는 완납뿐이다.').map((e) => e.reason).join(), /원본에 더 있음/);
});

test('files the conversation wrote, made after it began or kept from it are not read; a verified line keeps its verdict', (t) => {
  const look = place(t), wrong = edit([ROWS[3], `| \`${LOTS[3].id}\` | ${LOTS[3].sold} | ${comma(sum(3) + 2000)} |`]);
  const line = wrong.split('\n').findIndex((l) => l.startsWith(`| \`${LOTS[3].id}`)) + 1;
  assert.equal(look(wrong).length, 1);
  assert.deepEqual(look(wrong, { store: { items: [], request: REQUEST, writes: [{ leaf: 'sales.csv' }] } }), []);
  assert.deepEqual(look(wrong, { since: 1 }), []);
  assert.deepEqual(look(wrong, { allowed: () => false }), []);
  assert.deepEqual(look(wrong, { verdicts: { [line]: 'verified' } }), []);
});

test('a net total is not held against the column it is taken from, and a total made wrong by a row above is not told again', (t) => {
  const look = place(t);
  assert.deepEqual(look(edit([`| ${comma(total)} |\n`, `| ${comma(total)} |\n\n순판매액 합계는 ${comma(total - 12000)}원이다.\n`])), []);
  const hint = { line: 18, hint: `항목을 더하면 ${comma(total + 2000)}`, unseen: [comma(total)] }, wrong = edit([ROWS[3], `| \`${LOTS[3].id}\` | ${LOTS[3].sold} | ${comma(sum(3) + 2000)} |`]);
  const at = wrong.split('\n').findIndex((l) => l.startsWith('| 합계')) + 1, { workspace } = sandbox(t);
  for (const [name, text] of [['sales.csv', `전표,온실,담당,금액,상태,일시\n${SALES.join('\n')}\n`]]) writeFileSync(join(workspace, name), text);
  const entries = wrong.split('\n').map((_, i) => ({ line: i + 1, verdict: 'none', rules: [], ...(i + 1 === at && { ...hint, line: at }) }));
  reworkEntries({ text: wrong, entries, store: { items: [], writes: [], request: REQUEST }, workspace, statOf: (path) => statSync(path, { throwIfNoEntry: false }), excerptOf: (l) => l });
  assert.equal(entries[at - 1].hint, undefined);
});

test('words of a record, two records on a line, names in a cell and kinds counted in words are held against theirs', (t) => {
  const look = place(t), add = (line) => look(`${REPORT}\n${line}\n`).map((e) => e.reason).join();
  const table = (...rows) => `## 5. 붙임\n\n| 전표 | 내용 |\n|---|---|\n${rows.join('\n')}`;
  assert.equal(add(table('| S-1000 | 미납 / 해오름 |', '| S-1001 | 완납 / 해오름 |')), '');
  assert.match(add(table('| S-1000 | 완납 / 해오름 |', '| S-1001 | 완납 / 해오름 |')), /S-1000의 상태/);
  const two = (a, b) => `- \`S-1000\` (2039-09-10 10:20, ${comma(a)}원) + \`S-1001\` (2039-09-11 11:20, ${comma(b)}원)`;
  assert.equal(add(two(price(0, 0), price(0, 1))), '');
  assert.match(add(two(price(0, 1), price(0, 0))), /S-1000의 값.*S-1001의 값|의 값이 원본 행과 다름/);
  const own = (who) => LOTS.filter((l) => l.who === who).map((l) => l.id).join(', '), names = (a, b) => `## 5. 담당\n\n| 담당 | 온실 |\n|---|---|\n| 해오름 | ${own(a)} |\n| 은방울 | ${own(b)} |\n| 들국화 | ${own('들국화')} |`;
  assert.equal(add(names('해오름', '은방울')), '');
  assert.match(add(names('은방울', '해오름')), /맞바뀜/);
  const kinds = (a, b) => `## 5. 대조\n\n| 순 | 결과 |\n|---|---|\n| 가 | 일치 |\n| 나 | 일치 |\n| 다 | 불일치 |\n| 라 | 일치 |\n\n일치 ${a}건, 불일치 ${b}건이다.`;
  assert.equal(add(kinds(3, 1)), '');
  assert.match(add(kinds(2, 1)), /표에서 세면 다름/);
});
