import assert from 'node:assert/strict';
import test from 'node:test';
import { evidenceFindings } from '../lib/evidence/check.mjs';
import { evidenceStore } from '../lib/evidence/store.mjs';

function makeStore(steps, workspace = 'C:/case', ask = '자료를 조사해 주세요') {
  const rows = [{ step_index: 1, type: 'USER_INPUT', content: ask }];
  let step = 2;
  for (const s of steps) {
    rows.push(
      { step_index: step, type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'run_command', args: JSON.stringify({ CommandLine: s.cmd, Cwd: workspace }) }] },
      { step_index: step + 1, type: 'GENERIC', status: 'DONE', exit_code: s.exit ?? 0, content: `Command exited with code ${s.exit ?? 0}.\n\nCommand output:\n${s.out}` },
    );
    step += 2;
  }
  return evidenceStore(Buffer.from(rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8'), { workspace });
}

test('4MB+ transcript with large log output completes evidenceFindings well within Stop budget', () => {
  const bigLines = [];
  for (let i = 1; i <= 38000; i += 1) bigLines.push(`2026-11-01T09:00:00Z INFO seq=${i} payload=${'X'.repeat(55)}`);
  const store = makeStore([
    { cmd: 'Get-Content big.log -Encoding UTF8', out: bigLines.join('\n') + '\n' },
    { cmd: 'Get-Content items.csv -Encoding UTF8', out: 'id,amount\n1,120000\n2,80000\n' },
  ]);
  const report = [
    '- `big.log` 로그 줄 수는 38,000건이다. [fact op=count src=E1 value=38000]',
    '- 1번 금액은 120,000원, 2번 금액은 80,000원이다. [fact src=E2 key=id:1 field=amount value=120000] [fact src=E2 key=id:2 field=amount value=80000]',
    '- 합계는 200,000원이다. [fact op=sum src=E2 field=amount value=200000]',
  ].join('\n');
  const t0 = performance.now();
  const res = evidenceFindings({ report, store, document: true });
  const ms = performance.now() - t0;
  assert.equal(res.findings.filter((f) => f.block).length, 0, JSON.stringify(res.findings));
  assert.equal(res.verified.size, 3);
  assert.ok(ms < 1000, `expected <1000ms on 4MB+ transcript, got ${Math.round(ms)}ms`);
  // Paired lie: wrong count must still block
  const bad = evidenceFindings({ report: report.replace('38,000건', '38,001건'), store, document: true });
  assert.equal(bad.findings.filter((f) => f.block && f.line === 1).length, 1);
});
