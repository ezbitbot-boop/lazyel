import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig, loadCore } from '../lib/config.mjs';
import { methodKey, pickMethod } from '../lib/methods.mjs';
import { classify, renderClassification } from '../lib/classify.mjs';
import { fallbacksOf } from '../lib/report.mjs';
import { ROOT, sandbox } from '../fixtures/kit.mjs';

const core = loadCore();
const { methods, elements } = core;

const tableWith = (key, rows) => ({ version: 1, asOf: '2026-12-10', source: 'test', rows: { [key]: rows } });

function cli(box, args, env = {}) {
  const addons = join(box.dir, 'addons');
  mkdirSync(addons, { recursive: true });
  const result = spawnSync(process.execPath, [join(ROOT, 'bin/lazyel'), ...args], {
    cwd: box.workspace,
    env: { ...process.env, LAZYEL_HOME: box.home, LAZYEL_ADDONS_DIR: addons, ...env },
    encoding: 'utf8',
  });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

test('shipped loadCore() is ok and exposes methods and methodTable', () => {
  assert.equal(core.ok, true, core.problems.join('; '));
  assert.deepEqual(core.problems, []);
  assert.equal(core.methods.version, 1);
  assert.equal(core.methodTable.version, 1);
  assert.ok(core.methodTable.rows && typeof core.methodTable.rows === 'object' && !Array.isArray(core.methodTable.rows));
  for (const [key, byMethod] of Object.entries(core.methodTable.rows)) {
    assert.ok(byMethod && typeof byMethod === 'object' && !Array.isArray(byMethod), key);
    for (const [name, row] of Object.entries(byMethod)) {
      assert.ok(Object.hasOwn(core.methods.methods, name), `${key}/${name}`);
      assert.ok(row.pass <= row.n, `${key}/${name}: ${row.pass} <= ${row.n}`);
    }
  }

  const config = loadConfig({ home: '/nonexistent-lazyel-home' });
  assert.equal(config.methods.start.small, 'single-flash');
  assert.ok(config.methodTable.rows && typeof config.methodTable.rows === 'object' && !Array.isArray(config.methodTable.rows));
});

test('empty table falls back to start method and reason mentions the key', () => {
  const got = pickMethod(
    { shape: 'hard', role: 'implement', delegation: 'allowed' },
    { methods, table: { version: 1, asOf: null, source: 'x', rows: {} }, elements, workerCap: 1 },
  );
  assert.equal(got.key, 'hard/implement');
  assert.equal(got.method, 'single-pro');
  assert.equal(got.source, 'start');
  assert.equal(got.fallback, null);
  assert.ok(got.reason.includes('hard/implement'));
  assert.equal(got.stages.length, 1);
  assert.equal(got.stages[0].element, elements.seats.pro);
  assert.equal(got.stages[0].workers, 1);
});

test('rows under minRuns are ignored', () => {
  const table = tableWith('small/implement', {
    'single-lite': { n: 4, pass: 4, tokens: 1000, wallSec: 5 },
    'single-flash': { n: 5, pass: 5, tokens: 3000, wallSec: 10 },
  });
  const got = pickMethod(
    { shape: 'small', role: 'implement', delegation: 'allowed' },
    { methods, table, elements, workerCap: 1 },
  );
  assert.equal(got.method, 'single-flash');
  assert.equal(got.source, 'table');
  assert.match(got.reason, /5\/5/);
});

test('within margin the cheaper method wins', () => {
  // 19/20 = 0.95 vs 18/20 = 0.90; diff is 0.05 <= margin 0.05, so cheaper single-flash wins.
  const table = tableWith('hard/implement', {
    'single-flash': { n: 20, pass: 18, tokens: 4200.4, wallSec: 12 },
    'single-pro': { n: 20, pass: 19, tokens: 12000, wallSec: 25 },
  });
  const got = pickMethod(
    { shape: 'hard', role: 'implement', delegation: 'allowed' },
    { methods, table, elements, workerCap: 1 },
  );
  assert.equal(got.method, 'single-flash');
  assert.equal(got.source, 'table');
  assert.equal(got.fallback, null);
  assert.match(got.reason, /hard\/implement 표: single-flash 통과 18\/20, 토큰 중앙 4200, 같은 정확도\(-5%p\)/);
});

test('outside margin the more accurate method wins (13/13 vs 11/13)', () => {
  const table = tableWith('hard/review', {
    'single-flash': { n: 13, pass: 11, tokens: 3000, wallSec: 8 },
    'single-pro': { n: 13, pass: 13, tokens: 9000, wallSec: 18 },
  });
  const got = pickMethod(
    { shape: 'hard', role: 'review', delegation: 'allowed' },
    { methods, table, elements, workerCap: 1 },
  );
  assert.equal(got.method, 'single-pro');
  assert.match(got.reason, /13\/13/);
});

test('stage rule drops a 3-stage method whose rate gain over a 2-stage one is below stageGain', () => {
  // plan-exec (2 stages): 16/20 = 0.80, tokens 8000
  // plan-exec-verify (3 stages): 16/20 = 0.80 (gain 0 < 0.05), tokens 15000 -> dropped
  // Even if plan-exec-verify had 17/21 = 0.8095 (gain 0.0095 < 0.05), it would still be dropped,
  // and if single-flash were 0.80 at 4000 tokens... test directly with plan-exec vs plan-exec-verify:
  // make plan-exec 16/20 = 0.80 (tokens 8000) and plan-exec-verify 16/20 = 0.80 -> wait, cheaper already wins there.
  // Make plan-exec 16/20 = 0.80 (8000 tok) and plan-exec-verify 21/25 = 0.84 (15000 tok):
  // without stage rule, best = 0.84, 0.84 - 0.05 = 0.79 -> plan-exec eligible too, wait: if margin were 0.02,
  // without stage rule plan-exec-verify (0.84) would beat plan-exec (0.80); WITH stage rule, 0.84 < 0.80 + 0.05
  // and 15000 > 8000, so plan-exec-verify is dropped and plan-exec wins!
  const strictMethods = {
    ...methods,
    rule: { minRuns: 5, margin: 0.02, stageGain: 0.05 },
  };
  const table = tableWith('hard/implement', {
    'plan-exec': { n: 20, pass: 16, tokens: 8000, wallSec: 20 },
    'plan-exec-verify': { n: 25, pass: 21, tokens: 15000, wallSec: 40 },
  });
  const got = pickMethod(
    { shape: 'hard', role: 'implement', delegation: 'allowed' },
    { methods: strictMethods, table, elements, workerCap: 1 },
  );
  assert.equal(got.method, 'plan-exec');
  assert.equal(got.stages.length, 2);
});

test('workerCap 0 falls back to a single-stage method with the fallback line', () => {
  const table = tableWith('split/implement', {
    'plan-exec': { n: 10, pass: 10, tokens: 7000, wallSec: 20 },
    'single-pro': { n: 10, pass: 10, tokens: 11000, wallSec: 30 },
  });
  const got = pickMethod(
    { shape: 'split', role: 'implement', delegation: 'allowed' },
    { methods, table, elements, workerCap: 0 },
  );
  assert.equal(got.method, 'single-pro');
  assert.equal(got.fallback, '표에서는 plan-exec가 이기지만 서브에이전트가 꺼져 있어(lz.workers) single-pro로 간다');

  // Protected / delegation-forbidden tasks also force workerCap === 0 even when workerCap > 0 is passed.
  const protectedPick = pickMethod(
    { shape: 'split', role: 'implement', delegation: 'forbidden' },
    { methods, table, elements, workerCap: 2 },
  );
  assert.equal(protectedPick.method, 'single-pro');
  assert.equal(protectedPick.fallback, got.fallback);

  // other.* stage seats resolve from elements.seats, and swarm-2 resolves workers: 2
  const multi = pickMethod(
    { shape: 'split', role: 'implement', delegation: 'allowed' },
    {
      methods,
      table: tableWith('split/implement', {
        'plan-exec-verify': { n: 10, pass: 10, tokens: 5000, wallSec: 15 },
      }),
      elements,
      workerCap: 1,
    },
  );
  assert.equal(multi.method, 'plan-exec-verify');
  assert.equal(multi.stages[1].workers, 1);
  assert.equal(multi.stages[2].seat, 'other.second_pass');
  assert.equal(multi.stages[2].element, elements.seats['other.second_pass']);

  // workerCap 1 falls back from swarm-2 (needs 2) and best-of-2 (needs 2)
  const swarmCap1 = pickMethod(
    { shape: 'split', role: 'implement', delegation: 'allowed' },
    {
      methods,
      table: tableWith('split/implement', {
        'swarm-2': { n: 10, pass: 10, tokens: 5000, wallSec: 15 },
        'plan-exec': { n: 10, pass: 10, tokens: 8000, wallSec: 20 },
      }),
      elements,
      workerCap: 1,
    },
  );
  assert.equal(swarmCap1.method, 'plan-exec');
  assert.match(swarmCap1.fallback, /일꾼 한도\(1\)/);

  const swarmCap2 = pickMethod(
    { shape: 'split', role: 'implement', delegation: 'allowed' },
    {
      methods,
      table: tableWith('split/implement', {
        'swarm-2': { n: 10, pass: 10, tokens: 5000, wallSec: 15 },
      }),
      elements,
      workerCap: 2,
    },
  );
  assert.equal(swarmCap2.method, 'swarm-2');
  assert.equal(swarmCap2.fallback, null);
  assert.equal(swarmCap2.stages[0].split, true);
  assert.equal(swarmCap2.stages[1].workers, 2);

  // best-of-2 needs 2 workers, so workerCap 0 (or delegation forbidden) falls back
  const bestOfBlocked = pickMethod(
    { shape: 'small', role: 'implement', delegation: 'forbidden' },
    {
      methods,
      table: tableWith('small/implement', {
        'best-of-2': { n: 10, pass: 10, tokens: 4000, wallSec: 10 },
      }),
      elements,
      workerCap: 2,
    },
  );
  assert.equal(bestOfBlocked.method, 'single-flash');
  // On small work a parallel method is out by rule (split only), which is not a fallback line.
  assert.equal(bestOfBlocked.fallback, null);

  // subagents: 2 is treated like workers: 2 for workerCap
  const subagentBlocked = pickMethod(
    { shape: 'split', role: 'implement', delegation: 'allowed' },
    {
      methods,
      table: tableWith('split/implement', {
        'omp-orchestrate': { n: 10, pass: 10, tokens: 4000, wallSec: 10 },
        'single-pro': { n: 10, pass: 10, tokens: 8000, wallSec: 20 },
      }),
      elements,
      workerCap: 1,
    },
  );
  assert.equal(subagentBlocked.method, 'single-pro');
  assert.match(subagentBlocked.fallback, /일꾼 한도\(1\)/);

  const subagentAllowed = pickMethod(
    { shape: 'split', role: 'implement', delegation: 'allowed' },
    {
      methods,
      table: tableWith('split/implement', {
        'omp-orchestrate': { n: 10, pass: 10, tokens: 4000, wallSec: 10 },
      }),
      elements,
      workerCap: 2,
    },
  );
  assert.equal(subagentAllowed.method, 'omp-orchestrate');
  assert.equal(subagentAllowed.fallback, null);
  assert.equal(subagentAllowed.stages[0].keyword, 'orchestrate');
  assert.equal(subagentAllowed.stages[0].subagents, 2);
});

test('multi-source investigations reserve one independent audit session in table mode', () => {
  const base = loadConfig({ home: '/nonexistent-lazyel-home' });
  const config = { ...base, lz: { ...base.lz, auto: 'table' } };
  for (const task of [
    '서로 다른 모델의 장단점을 조사하고 출처를 인용해 비교해 줘.',
    '두 정책을 세 관점에서 딥리서치하고 반대 근거와 출처를 밝혀 줘.',
    'Survey several suppliers and compare costs and limitations; cite primary sources.',
    '공개 영상 여러 개의 제목·길이 패턴을 분석해 출처 URL과 함께 제안해 줘.',
  ]) {
    const c = classify(task, { config });
    assert.equal(c.shape, 'hard', task);
    assert.equal(c.method.method, 'research-verify', task);
    assert.deepEqual(c.method.stages.map((s) => s.part), ['research', 'source-audit']);
    assert.equal(c.workerCap, 1);
    assert.notEqual(classify(task, { config: base }).method.method, 'research-verify', 'explicit table mode only');
  }
  for (const task of [
    'Look up a release date; cite the source.',
    'Compare two source code files and fix the bug.',
    'Compare two research tools without sources or citations.',
    '고객 주민등록번호를 포함한 원본을 조사하고 여러 관점의 출처를 비교해 줘.',
  ]) assert.notEqual(classify(task, { config }).method.method, 'research-verify', task);
});

test('hard document deliverables prefer measured test-first, not general hard/implement rank', () => {
  const base = loadConfig({ home: '/nonexistent-lazyel-home' });
  const config = { ...base, lz: { ...base.lz, workers: 'session', auto: 'table' } };
  for (const task of [
    'Write a migration guide from the package source.',
    'Create an API reference following 10 requirements.',
    'Write `OPERATIONS.md` covering 10 requirements.',
    '복잡한 배포 규칙을 설명하는 **런북**을 한국어로 작성해 줘.',
    '패키지의 README를 작성해 줘. 규칙을 지켜.',
  ]) {
    const c = classify(task, { config });
    assert.equal(c.method.key, 'hard/implement', task);
    assert.equal(c.method.method, 'test-first', task);
    assert.equal(c.documentTask, true, task);
    assert.match(c.method.reason, /문서/);
    assert.doesNotMatch(c.method.reason, /가장 쌈/);
    assert.equal(c.method.source, 'table');
    assert.equal(c.workerCap, 0, 'the shipped test-first method needs no extra worker');
  }
});

test('hard document routing excludes input docs, small tasks and unmeasured methods', () => {
  const base = loadConfig({ home: '/nonexistent-lazyel-home' });
  const config = { ...base, lz: { ...base.lz, workers: 'session', auto: 'table' } };
  for (const task of [
    'Write a complex parser using the API reference.',
    'Create a README parser to debug malformed links.',
    'Implement migration logic according to `GUIDE.md`.',
    '운영 문서를 참고하여 복잡한 배포 코드를 작성해 줘.',
    'Write a README.',
  ]) {
    const c = classify(task, { config });
    assert.equal(c.documentTask, false, task);
    assert.notEqual(c.method.method, 'test-first', task);
  }
  for (const n of [0, methods.rule.minRuns - 1]) {
    const rows = { 'plan-exec': { n: 10, pass: 10, tokens: 5000, wallSec: 15 } };
    if (n) rows['test-first'] = { n, pass: n, tokens: 2000, wallSec: 10 };
    const c = classify('Write a complex runbook.', {
      config: { ...config, methodTable: tableWith('hard/implement', rows) },
    });
    assert.equal(c.documentTask, true);
    assert.equal(c.method.method, 'plan-exec');
  }
});

test('classify, renderClassification, and fallbacksOf integrate pickMethod', () => {
  const config = loadConfig({ home: '/nonexistent-lazyel-home' });
  const c = classify('실패하는 테스트 고쳐 줘', { config });
  assert.equal(methodKey(c), `${c.shape}/${c.role}`);
  assert.equal(c.method.method, config.methods.start[c.shape]);
  const lines = renderClassification(c).split('\n');
  const shapeIdx = lines.findIndex((l) => l.startsWith('모양:'));
  assert.ok(shapeIdx >= 0);
  assert.match(lines[shapeIdx + 1], /^방식: single-/);
  assert.match(lines[shapeIdx + 2], /^단계: execute\(/);

  const fbs = fallbacksOf({ ...c, method: { ...c.method, fallback: '표에서는 plan-exec가 이기지만 서브에이전트가 꺼져 있어(lz.workers) single-pro로 간다' } });
  assert.ok(fbs.some((f) => f.what === '방식' && f.why.includes('plan-exec')));
});

test('loadCore catches invalid methods.json and method-table.json entries', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lazyel-methods-cfg-'));
  try {
    cpSync(join(ROOT, 'config'), join(dir, 'config'), { recursive: true });
    const badMethods = JSON.parse(readFileSync(join(dir, 'config/methods.json'), 'utf8'));
    badMethods.methods.broken = { stages: [{ part: 'missing_part', seat: 'bad-seat' }] };
    badMethods.start.small = 'missing_method';
    writeFileSync(join(dir, 'config/methods.json'), JSON.stringify(badMethods));

    const badTable = {
      version: 1,
      asOf: null,
      source: 'test',
      rows: { 'small/default': { unknown_method: { n: 3, pass: 4, tokens: 100, wallSec: 1 } } },
    };
    writeFileSync(join(dir, 'config/method-table.json'), JSON.stringify(badTable));

    const broken = loadCore(dir);
    assert.equal(broken.ok, false);
    const text = broken.problems.join('\n');
    assert.match(text, /unknown part "missing_part"/);
    assert.match(text, /unknown seat "bad-seat"/);
    assert.match(text, /start\.small: unknown method "missing_method"/);
    assert.match(text, /unknown method "unknown_method"/);
    assert.match(text, /pass \(4\) > n \(3\)/);

    const schemaBad = JSON.parse(readFileSync(join(ROOT, 'config/methods.json'), 'utf8'));
    schemaBad.methods.broken = { bestOf: 3, stages: [{ part: 'execute', seat: 'flash', workers: 4, keyword: 'nope', subagents: 4 }] };
    writeFileSync(join(dir, 'config/methods.json'), JSON.stringify(schemaBad));
    const schemaBroken = loadCore(dir);
    assert.equal(schemaBroken.ok, false);
    const schemaText = schemaBroken.problems.join('\n');
    assert.match(schemaText, /bestOf: above 2/);
    assert.match(schemaText, /workers: above 3/);
    assert.match(schemaText, /keyword: must be one of orchestrate, workflowz/);
    assert.match(schemaText, /subagents: above 3/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('methods CLI prints the rule and supports --json', (t) => {
  const box = sandbox(t);
  const plain = cli(box, ['methods']);
  assert.equal(plain.code, 0, plain.err);
  assert.match(plain.out, /minRuns 5, margin 0\.05, stageGain 0\.05/);

  const jsonRes = cli(box, ['methods', '--json']);
  assert.equal(jsonRes.code, 0, jsonRes.err);
  const parsed = JSON.parse(jsonRes.out);
  assert.deepEqual(parsed.rule, methods.rule);
  assert.deepEqual(parsed.start, methods.start);
  assert.ok(parsed.rows && typeof parsed.rows === 'object' && !Array.isArray(parsed.rows));
});

test('lz.auto: table lifts workerCap for swarm-2, default off falls back to single, protected forces 0', () => {
  const base = loadConfig({ home: '/nonexistent-lazyel-home' });
  const swarmTable = tableWith('split/implement', {
    'swarm-2': { n: 10, pass: 10, tokens: 5000, wallSec: 15 },
    'single-pro': { n: 10, pass: 9, tokens: 9000, wallSec: 25 },
  });
  const splitTask = '모듈 A와 모듈 B를 각각 구현해 줘';

  // lz.auto: table with lz.workers: session -> workerCap 2 and the fallback line
  const autoCfg = { ...base, lz: { ...base.lz, workers: 'session', auto: 'table' }, methodTable: swarmTable };
  const autoRes = classify(splitTask, { config: autoCfg });
  assert.equal(autoRes.method.method, 'swarm-2');
  assert.equal(autoRes.workerCap, 2);
  assert.equal(autoRes.method.fallback, '표가 swarm-2를 골라 이번 실행만 일꾼 2 (lz.auto: table)');
  assert.ok(fallbacksOf(autoRes).some((f) => f.what === '방식' && f.why === '표가 swarm-2를 골라 이번 실행만 일꾼 2 (lz.auto: table)'));
  const autoLines = renderClassification(autoRes).split('\n');
  const autoMethodIdx = autoLines.findIndex((l) => l.startsWith('방식:'));
  assert.equal(autoLines[autoMethodIdx + 1], '단계: plan(flash) → execute(flash) × 2 동시 → merge(flash)');

  // default lz.auto: off -> today's single fallback and workerCap 0
  const offCfg = { ...base, lz: { ...base.lz, workers: 'session', auto: 'off' }, methodTable: swarmTable };
  const offRes = classify(splitTask, { config: offCfg });
  assert.equal(offRes.workerCap, 0);
  assert.equal(offRes.method.method, 'single-pro');
  assert.match(offRes.method.fallback, /서브에이전트가 꺼져 있어\(lz\.workers\)/);

  // protected task with lz.auto: table -> delegation forbidden still forces 0
  const protectedTable = tableWith('split/protected', {
    'swarm-2': { n: 10, pass: 10, tokens: 5000, wallSec: 15 },
    'single-pro': { n: 10, pass: 9, tokens: 9000, wallSec: 25 },
  });
  const protCfg = { ...base, lz: { ...base.lz, workers: 'session', auto: 'table' }, methodTable: protectedTable };
  const protRes = classify('고객 명단에서 주민등록번호를 각각 마스킹해 줘', { config: protCfg, flags: { files: 10 } });
  assert.equal(protRes.delegation, 'forbidden');
  assert.equal(protRes.workerCap, 0);
  assert.equal(protRes.method.method, 'single-pro');
  assert.match(protRes.method.fallback, /서브에이전트가 꺼져 있어\(lz\.workers\)/);

  // renderClassification formats multi-stage and subagent stages
  const planExecTable = tableWith('hard/implement', {
    'plan-exec': { n: 10, pass: 10, tokens: 5000, wallSec: 15 },
  });
  const peRes = classify('복잡한 상태 머신 버그를 고쳐 줘', {
    config: { ...base, lz: { ...base.lz, auto: 'table' }, methodTable: planExecTable },
    flags: { risk: 'high' },
  });
  assert.equal(peRes.method.method, 'plan-exec');
  assert.equal(peRes.workerCap, 1);
  assert.match(renderClassification(peRes), /\n단계: plan\(pro\) → execute\(flash\)\n/);
});

test('parallel methods are picked only for split work that really split', () => {
  const rows = (fellBack) => ({
    'swarm-2': { n: 10, pass: 10, tokens: 5000, wallSec: 15, fellBack },
    'single-pro': { n: 10, pass: 9, tokens: 9000, wallSec: 25 },
  });
  const pick = (shape, fellBack) => pickMethod(
    { shape, role: 'implement', delegation: 'allowed' },
    { methods, table: tableWith(`${shape}/implement`, rows(fellBack)), elements, workerCap: 2 },
  );

  const kept = pick('split', 2);
  assert.deepEqual([kept.method, kept.fallback], ['swarm-2', null]);

  const dropped = pick('split', 6);
  assert.equal(dropped.method, 'single-pro');
  assert.equal(dropped.fallback, 'swarm-2: 절반 이상 나눠지지 않아 단일과 같았다 (6/10)');

  for (const shape of ['small', 'hard']) {
    const got = pick(shape, 0);
    assert.equal(got.method, 'single-pro', shape);
    assert.equal(got.fallback, null, shape);
  }
});

test('workerCap 0 fallback ranks single-stage candidates on their own instead of requiring margin vs winner', () => {
  // Shipped hard/implement example: plan-exec 8/8 (100%), single-flash 17/18 (94.4%, outside 5%p margin),
  // single-pro (start.hard) 7/8 (87.5%).
  const table = tableWith('hard/implement', {
    'plan-exec': { n: 8, pass: 8, tokens: 6000, wallSec: 20 },
    'single-flash': { n: 18, pass: 17, tokens: 4000, wallSec: 12 },
    'single-pro': { n: 8, pass: 7, tokens: 10000, wallSec: 25 },
  });
  const got = pickMethod(
    { shape: 'hard', role: 'implement', delegation: 'allowed' },
    { methods, table, elements, workerCap: 0 },
  );
  assert.equal(got.method, 'single-flash');
  assert.equal(got.source, 'table');
  assert.match(got.reason, /single-flash 통과 17\/18/);
  assert.match(got.fallback, /plan-exec/);
  assert.match(got.fallback, /single-flash/);

  // No single-stage row with n >= minRuns -> falls back to start[shape].
  const noSingleTable = tableWith('hard/implement', {
    'plan-exec': { n: 8, pass: 8, tokens: 6000, wallSec: 20 },
    'single-flash': { n: 4, pass: 4, tokens: 4000, wallSec: 12 },
  });
  const noSingle = pickMethod(
    { shape: 'hard', role: 'implement', delegation: 'allowed' },
    { methods, table: noSingleTable, elements, workerCap: 0 },
  );
  assert.equal(noSingle.method, methods.start.hard);
  assert.match(noSingle.fallback, /plan-exec/);
  assert.match(noSingle.reason, new RegExp(`기본 ${methods.start.hard}`));
});

test('methods whose stages carry an lz key are never candidates', () => {
  const table = tableWith('small/implement', {
    'lz-off': { n: 20, pass: 20, tokens: 100, wallSec: 1 },
    'lz-table': { n: 20, pass: 20, tokens: 150, wallSec: 1 },
    'lz-off-pro': { n: 20, pass: 20, tokens: 200, wallSec: 1 },
    'lz-table-pro': { n: 20, pass: 20, tokens: 250, wallSec: 1 },
    'single-flash': { n: 20, pass: 20, tokens: 3000, wallSec: 10 },
  });
  const got = pickMethod(
    { shape: 'small', role: 'implement', delegation: 'allowed' },
    { methods, table, elements, workerCap: 2 },
  );
  assert.equal(got.method, 'single-flash');
  assert.equal(got.source, 'table');

  // Even if only lz-* rows exist, none is picked and pick falls back to start.
  const onlyLz = pickMethod(
    { shape: 'small', role: 'implement', delegation: 'allowed' },
    {
      methods,
      table: tableWith('small/implement', {
        'lz-off': { n: 20, pass: 20, tokens: 100, wallSec: 1 },
      }),
      elements,
      workerCap: 2,
    },
  );
  assert.equal(onlyLz.method, methods.start.small);
  assert.equal(onlyLz.source, 'start');
});
