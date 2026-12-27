// AGY-REVIEW-2 §1, the hook side: what a person is shown before a done check runs (P0-1, P0-2),
// a list that only quotes /lz (P0-5), and writes around an open or closed run record (P0-6a).

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { handle } from '../lib/hooks.mjs';
import { cancelRun, checkKey, checkRun, findOpen, openRun, readMarker, writeBrief } from '../lib/run.mjs';
import { NEON, ROOT, context, fakeExec, sandbox } from '../fixtures/kit.mjs';

const CLI = join(ROOT, 'bin/lazyel');
const pre = (box, name, args, extra = {}) => handle('PreToolUse', {
  cwd: box.workspace, workspacePaths: [box.workspace], conversationId: 'c-1', modelName: NEON,
  lastUserInput: '/lz 테스트를 고쳐 줘', hookEventName: 'PreToolUse', toolCall: { id: 't1', name, args }, ...extra,
}, { LAZYEL_HOME: box.home });
const shell = (box, CommandLine, extra) => pre(box, 'run_command', { CommandLine }, extra);
const key = (...cmds) => checkKey(cmds.map((cmd) => (typeof cmd === 'string' ? { cmd, expect: 0 } : cmd)));
const open = (rest) => `node "${CLI}" open --goal fix --scope src ${rest}`;

// The owner pinned `node check.js` for this workspace: a literal call with it passes unasked.
function pinned(t) {
  const box = sandbox(t);
  mkdirSync(join(box.workspace, '.lazyel'));
  writeFileSync(join(box.workspace, '.lazyel/verify.md'), '## 2. 점검\n- `node check.js`\n');
  writeFileSync(join(box.home, 'approved-checks.json'), JSON.stringify({ [box.workspace]: ['node check.js'] }));
  return box;
}

test('P0-1: the skill\'s own open forms count as shown to a person', (t) => {
  for (const [label, line, cmd] of [
    ['one line', open('--done "node --test" task'), 'node --test'],
    ['heredoc with a quoted tag', open(`--done "node --test" - <<'LZ_TASK'\n실패하는 테스트를 고쳐 줘 (a & b; c > d)\nLZ_TASK`), 'node --test'],
    ['heredoc, double-quoted tag, trailing newline', open('--done "node --test" - <<"LZ_TASK"\n고쳐 줘\nLZ_TASK\n'), 'node --test'],
    ['&& inside the check', open('--done "npm test && node --test" task'), 'npm test && node --test'],
    ['--done=', open('--done="node --test" task'), 'node --test'],
    ['a colon in a quoted goal', `node "${CLI}" open --goal "fix: totals" --scope src --done 'node --test test/a.test.js' task`, 'node --test test/a.test.js'],
  ]) {
    const box = sandbox(t);
    assert.equal(shell(box, line).decision, 'ask', label);
    assert.deepEqual(readMarker(box.home).shownChecks, { workspace: box.workspace, key: key(cmd) }, label);
  }
  const box = pinned(t);
  assert.equal(shell(box, open(`--done "node check.js" - <<'LZ_TASK'\n고쳐 줘\nLZ_TASK`)).decision, 'allow', 'pinned check, heredoc task');
  assert.equal(shell(box, open('--done="node check.js" task')).decision, 'allow', 'pinned check, --done=');
});

test('P0-1: a line the shell may change before it runs is not taken as shown', (t) => {
  for (const [label, line] of [
    ['variable', open('--done "node $X" task')],
    ['substitution', open('--done "node $(cat x)" task')],
    ['backtick', open('--done "node `cat x`" task')],
    ['unquoted glob', open('--done node*test task')],
    ['second command', `${open('--done "node check.js" task')} ; node other.js`],
    ['redirection', `${open('--done "node check.js" task')} > out.txt`],
    ['heredoc with a bare tag expands its body', open('--done "node check.js" - <<LZ_TASK\n고쳐 줘\nLZ_TASK')],
    ['heredoc that ends early and runs the rest', open(`--done "node check.js" - <<'LZ_TASK'\n고쳐 줘\nLZ_TASK\nnode other.js\nLZ_TASK`)],
    ['heredoc that never closes', open(`--done "node check.js" - <<'LZ_TASK'\n고쳐 줘`)],
    ['preload in front', `NODE_OPTIONS=--require=./x.js ${open('--done "node check.js" task')}`],
    ['wrapper in front', `env ${open('--done "node check.js" task')}`],
    ['runtime flag that loads code', `node -r./x.js "${CLI}" open --goal fix --scope src --done "node check.js" task`],
    ['--expect=', open('--done "node check.js" --expect=1 task')],
    ['--workspace=', open('--done "node check.js" --workspace=elsewhere task')],
    ['escape in quotes', open('--done "node check.js\\" x" task')],
  ]) {
    const box = pinned(t);
    assert.notEqual(shell(box, line).decision, 'allow', label);
    assert.equal(readMarker(box.home)?.shownChecks ?? null, null, label);
  }
});

test('P0-2: a final-only check is shown with the brief and is not asked for a second time', (t) => {
  const box = sandbox(t);
  const asked = shell(box, open('--done "node --test" --final-done "node --test all" --final-done="node lint.js" task'));
  assert.equal(asked.decision, 'ask');
  assert.match(asked.reason, /node --test .*마지막 확인.*node --test all ; node lint\.js/);
  const done = [{ cmd: 'node --test', expect: 0 }, { cmd: 'node --test all', expect: 0, finalOnly: true }, { cmd: 'node lint.js', expect: 0, finalOnly: true }];
  const marker = readMarker(box.home);
  assert.equal(marker.shownChecks.key, checkKey(done));

  // What the CLI then does with that note, and what the hook says to the first check.
  const ctx = context(box, { model: NEON });
  ctx.session = { ...ctx.session, shownChecks: marker.shownChecks };
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, { goal: 'fix', scope: 'src', done });
  assert.equal(findOpen(box).run.checkShown, checkKey(done));
  assert.equal(shell(box, `node "${CLI}" check`).decision, 'allow');
});

test('P0-2: a final-only check that was never shown is still asked about before it first runs', (t) => {
  const box = sandbox(t);
  const ctx = context(box, { model: NEON });
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, { goal: 'fix', scope: 'src', done: [{ cmd: 'node --test', expect: 0 }, { cmd: 'node --test all', expect: 0, finalOnly: true }] });
  const first = shell(box, `node "${CLI}" check`);
  assert.equal(first.decision, 'ask');
  assert.match(first.reason, /node --test all/);
  checkRun(ctx);
  assert.equal(shell(box, `node "${CLI}" finish`).decision, 'allow', 'once run, not asked again');

  // A pinned --done does not carry an unpinned --final-done past the person.
  const pin = pinned(t);
  const mixed = shell(pin, open('--done "node check.js" --final-done "node other.js" task'));
  assert.equal(mixed.decision, 'ask');
  assert.match(mixed.reason, /node other\.js/);
});

test('P0-5: a list that quotes /lz under a lead-in line is not a batch of requests', (t) => {
  const box = sandbox(t);
  const read = (lastUserInput) => pre(box, 'read_file', { Path: 'README.md' }, { lastUserInput }).decision;
  for (const quoted of ['비교:\n- /lz A\n- /lz B', 'README에 예시를 넣어 줘:\n1. /lz 테스트 고쳐 줘\n2. /lz 문서 써 줘', '/lz README에 /lz 사용법 쓰기']) {
    assert.equal(read(quoted), 'allow', quoted);
  }
  for (const batch of ['19) /lz 첫 업무\n20) /lz 둘째 업무', '- /lz A\n- /lz B', '/lz A\n/lz B', '\n  1. /lz A\n  2. /lz B']) {
    assert.equal(read(batch), 'deny', batch);
  }
  // Quoting /lz does not start one: opening a run from such a turn is still a person's call.
  const opening = shell(box, `node "${CLI}" open task`, { lastUserInput: '비교:\n- /lz A\n- /lz B' });
  assert.equal(opening.decision, 'force_ask');
});

function running(t) {
  const box = sandbox(t);
  const ctx = context(box, { model: NEON });
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  writeBrief(ctx, { goal: 'fix', scope: 'src', done: [{ cmd: 'node --test', expect: 0 }] });
  return { box, ctx };
}

test('P0-6a: during a run a file tool writes outside the workspace only after a person has seen it', (t) => {
  const { box } = running(t);
  const write = (Path, extra) => pre(box, 'write_file', { Path, Content: 'x' }, extra);
  for (const path of ['../outside.txt', join(box.dir, 'outside.txt'), 'src/../../outside.txt']) {
    const result = write(path);
    assert.equal(result.decision, 'ask', path);
    assert.match(result.reason, /작업 폴더 밖/);
  }
  symlinkSync(box.dir, join(box.workspace, 'out'), 'dir');
  assert.equal(write('out/new.txt').decision, 'ask', 'through a link that leaves the workspace');
  assert.equal(write('src/new.txt').decision, 'allow');
  assert.equal(write(join(box.workspace, 'src/new.txt')).decision, 'allow');
  // The host's own places: the conversation's artifact folder and a second workspace root.
  const brain = join(box.dir, 'brain/c-1');
  assert.equal(write(join(brain, 'task.md'), { artifactDirectoryPath: brain }).decision, 'allow');
  const second = join(box.dir, 'second');
  mkdirSync(second);
  assert.equal(write(join(second, 'a.txt'), { workspacePaths: [box.workspace, second] }).decision, 'allow');
  // No run, no opinion.
  const plain = sandbox(t);
  assert.equal(pre(plain, 'write_file', { Path: '../outside.txt', Content: 'x' }, { lastUserInput: '안녕' }).decision, 'allow');
});

test('a host report cannot turn an inconclusive check into a completion without asking', t => {
  const { box, ctx } = running(t);
  const brain = join(box.dir, 'brain/c-1');
  const write = (Content, Path = join(brain, 'walkthrough.md')) =>
    pre(box, 'write_file', { Path, Content }, { artifactDirectoryPath: brain });
  ctx.exec = fakeExec([{ exit: 127 }]);
  assert.equal(checkRun(ctx).results[0].verdict, 'inconclusive');
  for (const text of ['# 작업 완료', '## 결과\n**결과: 확인됨**', 'Status: Completed.', '결과: guide.md만 대조됨']) {
    const result = write(text);
    assert.equal(result.decision, 'ask', text);
    assert.match(result.reason, /완료 선언/);
  }
  for (const text of ['작업 완료 전 확인할 것', '결과: 미완료', '완료하지 못했습니다.', '- [x] 설치 완료']) {
    assert.equal(write(text).decision, 'allow', text);
  }
  assert.equal(write('결과: 확인됨', 'src/example.md').decision, 'allow');
});

test('a verified run can record completion in the host report', t => {
  const { box, ctx } = running(t);
  assert.equal(checkRun(ctx).run.state, 'verified');
  const brain = join(box.dir, 'brain/c-1');
  const result = pre(box, 'write_file', { Path: join(brain, 'walkthrough.md'), Content: '# 작업 완료' }, { artifactDirectoryPath: brain });
  assert.equal(result.decision, 'allow');
});

test('P0-6a: the record of a closed run stays closed to file tools, and a shell write to it is shown to a person', (t) => {
  const { box, ctx } = running(t);
  const id = findOpen(box).run.id;
  cancelRun(ctx);
  assert.equal(findOpen(box), null);
  const write = (Path) => pre(box, 'write_file', { Path, Content: 'x' }, { lastUserInput: '안녕' }).decision;
  for (const path of [`.lazyel/runs/${id}/steps.jsonl`, `.lazyel/runs/${id}/report.md`, '.lazyel/open.json', join(box.workspace, `.lazyel/runs/${id}/run.json`), './.lazyel//runs/new/run.json']) {
    assert.equal(write(path), 'deny', path);
  }
  // The verification procedure is a draft the session may write between runs; other files are not Lazyel's business.
  assert.equal(write('.lazyel/verify.md'), 'allow');
  assert.equal(write('notes.txt'), 'allow');
  const sh = (line) => shell(box, line, { lastUserInput: '안녕' });
  for (const line of [`echo x > .lazyel/runs/${id}/report.md`, `sed -i s/a/b/ .lazyel/runs/${id}/run.json`, 'rm -rf .lazyel']) {
    const result = sh(line);
    assert.equal(result.decision, line.startsWith('rm') ? 'force_ask' : 'ask', line);
    assert.match(result.reason, /닫힌 실행/);
  }
  assert.equal(sh(`cat .lazyel/runs/${id}/report.md`).decision, 'allow');
  assert.equal(sh(`node "${CLI}" status`).decision, 'allow');
});

test('P0-6a: the hook recognises every subcommand the CLI dispatches', (t) => {
  for (const sub of ['refactor', 'distill', 'scenario', 'local-review', 'vaccinate', 'quality', 'transplant']) {
    const box = sandbox(t);
    shell(box, `node "${CLI}" ${sub}`);
    assert.deepEqual(readMarker(box.home)?.subs, [sub], sub);
  }
});

// agy conversation f888445d: looking through earlier runs in a loop was refused as a write to the record.
test('a loop that only reads the run record is not a write to it', (t) => {
  const { box } = running(t);
  const loop = (body) => shell(box, `cd ${box.workspace} && for d in .lazyel/runs/*; do ${body}; done`);
  assert.equal(loop(`echo "=== $d ==="; cat "$d/brief.md" 2>/dev/null; grep -E '"status"|"task"' "$d/run.json" 2>/dev/null || ls "$d"`).decision, 'allow');
  for (const body of ['rm -rf "$d"', 'cat x > "$d/run.json"', 'node fix.js "$d"', 'cat "$d/brief.md"; mv "$d" /tmp']) {
    const result = loop(body);
    assert.equal(result.decision, 'deny', body);
    assert.match(result.reason, /실행 기록/);
  }
});

// agy conversation 47ae1ef2 step 111: the same reading loop, chained after a test run, was refused.
test('a reading loop after ordinary programs is still not a write to the record', (t) => {
  const { box } = running(t);
  const ws = box.workspace;
  const read = 'for r in .lazyel/runs/*/report.md; do echo "--- $r ---"; cat "$r"; done';
  for (const line of [
    `cd ${ws} && git show --stat HEAD && echo "=== TEST RUN ===" && (node --test || true) && echo "=== RUNS ===" && ${read}`,
    `cd ${ws} && node --test && ${read}`,
    `cd ${ws} && npm test; ${read}`,
    `# every report \\\n${read}`,
  ]) assert.equal(shell(box, line).decision, 'allow', line);
  // What could change the meaning of the loop's words, or use its variable afterwards, keeps the refusal.
  for (const line of [
    `cd ${ws} && cat() { rm -rf "$1"; } && ${read}`,
    `cd ${ws} && cat() ( rm -rf "$1" ) && ${read}`,
    `cd ${ws} && alias cat=rm && ${read}`,
    `cd ${ws} && source ./env.sh && ${read}`,
    `cd ${ws} && ./prepare && ${read}`,
    `cd ${ws} && node --test && ${read}; rm -rf "$r"`,
    `# every report \\\n${read}; rm -rf .lazyel`,
    `cd ${ws} && ${read} && node --test`,
    `cd ${ws} && node --test && for r in .lazyel/runs/*; do rm -rf "$r"; done`,
    `cd ${ws} && node fix.js .lazyel/runs && ${read}`,
  ]) {
    const result = shell(box, line);
    assert.equal(result.decision, 'deny', line);
    assert.match(result.reason, /실행 기록/, line);
  }
});

test('a line that reads two ways starts in its own folder each time', (t) => {
  const { box } = running(t);
  mkdirSync(join(box.workspace, 'sub'), { recursive: true });
  // Said by the check of the record, not by the delete guard.
  for (const line of ['cd sub && find .. -name run.json -delete', 'cd sub # \\\nfind .. -name run.json -delete']) {
    const got = shell(box, line);
    assert.equal(got.decision, 'deny', line);
    assert.match(got.reason, /실행 기록/, line);
  }
  assert.equal(shell(box, 'cd sub # \\\nls ..').decision, 'allow');
  // What only the second reading shows stands before a `cd` that both show.
  const slashed = (path) => path.replaceAll('\\', '/');
  assert.equal(shell(box, `cd "${slashed(dirname(box.home))}" # \\\necho x > ${basename(box.home)}/session.json\ncd "${slashed(box.workspace)}"`).decision, 'deny');
});
