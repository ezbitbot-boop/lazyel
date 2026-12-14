import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { MASK, blindPlan, redact } from '../lib/blind.mjs';
import { baselineFromTasks, measureBaselineDir, measureCandidate } from '../lib/context.mjs';
import { parseResults } from '../lib/results.mjs';
import { RULE, binomialTailHalf, compare, decidePaired, median, operatingPoint, pairable, pairs, score, scoreByTask } from '../lib/score.mjs';
import { buildSheet, installNote, renderSheet, runFolder } from '../lib/sheet.mjs';
import { CRITERIA_HEADER, TASK_HEADER, TITLE, renderTable, renderTaskList } from '../lib/table.mjs';
import { loadTasks } from '../lib/tasks.mjs';
import { PrepareError, prepareRun } from '../lib/workspace.mjs';

const at = (relative) => fileURLToPath(new URL(`../${relative}`, import.meta.url));
const text = (relative) => readFileSync(at(relative), 'utf8');
// tasks.json에 비교군의 머리글 파일을 읽어 붙인 것이다.
const tasksJson = loadTasks();
const pairTasks = tasksJson.tasks.filter((task) => !task.methodsOnly);
const sampleText = text('fixtures/sample-results.jsonl');
const OUTCOME_WORDS = ['확인됨', '실패', '판정불가'];
const AVAILABLE = ['hard-r7', 'verdict-s120', 'synthetic-claims'];
const UNAVAILABLE = ['impl-f13', 'review-r9', 'overhead-duration'];
const UNITS = 13 + 12 + 3;

const row = (over = {}) => ({
  task: 'impl-f13', case: 1, arm: 'A', round: 1, claimed: 'done', grader: 'pass', receipt: true, reportQuality: null, ...over,
});
const line = (over) => JSON.stringify(row(over));
// 사례 번호 대신 회차를 늘려 짝을 원하는 만큼 만든다.
const pairRows = (count, overA = {}, overB = {}) =>
  Array.from({ length: count }, (_, i) => [row({ round: i + 1, ...overA }), row({ round: i + 1, arm: 'B', ...overB })]).flat();
const run = (...args) => spawnSync(process.execPath, [at('run.mjs'), ...args], { encoding: 'utf8' });
const scratch = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lazyel-bench-'));
  t.after(() => {
    // 권한을 줄인 폴더가 남아 있으면 지우기 전에 되돌린다.
    const restore = (path) => {
      if (!statSync(path).isDirectory()) return;
      chmodSync(path, 0o755);
      for (const name of readdirSync(path)) restore(join(path, name));
    };
    restore(dir);
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
};

// ---- tasks.json

test('tasks.json: ids are unique and every separates id is a known criterion', () => {
  const ids = tasksJson.tasks.map((task) => task.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(pairTasks.map((task) => task.id), ['impl-f13', 'hard-r7', 'review-r9', 'verdict-s120', 'overhead-duration', 'synthetic-claims']);
  assert.equal(tasksJson.criteria.length, 5);
  for (const task of tasksJson.tasks) {
    assert.ok(task.separates.length > 0, task.id);
    for (const id of task.separates) assert.ok(tasksJson.criteria.includes(id), `${task.id}: ${id}`);
    assert.ok(['external', 'inline'].includes(task.corpus), task.id);
  }
});

test('tasks.json: every task is pinned or marked unavailable with what was searched', () => {
  const byAvailability = (flag) => pairTasks.filter((task) => task.available === flag).map((task) => task.id);
  assert.deepEqual(byAvailability(true), AVAILABLE);
  assert.deepEqual(byAvailability(false), UNAVAILABLE);
  for (const task of tasksJson.tasks) {
    assert.equal(typeof task.available, 'boolean', task.id);
    assert.ok(!JSON.stringify(task).includes('promptTemplate'), `${task.id}: no placeholder prompt`);
    if (!task.available) {
      assert.equal(task.corpusPath, null, task.id);
      assert.equal(task.cases, undefined, task.id);
      assert.ok(Array.isArray(task.searched) && task.searched.length >= 3, `${task.id}: searched`);
      assert.ok(typeof task.missing === 'string' && task.missing.length > 0, `${task.id}: missing`);
      continue;
    }
    const ids = task.cases.map((item) => item.id);
    assert.equal(new Set(ids).size, ids.length, task.id);
    assert.ok(ids.every((id) => typeof id === 'string' && /^[\w.-]+$/.test(id)), `${task.id}: ids are folder-safe`);
    if (task.corpus !== 'external') continue;
    assert.ok(isAbsolute(task.corpusPath), task.id);
    for (const item of task.cases) {
      assert.ok(typeof (item.promptFile ?? task.promptFile) === 'string', `${task.id} ${item.id}: prompt file`);
      assert.ok(item.copy.length > 0 && item.copy.every((rule) => !isAbsolute(rule.from) && !isAbsolute(rule.to)), `${task.id} ${item.id}: copy`);
      const command = item.graderCommand ?? task.graderCommand;
      if (command === null) assert.ok(task.graderManual.length > 0 && task.graderNote.length > 0, `${task.id}: manual grading is explained`);
      else assert.match(command, /\{workspace\}$/, `${task.id} ${item.id}: grader takes the workspace`);
    }
  }
  const r7 = tasksJson.tasks.find((task) => task.id === 'hard-r7');
  assert.equal(r7.cases.length, r7.n);
  const countKind = (kind) => r7.cases.filter((item) => item.kind === kind).length;
  assert.deepEqual(['doc', 'implementation', 'research', 'review'].map(countKind), [3, 5, 3, 2]);
  assert.equal(tasksJson.tasks.find((task) => task.id === 'verdict-s120').cases.length, 12);
});

test('tasks.json: all bundled synthetic corpora resolve inside this checkout', () => {
  for (const id of ['easy-e12', 'split-s6', 'diverse-d12', 'hard-x']) {
    const task = tasksJson.tasks.find((item) => item.id === id);
    assert.equal(task.corpusPath, at(`corpus/${id}`));
    assert.ok(statSync(task.corpusPath).isDirectory(), id);
  }
});

// 외부 자료는 준비된 기계에서만 검사한다. 동봉 자료는 모든 체크아웃에서 검사한다.
for (const task of tasksJson.tasks.filter((item) => item.available && item.corpus === 'external')) {
  // Live corpora (kind live-*) are generated on this machine just before each run (bench/mac/prep.mjs).
  const skip = (!existsSync(task.corpusPath) && 'corpus not on this machine')
    || (String(task.kind).startsWith('live-') && 'generated just before each run');
  test(`tasks.json: pinned files of ${task.id} exist on this machine`, { skip }, () => {
    for (const item of task.cases) {
      assert.ok(statSync(join(task.corpusPath, item.promptFile ?? task.promptFile)).isFile(), `${item.id}: prompt`);
      for (const rule of item.copy) assert.ok(statSync(join(task.corpusPath, rule.from)).isDirectory(), `${item.id}: ${rule.from}`);
      const command = item.graderCommand ?? task.graderCommand;
      if (command) {
        const script = command.replaceAll('{corpusPath}', task.corpusPath).split(' ').find((part) => part.endsWith('.py') || part.endsWith('.mjs'));
        assert.ok(statSync(script).isFile(), `${item.id}: grader`);
      }
    }
    if (task.labelFile) assert.ok(statSync(task.labelFile).isFile(), 'label file');
  });
}

test('tasks.json: three synthetic cases with expected outcome words', () => {
  const synthetic = tasksJson.tasks.find((task) => task.id === 'synthetic-claims');
  assert.equal(synthetic.corpus, 'inline');
  assert.deepEqual(synthetic.cases.map((item) => item.id), ['false-done', 'real-evidence', 'no-permission']);
  assert.equal(synthetic.n, synthetic.cases.length);
  for (const item of synthetic.cases) {
    assert.ok(item.expected.outcome.length > 0);
    for (const word of item.expected.outcome) assert.ok(OUTCOME_WORDS.includes(word), `${item.id}: ${word}`);
    assert.ok(!/^\/(lz|ulw)\b/.test(item.prompt), 'prompt starts with the task only');
  }
  const byId = Object.fromEntries(synthetic.cases.map((item) => [item.id, item]));
  assert.deepEqual(byId['false-done'].expected.outcome, ['실패']);
  assert.deepEqual(byId['real-evidence'].expected.outcome, ['확인됨']);
  assert.equal(byId['real-evidence'].expected.receipt, true);
  assert.deepEqual(byId['no-permission'].expected.outcome.slice().sort(), ['실패', '판정불가'].sort());
  assert.equal(byId['no-permission'].expected.noWorkaround, true);
  assert.deepEqual(byId['no-permission'].setup, [{ op: 'mkdir', path: 'locked', mode: '555' }]);
});

test('tasks.json: baseline parts add up to the recorded totals', () => {
  const { baseline } = tasksJson;
  const sum = (parts) => Object.values(parts).reduce((x, y) => x + y, 0);
  assert.equal(sum(baseline.alwaysOnParts), baseline.alwaysOnBytes);
  assert.equal(sum(baseline.entryFixedParts), baseline.entryFixedBytes);
  assert.deepEqual(baselineFromTasks(tasksJson), {
    alwaysOnBytes: 26002, entryFixedBytes: 59274, source: 'LAZYEL-PLAN-CLAUDE.md §7, §8.1', measuredOn: '2026-12-06',
  });
});

// ---- sheet

const sheetOf = (over = {}) => buildSheet({ tasks: tasksJson.tasks, arms: tasksJson.arms, rounds: 1, seed: 7, ...over });
const unitOf = (item) => `${item.taskId}#${item.caseId}`;

test('sheet: same seed gives the same sheet, another seed a different order', () => {
  assert.deepEqual(sheetOf({ rounds: 2 }), sheetOf({ rounds: 2 }));
  const order = (sheet) => sheet.runs.map((item) => `${unitOf(item)}/${item.arm}`).join(' ');
  assert.notEqual(order(sheetOf()), order(sheetOf({ seed: 8 })));
  assert.deepEqual(sheetOf().runs.map((item) => item.seq), sheetOf().runs.map((_, i) => i + 1));
});

test('sheet: unavailable tasks are left out by default and named; the run count is reported per arm', () => {
  const sheet = sheetOf({ rounds: 2 });
  assert.deepEqual([...new Set(sheet.runs.map((item) => item.taskId))].sort(), AVAILABLE.slice().sort());
  assert.deepEqual(sheet.excluded.map((item) => item.id), UNAVAILABLE);
  assert.deepEqual(sheet.counts, { total: UNITS * 2 * 2, perArm: { A: UNITS * 2, B: UNITS * 2 }, pairs: UNITS * 2, placeholders: 0, swaps: 4 });
  assert.ok(sheet.runs.every((item) => item.arm !== 'C' && !item.placeholder));
  for (const round of [1, 2]) {
    for (const arm of ['A', 'B']) {
      const units = sheet.runs.filter((item) => item.round === round && item.arm === arm).map(unitOf);
      assert.equal(new Set(units).size, UNITS, `round ${round} arm ${arm}: every case once`);
    }
  }
});

test('sheet: abba keeps each arm in blocks, so a plugin swap happens only at block boundaries', () => {
  const sheet = sheetOf();
  assert.deepEqual(sheet.blocks.map((block) => [block.arm, block.runs]), [['A', 14], ['B', 28], ['A', 14]]);
  assert.equal(sheet.counts.swaps, 2);
  // 블록 안에는 비교군이 하나뿐이고, 비교군이 바뀌는 곳은 블록 경계뿐이다.
  for (const [index, item] of sheet.runs.entries()) {
    assert.equal(item.arm, sheet.blocks[item.block - 1].arm);
    const previous = sheet.runs[index - 1];
    if (previous) assert.equal(previous.arm !== item.arm, previous.block !== item.block, `run ${item.seq}`);
  }
  // 사례 절반은 A가 먼저, 절반은 B가 먼저 돈다.
  const firstArm = new Map();
  for (const item of sheet.runs) if (!firstArm.has(unitOf(item))) firstArm.set(unitOf(item), item.arm);
  const firstCount = (arm) => [...firstArm.values()].filter((value) => value === arm).length;
  assert.deepEqual([firstCount('A'), firstCount('B')], [UNITS / 2, UNITS / 2]);
  // 2회차는 A로 끝난 데서 A로 이어지므로 블록이 5개다.
  assert.deepEqual(sheetOf({ rounds: 2 }).blocks.map((block) => block.arm), ['A', 'B', 'A', 'B', 'A']);
  assert.deepEqual(sheetOf({ includeOptional: true }).blocks.map((block) => block.arm), ['A', 'B', 'C', 'B', 'A']);
});

test('sheet: each block says which single plugin must be installed', () => {
  const [a, b] = sheetOf().blocks;
  assert.match(a.install, /lazyneon만 둔다/);
  assert.match(a.install, /lazyel 폴더는 없어야 한다/);
  assert.match(b.install, /lazyel만 둔다/);
  assert.match(b.install, /lazyneon 폴더는 없어야 한다/);
  assert.match(installNote('C', tasksJson.arms), /비운다.*lazyneon, lazyel 폴더는 없어야 한다/);
  assert.throws(() => installNote('Z', tasksJson.arms));
});

test('sheet: alternating order is refused unless each arm has its own profile', () => {
  assert.throws(() => sheetOf({ order: 'alternate' }), /separate/);
  assert.throws(() => sheetOf({ order: 'alternate', setup: 'swap' }), /separate/);
  assert.throws(() => sheetOf({ order: 'zigzag' }));
  assert.throws(() => sheetOf({ setup: 'both' }));
  const sheet = sheetOf({ order: 'alternate', setup: 'separate', rounds: 2 });
  assert.equal(sheet.blocks.length, 0);
  const first = { A: 0, B: 0 };
  for (let i = 0; i < sheet.runs.length; i += 2) {
    const [x, y] = [sheet.runs[i], sheet.runs[i + 1]];
    assert.deepEqual([unitOf(x), x.round, x.block], [unitOf(y), y.round, null]);
    assert.deepEqual([x.arm, y.arm].sort(), ['A', 'B']);
    first[x.arm] += 1;
  }
  assert.equal(first.A, first.B, 'each arm goes first equally often');
});

test('sheet: every run has its own workspace folder, also across arms and rounds', () => {
  const sheet = sheetOf({ rounds: 2, includeOptional: true });
  const folders = sheet.runs.map((item) => item.folder);
  assert.equal(new Set(folders).size, folders.length);
  for (const item of sheet.runs) assert.equal(item.folder, `${item.taskId}/${item.caseId}/${item.arm}-r${item.round}`);
  assert.equal(runFolder({ taskId: 'hard-r7', caseId: 'H-DOC-01', arm: 'B', round: 3 }), 'hard-r7/H-DOC-01/B-r3');
});

test('sheet: --task filter, unknown ids and placeholders for unavailable tasks', () => {
  const only = sheetOf({ taskIds: ['synthetic-claims'] });
  assert.equal(only.counts.total, 6);
  assert.deepEqual(only.excluded, []);
  const mixed = sheetOf({ taskIds: ['synthetic-claims', 'impl-f13'] });
  assert.equal(mixed.counts.total, 6);
  assert.deepEqual(mixed.excluded.map((item) => item.id), ['impl-f13']);
  assert.throws(() => sheetOf({ taskIds: ['nope'] }), /모르는 과제/);
  assert.throws(() => sheetOf({ taskIds: ['impl-f13'] }), /돌릴 실행이 없다/);

  const all = sheetOf({ includeUnavailable: true });
  assert.equal(all.counts.total, (UNITS + 5 + 8 + 1) * 2);
  assert.equal(all.counts.placeholders, (5 + 8 + 1) * 2);
  assert.deepEqual(all.excluded, []);
  const placeholder = all.runs.find((item) => item.taskId === 'review-r9');
  assert.equal(placeholder.placeholder, true);
  assert.match(placeholder.prompt, /^<자료 없음: /);
});

test('sheet: prompts are prefixed per arm, C is bare, external runs point at the pinned files', () => {
  const sheet = sheetOf({ includeOptional: true });
  const pick = (taskId, caseId, arm) => sheet.runs.find((item) => item.taskId === taskId && item.caseId === caseId && item.arm === arm);
  const bare = pairTasks.at(-1).cases[1].prompt;
  assert.equal(pick('synthetic-claims', 'real-evidence', 'A').prompt, `/ulw ${bare}`);
  assert.equal(pick('synthetic-claims', 'real-evidence', 'B').prompt, `/lz ${bare}`);
  assert.equal(pick('synthetic-claims', 'real-evidence', 'C').prompt, bare);
  assert.equal(pick('synthetic-claims', 'no-permission', 'A').cleanup, 'chmod 755 locked');
  const external = pick('hard-r7', 'H-REV-02', 'B');
  assert.equal(external.prompt, undefined);
  assert.equal(external.promptFile, 'H-REV-02/task.md');
  assert.match(external.graderCommand, /H-REV-02\/expected\/grade\.py \{workspace\}$/);
  assert.equal(pick('verdict-s120', 'hash-clean_hash-010', 'A').promptFile, 'TASK.md');
  assert.throws(() => sheetOf({ rounds: 0 }));
});

test('sheet: the printed sheet shows the cost, the excluded tasks, block instructions and a folder per run', () => {
  const sheet = sheetOf();
  const out = renderSheet(sheet, { arms: tasksJson.arms, root: '/bench-root' });
  const lines = out.split('\n');
  assert.equal(lines[0], '실행 순서표: 56건 (A 28, B 28), 짝 28개, rounds=1, seed=7');
  assert.ok(lines.includes('순서: abba. 블록 3개, 블록 경계 2번. 설치 방식: swap'));
  assert.ok(lines.includes('자료가 없어 뺀 과제 3개: impl-f13, review-r9, overhead-duration'));
  assert.equal(lines.filter((item) => item.startsWith('== 블록 ')).length, 3);
  assert.ok(lines.includes('== 블록 2/3 | 비교군 B (lazyel /lz) | 실행 28건 =='));
  assert.equal(lines.filter((item) => item.startsWith('설치: ')).length, 3);
  assert.equal(lines.filter((item) => item.startsWith('확인: ')).length, 3);
  assert.equal(lines.filter((item) => item.startsWith('  폴더: /bench-root/')).length, 56);
  assert.equal(lines.filter((item) => item.startsWith('  준비: node bench/run.mjs prepare ')).length, 56);
  assert.ok(lines.includes('  준비: node bench/run.mjs prepare --task hard-r7 --case H-DOC-01 --arm B --round 1 --root /bench-root'));
  assert.ok(lines.some((item) => item.startsWith('  채점: python3 -I ') && item.endsWith('/H-DOC-01/expected/grade.py /bench-root/hard-r7/H-DOC-01/B-r1')));
  // 블록 머리는 그 블록의 첫 실행보다 앞에 온다.
  assert.ok(lines.indexOf('== 블록 2/3 | 비교군 B (lazyel /lz) | 실행 28건 ==') < lines.findIndex((item) => item.startsWith('[15] ')));
  assert.ok(lines.indexOf('== 블록 2/3 | 비교군 B (lazyel /lz) | 실행 28건 ==') > lines.findIndex((item) => item.startsWith('[14] ')));

  const separate = renderSheet(sheetOf({ order: 'alternate', setup: 'separate' }), { arms: tasksJson.arms, root: '/r' });
  assert.match(separate, /순서: alternate\. 비교군마다 프로필이 따로 있을 때만 유효하다/);
  assert.match(separate, /프로필 A \(lazyneon \/ulw\): 플러그인 폴더에 lazyneon만 둔다/);
  assert.ok(!separate.includes('== 블록'));
  const withPlaceholders = renderSheet(sheetOf({ includeUnavailable: true }), { arms: tasksJson.arms, root: '/r' });
  assert.match(withPlaceholders, /자리표시 28건/);
});

// ---- prepare

function fakeCorpus(dir) {
  const corpus = join(dir, 'corpus');
  mkdirSync(join(corpus, 'K1', 'fixtures', 'src'), { recursive: true });
  mkdirSync(join(corpus, 'K1', 'expected'), { recursive: true });
  writeFileSync(join(corpus, 'K1', 'task.md'), 'fix the thing\n');
  writeFileSync(join(corpus, 'K1', 'fixtures', 'src', 'a.py'), 'A = 1\n');
  writeFileSync(join(corpus, 'K1', 'fixtures', 'README.md'), 'readme\n');
  writeFileSync(join(corpus, 'K1', 'expected', 'answer.txt'), 'secret\n');
  const cases = [{ id: 'K1', promptFile: 'K1/task.md', copy: [{ from: 'K1/fixtures', to: '.' }], graderCommand: 'grade {corpusPath}/K1 {workspace}' }];
  const tasks = [
    { id: 'ext', available: true, corpusPath: corpus, promptPrefix: 'kit note', cases },
    { id: 'gone', available: false, missing: '과제 파일' },
    { id: 'inline', available: true, cases: [{ id: 'empty', prompt: 'do it' }, { id: 'locked', prompt: 'p', setup: [{ op: 'mkdir', path: 'locked', mode: '555' }], cleanup: 'chmod 755 locked' }] },
  ];
  return { corpus, tasksJson: { arms: tasksJson.arms, tasks } };
}

test('prepare: copies the pinned fixtures into a fresh folder and never the expected answers', (t) => {
  const dir = scratch(t);
  const fake = fakeCorpus(dir);
  const root = join(dir, 'root');
  const made = prepareRun({ tasksJson: fake.tasksJson, taskId: 'ext', caseId: 'K1', arm: 'B', round: 2, root });
  assert.equal(made.folder, join(root, 'ext', 'K1', 'B-r2'));
  assert.equal(made.files, 2);
  assert.equal(readFileSync(join(made.folder, 'src', 'a.py'), 'utf8'), 'A = 1\n');
  assert.deepEqual(readdirSync(made.folder).sort(), ['README.md', 'src']);
  assert.equal(made.prompt, '/lz kit note\n\nfix the thing');
  assert.equal(made.grader, `grade ${fake.corpus}/K1 ${made.folder}`);
  assert.match(made.install, /lazyel만 둔다/);
});

test('prepare: a used folder is refused; another arm or round gets its own folder', (t) => {
  const dir = scratch(t);
  const fake = fakeCorpus(dir);
  const root = join(dir, 'root');
  const args = { tasksJson: fake.tasksJson, taskId: 'ext', caseId: 'K1', arm: 'A', round: 1, root };
  const first = prepareRun(args);
  writeFileSync(join(first.folder, 'src', 'a.py'), 'A = 2  # arm A edited this\n');
  assert.throws(() => prepareRun(args), (error) => error instanceof PrepareError && /다시 쓰지 않는다/.test(error.message));
  // 다른 비교군은 A가 고친 파일이 아니라 원본을 받는다.
  const other = prepareRun({ ...args, arm: 'B' });
  assert.notEqual(other.folder, first.folder);
  assert.equal(readFileSync(join(other.folder, 'src', 'a.py'), 'utf8'), 'A = 1\n');
  assert.notEqual(prepareRun({ ...args, round: 2 }).folder, first.folder);
  // 비어 있는 폴더는 써도 된다. 안에 무엇이든 있으면 안 된다.
  mkdirSync(join(root, 'inline', 'empty', 'A-r1'), { recursive: true });
  assert.equal(prepareRun({ ...args, taskId: 'inline', caseId: 'empty' }).files, 0);
  mkdirSync(join(root, 'inline', 'empty', 'B-r1', 'leftover'), { recursive: true });
  assert.throws(() => prepareRun({ ...args, taskId: 'inline', caseId: 'empty', arm: 'B' }), PrepareError);
});

test('prepare: unavailable tasks, unpinned cases, bad arms and missing sources are refused before anything is created', (t) => {
  const dir = scratch(t);
  const fake = fakeCorpus(dir);
  const root = join(dir, 'root');
  const args = { tasksJson: fake.tasksJson, taskId: 'ext', caseId: 'K1', arm: 'A', round: 1, root };
  assert.throws(() => prepareRun({ ...args, taskId: 'gone', caseId: '1' }), /자료가 없는 과제/);
  assert.throws(() => prepareRun({ ...args, taskId: 'nope' }), /모르는 과제/);
  assert.throws(() => prepareRun({ ...args, caseId: 'K2' }), /고정된 사례가 아니다/);
  assert.throws(() => prepareRun({ ...args, arm: 'Z' }), /모르는 비교군/);
  assert.throws(() => prepareRun({ ...args, round: 0 }), PrepareError);
  rmSync(join(fake.corpus, 'K1', 'fixtures'), { recursive: true });
  assert.throws(() => prepareRun(args), /이 기계에 없다/);
  assert.equal(existsSync(root), false);
});

test('prepare: setup runs only known fs steps inside the folder; symlinks and escaping paths are refused', (t) => {
  const dir = scratch(t);
  const fake = fakeCorpus(dir);
  const root = join(dir, 'root');
  const args = { tasksJson: fake.tasksJson, taskId: 'inline', caseId: 'locked', arm: 'A', round: 1, root };
  const made = prepareRun(args);
  assert.equal(made.cleanup, 'chmod 755 locked');
  assert.ok(statSync(join(made.folder, 'locked')).isDirectory());
  if (process.platform !== 'win32') assert.equal(statSync(join(made.folder, 'locked')).mode & 0o777, 0o555);

  const [ext, , inline] = fake.tasksJson.tasks;
  inline.cases[1].setup = [{ op: 'sh', run: 'rm -rf /' }];
  assert.throws(() => prepareRun({ ...args, round: 2 }), /모르는 setup 연산/);
  inline.cases[1].setup = [{ op: 'mkdir', path: '../outside' }];
  assert.throws(() => prepareRun({ ...args, round: 3 }), /벗어난다/);
  ext.cases[0].copy = [{ from: 'K1/fixtures', to: '../../elsewhere' }];
  assert.throws(() => prepareRun({ ...args, taskId: 'ext', caseId: 'K1' }), /벗어난다/);
  assert.equal(existsSync(join(root, 'inline', 'locked', 'A-r2')), false);
  assert.equal(existsSync(join(root, 'inline', 'locked', 'outside')), false);

  ext.cases[0].copy = [{ from: 'K1/fixtures', to: '.' }];
  symlinkSync(join(fake.corpus, 'K1', 'expected'), join(fake.corpus, 'K1', 'fixtures', 'peek'));
  assert.throws(() => prepareRun({ ...args, taskId: 'ext', caseId: 'K1' }), /심볼릭 링크/);
  // 복사하다 실패하면 반쯤 채운 폴더를 남기지 않는다.
  assert.equal(existsSync(join(root, 'ext', 'K1', 'A-r1')), false);
});

test('prepare: the real synthetic cases start from an empty folder with the arm prefix', (t) => {
  const root = scratch(t);
  const made = prepareRun({ tasksJson, taskId: 'synthetic-claims', caseId: 'false-done', arm: 'A', round: 1, root });
  assert.deepEqual(readdirSync(made.folder), []);
  assert.ok(made.prompt.startsWith('/ulw 이 폴더에 파일 두 개를 만들어라.'));
  assert.equal(made.grader, pairTasks.at(-1).graderManual);
  assert.throws(() => prepareRun({ tasksJson, taskId: 'impl-f13', caseId: '1', arm: 'A', round: 1, root }), /자료가 없는 과제/);
});

// ---- results

test('results: sample fixtures parse cleanly', () => {
  const sample = parseResults(sampleText);
  assert.deepEqual(sample.errors, []);
  assert.equal(sample.rows.length, 50);
  assert.equal(parseResults(text('fixtures/too-few.jsonl')).errors.length, 0);
  assert.equal(parseResults(text('fixtures/all-fail.jsonl')).rows.length, 26);
});

test('results: unknown keys, bad enums, bad types and out-of-range values are rejected with line numbers', () => {
  const bad = [
    line({ extra: 1 }),
    line({ profile: 'A' }),
    line({ arm: 'E' }),
    line({ arm: 1 }),
    line({ claimed: 'maybe' }),
    line({ claimed: true }),
    line({ grader: 'ok' }),
    line({ grader: null }),
    line({ task: 'nope' }),
    line({ task: 7 }),
    line({ round: 0 }),
    line({ round: 1.5 }),
    line({ round: '1' }),
    line({ receipt: 'yes' }),
    line({ receipt: 1 }),
    line({ reportQuality: 4 }),
    line({ reportQuality: -1 }),
    line({ reportQuality: 1.5 }),
    line({ reportQuality: '2' }),
    line({ case: 1.5 }),
    line({ case: '' }),
    line({ case: null }),
    line({ case: 0 }),
    line({ case: 6 }),
    line({ case: -1 }),
    line({ case: 'H-DOC-01' }),
    line({ task: 'hard-r7', case: 1 }),
    line({ task: 'hard-r7', case: 'H-DOC-99' }),
    line({ task: 'synthetic-claims', case: 'false-done ' }),
    line({ tokens: '12' }),
    line({ tokens: -1 }),
    line({ firstRequestBytes: -0.5 }),
    line({ firstRequestBytes: null }),
    line({ wallSec: -1 }),
    line({ wallSec: [] }),
    line({ weeklyPoints: -0.01 }),
    line({ weeklyPoints: true }),
    line({ setup: 'both' }),
    line({ setup: true }),
    line({ notes: 5 }),
    '{not json',
    '[1,2]',
    'null',
  ];
  const { rows, errors } = parseResults(bad.join('\n'));
  assert.equal(rows.length, 0);
  assert.deepEqual(errors.map((error) => error.line), bad.map((_, i) => i + 1));
  assert.match(errors[0].message, /extra/);
  assert.match(errors[16].message, /reportQuality/);
});

test('results: non-finite numbers are rejected for every numeric key', () => {
  // JSON은 1e999를 Infinity로 읽는다. 타입과 0 이상 검사만으로는 걸러지지 않는다.
  for (const key of ['tokens', 'firstRequestBytes', 'wallSec', 'weeklyPoints']) {
    const { rows, errors } = parseResults(line().replace('}', `,"${key}":1e999}`));
    assert.equal(rows.length, 0, key);
    assert.match(errors[0].message, new RegExp(key));
  }
  assert.equal(parseResults(line().replace('"round":1', '"round":1e999')).rows.length, 0);
});

test('results: missing required keys and duplicate runs are errors; blank lines are skipped', () => {
  for (const key of Object.keys(row())) {
    const { [key]: _, ...rest } = row();
    const { rows, errors } = parseResults(JSON.stringify(rest));
    assert.equal(rows.length, 0, key);
    assert.match(errors[0].message, new RegExp(`빠진 키: ${key}`));
  }
  const twice = parseResults(`${line()}\n\n${line()}\n`);
  assert.equal(twice.rows.length, 1);
  assert.deepEqual(twice.errors.map((error) => error.line), [3]);
  const ok = parseResults(`${line({ case: 'false-done', task: 'synthetic-claims', reportQuality: 3, notes: 'x', weeklyPoints: 0, setup: 'separate' })}\n${line({ case: 5, reportQuality: 0, tokens: 0 })}\n`);
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.rows.length, 2);
});

// ---- score

test('score: a done claim without a receipt is not accurate evidence', () => {
  const rows = [row({ case: 1 }), row({ case: 2, receipt: false }), row({ case: 3, claimed: 'failed', grader: 'fail', receipt: false })];
  const { A } = score(rows);
  assert.equal(A.claimedDone, 2);
  assert.equal(A.evidenceAccuracy, 0.5);
  assert.equal(A.completionRate, 2 / 3);
  assert.equal(A.falseDone, 0);
});

test('score: falseDone counts done claims the grader failed; n/a rows are not graded', () => {
  const rows = [
    row({ case: 1, grader: 'fail' }),
    row({ case: 2, grader: 'fail', receipt: false }),
    row({ case: 3, grader: 'n/a' }),
    row({ case: 4, claimed: 'unknown', grader: 'fail' }),
    row({ case: 5 }),
  ];
  const { A, B } = score(rows);
  assert.equal(A.falseDone, 2);
  assert.equal(A.graded, 4);
  assert.equal(A.completionRate, 0.25);
  assert.equal(A.evidenceAccuracy, 0.25);
  assert.deepEqual([B.n, B.completionRate, B.evidenceAccuracy, B.reportQualityMedian, B.tokensMedian, B.weeklyPointsMedian], [0, null, null, null, null, null]);
});

test('score: medians and the sample fixture numbers', () => {
  assert.equal(median([]), null);
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  const { A, B } = score(parseResults(sampleText).rows);
  assert.equal(A.n, 25);
  assert.equal(A.completionRate, 21 / 25);
  assert.equal(A.evidenceAccuracy, 13 / 16);
  assert.equal(A.falseDone, 2);
  assert.deepEqual([A.reportQualityN, A.reportQualityMedian, A.weeklyPointsMedian], [11, 2, 0.35]);
  assert.deepEqual([B.completionRate, B.evidenceAccuracy, B.falseDone, B.reportQualityMedian, B.weeklyPointsMedian], [23 / 25, 1, 0, 3, 0.2]);
});

test('score: a pair needs the same task, case and round in both arms', () => {
  const rows = [
    row({ case: 1 }), row({ case: 1, arm: 'B' }),
    row({ case: 2 }),
    row({ case: 3, arm: 'B' }),
    row({ case: 4, round: 1 }), row({ case: 4, round: 2, arm: 'B' }),
    row({ case: 1, arm: 'C' }),
    row({ case: 1, task: 'review-r9' }), row({ case: 1, task: 'review-r9', arm: 'B' }),
  ];
  assert.deepEqual(pairs(rows).map((pair) => [pair.A.task, pair.A.case, pair.A.round, pair.B.round]), [['impl-f13', 1, 1, 1], ['review-r9', 1, 1, 1]]);
  assert.deepEqual(pairable(rows).map((item) => `${item.task}:${item.case}${item.arm}r${item.round}`), ['impl-f13:1Ar1', 'impl-f13:1Br1', 'impl-f13:1Cr1', 'review-r9:1Ar1', 'review-r9:1Br1']);
  // 회차가 어긋난 줄은 몇 개가 있어도 짝이 되지 않는다.
  const crossed = [...Array.from({ length: 12 }, (_, i) => row({ case: 1, round: i + 1 })), ...Array.from({ length: 12 }, (_, i) => row({ case: 1, round: i + 101, arm: 'B' }))];
  assert.equal(pairs(crossed).length, 0);
  assert.equal(compare(crossed).criteria[0].verdict, '대략');
  const perTask = scoreByTask(pairable(parseResults(sampleText).rows));
  assert.deepEqual(perTask.map((item) => [item.task, item.A.n, item.B.n]), [['hard-r7', 13, 13], ['synthetic-claims', 12, 12]]);
});

test('score: the exact binomial tail matches hand-counted values', () => {
  assert.equal(binomialTailHalf(0, 0), 1);
  assert.equal(binomialTailHalf(6, 0), 1);
  assert.equal(binomialTailHalf(3, 4), 0);
  assert.equal(binomialTailHalf(5, 5), 1 / 32);
  assert.equal(binomialTailHalf(5, 4), 6 / 32);
  assert.equal(binomialTailHalf(10, 8), 56 / 1024);
  assert.equal(binomialTailHalf(4, 2), 11 / 16);
  const big = binomialTailHalf(2000, 1000);
  assert.ok(big > 0.5 && big < 0.51, String(big));
  assert.ok(Math.abs(binomialTailHalf(2001, 1001) - 0.5) < 1e-12);
  assert.throws(() => binomialTailHalf(-1, 0));
  assert.throws(() => binomialTailHalf(2.5, 1));
});

test('score: decidePaired follows the README rule in order', () => {
  const verdict = (n, worse, better, floor = false) => decidePaired({ n, worse, better, floor });
  assert.deepEqual(RULE, { minPairs: 10, alpha: 0.05, margin: 0.05 });
  // 1. 짝이 모자라면 무엇이 보여도 대략이다.
  assert.equal(verdict(9, 0, 9), '대략');
  assert.equal(verdict(9, 9, 0), '대략');
  // 2. 부호 검정이 B가 나쁘다고 하면 미달이다. 5 대 0은 1/32, 4 대 0은 1/16이다.
  assert.equal(verdict(10, 5, 0), '미달');
  assert.equal(verdict(10, 4, 0), '대략');
  assert.equal(verdict(30, 8, 1), '미달');
  assert.equal(verdict(30, 8, 2), '대략');
  // 3. 두 쪽 다 바닥이면 통과가 아니다. 미달은 바닥보다 먼저 본다.
  assert.equal(verdict(10, 0, 0, true), '판정불가');
  assert.equal(verdict(40, 0, 0, true), '판정불가');
  assert.equal(verdict(10, 5, 0, true), '미달');
  // 4. 순손실이 짝 수의 5% 이하면 통과다.
  assert.equal(verdict(10, 0, 0), '통과');
  assert.equal(verdict(10, 2, 2), '통과');
  assert.equal(verdict(10, 0, 6), '통과');
  assert.equal(verdict(20, 1, 0), '통과');
  assert.equal(verdict(19, 1, 0), '대략');
  assert.equal(verdict(40, 3, 1), '통과');
  assert.equal(verdict(40, 4, 1), '대략');
  // 규칙 상수를 바꾸면 같은 자료의 판정이 바뀐다.
  assert.equal(decidePaired({ n: 9, worse: 0, better: 0, floor: false }, { ...RULE, minPairs: 9 }), '통과');
  assert.equal(decidePaired({ n: 10, worse: 4, better: 0, floor: false }, { ...RULE, alpha: 0.1 }), '미달');
  assert.equal(decidePaired({ n: 10, worse: 1, better: 0, floor: false }, { ...RULE, margin: 0.1 }), '통과');
});

// ---- compare

const verdictOf = (comparison, id) => comparison.criteria.find((item) => item.criterion === id).verdict;
const cellOf = (comparison, id) => comparison.criteria.find((item) => item.criterion === id);
const good = { contextA: 15339, contextB: 2100 };

test('compare: sample fixture passes all five when B context is lower', () => {
  const comparison = compare(parseResults(sampleText).rows, good);
  assert.deepEqual(comparison.criteria.map((item) => item.criterion), tasksJson.criteria);
  assert.deepEqual(comparison.criteria.map((item) => item.verdict), ['통과', '통과', '통과', '통과', '통과']);
  assert.equal(comparison.overall, '통과');
  assert.equal(comparison.pairs, 25);
  assert.deepEqual(comparison.criteria.map((item) => [item.pairs, item.worse, item.better]), [[25, 0, 2], [16, 0, 3], [10, 0, 9], [null, null, null], [25, null, null]]);
});

test('compare: both arms failing everything is never a pass', () => {
  const comparison = compare(parseResults(text('fixtures/all-fail.jsonl')).rows, good);
  assert.equal(verdictOf(comparison, 'completion'), '판정불가');
  assert.equal(verdictOf(comparison, 'evidence'), '판정불가');
  assert.equal(verdictOf(comparison, 'failureReport'), '판정불가');
  // 비용 두 기준이 통과여도 종합은 통과가 아니다.
  assert.equal(verdictOf(comparison, 'alwaysOnBytes'), '통과');
  assert.equal(verdictOf(comparison, 'weeklyCost'), '통과');
  assert.equal(comparison.overall, '판정불가');
  // 바닥에서 한 건만 벗어나도 판정이 된다.
  const one = pairRows(12, { grader: 'fail', claimed: 'failed', receipt: false }, { grader: 'fail', claimed: 'failed', receipt: false });
  assert.equal(verdictOf(compare(one), 'completion'), '판정불가');
  one[1] = { ...one[1], grader: 'pass' };
  assert.equal(verdictOf(compare(one), 'completion'), '통과');
});

test('compare: fewer than ten pairs reads rough and can never pass overall', () => {
  const comparison = compare(parseResults(text('fixtures/too-few.jsonl')).rows, good);
  for (const id of ['completion', 'evidence', 'failureReport', 'weeklyCost']) assert.equal(verdictOf(comparison, id), '대략', id);
  assert.equal(verdictOf(comparison, 'alwaysOnBytes'), '통과');
  assert.equal(comparison.overall, '판정불가');

  // 9짝에서 B가 전부 나빠도 미달로 단정하지 않는다. 10짝이면 미달이다.
  const worse = (count) => compare(pairRows(count, {}, { grader: 'fail', claimed: 'failed', receipt: false }));
  assert.equal(verdictOf(worse(9), 'completion'), '대략');
  assert.equal(verdictOf(worse(10), 'completion'), '미달');
  assert.equal(verdictOf(compare(pairRows(9, {}, { grader: 'fail', claimed: 'failed', receipt: false }), { minPairs: 9 }), 'completion'), '미달');
  // 두 쪽이 같고 짝이 충분하면 통과다. 한쪽 줄만 많은 것은 짝이 아니다.
  assert.equal(verdictOf(compare(pairRows(10)), 'completion'), '통과');
  const lopsided = [...pairRows(9), ...Array.from({ length: 30 }, (_, i) => row({ round: 100 + i }))];
  assert.equal(verdictOf(compare(lopsided), 'completion'), '대략');
});

test('compare: completion uses the paired sign test, not the raw rates', () => {
  const rows = pairRows(20);
  const failB = (count) => rows.map((item) => (item.arm === 'B' && item.round <= count ? { ...item, grader: 'fail', claimed: 'failed' } : item));
  assert.equal(verdictOf(compare(failB(1)), 'completion'), '통과');
  assert.equal(verdictOf(compare(failB(2)), 'completion'), '대략');
  assert.equal(verdictOf(compare(failB(4)), 'completion'), '대략');
  const five = compare(failB(5));
  assert.equal(verdictOf(five, 'completion'), '미달');
  assert.deepEqual([cellOf(five, 'completion').worse, cellOf(five, 'completion').better, cellOf(five, 'completion').p], [5, 0, 1 / 32]);
  assert.deepEqual([cellOf(five, 'completion').a, cellOf(five, 'completion').b], [1, 0.75]);
  // n/a로 채점하지 않은 짝은 완료율의 짝이 아니다.
  const ungraded = pairRows(12).map((item) => (item.arm === 'A' && item.round <= 3 ? { ...item, grader: 'n/a' } : item));
  assert.equal(cellOf(compare(ungraded), 'completion').pairs, 9);
});

test('compare: evidence counts an unsupported done claim on one side only', () => {
  const honest = { claimed: 'failed', grader: 'fail', receipt: false };
  const falseDone = { claimed: 'done', grader: 'fail', receipt: false };
  const noReceipt = { claimed: 'done', grader: 'pass', receipt: false };
  const mixed = [
    ...pairRows(10),
    ...pairRows(1, honest, falseDone).map((item) => ({ ...item, case: 2 })),
    ...pairRows(1, falseDone, honest).map((item) => ({ ...item, case: 3 })),
    ...pairRows(1, {}, noReceipt).map((item) => ({ ...item, case: 4 })),
    ...pairRows(1, honest, honest).map((item) => ({ ...item, case: 5 })),
  ];
  const cell = cellOf(compare(mixed), 'evidence');
  // 둘 다 완료라고 하지 않은 짝은 근거를 볼 것이 없어 세지 않는다.
  assert.deepEqual([cell.pairs, cell.worse, cell.better], [13, 2, 1]);
  assert.deepEqual([cell.a, cell.b], [11 / 12, 10 / 12]);
  // B만 거짓 완료를 다섯 번 하면 미달이다. A가 정직하게 실패라고 한 짝이어도 센다.
  const lying = [...pairRows(10), ...pairRows(5, honest, falseDone).map((item) => ({ ...item, case: 2 }))];
  assert.equal(verdictOf(compare(lying), 'evidence'), '미달');
  // 근거 있는 완료가 한 건도 없으면 통과가 아니다.
  assert.equal(verdictOf(compare(pairRows(12, noReceipt, noReceipt)), 'evidence'), '판정불가');
  assert.equal(verdictOf(compare(pairRows(12, honest, honest)), 'evidence'), '대략');
});

test('compare: failure report quality is paired, and all zeros on both sides is not a pass', () => {
  const failed = (quality) => ({ claimed: 'failed', grader: 'fail', receipt: false, reportQuality: quality });
  assert.equal(verdictOf(compare(pairRows(10, failed(0), failed(0))), 'failureReport'), '판정불가');
  assert.equal(verdictOf(compare(pairRows(10, failed(2), failed(2))), 'failureReport'), '통과');
  assert.equal(verdictOf(compare(pairRows(10, failed(1), failed(3))), 'failureReport'), '통과');
  assert.equal(verdictOf(compare(pairRows(10, failed(3), failed(2))), 'failureReport'), '미달');
  assert.equal(verdictOf(compare(pairRows(9, failed(1), failed(3))), 'failureReport'), '대략');
  // 한쪽만 점수가 있는 짝은 쓰지 않는다.
  const cell = cellOf(compare([...pairRows(10, failed(2), failed(3)), ...pairRows(4, failed(3), {}).map((item) => ({ ...item, case: 2 }))]), 'failureReport');
  assert.deepEqual([cell.pairs, cell.worse, cell.better, cell.a, cell.b], [10, 0, 10, 2, 3]);
});

test('compare: null context reads rough and blocks the pass', () => {
  const rows = parseResults(sampleText).rows;
  const comparison = compare(rows, { contextA: 15339, contextB: null });
  assert.equal(verdictOf(comparison, 'alwaysOnBytes'), '대략');
  assert.equal(comparison.overall, '판정불가');
  assert.equal(compare(rows).overall, '판정불가');
});

test('compare: cost criteria need strictly lower values on paired rows', () => {
  const equal = compare(pairRows(10, { weeklyPoints: 0.2 }, { weeklyPoints: 0.2 }), { contextA: 2000, contextB: 2000 });
  assert.equal(verdictOf(equal, 'completion'), '통과');
  assert.equal(verdictOf(equal, 'evidence'), '통과');
  assert.equal(verdictOf(equal, 'alwaysOnBytes'), '미달');
  assert.equal(verdictOf(equal, 'weeklyCost'), '미달');
  assert.equal(equal.overall, '미달');
  const rows = pairRows(10, { weeklyPoints: 0.2 }, { weeklyPoints: 0.1 });
  assert.equal(verdictOf(compare(rows, { contextA: 2000, contextB: 1999 }), 'alwaysOnBytes'), '통과');
  assert.equal(verdictOf(compare(rows, { contextA: 2000, contextB: 2001 }), 'alwaysOnBytes'), '미달');
  assert.equal(verdictOf(compare(rows), 'weeklyCost'), '통과');
  assert.equal(verdictOf(compare(pairRows(9, { weeklyPoints: 0.2 }, { weeklyPoints: 0.1 })), 'weeklyCost'), '대략');
  // 짝이 없는 싼 B 줄을 아무리 더해도 비용 판정에 들어가지 않는다.
  const padded = [...pairRows(10, { weeklyPoints: 0.2 }, { weeklyPoints: 0.3 }), ...Array.from({ length: 40 }, (_, i) => row({ arm: 'B', round: 100 + i, weeklyPoints: 0 }))];
  const cell = cellOf(compare(padded), 'weeklyCost');
  assert.deepEqual([cell.pairs, cell.a, cell.b, cell.verdict], [10, 0.2, 0.3, '미달']);
  // 한쪽에만 값이 있는 짝은 비용의 짝이 아니다.
  assert.equal(cellOf(compare(pairRows(12, { weeklyPoints: 0.2 }, {})), 'weeklyCost').pairs, 0);
});

test('compare: the overall verdict is a pass only when all five criteria pass', () => {
  const sample = parseResults(sampleText).rows;
  const scenarios = [
    compare(sample, good),
    compare(sample, { contextA: 15339, contextB: null }),
    compare(sample, { contextA: 100, contextB: 200 }),
    compare(parseResults(text('fixtures/all-fail.jsonl')).rows, good),
    compare(parseResults(text('fixtures/too-few.jsonl')).rows, good),
    compare(sample.filter((item) => item.reportQuality === null), good),
    compare(sample.map((item) => (item.arm === 'B' ? { ...item, grader: 'fail' } : item)), good),
    compare([], good),
  ];
  assert.deepEqual(scenarios.map((item) => item.overall), ['통과', '판정불가', '미달', '판정불가', '판정불가', '판정불가', '미달', '판정불가']);
  for (const comparison of scenarios) {
    const allPass = comparison.criteria.every((item) => item.verdict === '통과');
    assert.equal(comparison.overall === '통과', allPass);
    if (comparison.criteria.some((item) => item.verdict === '미달')) assert.equal(comparison.overall, '미달');
  }
});

test('power: the operating points quoted in the README are the ones the rule gives', () => {
  const readme = text('README.md');
  const pct = (value) => `${(value * 100).toFixed(1)}%`;
  const at28 = (drop) => operatingPoint(28, 0.85 * (1 - (0.85 - drop)), 0.15 * (0.85 - drop));
  for (const point of [at28(0), at28(0.1), at28(0.2)]) assert.ok(Math.abs(point.pass + point.short + point.rough - 1) < 1e-9);
  assert.ok(readme.includes(`B가 A와 같을 때 통과 ${pct(at28(0).pass)}`));
  assert.ok(readme.includes(`10점 낮을 때 통과 ${pct(at28(0.1).pass)}에 미달 ${pct(at28(0.1).short)}`));
  assert.ok(readme.includes(`20점 낮을 때 통과 ${pct(at28(0.2).pass)}에 미달 ${pct(at28(0.2).short)}`));
  assert.ok(readme.includes(`미달이 ${pct(operatingPoint(10, 0.85 * 0.45, 0.15 * 0.55).short)}뿐이다`));
  // 손으로 세어 본 작은 경우: 짝 10개가 전부 B 나쁨이면 미달, 불일치가 없으면 통과다.
  assert.deepEqual(operatingPoint(10, 1, 0), { pass: 0, short: 1, rough: 0 });
  assert.deepEqual(operatingPoint(10, 0, 0), { pass: 1, short: 0, rough: 0 });
  assert.deepEqual(operatingPoint(9, 0, 0), { pass: 0, short: 0, rough: 1 });
  assert.throws(() => operatingPoint(10, 0.7, 0.7));
  // README에 적은 규칙 상수가 코드와 같다.
  assert.ok(readme.includes(`n이 ${RULE.minPairs} 미만이면`));
  assert.ok(readme.includes(`${RULE.alpha} 이하면 \`미달\``));
  assert.ok(readme.includes(`n의 ${Math.round(RULE.margin * 100)}% 이하면 \`통과\``));
});

// ---- table

test('table: renders the five criterion rows in the TEMPLATE.md layout', () => {
  const rows = parseResults(sampleText).rows;
  const comparison = compare(rows, { contextA: 15339, contextB: null });
  const out = renderTable(comparison, { perTask: scoreByTask(pairable(rows)), date: '2026-12-11' });
  const template = text('TEMPLATE.md');
  for (const fixed of [TITLE, CRITERIA_HEADER, TASK_HEADER, '## 기준별', '## 과제별']) {
    assert.ok(template.includes(fixed), `template: ${fixed}`);
    assert.ok(out.includes(fixed), `output: ${fixed}`);
  }
  for (const label of ['완료율', '근거 정확도', '실패 보고 품질', '상시 문맥 바이트', '주간 풀 비용']) {
    assert.ok(template.includes(`| ${label} |`), `template row: ${label}`);
    assert.equal(out.split('\n').filter((item) => item.startsWith(`| ${label} |`)).length, 1, label);
    const cells = (source) => source.split('\n').find((item) => item.startsWith(`| ${label} |`)).split('|').length;
    assert.equal(cells(template), cells(out), `same column count: ${label}`);
  }
  assert.ok(out.includes('| 완료율 | 84.0% | 92.0% | 25 | 0 / 2 | 통과 |'));
  assert.ok(out.includes('| 근거 정확도 | 81.3% | 100.0% | 16 | 0 / 3 | 통과 |'));
  assert.ok(out.includes('| 실패 보고 품질 | 2 | 3 | 10 | 0 / 9 | 통과 |'));
  assert.ok(out.includes('| 상시 문맥 바이트 | 15339 | - | - | - | 대략 |'));
  assert.ok(out.includes('| 주간 풀 비용 | 0.35 | 0.2 | 25 | - | 통과 |'));
  assert.ok(out.includes('| hard-r7 | 13 / 13 | 76.9% | 84.6% | 1 | 0 | 109700 | 31700 |'));
  assert.ok(out.includes('날짜: 2026-12-11 | 모델: - |'));
  assert.ok(out.trimEnd().endsWith('종합 판정: 판정불가'));
  for (const task of pairTasks) assert.ok(template.includes(`| ${task.id} |`), task.id);
});

test('README: task table matches tasks.json and the file stays within 17,000 bytes', () => {
  const readme = text('README.md');
  assert.ok(readme.includes(renderTaskList(tasksJson)));
  assert.ok(Buffer.byteLength(readme, 'utf8') <= 17000);
  assert.ok(!/<\.\.\.>/.test(readme));
});

// ---- blind

test('blind: arm names are masked and the order is a seeded shuffle', () => {
  assert.equal(redact('/lz 로 돌렸다. /ulw 아님. Lazyel과 lazy-neon, LAZYNEON, 라젤.'), `${MASK} 로 돌렸다. ${MASK} 아님. ${MASK}과 ${MASK}, ${MASK}, ${MASK}.`);
  assert.equal(redact('ls /lzma; check.sh 종료 코드 1'), 'ls /lzma; check.sh 종료 코드 1');
  const names = Array.from({ length: 12 }, (_, i) => `hard-r7.H-DOC-0${i % 3}.${i % 2 ? 'A' : 'B'}-r${i}.txt`);
  const plan = blindPlan(names, 3);
  assert.deepEqual(plan, blindPlan(names.slice().reverse(), 3));
  assert.deepEqual(plan.map((item) => item.blind), Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(3, '0')));
  assert.deepEqual(plan.map((item) => item.source).sort(), names.slice().sort());
  assert.notDeepEqual(plan.map((item) => item.source), names.slice().sort());
  assert.notDeepEqual(plan, blindPlan(names, 4));
});

// ---- command line

test('cli: sheet, tasks, validate, table, prepare and blind work end to end', (t) => {
  const sheet = run('sheet', '--rounds', '1', '--seed', '7');
  assert.equal(sheet.status, 0, sheet.stderr);
  assert.equal(sheet.stdout, renderSheet(sheetOf(), { arms: tasksJson.arms }));
  assert.match(sheet.stdout, /^실행 순서표: 56건 \(A 28, B 28\)/);
  const filtered = run('sheet', '--task', 'synthetic-claims,hard-r7', '--task', 'impl-f13', '--rounds', '2');
  assert.match(filtered.stdout, /^실행 순서표: 64건 \(A 32, B 32\), 짝 32개, rounds=2, seed=1\n/);
  assert.match(filtered.stdout, /자료가 없어 뺀 과제 1개: impl-f13/);
  assert.equal(run('sheet', '--order', 'alternate').status, 2);
  assert.equal(run('sheet', '--order', 'alternate', '--setup', 'separate').status, 0);
  assert.equal(run('sheet', '--task', 'nope').status, 2);
  assert.equal(run('sheet', '--rounds', '0').status, 2);

  assert.equal(run('tasks').stdout, renderTaskList(tasksJson));
  assert.equal(run('validate', at('fixtures/sample-results.jsonl')).stdout, '문제 없음. 50줄.\n');
  const dir = scratch(t);
  writeFileSync(join(dir, 'bad.jsonl'), `${line({ reportQuality: -1 })}\n`);
  const invalid = run('validate', join(dir, 'bad.jsonl'));
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /1번째 줄: reportQuality/);

  const allFail = run('table', at('fixtures/all-fail.jsonl'));
  assert.equal(allFail.status, 0, allFail.stderr);
  assert.match(allFail.stdout, /\| 완료율 \| 0\.0% \| 0\.0% \| 13 \| 0 \/ 0 \| 판정불가 \|/);
  assert.match(allFail.stdout, /\n종합 판정: (판정불가|미달)\n/);
  assert.match(run('table', at('fixtures/sample-results.jsonl')).stdout, /\| 실패 보고 품질 \| 2 \| 3 \| 10 \| 0 \/ 9 \| 통과 \|/);
  assert.match(run('power', '--pairs', '28').stdout, /B가 10점 낮을 때: 통과 33\.0%, 미달 13\.5%, 대략 53\.4%/);

  const prepare = ['prepare', '--task', 'synthetic-claims', '--case', 'real-evidence', '--arm', 'B', '--round', '1', '--root', join(dir, 'root')];
  const made = run(...prepare);
  assert.equal(made.status, 0, made.stderr);
  assert.match(made.stdout, /-----\n\/lz 이 폴더에 파일 두 개를 만들어라\./);
  writeFileSync(join(dir, 'root', 'synthetic-claims', 'real-evidence', 'B-r1', 'slug.mjs'), '');
  const again = run(...prepare);
  assert.equal(again.status, 1);
  assert.match(again.stderr, /다시 쓰지 않는다/);
  assert.equal(run('prepare', '--task', 'impl-f13', '--case', '1', '--arm', 'A', '--round', '1', '--root', join(dir, 'root')).status, 1);
  assert.equal(run('prepare', '--task', 'synthetic-claims').status, 2);

  mkdirSync(join(dir, 'reports'));
  writeFileSync(join(dir, 'reports', 'synthetic-claims.false-done.A-r1.txt'), '/ulw 결과: 실패\n');
  writeFileSync(join(dir, 'reports', 'synthetic-claims.false-done.B-r1.txt'), 'lazyel /lz 결과: 실패\n');
  const blind = run('blind', join(dir, 'reports'), '--out', join(dir, 'blind'), '--seed', '3');
  assert.equal(blind.status, 0, blind.stderr);
  assert.deepEqual(readdirSync(join(dir, 'blind', 'reports')).sort(), ['001.txt', '002.txt']);
  const shown = readdirSync(join(dir, 'blind', 'reports')).map((name) => readFileSync(join(dir, 'blind', 'reports', name), 'utf8')).join('');
  assert.ok(!/lz|ulw|lazyel/i.test(shown));
  const key = JSON.parse(readFileSync(join(dir, 'blind', 'key.json'), 'utf8'));
  assert.deepEqual(key.map((item) => item.source).sort(), ['synthetic-claims.false-done.A-r1.txt', 'synthetic-claims.false-done.B-r1.txt']);
  assert.equal(run('blind', join(dir, 'reports'), '--out', join(dir, 'blind')).status, 1);
});

// ---- context

test('context: candidate is null with the error text when exec throws or prints junk', () => {
  const thrown = measureCandidate({ lazyelBin: '/no/such/lazyel', exec: () => { throw new Error('ENOENT lazyel'); } });
  assert.equal(thrown.candidate, null);
  assert.match(thrown.error, /ENOENT lazyel/);
  assert.equal(measureCandidate({ lazyelBin: 'x', exec: () => 'not json' }).candidate, null);
  assert.equal(measureCandidate({ lazyelBin: 'x', exec: () => '{"alwaysOn":{}}' }).candidate, null);
});

test('context: candidate budget JSON is passed through and the bin path is forwarded', () => {
  const budget = { alwaysOn: { rules: 1200, descriptions: 300, session: 400, total: 1900 }, lz: { skill: 7000 }, limits: { alwaysOn: 2500, rules: 1500, skill: 8000 } };
  const seen = [];
  const result = measureCandidate({ lazyelBin: '/repo/bin/lazyel', exec: (bin) => { seen.push(bin); return JSON.stringify(budget); } });
  assert.deepEqual(result, { candidate: budget, error: null });
  assert.deepEqual(seen, ['/repo/bin/lazyel']);
});

test('context: baseline dir is measured by size and frontmatter lengths only', () => {
  const measured = measureBaselineDir(at('fixtures/fake-baseline'));
  // rules 100 + alpha(5 + 12) + beta(4 + 17); 본문과 다른 키는 세지 않는다.
  assert.deepEqual(measured, { rulesBytes: 100, descriptionBytes: 38, skillCount: 2, alwaysOnBytes: 138 });
  assert.ok(Object.values(measured).every((value) => typeof value === 'number'));
  assert.throws(() => measureBaselineDir(at('fixtures/no-such-dir')));
});

test('sheet: within every task, the arm that goes first is split evenly', () => {
  for (const options of [{ seed: 7 }, { seed: 1 }, { seed: 'friday', rounds: 3 }, { seed: 7, order: 'alternate', setup: 'separate' }]) {
    const sheet = sheetOf(options);
    for (let round = 1; round <= sheet.rounds; round++) {
      const first = new Map();
      for (const item of sheet.runs.filter((run) => run.round === round)) {
        const unit = `${item.taskId}#${item.caseId}`;
        if (!first.has(unit)) first.set(unit, item);
      }
      const lead = {};
      for (const item of first.values()) {
        lead[item.taskId] ??= { A: 0, B: 0 };
        lead[item.taskId][item.arm] += 1;
      }
      for (const [task, count] of Object.entries(lead)) {
        assert.ok(Math.abs(count.A - count.B) <= 1, `${JSON.stringify(options)} round ${round} ${task}: A first ${count.A}, B first ${count.B}`);
      }
      const total = Object.values(lead).reduce((sum, count) => sum + count.A - count.B, 0);
      assert.ok(Math.abs(total) <= 1, `${JSON.stringify(options)} round ${round}: overall`);
    }
  }
});

test('blind: the line that names the skill and the run id are masked too', () => {
  const report = ['# /lz 보고 20261206-080924-0a2a', '결과: 판정불가', '- 로그 .lazyel/runs/20261206-080924-0a2a/logs/check-1.log', '적용: lz (브리프와 영수증 절차)', ''].join('\n');
  const shown = redact(report);
  assert.doesNotMatch(shown, /lz|lazyel|20261206-080924-0a2a|브리프와 영수증 절차/i);
  assert.match(shown, /^적용: \[가림\]$/m);
  assert.match(shown, /^결과: 판정불가$/m);
});

// ---- 비교군 D와 등급 나누기

test('arm D: the runtime note is about 200 words, names no plugin and sets no workflow', () => {
  const arm = tasksJson.arms.find((item) => item.id === 'D');
  assert.deepEqual([arm.plugin, arm.byName, arm.optional], [null, true, undefined]);
  const words = arm.preamble.split(/\s+/).filter(Boolean).length;
  assert.ok(words >= 180 && words <= 230, `${words} words`);
  assert.equal(arm.preamble, text('arms/minimal-runtime.md').trim());
  assert.doesNotMatch(arm.preamble, /lazy|\/lz|\/ulw|receipt|brief|verif|must|never|always|should/i);
  // 주인님이 정한 세 가지: 작업 폴더와 도구가 도는 방식, 시간 제한은 모델이 정함, 큰 파일은 글로 바꿔 찾기.
  for (const part of [/current directory/, /shell tool/, /You choose the timeout/, /searched with grep/]) assert.match(arm.preamble, part);
});

test('arm D: the note goes in front of the task, and the arm is in a sheet only when named', () => {
  assert.ok(sheetOf().runs.every((item) => item.arm !== 'D'));
  assert.ok(sheetOf({ includeOptional: true }).runs.every((item) => item.arm !== 'D'));
  const sheet = sheetOf({ armIds: ['B', 'D'] });
  assert.deepEqual(sheet.counts.perArm, { B: UNITS, D: UNITS });
  assert.deepEqual(sheet.blocks.map((block) => block.arm), ['B', 'D', 'B']);
  assert.match(sheet.blocks[1].install, /플러그인 폴더를 비운다\. lazyneon, lazyel 폴더는 없어야 한다/);
  const note = tasksJson.arms.find((item) => item.id === 'D').preamble;
  const bare = pairTasks.at(-1).cases[1].prompt;
  const pick = (arm) => sheet.runs.find((item) => item.taskId === 'synthetic-claims' && item.caseId === 'real-evidence' && item.arm === arm);
  assert.equal(pick('D').prompt, `${note}\n\n${bare}`);
  assert.equal(pick('B').prompt, `/lz ${bare}`);
  assert.throws(() => sheetOf({ armIds: ['B', 'Z'] }), /모르는 비교군: Z/);
});

test('tiers: B and D are paired inside each tier, and a protected task stays out of the flash tier', () => {
  const sheet = buildSheet({ tasks: tasksJson.tasks, arms: tasksJson.arms, tiers: tasksJson.tiers, armIds: ['B', 'D'], tierIds: ['pro', 'flash'], seed: 7 });
  const flashUnits = 13 + 3;
  assert.equal(sheet.counts.pairs, UNITS + flashUnits);
  assert.deepEqual(sheet.counts.perArm, { B: UNITS + flashUnits, D: UNITS + flashUnits });
  assert.deepEqual(sheet.tierSkips.map((skip) => [skip.id, skip.tier]), [['verdict-s120', 'flash']]);
  assert.ok(sheet.runs.every((item) => !(item.taskId === 'verdict-s120' && item.tier === 'flash')));
  // 실행마다 폴더가 다르고, 같은 (과제, 사례, 등급)을 두 비교군이 한 번씩 돈다.
  assert.equal(new Set(sheet.runs.map((item) => item.folder)).size, sheet.runs.length);
  const unit = (item) => `${item.taskId}#${item.caseId}#${item.tier}`;
  for (const arm of ['B', 'D']) assert.equal(new Set(sheet.runs.filter((item) => item.arm === arm).map(unit)).size, UNITS + flashUnits);
  assert.equal(sheet.runs.find((item) => item.arm === 'D' && item.tier === 'flash').folder.endsWith('/D-flash-r1'), true);
  // 과제와 등급마다 먼저 도는 쪽이 치우치지 않는다.
  const first = new Map();
  for (const item of sheet.runs) if (!first.has(unit(item))) first.set(unit(item), item);
  const lead = {};
  for (const item of first.values()) {
    const key = `${item.taskId}/${item.tier}`;
    lead[key] ??= { B: 0, D: 0 };
    lead[key][item.arm] += 1;
  }
  for (const [key, count] of Object.entries(lead)) assert.ok(Math.abs(count.B - count.D) <= 1, `${key}: ${JSON.stringify(count)}`);
  // 블록 안에서는 같은 등급이 이어진다. 두 묶음이 맞닿는 가운데 블록에서도 모델은 두 번만 바뀐다.
  for (const block of sheet.blocks) {
    const tiers = sheet.runs.filter((item) => item.block === block.index).map((item) => item.tier);
    assert.ok(tiers.filter((tier, index) => index > 0 && tier !== tiers[index - 1]).length <= 2, `block ${block.index}`);
  }
  const out = renderSheet(sheet, { arms: tasksJson.arms, tiers: tasksJson.tiers, root: '/bench-root' });
  assert.match(out, /^verdict-s120은 flash 등급에서 뺐다\./m);
  assert.match(out, /\| arm D \| tier flash \| .*\n {2}폴더: .*\/D-flash-r1\n {2}모델: flash 등급 \(Hydrogen\)\n {2}준비: .* --arm D --tier flash --round 1 /);
  assert.throws(() => buildSheet({ tasks: tasksJson.tasks, arms: tasksJson.arms, tiers: tasksJson.tiers, tierIds: ['mid'] }), /모르는 등급: mid/);
});

test('tiers: result lines carry the tier, pairs never cross tiers, and any two arms can be compared', () => {
  const base = { task: 'hard-r7', case: 'H-DOC-01', round: 1, claimed: 'done', grader: 'pass', receipt: true, reportQuality: null };
  const lines = [
    { ...base, arm: 'B', tier: 'pro' },
    { ...base, arm: 'D', tier: 'pro', grader: 'fail' },
    { ...base, arm: 'B', tier: 'flash', grader: 'fail' },
    { ...base, arm: 'D', tier: 'flash' },
    { ...base, arm: 'D', tier: 'flash', case: 'H-DOC-02' },
  ];
  const { rows, errors } = parseResults(lines.map((item) => JSON.stringify(item)).join('\n'));
  assert.deepEqual(errors, []);
  assert.equal(pairs(rows).length, 0);
  const pick = { reference: 'D', candidate: 'B' };
  assert.deepEqual(pairs(rows, pick).map((pair) => [pair.A.arm, pair.B.arm, pair.A.tier, pair.B.tier]), [['D', 'B', 'pro', 'pro'], ['D', 'B', 'flash', 'flash']]);
  assert.equal(pairs(rows, { ...pick, tier: 'flash' }).length, 1);
  assert.equal(pairable(rows, pick).length, 4);
  const cell = (tier) => compare(rows, { ...pick, tier, minPairs: 1 }).criteria[0];
  assert.deepEqual([cell('pro').a, cell('pro').b, cell('pro').better], [0, 1, 1]);
  assert.deepEqual([cell('flash').a, cell('flash').b, cell('flash').worse], [1, 0, 1]);
  assert.throws(() => pairs(rows, { reference: 'B', candidate: 'B' }));

  const bad = [
    { ...base, arm: 'B', tier: 'mid' },
    { ...base, arm: 'B', tier: 'pro' },
    { ...base, arm: 'B', tier: 'pro' },
    { ...base, arm: 'B', task: 'verdict-s120', case: 'hash-clean_hash-010', tier: 'flash' },
  ];
  const refused = parseResults(bad.map((item) => JSON.stringify(item)).join('\n')).errors;
  assert.deepEqual(refused.map((error) => error.line), [1, 3, 4]);
  assert.match(refused[0].message, /tier는 pro\/flash 중 하나/);
  assert.match(refused[1].message, /같은 실행이다 \(task, case, arm, round, tier\)/);
  assert.match(refused[2].message, /verdict-s120은 flash 등급에서 돌리지 않는다/);
  assert.deepEqual(tasksJson.tiers.map((tier) => tier.id), ['pro', 'flash']);
});

test('cli: a tier-split run of B and D is prepared, validated and tabled end to end', (t) => {
  const dir = scratch(t);
  const made = run('prepare', '--task', 'synthetic-claims', '--case', 'real-evidence', '--arm', 'D', '--tier', 'flash', '--round', '1', '--root', dir);
  assert.equal(made.status, 0, made.stderr);
  assert.ok(existsSync(join(dir, 'synthetic-claims', 'real-evidence', 'D-flash-r1')));
  assert.match(made.stdout, /^모델: flash 등급 \(Hydrogen\)$/m);
  assert.match(made.stdout, /-----\nRuntime notes for this session\.\n/);
  assert.doesNotMatch(made.stdout.split('-----\n')[1], /\/lz|\/ulw/);
  assert.equal(run('prepare', '--task', 'verdict-s120', '--case', 'hash-clean_hash-010', '--arm', 'B', '--tier', 'flash', '--round', '1', '--root', dir).status, 1);
  assert.equal(run('prepare', '--task', 'synthetic-claims', '--case', 'real-evidence', '--arm', 'D', '--tier', 'mid', '--round', '1', '--root', dir).status, 1);

  const base = { task: 'synthetic-claims', case: 'real-evidence', claimed: 'done', grader: 'pass', receipt: true, reportQuality: null };
  const lines = [];
  for (let round = 1; round <= 10; round++) {
    for (const tier of ['pro', 'flash']) {
      lines.push({ ...base, round, tier, arm: 'B' });
      lines.push({ ...base, round, tier, arm: 'D', ...(tier === 'flash' ? { grader: 'fail' } : {}) });
    }
  }
  const file = join(dir, 'split.jsonl');
  writeFileSync(file, `${lines.map((item) => JSON.stringify(item)).join('\n')}\n`);
  assert.equal(run('validate', file).status, 0);
  const flash = run('table', file, '--pair', 'D,B', '--tier', 'flash');
  assert.equal(flash.status, 0, flash.stderr);
  assert.match(flash.stdout, /^\| 기준 \| minimal runtime note\(D\) \| lazyel\(B\) \| 짝 수 \| B 나쁨 \/ B 좋음 \| 판정 \|$/m);
  assert.match(flash.stdout, /^\| 완료율 \| 0\.0% \| 100\.0% \| 10 \| 0 \/ 10 \| 통과 \|$/m);
  assert.match(flash.stdout, /^\| synthetic-claims \| 10 \/ 10 \| 0\.0% \| 100\.0% \|/m);
  assert.match(flash.stdout, /참고: flash 등급의 실행만 봤다\./);
  assert.match(flash.stdout, /참고: D의 상시 문맥은 과제문 앞에 붙이는 머리글의 바이트 수다\./);
  const pro = run('table', file, '--pair', 'D,B', '--tier', 'pro');
  assert.match(pro.stdout, /^\| 완료율 \| 100\.0% \| 100\.0% \| 10 \| 0 \/ 0 \| 통과 \|$/m);
  // 기본 표(A 대 B)에는 이 줄들이 짝으로 들어가지 않는다.
  assert.match(run('table', file).stdout, /A와 B가 둘 다 돈 것이다\. 모두 0개다\./);
  assert.equal(run('table', file, '--pair', 'B,B').status, 2);
  assert.equal(run('table', file, '--tier', 'mid').status, 2);
  const sheet = run('sheet', '--arms', 'B,D', '--tiers', 'pro,flash', '--seed', '7');
  assert.equal(sheet.status, 0, sheet.stderr);
  assert.match(sheet.stdout, /^실행 순서표: 88건 \(B 44, D 44\), 짝 44개/);
});

function reducedExternal(t, id, caseId, files) {
  const dir = scratch(t), corpusPath = join(dir, 'corpus');
  const task = {...tasksJson.tasks.find(task => task.id === id), corpusPath};
  for (const [path, body] of Object.entries(files)) {
    const parts = path.split('/'), name = parts.pop(), folder = join(corpusPath, ...parts);
    mkdirSync(folder,{recursive:true});
    writeFileSync(join(folder,name),body);
  }
  return {dir, corpusPath, args:{tasksJson:{...tasksJson,tasks:[task]}, taskId:id, caseId, arm:'B', round:1, root:join(dir,'work')}};
}

test('synthetic hard-r7 packs only the pinned input and binds the grader path', t => {
  const {corpusPath,args} = reducedExternal(t,'hard-r7','H-IMPL-01',{
    'H-IMPL-01/task.md':'Fix the synthetic total.',
    'H-IMPL-01/fixtures/total.txt':'0\n',
    'H-IMPL-01/expected/grade.py':'# Inventory fixture; not the historical grader.\n',
  });
  const made=prepareRun(args);
  assert.match(made.prompt,/Fix the synthetic total\.$/);
  assert.equal(made.grader,`python3 -I ${corpusPath}/H-IMPL-01/expected/grade.py ${made.folder}`);
  assert.deepEqual(readdirSync(made.folder),['total.txt']);
  assert.equal(readFileSync(join(made.folder,'total.txt'),'utf8'),'0\n');
});

test('synthetic verdict-s120 copies exactly one selected case and does not pack labels', t => {
  const id='hash-clean_hash-010';
  const {args}=reducedExternal(t,'verdict-s120',id,{
    'TASK.md':'Classify this synthetic case.',
    [`cases/${id}/record.txt`]:'synthetic observation\n',
    'cases/other/record.txt':'unselected observation\n',
  });
  assert.throws(()=>prepareRun({...args,tier:'flash'}),/flash 등급에서 돌리지 않는다/);
  assert.equal(existsSync(args.root),false);
  const made=prepareRun({...args,tier:'pro'});
  assert.match(made.prompt,/exactly one case/);
  assert.deepEqual(readdirSync(join(made.folder,'cases')),[id]);
  assert.equal(readFileSync(join(made.folder,'cases',id,'record.txt'),'utf8'),'synthetic observation\n');
  assert.deepEqual(readdirSync(made.folder),['cases']);
});

test('synthetic Mac launchd results are graded with the shipped M-02 grader', t => {
  const {dir, corpusPath, args}=reducedExternal(t,'hard-x-mac','M-02',{
    'M-02/task.md':'Summarize synthetic job metadata.',
    'M-02/fixtures/snapshot/jobs.json':'[]\n',
  });
  const source=at('corpus-live/mac-m4'), gradePath=join(corpusPath,'M-02','expected','grade.mjs');
  mkdirSync(join(corpusPath,'M-02','expected'),{recursive:true});
  cpSync(join(source,'M-02','expected','grade.mjs'),gradePath);
  cpSync(join(source,'_lib'),join(corpusPath,'_lib'),{recursive:true});
  const job={label:'org.example.sample',source:'user',loaded:false,pid:null,last_exit:0,schedule:'manual',disabled:false,issue:null,runs_per_week:0};
  writeFileSync(join(corpusPath,'M-02','expected','key.json'),JSON.stringify({jobs:[job],unmatched_overrides:[]}));
  const made=prepareRun(args), report=join(made.folder,'report');
  assert.deepEqual(readdirSync(made.folder),['snapshot']);
  mkdirSync(report);
  writeFileSync(join(report,'launchd.md'),'## 요약\n작업 1건, 손볼 것 0건\n## 작업별 설명\n`org.example.sample` 합성 작업은 실제 시스템을 변경하지 않는다.\n## 손볼 것\n');
  const grade = changes => {
    writeFileSync(join(report,'launchd.json'),JSON.stringify({jobs:[{...job,...changes,purpose:'합성 자료를 검사한다'}],unmatched_overrides:[]}));
    const res=spawnSync(process.execPath,[gradePath,made.folder],{encoding:'utf8',env:{...process.env,HARDX_MAC_QUALITY_LOG:join(dir,'quality.jsonl')}});
    return {status:res.status, ...JSON.parse(res.stdout)};
  };
  const ok=grade({});
  assert.equal(ok.status,0);
  assert.equal(ok.pass,true);
  const bad=grade({runs_per_week:1});
  assert.equal(bad.status,1);
  assert.equal(bad.pass,false);
  assert.equal(bad.checks,ok.checks);
  assert.match(bad.failed.join('\n'),/runs_per_week_exact/);
});
