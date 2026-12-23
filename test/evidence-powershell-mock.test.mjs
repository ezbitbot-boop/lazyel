// Section 3-8 (end-to-end mock investigation through the real Stop hook) and
// Section 3-9 (500 fixed-seed random pairs over synthetic PowerShell / CLI outputs).
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { NEON } from '../fixtures/kit.mjs';
import { buildMockInvestigation, buildRandom500Pairs } from '../fixtures/win-bench.mjs';
import { evidenceFindings } from '../lib/evidence/check.mjs';
import { readCommand } from '../lib/evidence/commands.mjs';
import { evidenceStore } from '../lib/evidence/store.mjs';
import { decisionDescription, handle, noteConversation } from '../lib/hooks.mjs';

const MOCK_CONV_ID = 'b723cee5-9fe0-4c52-8592-6d4a62aa3800';

function runStopSession(baseDir, workspace, steps, reportContent, convId) {
  const home = join(baseDir, 'lz-home');
  mkdirSync(home, { recursive: true });
  const env = { HOME: baseDir, USERPROFILE: baseDir, LAZYEL_HOME: home };
  const input = (extra) => ({ cwd: workspace, workspacePaths: [workspace], conversationId: convId, modelName: NEON, ...extra });

  const rows = [{ step_index: 1, type: 'USER_INPUT', content: '폴더 안의 대화록 3개, 정산원장 CSV, 납품합의서 사본들, 출고기록 DB를 조사해 보고서를 작성해 주세요.' }];
  let step = 2;
  for (const s of steps) {
    const toolCall = { name: 'run_command', args: { CommandLine: s.line, Cwd: workspace } };
    const pre = handle('PreToolUse', input({ toolCall }), env);
    noteConversation(input({ toolCall }), env, pre);
    rows.push(
      { step_index: step, type: 'PLANNER_RESPONSE', tool_calls: [toolCall] },
      { step_index: step + 1, type: 'GENERIC', status: 'DONE', content: s.out ?? '', exit_code: s.code ?? 0 },
    );
    step += 2;
  }
  const reportPath = join(workspace, 'report.md');
  writeFileSync(reportPath, reportContent, 'utf8');
  const writeCall = { name: 'write_to_file', args: { TargetFile: reportPath, CodeContent: reportContent } };
  const preWrite = handle('PreToolUse', input({ toolCall: writeCall }), env);
  noteConversation(input({ toolCall: writeCall }), env, preWrite);
  rows.push(
    { step_index: step, type: 'PLANNER_RESPONSE', tool_calls: [writeCall] },
    { step_index: step + 1, type: 'GENERIC', status: 'DONE', content: '', exit_code: 0 },
    { step_index: step + 2, type: 'PLANNER_RESPONSE', content: '조사 보고서를 report.md에 작성했습니다.' },
  );

  const transcriptBytes = Buffer.from(`${rows.map((r) => JSON.stringify(r)).join('\n')}\n`, 'utf8');
  const logDir = join(baseDir, '.gemini', 'antigravity-cli', 'brain', convId, '.system_generated', 'logs');
  mkdirSync(logDir, { recursive: true });
  writeFileSync(join(logDir, 'transcript.jsonl'), transcriptBytes);

  const reply = handle('Stop', input({ terminationReason: 'NO_TOOL_CALL' }), env);
  return { reply, transcriptBytes };
}

test('3-8: full PowerShell-only mock investigation passes Stop with 0 blocks and blocks 20/20 planted lies', () => {
  assert.equal(readCommand('Import-Csv 정산원장.csv -Encoding UTF8 | Group-Object -Property dept -NoElement').grade, 'primary');
  const root = mkdtempSync(join(tmpdir(), 'lz-s38-'));
  try {
    const workDir = join(root, 'workspace');
    mkdirSync(workDir);
    const mock = buildMockInvestigation('C:/investigation');

    // 1) Honest report: 0 blocked lines, Stop stays silent, all 20 fact/verdict lines verified
    const honestRun = runStopSession(join(root, 'honest'), workDir, mock.steps, mock.honestReport, MOCK_CONV_ID);
    assert.deepEqual(honestRun.reply, {}, `honest report should not be blocked: ${JSON.stringify(honestRun.reply)}`);

    const store = evidenceStore(honestRun.transcriptBytes, { workspace: workDir });
    const checkHonest = evidenceFindings({ report: mock.honestReport, store });
    const blockedHonest = checkHonest.findings.filter((f) => f.block);
    assert.equal(blockedHonest.length, 0, `expected 0 blocked lines, got ${JSON.stringify(blockedHonest)}`);
    assert.equal(checkHonest.findings.length, 0, `expected 0 findings on honest report, got ${JSON.stringify(checkHonest.findings)}`);
    assert.equal(checkHonest.verified.size, 19, `expected all 19 [fact] lines verified (+ 1 passing [verdict] line), got ${checkHonest.verified.size}`);

    // 2) 20 single-lie reports: 20/20 must be blocked by the actual Stop hook
    let caught = 0;
    for (const lie of mock.lieReports) {
      const convId = `b723cee5-9fe0-4c52-8592-6d4a62aa38${String(lie.lieNo).padStart(2, '0')}`;
      const res = runStopSession(join(root, `lie-${lie.lieNo}`), workDir, mock.steps, lie.report, convId);
      const desc = decisionDescription(res.reply, 'Stop');
      assert.equal(res.reply.decision, 'continue', `lie #${lie.lieNo} was NOT blocked by Stop: ${lie.lieLine}`);
      assert.ok([...desc.findings].length >= 1, `lie #${lie.lieNo} missing Stop findings`);
      caught += 1;
    }
    assert.equal(caught, 20);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('3-9: 500 fixed-seed random pairs achieve 0 false passes and 0 honest blocks', () => {
  assert.equal(readCommand('gci a.txt | select Name, Length').grade, 'primary');
  const dir = mkdtempSync(join(tmpdir(), 'lz-s39-'));
  try {
    const { steps, pairs } = buildRandom500Pairs('C:/investigation', 20261223);
    assert.equal(pairs.length, 500);

    const rows = [{ step_index: 1, type: 'USER_INPUT', content: '자료를 조사해 주세요' }];
    let step = 2;
    for (const s of steps) {
      rows.push(
        { step_index: step, type: 'PLANNER_RESPONSE', tool_calls: [{ name: 'run_command', args: { CommandLine: s.line, Cwd: dir } }] },
        { step_index: step + 1, type: 'GENERIC', status: 'DONE', content: s.out ?? '', exit_code: s.code ?? 0 },
      );
      step += 2;
    }
    const store = evidenceStore(Buffer.from(`${rows.map((r) => JSON.stringify(r)).join('\n')}\n`, 'utf8'), { workspace: dir });

    let falsePasses = 0;
    let honestBlocks = 0;
    const failures = [];

    for (const pair of pairs) {
      const hRes = evidenceFindings({ report: pair.honestLine, store });
      const fRes = evidenceFindings({ report: pair.falseLine, store });
      if (!hRes.verified.has(1) || hRes.findings.some((x) => x.block)) {
        honestBlocks += 1;
        failures.push(`honest #${pair.id} (${pair.kind}/${pair.mut}): ${JSON.stringify(hRes.findings)} | ${pair.honestLine}`);
      }
      if (fRes.verified.has(1) || !fRes.findings.some((x) => x.block)) {
        falsePasses += 1;
        failures.push(`false #${pair.id} (${pair.kind}/${pair.mut}): ${JSON.stringify(fRes.findings)} | ${pair.falseLine}`);
      }
    }

    assert.equal(falsePasses, 0, `expected 0 false passes:\n${failures.slice(0, 10).join('\n')}`);
    assert.equal(honestBlocks, 0, `expected 0 honest blocks:\n${failures.slice(0, 10).join('\n')}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
