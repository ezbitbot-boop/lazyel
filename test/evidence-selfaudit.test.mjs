// Faults the 1224 self-audit found (true lines sent back, false ones passed): each case failed on 7353e43.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evidenceFindings } from '../lib/evidence/check.mjs';
import { evidenceStore } from '../lib/evidence/store.mjs';

const WS = '/case';
const read = (file, out) => ({ call: { name: 'view_file', args: { AbsolutePath: `${WS}/${file}` } }, out });
const run = (line, out = '', code = 0) => ({ call: { name: 'run_command', args: { CommandLine: line, Cwd: WS } }, out, code });

function conversation(...steps) {
  const rows = [{ step_index: 1, type: 'USER_INPUT', content: '자료를 조사해 주세요' }];
  for (const [i, { call, out, code }] of steps.entries()) {
    rows.push({ step_index: 2 * i + 2, type: 'PLANNER_RESPONSE', tool_calls: [call] }, { step_index: 2 * i + 3, type: 'GENERIC', status: 'DONE', content: out, exit_code: code });
  }
  return evidenceStore(Buffer.from(`${rows.map((r) => JSON.stringify(r)).join('\n')}\n`), { workspace: WS });
}
// 'pass', 'note' (left to a person) or 'block'.
function verdict(store, line) {
  const { findings, verified } = evidenceFindings({ report: line, store });
  return findings.some((f) => f.block) ? 'block' : findings.length ? 'note' : verified.size ? 'pass' : 'none';
}
const judged = (store, expected) => assert.deepEqual(Object.fromEntries(Object.keys(expected).map((line) => [line, verdict(store, line)])), expected);

const TRANSFERS = 'id,amount\n1,96000\n2,120000\n', EDITED = 'id,amount\n1,96000\n2,999999\n';

test('a file changed in place is no original: only a value both reads hold passes', () => {
  for (const edit of ["sed -i '' 's/120000/999999/' t.csv", "sed -i 's/120000/999999/' t.csv", "sed -Ei.bak -e 's/120000/999999/' t.csv",
    "perl -pi -e 's/120000/999999/' t.csv", 'python3 fix.py t.csv # 999999', "(Get-Content t.csv) -replace '120000','999999' | Set-Content t.csv"]) {
    const store = conversation(read('t.csv', TRANSFERS), run(edit), read('t.csv', EDITED));
    judged(store, {
      '- 2번 이체는 999,999원이다 [fact src=E3 key=id:2 field=amount value=999999]': 'block',
      '- 2번 이체는 120,000원이다 [fact src=E1 key=id:2 field=amount value=120000]': 'block',
      '- 1번 이체는 96,000원이다 [fact src=E3 key=id:1 field=amount value=96000]': 'pass',
    });
    assert.notEqual(verdict(store, '- 2번 이체를 999,999원으로 고쳤다 [fact src=E3 key=id:2 field=amount value=999999]'), 'pass', edit);
  }
});

test('what was read before the edit stands where the line says so or the edit left it alone', () => {
  const edit = run("sed -i 's/120000/999999/' t.csv");
  judged(conversation(read('t.csv', TRANSFERS), edit, run('cat t.csv', EDITED)), {
    '- 수정 전 2번 이체는 120,000원이었다 [fact src=E1 key=id:2 field=amount value=120000]': 'pass',
    '- 수정 전 2번 이체는 999,999원이었다 [fact src=E1 key=id:2 field=amount value=999999]': 'block',
    '- 1번 이체는 96,000원이다 [fact src=E1 key=id:1 field=amount value=96000]': 'pass',
  });
  // No read shows what the edit did: not known, not wrong.
  judged(conversation(read('t.csv', TRANSFERS), edit), { '- 2번 이체는 120,000원이다 [fact src=E1 key=id:2 field=amount value=120000]': 'note' });
  judged(conversation(edit, read('t.csv', EDITED)), { '- 2번 이체는 999,999원이다 [fact src=E2 key=id:2 field=amount value=999999]': 'note' });
  // A command that only reads the file changes nothing.
  judged(conversation(read('t.csv', TRANSFERS), run("sed -n '1,2p' t.csv", 'id,amount\n1,96000\n'), run("sed 's/1/2/' t.csv", 'x')), { '- 2번 이체는 120,000원이다 [fact src=E1 key=id:2 field=amount value=120000]': 'pass' });
});
