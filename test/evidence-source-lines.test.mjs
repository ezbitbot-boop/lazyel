// Report lines that name a line of a source file are held against that line (lib/evidence/source-lines.mjs),
// and values a script of the conversation printed are told apart from values nobody saw (judge.mjs).
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { sandbox } from '../fixtures/kit.mjs';
import { scriptEntries } from '../lib/evidence/judge.mjs';
import { sourceEntries } from '../lib/evidence/source-lines.mjs';

const CHAT = ['--------------- 2032년 10월 21일 목요일 ---------------', '[유리솔] [오전 12:09] 최종신고 LK-730 / 신고액 3,275,000원.', '[박하돛] [오후 1:12] 최종신고 LK-703 / 신고액 271만 원.', ''].join('\n');
function place(t, files) {
  const { workspace, dir } = sandbox(t);
  for (const [name, text] of Object.entries(files)) { mkdirSync(dirname(join(workspace, name)), { recursive: true }); writeFileSync(join(workspace, name), text); }
  const statOf = (path) => { try { return statSync(path); } catch { return null; } };
  const judge = (text, options = {}) => {
    const entries = text.split('\n').map((_, i) => ({ line: i + 1, verdict: 'unmarked', rules: [], reason: '근거 표지 없음', unseen: ['x'] }));
    sourceEntries({ text, entries, store: { items: [], writes: [], ...options.store }, workspace, statOf, ...options });
    return entries.at(-1);
  };
  return { workspace, dir, judge };
}
test('a JSON order number is not a rounded double', t => {
  const { judge } = place(t, { 'orders.jsonl': '{"id":9007199254740993,"qty":240}\n' });
  const id = n => judge(`- \`orders.jsonl:1\` id ${n}`).check;
  assert.equal(id('9007199254740993'), 'source');
  assert.notEqual(id('9007199254740992'), 'source');
});

test('a shortened quotation preserves order and cannot reuse a single occurrence', t => {
  const { judge } = place(t, { 'work.txt': '240개 공정: 오전에는 조립 시작, 오후에는 조립 완료.\n' });
  const quote = q => judge(`- 240개 원문 "${q}" (work.txt:1)`).check;
  assert.equal(quote('조립 시작…조립 완료'), 'source');
  assert.notEqual(quote('조립 완료…조립 시작'), 'source');
  assert.notEqual(quote('조립 완료...조립 완료'), 'source');
});

const HEAD = '| 파일 | 줄 | 시각 | 발신자 | 접수 | 금액 |\n|---|---:|---|---|---|---:|\n';
const kind = (e) => e.check ?? e.unseenKind ?? (e.sourced ? 'times' : 'open');

test('a line that says what its source line says is checked by the machine, the day taken from the separator above', (t) => {
  const { judge } = place(t, { 'source/Pier.txt': CHAT, 'source/log.jsonl': '{"uid":"HX-1","sent":"2034-02-20T15:06:00Z","sender":"여울칸0","message":"회신 CY-108 193만 원"}\n' });
  for (const row of ['| `Pier.txt` | 2 | 2032-10-21 00:09:00 | `유리솔` | `LK-730` | 3,275,000 |', '| Pier.txt | 3 | 2032-10-21 13:12 | 박하돛 | LK-703 | 2,710,000 |']) assert.equal(kind(judge(HEAD + row)), 'source', row);
  for (const line of ['- `Pier.txt:2`에서 `LK-730` 신고액은 3,275,000원이다', '- 원문 "최종신고 LK-703 / 신고액 271만 원"(source/Pier.txt:3)', '- `log.jsonl:1` KST 2034-02-21 00:06:00 `CY-108` 1,930,000원']) assert.equal(kind(judge(line)), 'source', line);
});

test('other amounts or codes than the source line has are told of first; a time or a name is not called wrong', (t) => {
  const { judge } = place(t, { 'Pier.txt': CHAT });
  const wrong = judge(`${HEAD}| Pier.txt | 2 | 2032-10-21 00:09 | 유리솔 | LK-730 | 3,285,000 |`);
  assert.deepEqual([wrong.unseenKind, wrong.reason, wrong.unseen], ['differs', '원본 2번째 줄과 다름(Pier.txt)', ['3,285,000']]);
  assert.deepEqual(judge(`${HEAD}| Pier.txt | 2 | 2032-10-21 00:09 | 유리솔 | LK-731 | 3,275,000 |`).unseen, ['LK-731']);
  assert.equal(kind(judge(`${HEAD}| Pier.txt | 3 | 2032-10-21 00:09 | 유리솔 | LK-730 | 3,275,000 |`)), 'differs', 'another line');
  const late = judge(`${HEAD}| Pier.txt | 2 | 2032-10-21 00:19 | 유리솔 | LK-730 | 3,275,000 |`);
  assert.deepEqual([kind(late), late.unseen], ['times', ['2032-10-21 00:19']]);
  assert.equal(kind(judge(`${HEAD}| Pier.txt | 2 | 2032-10-21 00:09 | 박하돛 | LK-730 | 3,275,000 |`)), 'open');
  // Prose may set the source beside another figure, a table may hold the ledger's beside the chat's.
  assert.equal(kind(judge('- `Pier.txt:2`의 신고액은 잘못이고 원장은 4,825,000원이다')), 'open');
  assert.equal(kind(judge('| 파일:줄 | 신고액 | 원장 |\n|---|---:|---:|\n| Pier.txt:2 | 3,275,000 | 4,825,000 |')), 'open');
  // Another sign, or a figure whose heading is of something else, is not called wrong.
  const plain = place(t, { 'b.txt': 'LK-704 환불 -1,200,000원\nLK-705 신고액 3,275,000원\n', 'c.csv': 'id,at,amount\nTX-1001,2034-02-20T00:00:00Z,1500000\nTX-1002,2034-02-21T00:00:00Z,1650000\n' });
  for (const row of ['| 파일:줄 | 접수 | 금액 |\n|---|---|---|\n| b.txt:1 | LK-704 | 1,200,000 |', '| 근거 | 원장 금액 | 차액 |\n|---|---|---|\n| b.txt:2 | 3,000,000 | 275,000 |', '| 파일:줄 | 금액(천원) |\n|---|---|\n| b.txt:2 | 3,276 |']) assert.notEqual(kind(plain.judge(row)), 'differs', row);
  assert.equal(kind(plain.judge('| 파일:줄 | 접수 | 금액 |\n|---|---|---|\n| b.txt:1 | LK-704 | -1,200,000 |')), 'source');
  assert.equal(kind(plain.judge('| 파일:줄 | 거래 | 금액 |\n|---|---|---|\n| c.csv:3 | TX-1002 | 1,650,000 |')), 'source');
  assert.equal(kind(plain.judge('| 파일:줄 | 거래 | 금액 |\n|---|---|---|\n| c.csv:3 | TX-1002 | 1,655,000 |')), 'differs');
  // A heading `번호` does not make a code an ordinal.
  for (const head of ['번호', 'No']) {
    assert.equal(kind(judge(`| ${head} | 금액 | 근거 |\n|---|---|---|\n| LK-999 | 3,275,000원 | Pier.txt:2 |`)), 'differs', head);
    assert.equal(kind(judge(`| ${head} | 금액 | 근거 |\n|---|---|---|\n| 1 | 3,275,000원 | Pier.txt:2 |`)), 'source', head);
  }
  assert.equal(kind(judge('- `Pier.txt:2`에서 `LK-730`은 3,275,000원을 신고하지 않았다')), 'open');
  // How many lines a file has is no line of it.
  assert.equal(kind(judge('| 파일 | 줄 수 | 금액 |\n|---|---:|---:|\n| Pier.txt | 3 | 9,999,000 |')), 'open');
});

test('only a plain file of the workspace that was there before is read, and a CSV only while a line is a record', (t) => {
  const csv = 'id,memo,amount\nA-1,x,"1,000"\nA-2,"두\n줄",2000\nA-3,z,"3,000"\n';
  const { judge, workspace, dir } = place(t, { 'Pier.txt': CHAT, 'a.csv': csv, 'x/two.txt': CHAT, 'y/two.txt': CHAT, '카톡 대화.txt': CHAT, 'z/대화.txt': CHAT, 'secrets/k.txt': CHAT, '.hidden/h.txt': CHAT });
  writeFileSync(join(dir, 'outside.txt'), CHAT);
  symlinkSync(join(dir, 'outside.txt'), join(workspace, 'link.txt'));
  const at = (file, n = 2, options) => kind(judge(`${HEAD}| ${file} | ${n} | - | - | LK-730 | 3,275,000 |`, options));
  assert.equal(at('Pier.txt'), 'source');
  for (const file of ['link.txt', '../outside.txt', 'two.txt', 'none.txt', '.hidden/h.txt', 'h.txt', '대화.txt']) assert.equal(at(file), 'open', file);
  assert.equal(at('Pier.txt', 2, { store: { writes: [{ leaf: 'Pier.txt' }] } }), 'open', 'the conversation wrote it');
  assert.equal(at('Pier.txt', 2, { since: 1 }), 'open', 'made after the conversation began');
  assert.equal(at('Pier.txt', 2, { allowed: () => false }), 'open', 'protected');
  assert.equal(at('Pier.txt', 999), 'open');
  const row = (n, code, amount) => kind(judge(`${HEAD}| a.csv | ${n} | - | - | ${code} | ${amount} |`));
  assert.equal(row(2, 'A-1', '1,000'), 'source');
  assert.equal(row(1, 'A-1', '1,000'), 'open', 'a record counted without the heading');
  assert.equal(row(5, 'A-3', '9,000'), 'open', 'past a cell of two lines');
});

test('a line with a name, a word or a denial its source line does not have is left to a person', (t) => {
  const { judge } = place(t, { 'Pier.txt': `${CHAT}[여울이] [오후 2:00] 최종신고 LK-705 / 신고액 1,200,000원은 확정이 아닙니다.\n`, 'log.jsonl': '{"uid":"HX-1","sender":"여울칸O","message":"회신 CY-108 193만 원"}\n' });
  for (const line of ['- 유리솔의 `LK-730` 신고액은 3,275,000원이다(Pier.txt:2)', '- 발신자 유리솔, 시각 2032-10-21 00:09, 금액 3,275,000원 (`Pier.txt:2`)', '| 근거 | 내용 |\n|---|---|\n| Pier.txt:2 | 유리솔: LK-730, 신고액 3,275,000원 |', '- `log.jsonl:1` uid HX-1, 여울칸O, 1,930,000원', '- `Pier.txt:4`(`여울이`, `2032-10-21 14:00`)', '| 근거 | 발신자 | 접수 | 금액 |\n|---|---|---|---|\n| Pier.txt:4 | 여울이 | LK-705 | 1,200,000 |']) assert.equal(kind(judge(line)), 'source', line);
  for (const line of ['- 박하돛의 `LK-730` 신고액은 3,275,000원이다(Pier.txt:2)', '- 유리솔이 박하돛에게 `LK-730` 3,275,000원을 신고했다(Pier.txt:2)', '- 유리솔에게 `LK-730` 신고액 3,275,000원(Pier.txt:2)', '- `LK-730` 신고액 3,275,000원은 거짓이다(Pier.txt:2)',
    '- `Pier.txt:2`: 유리솔 `LK-730` 3,275,000원 미신고', '- 여울칸0 CY-108 1,930,000원(log.jsonl:1)', '- 여울 LK-705 신고액 1,200,000원은 확정이 아닙니다(Pier.txt:4)', '- 여울이 LK-705 신고액은 1,200,000원이다(Pier.txt:4)',
    '| 근거 | 발신자 | 접수 | 상태 |\n|---|---|---|---|\n| Pier.txt:4 | 여울이 | LK-705 | 확정 |', '| 근거 | 내용 |\n|---|---|\n| Pier.txt:2 | 박하돛: LK-730, 신고액 3,275,000원 |', '| 근거 | 내용 |\n|---|---|\n| Pier.txt:2 | LK-730 3,275,000원을 신고하지 않음 |', '| 근거 | 발신자 | 접수 |\n|---|---|---|\n| log.jsonl:1 | 여울칸 | CY-108 |']) assert.equal(kind(judge(line)), 'open', line);
});

test('a file name with spaces is read whole, and never as the file its end names', (t) => {
  const other = CHAT.replaceAll('3,275,000', '9,999,000');
  const both = place(t, { '카톡 대화.txt': CHAT, 'z/대화.txt': other, '내 자료/방 (1).txt': CHAT });
  for (const line of ['| 파일 | 줄 | 접수 | 금액 |\n|---|---|---|---|\n| `카톡 대화.txt` | 2 | LK-730 | 3,275,000 |', '| 파일:줄 | 접수 | 금액 |\n|---|---|---|\n| `카톡 대화.txt:2` | LK-730 | 3,275,000 |', '- `카톡 대화.txt`:2 `LK-730` 신고액 3,275,000원', '- `LK-730` 신고액 3,275,000원(내 자료/방 (1).txt:2)', '- `LK-730` 신고액 3,275,000원(`내 자료\\방 (1).txt:2`)', '- `LK-730` 신고액 3,275,000원 `방 (1).txt:2`']) assert.equal(kind(both.judge(line)), 'source', line);
  // Without backticks it may be either file.
  assert.equal(kind(both.judge('- 카톡 대화.txt:2 `LK-730` 신고액 3,275,000원')), 'open');
  const alone = place(t, { ['카톡 대화.txt'.normalize('NFD')]: CHAT });
  for (const line of ['- 카톡 대화.txt:2 `LK-730` 신고액 3,275,000원', '| 근거 | 접수 | 금액 |\n|---|---|---|\n| 카톡 대화.txt:2 | LK-730 | 3,275,000 |']) assert.equal(kind(alone.judge(line)), 'source', line);
  assert.equal(kind(alone.judge('| 근거 | 접수 | 금액 |\n|---|---|---|\n| 카톡 대화.txt:2 | LK-730 | 3,285,000 |')), 'differs');
  // The file named is not there; the one its end names is another file.
  const end = place(t, { '대화.txt': other });
  for (const name of ['카톡 대화.txt', '`카톡 대화.txt`', 'z/대화.txt', 'C:\\z\\대화.txt', '새대화.txt']) for (const row of [`| 근거 | 접수 | 금액 |\n|---|---|---|\n| ${name}:2 | LK-730 | 3,275,000 |`, `| 파일 | 줄 | 접수 | 금액 |\n|---|---|---|---|\n| ${name} | 2 | LK-730 | 9,999,000 |`]) assert.equal(kind(end.judge(row)), 'open', row);
});

test('of a name that may be another file too, nothing is said: too many entries, a folder that cannot be read, a link', (t) => {
  const row = '| 근거 | 접수 | 금액 |\n|---|---|---|\n| Pier.txt:2 | LK-730 | 3,275,000 |';
  const many = place(t, { 'Pier.txt': CHAT, 'a/x.txt': '' });
  assert.equal(kind(many.judge(row)), 'source');
  for (let i = 0; i < 4001; i += 1) writeFileSync(join(many.workspace, 'a', `${i}.dat`), '');
  mkdirSync(join(many.workspace, 'a', 'b'));
  assert.equal(kind(many.judge(row)), 'open');
  const linked = place(t, { 'a/Pier.txt': CHAT, 'other.dat': CHAT });
  symlinkSync(join(linked.workspace, 'other.dat'), join(linked.workspace, 'Pier.txt'));
  assert.equal(kind(linked.judge(row)), 'open');
  if (process.platform === 'win32' || process.getuid() === 0) return;
  const shut = place(t, { 'Pier.txt': CHAT, 'shut/Pier.txt': CHAT });
  chmodSync(join(shut.workspace, 'shut'), 0);
  try { assert.equal(kind(shut.judge(row)), 'open'); } finally { chmodSync(join(shut.workspace, 'shut'), 0o700); }
});

test('UTF-16 is read where the file says so by its mark; an encoding that would be a guess is not', (t) => {
  const le = Buffer.from(`\uFEFF${CHAT.replaceAll('\n', '\r\n')}`, 'utf16le');
  const { judge } = place(t, { 'le.txt': le, 'be.txt': Buffer.from(le).swap16(), 'bare.txt': le.subarray(2), 'odd.txt': le.subarray(0, -1),
    'cp949.txt': Buffer.concat([Buffer.from([0xc0, 0xaf, 0xb8, 0xae]), Buffer.from(' LK-730 3,275,000\n')]), 'mark.jsonl': '\uFEFF{"id":"LK-730","amount":3275000}\n' });
  const at = (file, n, amount = '3,275,000') => kind(judge(`| 근거 | 접수 | 금액 |\n|---|---|---|\n| ${file}:${n} | LK-730 | ${amount} |`));
  for (const file of ['le.txt', 'be.txt']) assert.deepEqual([at(file, 2), at(file, 2, '3,285,000')], ['source', 'differs'], file);
  assert.equal(at('mark.jsonl', 1), 'source');
  for (const [file, n] of [['bare.txt', 2], ['odd.txt', 2], ['cp949.txt', 1]]) assert.deepEqual([at(file, n), at(file, n, '3,285,000')], ['open', 'open'], file);
});

test('a denial written without a space is one, and words that only look like it are not', (t) => {
  const denied = ['입금 안됨', '입금안됨', '입금 안했어요', '입금 안됐어요', '입금 확정 아냐', '입금 아녔음', '입금 불가', '입금 거절', '입금 미확인', '입금 안 됨', '입금 아녜요', '입금 failed'];
  const plain = ['입금 안내', '입금 안전', '입금 보안 확인', '제안된 입금', '불가피 입금', '입금 미안해요', '[안하늘] 입금'];
  const { judge } = place(t, { 'P.txt': [...denied, ...plain].map((what) => `LK-705 1,200,000원 ${what}\n`).join('') });
  for (const [i, what] of [...denied, ...plain].entries()) {
    const expected = i < denied.length ? 'open' : 'source';
    assert.equal(kind(judge(`- LK-705 1,200,000원 입금(P.txt:${i + 1})`)), expected, what);
    assert.equal(kind(judge(`| 근거 | 접수 | 금액 | 상태 |\n|---|---|---|---|\n| P.txt:${i + 1} | LK-705 | 1,200,000 | 입금 |`)), expected, `${what} (cell)`);
  }
});

test('the digits of a clock are no day, amount or part of a name, and a zone is held against the clock', (t) => {
  const { judge } = place(t, { 'P.txt': `${CHAT}[2팀장] [오후 1:12] 최종신고 LK-706 / 신고액 1,500,000원.\n[김서준] [오전 10:12] 최종신고 LK-707 / 신고액 1,600,000원.\n`, 'log.jsonl': '{"sent":"2034-02-20T15:06:00Z","sender":"여울칸0","message":"회신 CY-108 193만 원"}\n' });
  for (const line of ['- 10월 21일 유리솔 LK-730 신고액 3,275,000원(P.txt:2)', '- 10/21 유리솔 LK-730 신고액 3,275,000원(P.txt:2)', '- 2팀장 LK-706 신고액 1,500,000원(P.txt:4)', '- 10월 21일 오전 10:12 김서준 LK-707 신고액 1,600,000원(P.txt:5)', '- KST 2032-10-21 00:09 유리솔 LK-730(P.txt:2)',
    '- `log.jsonl:1` UTC 2034-02-20 15:06:00 CY-108', '- `log.jsonl:1` KST 2034-02-21 00:06:00 CY-108', '- `log.jsonl:1` `2034-02-21 00:06:00` (KST) CY-108', '- `log.jsonl:1` 00:06 KST CY-108 1,930,000원', '- `log.jsonl:1` 2월 21일 CY-108 1,930,000원', '- `log.jsonl:1` CY-108 (`여울칸0`, UTC `2034-02-20T15:06:00Z`)', '| 근거 | KST | 원문(생략 없음) |\n|---|---|---|\n| P.txt:2 | 2032-10-21 00:09:00 | "최종신고 LK-730 / 신고액 3,275,000원." |',
    '| 근거 | 시각(KST) | 접수 |\n|---|---|---|\n| log.jsonl:1 | 2034-02-21 00:06:00 | CY-108 |']) assert.equal(kind(judge(line)), 'source', line);
  for (const line of ['- 12월 9일 유리솔 LK-730 신고액 3,275,000원(P.txt:2)', '- 12/9 유리솔 LK-730 신고액 3,275,000원(P.txt:2)', '- 유리솔 LK-730 신고액 9원(P.txt:2)', '- 10월 12일 김서준 LK-707 신고액 1,600,000원(P.txt:5)', '- 1팀장 LK-706 신고액 1,500,000원(P.txt:4)',
    '- `log.jsonl:1` UTC 2034-02-21 00:06:00 CY-108', '- `log.jsonl:1` KST 2034-02-20 15:06:00 CY-108', '- `log.jsonl:1` `2034-02-21 00:06:00` (UTC) CY-108', '- `log.jsonl:1` 15:06 KST CY-108 1,930,000원', '- `log.jsonl:1` CY-108 (KST `2034-02-20T15:06:00Z`)', '- UTC 2032-10-21 00:09 유리솔 LK-730(P.txt:2)',
    '| 근거 | 시각(UTC) | 접수 |\n|---|---|---|\n| log.jsonl:1 | 2034-02-21 00:06:00 | CY-108 |']) assert.ok(['open', 'times'].includes(kind(judge(line))), line);
});

test('a name that may be a longer one, or a file the row is only compared with, is not held against', (t) => {
  const { judge } = place(t, { '대화.txt': CHAT, 'P.txt': CHAT, 'other.txt': CHAT.replaceAll('3,275,000', '9,999,000').replaceAll('LK-730', 'LK-999') });
  const cell = (name, amount) => kind(judge(`| 근거 | 접수 | 금액 |\n|---|---|---|\n| ${name} | LK-730 | ${amount} |`));
  for (const name of ['`원본 대화.txt:2`', '`메시지 대화.txt`:2', '메시지 대화.txt:2', '카톡(2) 대화.txt:2', '카톡 - 대화.txt:2', '[백업]P.txt:2', '사본+P.txt:2', '백업·P.txt:2', '백업(P.txt:2', '백업:P.txt:2', 'C:P.txt:2']) for (const amount of ['3,275,000', '9,999,000']) assert.equal(cell(name, amount), 'open', `${name} ${amount}`);
  for (const name of ['`대화.txt:2`', '원본: 대화.txt:2', '파일:P.txt:2', '근거 P.txt:2', '(P.txt:2)', './P.txt:2']) assert.deepEqual([cell(name, '3,275,000'), cell(name, '9,999,000')], ['source', 'differs'], name);
  assert.equal(kind(judge('| 파일 | 줄 | 접수 | 금액 | 비교 |\n|---|---|---|---|---|\n| P.txt | 2 | LK-730 | 3,275,000 | other.txt:2 |')), 'open');
  assert.equal(kind(judge('| 접수 | 금액 | 비교 |\n|---|---|---|\n| LK-730 | 3,275,000 | other.txt:2 |')), 'open');
});

test('a heading or a sign that makes the figure or the name another one is not passed over', (t) => {
  const { judge } = place(t, { 'P.txt': `${CHAT}[솔★] [오후 2:00] 최종신고 LK-708 / 신고액 1,700,000원.\n` });
  const cell = (head) => kind(judge(`| 근거 | 접수 | ${head} |\n|---|---|---|\n| P.txt:2 | LK-730 | 3,275,000 |`));
  assert.equal(cell('금액(원)'), 'source');
  for (const head of ['금액(천원)', '금액(USD)', '금액($)', '신고하지 않은 금액']) assert.equal(cell(head), 'open', head);
  for (const line of ['- LK-730 $3,275,000(P.txt:2)', '- LK-730 ≠ 3,275,000원(P.txt:2)', '- LK-730 3,275,000원 \u274C(P.txt:2)', '- 솔☆ LK-708 신고액 1,700,000원(P.txt:4)', '- 솔 LK-708 신고액 1,700,000원(P.txt:4)']) assert.equal(kind(judge(line)), 'open', line);
  assert.equal(kind(judge('- 솔★ LK-708 신고액 1,700,000원(P.txt:4)')), 'source');
});

test('a day and a clock written apart are one moment of the source', (t) => {
  const { judge } = place(t, { 'P.txt': `${CHAT}[김서준] [오후 2:00] LK-709 1,800,000원 11월 5일까지\n`, 'log.jsonl': '{"sent":"2034-02-20T15:06:00Z","message":"회신 CY-108 193만 원"}\n', 'c.csv': 'day,at,code\n2034-02-20,15:06,CY-108\n' });
  for (const line of ['- 2월 21일 00:06 CY-108(log.jsonl:1)', '- 2월 20일 15:06 UTC CY-108(log.jsonl:1)', '- 00:06, 2월 21일 CY-108(log.jsonl:1)', '- 10월 21일 오후 2:00 김서준 LK-709 11월 5일까지(P.txt:4)', '- \u2705 김서준 LK-709 1,800,000원(P.txt:4)',
    '| 근거 | 날짜 | 시각 | 접수 |\n|---|---|---|---|\n| log.jsonl:1 | 2034-02-21 | 00:06 | CY-108 |', '| 근거 | 날짜 | 시각 | 접수 |\n|---|---|---|---|\n| c.csv:2 | 2034-02-20 | 15:06 | CY-108 |']) assert.equal(kind(judge(line)), 'source', line);
  for (const line of ['- 2월 21일 15:06 CY-108(log.jsonl:1)', '- 2월 21일 15:06 UTC CY-108(log.jsonl:1)', '- 2월 20일 00:06 KST CY-108(log.jsonl:1)', '- 15:06, 2월 21일 CY-108(log.jsonl:1)', '- 11월 5일 오후 2:00 김서준 LK-709(P.txt:4)', '- 10월 21일까지 김서준 LK-709(P.txt:4)', '- \u274c 김서준 LK-709 1,800,000원(P.txt:4)',
    '| 근거 | 날짜 | 시각 | 접수 |\n|---|---|---|---|\n| log.jsonl:1 | 2034-02-21 | 15:06 | CY-108 |', '| 근거 | 날짜 | 시각(UTC) | 접수 |\n|---|---|---|---|\n| log.jsonl:1 | 2034-02-21 | 15:06 | CY-108 |']) assert.ok(['open', 'times'].includes(kind(judge(line))), line);
});

test('a source line with one long run of letters, or thousands of names with signs, is held against at once', (t) => {
  const names = Array.from({ length: 8000 }, (_, i) => `n${i}\u2605`).join(' ');
  const { judge } = place(t, { 'run.txt': `LK-730 3,275,000원 ${'a1'.repeat(40000)}\n`, 'names.txt': `LK-730 3,275,000원 ${names}\n` });
  for (const file of ['run.txt', 'names.txt']) {
    const start = performance.now();
    assert.equal(kind(judge(`- LK-730 3,275,000원(${file}:1)`)), 'source', file);
    // It takes some hundredths of a second; the run took two minutes when each letter was a start.
    assert.ok(performance.now() - start < 2000, file);
  }
});

test('the time limit is looked at within a line', (t) => {
  const { judge } = place(t, { 'P.txt': CHAT });
  assert.equal(kind(judge('- LK-730 3,275,000원 P.txt:2')), 'source');
  const now = Date.now;
  t.after(() => { Date.now = now; });
  // Past the limit after a hundred looks: a line of thousands of places does not go on to its end.
  let looks = 0;
  Date.now = () => (looks += 1);
  assert.equal(kind(judge(`- LK-730 3,275,000원 ${'P.txt:2 '.repeat(3000)}`, { deadline: 100 })), 'open');
  assert.ok(looks < 200, String(looks));
});

test('values one script printed together are counted apart; typed ones, scattered ones and conclusions stay on the list', () => {
  const script = (text, made = 'python3 - <<PY\nprint(rows)\nPY') => ({ grade: 'processed', tool: 'command', command: made, made, text, cwd: '/w' });
  const judge = (line, ...items) => { const entries = [{ line: 1, verdict: 'unmarked', rules: [], reason: '근거 표지 없음', unseen: ['x'], unseenKind: 'computed' }];
    scriptEntries({ text: line, entries, store: { items, request: '' }, report: 'report.md' }); return entries[0]; };
  const out = "유리솔 15\n박하돛 22\n{'LK-730': 3275000, 'LK-703': 2710000}\n유리솔: 1건, 3,275,000원\n박하돛: 2건, 2,710,000원\n총액 41382000\n";
  for (const line of ['| `유리솔` | 15 |', '| 박하돛 | 22 |', '- `LK-730`: 3,275,000원', '| 유리솔 | 1 | 3,275,000 |', '- 박하돛: 2건, 2,710,000원']) assert.equal(judge(line, script(out)).check, 'script', line);
  // The figure of another name, of nobody, or of a sentence: a person sees it.
  for (const line of ['| `유리솔` | 22 |', '| 유리솔 | 2,710,000 |', '| 유리솔 | 2 | 2,710,000 |', '- 유리솔 22건', '- 유리솔: 22건', '유리솔은 2,710,000원을 받았다', '- `LK-730`: 2,710,000원', '신고 총액은 2,710,000원', '- 총액: 2,710,000원', '- 총액: 41,382,000원', '| 초록잠수 | 15 |', '- `LK-730`: 41,382,000원']) assert.equal(judge(line, script(out)).check, undefined, line);
  assert.equal(judge('| 유리솔 | 4 |', script("방 A {'유리솔': 4}\n방 B {'유리솔': 5}\n합 {'유리솔': 9}\n")).check, undefined, 'which of three counts is not known');
  assert.equal(judge('- 총액 41,382,000원은 횡령이다', script(out)).check, undefined, 'a conclusion');
  assert.equal(judge('- `LK-730`: 3,275,000원', script(out, 'python3 -c "print(3275000)"')).check, undefined, 'typed into the script');
  assert.equal(judge('- `LK-730`: 3,275,000원', script(out, 'python3 -c "print(open(\'report.md\').read())"')).check, undefined, 'the report read back');
  assert.equal(judge('- `LK-730`: 3,275,000원', script(out, 'node "/x/bin/lazyel" evidence lines')).check, undefined);
  assert.deepEqual(judge('- 총액 41,382,000원, 차액 77,000원', script(out)).unseen, ['77,000'], 'only what no script printed');
});

test('source lines preserve long fractions and the order of abbreviated quotations', t => {
  const values = Array.from({length: 10}, (_, i) => '123456789.12345678' + i);
  const { judge } = place(t, {
    'rows.jsonl': values.map(value => `{"qty":${value}}`).join('\n'),
    'notes.txt': '240개 시작 중간 확인 완료\n',
  });
  for (const [i, value] of values.entries()) {
    const read = n => judge(`- \`rows.jsonl:${i + 1}\` qty ${n}`).check;
    assert.equal(read(value), 'source');
    assert.notEqual(read(values[(i + 1) % values.length]), 'source');
  }
  assert.equal(judge('- 240개 원문 "시작…확인...완료" (notes.txt:1)').check, 'source');
});

test('only a literal prefix may shorten a long fractional value', t => {
  const { judge } = place(t, { 'digits.jsonl': [
    '{"count":240,"qty":3.14159265358979323846}',
    '{"count":240,"qty":-1234.000000000012345678}',
    '{"count":240,"qty":90071992547409931}',
  ].join('\n') });
  const read = (i, n) => judge(`- \`digits.jsonl:${i}\` count 240 qty ${n}`).check;
  assert.equal(judge('- `digits.jsonl:1` qty 3.141592653589793').check, 'source');
  for (const n of ['3.141592653589793', '3.14159265358979323', '3.14159265358979']) assert.equal(read(1, n), 'source');
  for (const n of ['3.1415926535897930', '3.14159265358979324', '-3.141592653589793']) assert.notEqual(read(1, n), 'source');
  assert.equal(read(2, '-1,234.000000000012'), 'source');
  assert.notEqual(read(2, '1234.000000000012'), 'source');
  assert.notEqual(read(3, '9007199254740993'), 'source');
  assert.equal(judge('|file|count|qty|\n|---|---|---|\n|digits.jsonl:1|240|3.14159265358979|').check, 'source');
});

test('shortening a long decimal retains at least four significant digits', t => {
  const prefixes = ['0.0001234', '0.1000', '0.01230', '1.234', '3.141', '12.34', '123.4', '-0.001020', '-1.234', '-12.34'];
  const values = [...prefixes.map(p => p + '56789012345678'), '1.2000000000000000001', '0.01'];
  const { judge } = place(t, { 'qty.jsonl': values.map(n => `{"count":240,"qty":${n}}`).join('\n') });
  const read = (i, n) => judge(`- \`qty.jsonl:${i + 1}\` count 240 qty ${n}`).check;
  for (const [i, p] of prefixes.entries()) {
    assert.equal(read(i, p), 'source', p);
    assert.notEqual(read(i, p.slice(0, -1)), 'source', p);
    assert.equal(read(i, values[i]), 'source');
  }
  assert.notEqual(read(0, '0.0'), 'source');
  assert.notEqual(read(10, '1.2'), 'source');
  assert.equal(read(10, '1.200'), 'source');
  assert.equal(read(11, '0.01'), 'source');
});
