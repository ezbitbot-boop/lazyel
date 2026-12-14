import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkRun, openRun, reportRun, writeBrief } from '../lib/run.mjs';
import { context, fakeExec, sandbox } from '../fixtures/kit.mjs';

test('the report names an empty produced file and an evidence file older than the run', (t) => {
  const box = sandbox(t);
  mkdirSync(join(box.workspace, 'out'), { recursive: true });
  writeFileSync(join(box.workspace, 'out/old.log'), 'pass 3\n');
  // The test context's clock opens runs on 2026-12-06; these files are from long before.
  const longAgo = new Date('2020-01-01T00:00:00Z');
  utimesSync(join(box.workspace, 'out/old.log'), longAgo, longAgo);
  writeFileSync(join(box.workspace, 'out/stale-but-only-read.md'), '# notes\n');
  utimesSync(join(box.workspace, 'out/stale-but-only-read.md'), longAgo, longAgo);

  const ctx = context(box, { exec: fakeExec([{ exit: 0, output: 'ok\n' }]) });
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, { goal: '테스트가 통과한다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'out/' });
  writeFileSync(join(box.workspace, 'out/result.json'), '');
  writeFileSync(join(box.workspace, 'out/fresh.log'), 'pass 3\n');
  checkRun(ctx);
  const did = [
    '결과를 `out/result.json`에 저장했다',
    '시험 기록을 `out/old.log`와 `out/fresh.log`에 남겼다',
    '`out/stale-but-only-read.md`를 참고했다',
  ];
  assert.equal(reportRun(ctx, { did }).status, 'gate');
  const { report } = reportRun(ctx, { did });
  assert.match(report.text, /기계 확인: 존재 4개 중 0개 없음, 슬롭 0건, 산출물 의심 2건\n- 빈 파일: `out\/result\.json`\n- 실행을 열기 전 파일: `out\/old\.log`\n/);
});
