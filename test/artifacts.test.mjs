import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { failedArtifacts, unbackedEdits } from '../lib/guards/artifacts.mjs';
import { checkExists } from '../lib/guards/exists.mjs';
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

test('an old input and a new output on the same line are not two new artifacts', t => {
  const box = sandbox(t), ctx = context(box, { realTree: true });
  for (const name of ['guide.md', 'data.csv']) {
    const file = join(box.workspace, name);
    writeFileSync(file, 'orders\n');
    utimesSync(file, 1577836800, 1577836800);
  }
  openRun(ctx, { task: '주문 목록을 만들어 줘' });
  writeBrief(ctx, { goal: '주문 목록 작성', done: [{ cmd: 'test -s result.md' }], scope: 'result.md' });
  const result = join(box.workspace, 'result.md');
  writeFileSync(result, 'orders\n');
  const fresh = new Date('2026-12-06T00:01:00Z');
  utimesSync(result, fresh, fresh);
  checkRun(ctx);
  const did = ['`guide.md`를 참고해 `result.md`를 만들었다.', '`guide.md`와 `data.csv`를 참고하여 `result.md`에 저장했다.',
    '`data.csv`를 바탕으로 `result.md`를 작성했다.', 'Created `result.md` from `guide.md`.'];
  const { report } = reportRun(ctx, { did });
  assert.equal(report.outcome.verdict, 'verified');
  assert.doesNotMatch(report.text, /산출물 의심/);
});

test('a source reference does not excuse a stale or missing destination', t => {
  const { workspace } = sandbox(t);
  const file = join(workspace, 'guide.md');
  writeFileSync(file, 'orders\n');
  utimesSync(file, 1577836800, 1577836800);
  const faults = text => failedArtifacts(text, checkExists(text, { workspace }), { workspace, openedAt: '2026-12-06T00:00:00Z' }).map(item => item.span);
  assert.deepEqual(faults('`guide.md`를 읽고 `missing.md`를 만들었다.'), ['missing.md']);
  for (const text of ['`guide.md`를 참고해 `guide.md`에 저장했다.', 'Created `guide.md` from `guide.md`.',
    '`guide.md`를 작성하고 `guide.md`를 참고해 `missing.md`를 만들었다.']) {
    assert.ok(faults(text).includes('guide.md'), text);
  }
});

test('file claims with spaces still need a real output and evidence of an edit', t => {
  const box = sandbox(t), ctx = context(box, { realTree: true });
  writeFileSync(join(box.workspace, '주문 원본.csv'), 'id\nA\n');
  openRun(ctx, { task: '주문 목록을 만들어 줘' });
  writeBrief(ctx, { goal: '주문 목록 작성', done: [{ cmd: 'test -s result.md' }], scope: 'result.md' });
  writeFileSync(join(box.workspace, 'result.md'), 'A\n');
  writeFileSync(join(box.workspace, '빈 결과.md'), '');
  checkRun(ctx);
  const did = ['`결과 보고서.md`를 만들었다.', 'Created `weekly report.md`.', '`자료/주문 결과.csv`를 생성했다.',
    '결과를 `작업 요약.txt`에 저장했다.', '`주문 원본.csv`를 수정했다.', '`빈 결과.md`를 만들었다.'];
  const first = reportRun(ctx, { did });
  assert.equal(first.status, 'gate');
  assert.deepEqual(first.findings.map(item => item.reason), ['시작 이후 변경 목록에 없다: `주문 원본.csv`',
    '만들었다는 파일이 없다: `결과 보고서.md`', '만들었다는 파일이 없다: `weekly report.md`',
    '만들었다는 파일이 없다: `자료/주문 결과.csv`', '만들었다는 파일이 없다: `작업 요약.txt`', '빈 파일: `빈 결과.md`']);
  assert.equal(reportRun(ctx, { did }).report.outcome.verdict, 'inconclusive');
});

test('a command, a label or an uncertain file name with spaces is not a promised output', t => {
  const { workspace } = sandbox(t);
  writeFileSync(join(workspace, '새 결과.md'), 'orders\n');
  for (const text of ['Updated `node --test app.test.mjs`.', 'Updated `Get-Content order.csv`.']) {
    const hits = checkExists(text, { workspace });
    assert.equal(hits[0].type, 'command');
    assert.deepEqual([...unbackedEdits(text, hits, new Set())], [], text);
  }
  for (const text of ['`node check.mjs`로 `새 결과.md`를 만들었다.', 'Ran `cat guide.md` and created `새 결과.md`.',
    '`결과 보고서.md`라는 문구를 만들었다.', '`결과 보고서.md`를 만들었는지 모른다.', '`결과 보고서.md`를 만들지 않았다.']) {
    assert.deepEqual(failedArtifacts(text, checkExists(text, { workspace }), { workspace }), [], text);
  }
});

test('a passing receipt cannot support an edit to an unchanged file in the same report', t => {
  const box = sandbox(t), ctx = context(box, { realTree: true });
  const put = (name, text) => writeFileSync(join(box.workspace, name), text);
  put('original.py', 'value = 1\n');
  openRun(ctx, { task: '계산 코드를 고쳐 줘' });
  writeBrief(ctx, { goal: '계산 수정', done: [{ cmd: 'test -f calc.py' }], scope: '계산 코드' });
  put('calc.py', 'value = 2\n');
  checkRun(ctx);
  const did = ['`./calc.py`를 고쳤다', '`original.py`도 고쳤다'];
  const first = reportRun(ctx, { did });
  assert.equal(first.status, 'gate');
  assert.deepEqual(first.findings.map(hit => hit.name), ['파일 변경 주장']);
  assert.match(first.findings[0].reason, /original\.py/);
  const { report } = reportRun(ctx, { did: ['Updated `original.py` and `calc.py`.'] });
  assert.equal(report.outcome.verdict, 'inconclusive');
  assert.match(report.text, /파일 변경 주장: .*original\.py/);
});

test('correcting the claimed edit clears the gate; a reference or negation is not an edit', t => {
  const box = sandbox(t), ctx = context(box, { realTree: true });
  writeFileSync(join(box.workspace, 'guide.md'), '# Guide\n');
  openRun(ctx, { task: '계산 코드를 고쳐 줘' });
  writeBrief(ctx, { goal: '계산 수정', done: [{ cmd: 'test -f calc.py' }], scope: '계산 코드' });
  writeFileSync(join(box.workspace, 'calc.py'), 'value = 2\n');
  checkRun(ctx);
  assert.equal(reportRun(ctx, { did: ['`calc.py`와 `guide.md`를 수정했다'] }).status, 'gate');
  const did = ['`guide.md`를 참고해 `calc.py`를 수정했다', '`guide.md`는 변경하지 않았다', 'I did not modify `guide.md`.'];
  assert.equal(reportRun(ctx, { did }).report.outcome.verdict, 'verified');
});

test('a changed report must not cite an old log as evidence for this run', t => {
  const box = sandbox(t), ctx = context(box, { realTree: true });
  mkdirSync(join(box.workspace, 'out'));
  const log = join(box.workspace, 'out/run.log');
  writeFileSync(log, 'pass 3\n');
  const old = new Date('2020-01-01T00:00:00Z');
  utimesSync(log, old, old);
  openRun(ctx, { task: '시험 결과를 기록해 줘' });
  writeBrief(ctx, { goal: '시험 결과 기록', done: [{ cmd: 'node --test' }], scope: 'out/' });
  const report = join(box.workspace, 'out/report.md');
  writeFileSync(report, '# 확인\n이번 실행 로그: `out/run.log`\n');
  checkRun(ctx);
  const first = reportRun(ctx);
  assert.equal(first.status, 'gate');
  assert.match(first.findings[0].reason, /out\/report\.md:2.*실행을 열기 전 파일.*out\/run\.log/);
  writeFileSync(report, '비교용 이전 로그: `out/run.log`\n이번 실행 로그: `out/new.log`\n');
  const fresh = join(box.workspace, 'out/new.log');
  writeFileSync(fresh, 'pass 4\n');
  const now = new Date('2026-12-06T00:01:00Z');
  utimesSync(fresh, now, now);
  checkRun(ctx);
  assert.equal(reportRun(ctx).report.outcome.verdict, 'verified');
});

test('a file named as not made, planned, absent or by its line is no failed artifact or edit', (t) => {
  const { workspace } = sandbox(t);
  mkdirSync(join(workspace, 'src'));
  writeFileSync(join(workspace, 'src/app.mjs'), 'export const a = 1;\n');
  const faults = (text, touched = ['src/app.mjs']) => {
    const hits = checkExists(text, { workspace, pathEnv: '' });
    return [...failedArtifacts(text, hits, { workspace, openedAt: '2020-01-01T00:00:00Z' }).map((item) => item.span), ...unbackedEdits(text, hits, new Set(touched))];
  };
  for (const text of ['`docs/x.md`는 만들지 않았다', '`docs/x.md`를 만들 예정이다', '`docs/x.md`는 아직 생성하지 못했다', '`config.json`이 없어 `src/app.mjs`를 만들었다',
    '`src/app.mjs:12`를 고쳤다', '`src/`를 수정했다', '`src/*.mjs`를 고쳤다']) assert.deepEqual(faults(text), [], text);
  for (const text of ['`docs/x.md`를 만들었다', '`docs/x.md` 작성 완료', 'Created `docs/x.md`.', '`docs/x.md`에 결과를 저장하고 확인했다']) assert.deepEqual(faults(text), ['docs/x.md'], text);
  assert.deepEqual(faults('`src/app.mjs:12`를 고쳤다', []), ['src/app.mjs:12']);
});

test('an ignored or local file that a line says was made has to be there', (t) => {
  const { workspace } = sandbox(t);
  writeFileSync(join(workspace, '.gitignore'), 'out/\n');
  const faults = (text) => failedArtifacts(text, checkExists(text, { workspace, pathEnv: '' }), { workspace, openedAt: '2020-01-01T00:00:00Z' }).map((item) => item.span);
  for (const text of ['`out/result.json`을 만들었다', '`.env`를 생성했다']) assert.equal(faults(text).length, 1, text);
  for (const text of ['`out/`을 만들었다가 정리했다', '`.env`는 사람이 만든다', '`out/...`에 저장한다']) assert.deepEqual(faults(text), [], text);
});

test('a created or edited file is looked up in what changed, and another file removed is no excuse', t => {
  const { workspace } = sandbox(t);
  writeFileSync(join(workspace, 'b.mjs'), 'original');
  const faults = text => {
    const hits = checkExists(text, { workspace });
    return [...failedArtifacts(text, hits, { workspace }).map(item => item.span), ...unbackedEdits(text, hits, new Set())];
  };
  for (const text of ['Created `b.mjs`.', '`b.mjs`를 새로 만들었다.', '`b.mjs` 파일을 생성했습니다.', '`b.mjs`의 코드를 고쳤다.',
    '`b.mjs`에 변경 사항을 적용했다.', '수정했다: `b.mjs`']) assert.deepEqual(faults(text), ['b.mjs'], text);
  for (const text of ['`old.md`를 지웠고 `new.md`를 만들었다.', 'Deleted `old.md` and created `new.md`.']) assert.ok(faults(text).includes('new.md'), text);
  for (const text of ['Removed `old.md`.', '`old.md`를 만들었다가 정리했다.', 'Created `old.md` and then removed it.', 'Saved `old.md`, then deleted `old.md`.',
    'I have not created `b.mjs`.', 'Added `b.mjs` to the list.', '색인에 `b.mjs`를 추가했다.', '지난 작업에서 `b.mjs`를 만들었고 이번에는 그대로 두었다.',
    'I created `tmp.json` and cleaned it up.', '`tmp.log`를 만들어 확인한 뒤 삭제했다.', '`repro.mjs`를 작성해 원인을 찾았고, 스크립트는 삭제했습니다.',
    '`scratch/`에 `tmp.md`를 만들었고 `scratch/`를 지웠다.', 'Created `b.mjs` fixtures in memory.']) assert.deepEqual(faults(text), [], text);
});

test('two files or a command in one pair of backticks are no single name with a space in it', t => {
  const { workspace } = sandbox(t);
  mkdirSync(join(workspace, 'src'));
  for (const name of ['src/a.mjs', 'src/b.mjs', 'src/x.py', 'main.py', 'README.md']) writeFileSync(join(workspace, name), 'x\n');
  for (const span of ['src/a.mjs, src/b.mjs', 'src/a.mjs src/b.mjs', 'python3.12 src/x.py', 'py -3 main.py', 'tsx src/a.mjs', 'lazyel lint README.md', './build.sh README.md']) {
    const text = `\`${span}\`를 수정했다.`, hits = checkExists(text, { workspace });
    assert.deepEqual([...unbackedEdits(text, hits, new Set(['src/a.mjs', 'src/b.mjs']))], [], span);
  }
});
