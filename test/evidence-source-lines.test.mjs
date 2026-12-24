// Report lines that name a line of a source file are held against that line (lib/evidence/source-lines.mjs).
import assert from 'node:assert/strict';
import { mkdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { sandbox } from '../fixtures/kit.mjs';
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
  // How many lines a file has is no line of it.
  assert.equal(kind(judge('| 파일 | 줄 수 | 금액 |\n|---|---:|---:|\n| Pier.txt | 3 | 9,999,000 |')), 'open');
});

test('only a plain file of the workspace that was there before is read, and a CSV only while a line is a record', (t) => {
  const csv = 'id,memo,amount\nA-1,x,"1,000"\nA-2,"두\n줄",2000\nA-3,z,"3,000"\n';
  const { judge, workspace, dir } = place(t, { 'Pier.txt': CHAT, 'a.csv': csv, 'x/two.txt': CHAT, 'y/two.txt': CHAT, 'secrets/k.txt': CHAT, '.hidden/h.txt': CHAT });
  writeFileSync(join(dir, 'outside.txt'), CHAT);
  symlinkSync(join(dir, 'outside.txt'), join(workspace, 'link.txt'));
  const at = (file, n = 2, options) => kind(judge(`${HEAD}| ${file} | ${n} | - | - | LK-730 | 3,275,000 |`, options));
  assert.equal(at('Pier.txt'), 'source');
  for (const file of ['link.txt', '../outside.txt', 'two.txt', 'none.txt', '.hidden/h.txt', 'h.txt']) assert.equal(at(file), 'open', file);
  assert.equal(at('Pier.txt', 2, { store: { writes: [{ leaf: 'Pier.txt' }] } }), 'open', 'the conversation wrote it');
  assert.equal(at('Pier.txt', 2, { since: 1 }), 'open', 'made after the conversation began');
  assert.equal(at('Pier.txt', 2, { allowed: () => false }), 'open', 'protected');
  assert.equal(at('Pier.txt', 999), 'open');
  const row = (n, code, amount) => kind(judge(`${HEAD}| a.csv | ${n} | - | - | ${code} | ${amount} |`));
  assert.equal(row(2, 'A-1', '1,000'), 'source');
  assert.equal(row(1, 'A-1', '1,000'), 'open', 'a record counted without the heading');
  assert.equal(row(5, 'A-3', '9,000'), 'open', 'past a cell of two lines');
});
