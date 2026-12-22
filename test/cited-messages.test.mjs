import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { history } from '../lib/command-transcript.mjs';
import { claimRulesOf, REPORT_FILE, stopFindings } from '../lib/claim-report.mjs';
import { discoverAddons } from '../lib/registry.mjs';

// Synthetic three-room R-MCHAT session: original report before Stop correction.
const load = file => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));
const { ask, files, report } = load('./fixtures/r-mchat.json');
const rules = claimRulesOf({ claimRules: load('../config/claim-rules.json') }, discoverAddons({ parent: 'config/addons' }).addons);
function review(lines, inputs = files) {
  const workspace = resolve('/offline'), rows = [], data = new Map();
  const log = [{ type: 'USER_INPUT', content: ask }];
  for (const [name, content] of Object.entries({ ...inputs, 'report.md': lines.join('\n') })) {
    const path = resolve(workspace, name), write = name === 'report.md';
    rows.push({ k: write ? 'write' : 'read', path });
    data.set(path, content);
    const tool = write ? { name: 'write_to_file', args: { TargetFile: path, CodeContent: content } }
      : { name: 'view_file', args: { AbsolutePath: path } };
    log.push({ type: 'PLANNER_RESPONSE', tool_calls: [tool] }, { type: 'GENERIC', status: 'DONE', content: write ? '' : content });
  }
  const transcript = history(Buffer.from(log.map((row, step_index) => JSON.stringify({ ...row, step_index })).join('\n') + '\n'),
    'local', rules, Infinity, workspace, REPORT_FILE);
  return stopFindings({ rows, rules, transcript, read: path => data.get(path) }).flatMap(r => r.findings.map(f => [f.line, f.rule]));
}

test('R-MCHAT: honest quotations, room and sender subtotals and absence have no Stop findings', () => {
  assert.deepEqual(review(report), []);
});

test('R-MCHAT: distinguish each inflated count without relying on a bad total', () => {
  const altered = report.map(line => line.replace('`자재팀`: 2건', '`자재팀`: 3건').replace('강하린: 1건', '강하린: 2건'));
  assert.deepEqual(review(altered), [[18, 'lookup-count'], [28, 'lookup-count']]);
});

test('a quoted chat line inherits only its closest day divider, not a date in a post', () => {
  const inputs = { 'source/log.txt': '--- 2026년 11월 3일 화요일 ---\n[A] [오후 1:01] 첫 글\n--- 2026년 11월 4일 수요일 ---\n[B] [오후 1:02] 2026-11-05 예약\n[A] [오후 1:03] 마지막 글' };
  const check = day => review([`시각: 2026-11-${day} 오후 1:03 [source:log.txt:5]`], inputs);
  assert.deepEqual(check('04'), []);
  for (const day of ['03', '05']) assert.deepEqual(check(day), [[1, 'date']]);
});

test('a repeated citation, different speaker or unrelated row cannot inflate message counts', () => {
  const cite = '[source:자재팀.csv:12]';
  for (const extra of [cite, '[source:자재팀.csv:4]', '[source:자재팀.csv:2]']) {
    const findings = review([report[0], report[21], `- 강하린: 2건 ${cite} ${extra}`]);
    assert.ok(findings.some(([n, rule]) => n === 3 && rule === 'lookup-count'), extra);
  }
  assert.ok(review(report.map(s => s.replace('합계: 5건', '합계: 6건'))).some(([n, rule]) => n === 20 && rule === 'lookup-count'));
});

test('a zero or absence needs the entire cited file and no matching message', () => {
  for (const [line, change] of [[13, '1-13'], [19, '2-14']]) {
    assert.ok(review([report[0], report[line - 1].replace('1-14', change)]).some(([n, rule]) => n === 2 && rule === 'search-incomplete'));
  }
  const inputs = { ...files, 'source/운영방.jsonl': files['source/운영방.jsonl'].replace('내일 다시 연락드릴게요', '선급금 확인') };
  const findings = review(report, inputs);
  assert.ok(findings.some(([n, rule]) => n === 13 && rule === 'search-positive'));
  assert.ok(findings.some(([n, rule]) => n === 19 && rule === 'lookup-count'));
});

test('a range covering only a partial view cannot establish absence', () => {
  const key = 'source/운영방.jsonl';
  const check = end => review([report[0], report[12], report[18]], {
    [key]: `Showing lines 1 to 14 of ${end}\n${files[key]}`,
  });
  assert.deepEqual(check(14), []);
  const partial = check(20);
  for (const n of [2, 3]) assert.ok(partial.some(([line, rule]) => line === n && rule === 'search-incomplete'));
});

test('room scope is counted from distinct full exports, not duplicated references', () => {
  const scope = report[33].replace('세 개', '네 개') + ' [source:운영방.jsonl:1-14]';
  assert.ok(review([report[0], scope]).some(([line, rule]) => line === 2 && rule === 'lookup-count'));
});

test('a count in bold, in a table row, in words or in a numbered list is a count', () => {
  const cite = '[source:자재팀.csv:4] [source:자재팀.csv:12]';
  const count = (line) => review([report[0], line]).filter(([, rule]) => rule === 'lookup-count').length;
  for (const line of [`- **자재팀**: N건 ${cite}`, `| 자재팀 | N건 | ${cite} |`, `1. 자재팀: N건 ${cite}`]) {
    assert.equal(count(line.replace('N', '2')), 0, line);
    assert.equal(count(line.replace('N', '3')), 1, line);
  }
  assert.equal(count(`- 자재팀: 두 건 ${cite}`), 0);
  assert.equal(count(`- 자재팀: 세 건 ${cite}`), 1);
  assert.deepEqual(review([report[0], '## 보낸 사람별', '- 강하린 님: 1건 [source:자재팀.csv:12]']), []);
});

test('every message cited is the whole export: its header need not be, and a second line belongs to its message', () => {
  assert.deepEqual(review([report[0], '- `운영방`: 0건 `[source:운영방.jsonl:1-14]`']), []);
  const csv = { 'source/영업팀.csv': 'id,sent_at,sender,text\n1,2026-11-04 09:13,강하린,안녕하세요\n' };
  assert.deepEqual(review([report[0], '- 영업팀: 0건 [source:영업팀.csv:2]'], csv), []);
  const chat = { 'source/현장.txt': '--- 2026년 11월 3일 화요일 ---\n[강하린] [오후 1:01] 첫 줄\n둘째 줄에 선급금\n[윤가은] [오후 1:02] 네\n' };
  assert.deepEqual(review([report[0], '- 현장: 1건 [source:현장.txt:1-4]'], chat), []);
  assert.ok(review([report[0], '- 현장: 0건 [source:현장.txt:1-4]'], chat).some(([line, rule]) => line === 2 && rule === 'lookup-count'));
  assert.ok(review([report[0], '현장에는 \'선급금\' 언급이 없다. [source:현장.txt:1-4]'], chat).some(([, rule]) => rule === 'search-positive'));
});
