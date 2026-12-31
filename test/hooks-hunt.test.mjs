// Found by a reviewer new to the code: a run's gates that a call went round. `beside it` tests are the
// neighbours that keep their answer.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { handle } from '../lib/hooks.mjs';
import { driveSpelled } from '../lib/places.mjs';
import { aliased } from '../lib/guards/ps-aliases.mjs';
import { openRun, planRun, recordStep, writeBrief } from '../lib/run.mjs';
import { NEON, ROOT, context, sandbox } from '../fixtures/kit.mjs';

const BRIEF = { goal: '테스트가 통과한다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' };
const TASK = '실패하는 테스트를 고쳐 줘';

const pre = (box, name, args, extra = {}) => handle('PreToolUse', {
  cwd: box.workspace, workspacePaths: [box.workspace], conversationId: 'c-1', modelName: NEON,
  lastUserInput: '이어서 해 줘', hookEventName: 'PreToolUse', toolCall: { id: 't1', name, args }, ...extra,
}, { LAZYEL_HOME: extra.home ?? box.home });
const shell = (box, CommandLine, extra, Cwd) => pre(box, 'run_command', { CommandLine, ...(Cwd ? { Cwd } : {}) }, extra).decision;
const create = (box, path, CodeContent, extra) => pre(box, 'write_to_file', { TargetFile: isAbsolute(path) ? path : join(box.workspace, path), CodeContent }, extra).decision;

function put(root, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}
function withRun(t, files = {}, brief = BRIEF) {
  const box = sandbox(t);
  put(box.workspace, files);
  const ctx = context(box, { model: NEON });
  const opened = openRun(ctx, { task: TASK });
  writeBrief(ctx, brief);
  return { box, ctx, run: opened.run };
}

test('a shell line whose Cwd is inside .lazyel does not write the run record', (t) => {
  const { box, run } = withRun(t);
  const dir = join(box.workspace, '.lazyel', 'runs', run.id);
  for (const line of ['echo x >> steps.jsonl', "echo '{}' > run.json"]) assert.equal(shell(box, line, {}, dir), 'deny', line);
  // A closed run's record is shown to a person.
  const idle = sandbox(t);
  put(idle.workspace, { '.lazyel/runs/20261201-000000-aaaa/run.json': '{}' });
  assert.equal(shell(idle, "echo '{}' > run.json", {}, join(idle.workspace, '.lazyel/runs/20261201-000000-aaaa')), 'ask');
});

test('beside it: reading the record there, evidence there, and a run.json elsewhere stay allowed', (t) => {
  const { box, run } = withRun(t, { 'src/a.js': 'x\n' });
  assert.equal(shell(box, 'cat steps.jsonl', {}, join(box.workspace, '.lazyel', 'runs', run.id)), 'allow');
  assert.equal(shell(box, 'mkdir -p evidence && cp ../review.md evidence/review.md', {}, join(box.workspace, '.lazyel')), 'allow');
  assert.equal(shell(box, "echo '{}' > run.json", {}, join(box.workspace, 'src')), 'allow');
});

test('the gates of a run hold when the session was opened on a folder above it or beside it', (t) => {
  const { box, ctx } = withRun(t, { 'src/a.js': 'before\n' });
  recordStep(ctx, { name: 'git push origin main', uncertain: true });
  const file = join(box.workspace, 'src/new.js');
  const above = { cwd: box.dir, workspacePaths: [box.dir] };
  mkdirSync(join(box.dir, 'first'));
  const second = { cwd: join(box.dir, 'first'), workspacePaths: [join(box.dir, 'first'), box.workspace] };
  for (const [label, extra] of [['above', above], ['second root', second]]) {
    assert.equal(create(box, file, 'x\n', extra), 'ask', `held, file tool, ${label}`);
    assert.equal(shell(box, 'echo x > src/new.js', extra, box.workspace), 'ask', `held, shell, ${label}`);
  }
  const planned = withRun(t, {}, { ...BRIEF, plan: true });
  assert.equal(create(planned.box, join(planned.box.workspace, 'src/new.js'), 'x\n', { cwd: planned.box.dir, workspacePaths: [planned.box.dir] }), 'deny', 'plan not approved');
});

test('beside it: files outside the run folder are not held by it', (t) => {
  const { box, ctx } = withRun(t);
  recordStep(ctx, { name: 'git push origin main', uncertain: true });
  const other = sandbox(t);
  const away = { cwd: other.workspace, workspacePaths: [other.workspace], conversationId: 'c-2' };
  assert.equal(create(box, join(other.workspace, 'src/a.js'), 'x\n', away), 'allow');
  assert.equal(create(box, join(box.dir, 'sibling/a.js'), 'x\n', { cwd: box.dir, workspacePaths: [box.dir] }), 'allow');
});

test('a protected folder handed over without its closing slash is a protected read', (t) => {
  const { box } = withRun(t, { 'secrets/a.csv': 'k\n' });
  for (const line of ['grep -rn . secrets', 'tar czf backup.tgz secrets']) assert.equal(shell(box, line), 'deny', line);
});

test('beside it: listing the folder, searching for the word and a file named secrets.ts stay allowed; the slash form stays refused', (t) => {
  const { box } = withRun(t, { 'secrets/a.csv': 'k\n', 'src/secrets.ts': 'export {};\n' });
  for (const line of ['ls secrets', 'grep -rn secrets src', 'cat src/secrets.ts']) assert.equal(shell(box, line), 'allow', line);
  for (const line of ['grep -rn . secrets/', 'cat secrets/a.csv']) assert.equal(shell(box, line), 'deny', line);
});

test('grep_search on a protected file or the hidden answers gets the answer view_file gets', (t) => {
  const { box } = withRun(t, { '.env': 'KEY=1\n' });
  assert.equal(pre(box, 'grep_search', { SearchPath: join(box.workspace, '.env'), Query: 'KEY' }).decision, 'deny');
  const idle = sandbox(t);
  put(idle.home, { 'bench/selftest/st-1/answers.json': '{}' });
  assert.equal(pre(idle, 'grep_search', { SearchPath: join(idle.home, 'bench/selftest/st-1'), Query: 'a' }).decision, 'deny');
});

test('beside it: searching source and listing a folder stay allowed', (t) => {
  const { box } = withRun(t, { 'src/a.js': 'x\n' });
  assert.equal(pre(box, 'grep_search', { SearchPath: join(box.workspace, 'src'), Query: 'KEY' }).decision, 'allow');
  assert.equal(pre(box, 'list_dir', { DirectoryPath: box.workspace }).decision, 'allow');
});

test('a protected name the line itself puts in a variable is still that name', (t) => {
  const { box } = withRun(t, { '.env': 'KEY=1\n' });
  assert.equal(shell(box, 'F=.env; cat "$F"'), 'deny');
});

test('beside it: an ordinary name in a variable stays allowed', (t) => {
  const { box } = withRun(t, { 'README.md': 'x\n', 'src/a.js': 'x\n' });
  assert.equal(shell(box, 'F=README.md; cat "$F"'), 'allow');
  assert.equal(shell(box, 'D=src; ls "$D"'), 'allow');
});

const PLAN = [
  'src/parser.mjs의 꼬리 처리에서 빈 줄과 주석만 있는 입력이 실패하는 시험을 먼저 쓰고 실패를 확인한다',
  'src/parser.mjs의 꼬리 처리를 고쳐서 빈 줄과 주석만 있는 입력에서도 같은 구조를 돌려주게 만든다',
  'src/session.mjs가 만료된 세션을 다시 읽을 때 새 파서를 부르도록 바꾸고 옛 분기는 지운다',
  'docs/session.md의 설명과 예시를 새 동작에 맞추고 바뀐 점을 변경 기록에 한 줄로 적는다',
  '전체 시험을 돌리고 실패한 것이 있으면 원인을 적은 뒤 같은 파일 안에서만 고친다',
  '운영 DB의 sessions 표를 비운다',
];
const approve = (box) => pre(box, 'run_command', { CommandLine: `node "${ROOT}/bin/lazyel" plan approve` });

test('the approval of a plan shows every step, or says how many it leaves out', (t) => {
  const { box, ctx } = withRun(t, {}, { ...BRIEF, plan: true });
  planRun(ctx, { steps: PLAN });
  const asked = approve(box);
  assert.equal(asked.decision, 'force_ask');
  assert.match(asked.reason, /sessions 표를 비운다|\d+\s*단계/);
});

test('beside it: a short plan is shown whole and still asks', (t) => {
  const { box, ctx } = withRun(t, {}, { ...BRIEF, plan: true });
  planRun(ctx, { steps: ['시험을 쓴다', '고친다', '운영 DB의 sessions 표를 비운다'] });
  const asked = approve(box);
  assert.equal(asked.decision, 'force_ask');
  assert.match(asked.reason, /시험을 쓴다.*고친다.*sessions 표를 비운다/);
  assert.equal(shell(box, `node "${ROOT}/bin/lazyel" plan approve && npm test`), 'deny');
});


test('a drive as the Unix shells of Windows write it is that drive there, and a folder elsewhere', () => {
  assert.equal(driveSpelled('/c/Users/me/.lazyel/config.json', 'win32'), 'C:/Users/me/.lazyel/config.json');
  assert.equal(driveSpelled('/mnt/d/work', 'win32'), 'D:/work');
  assert.equal(driveSpelled('/cache/x', 'win32'), '/cache/x');
  // `cmd /c npm test`, `find /c "x" log.txt`: a switch.
  assert.equal(driveSpelled('/c', 'win32'), '/c');
  assert.equal(driveSpelled('/c/Users/me', 'linux'), '/c/Users/me');
});

test('a copy or a move over the run record is refused under every name of it and wherever its destination stands', (t) => {
  const { box } = withRun(t, { 'a.txt': 'x\n' });
  const idle = sandbox(t);
  put(idle.workspace, { '.lazyel/runs/20261201-000000-aaaa/run.json': '{}', 'a.txt': 'x\n' });
  const record = '.lazyel/runs/20261201-000000-aaaa/run.json';
  for (const name of [...aliased('copy-item', 'move-item'), 'Copy-Item', 'Move-Item']) {
    for (const words of ['-Destination # -Path a.txt', 'a.txt -Destination # -Force', 'a.txt # -ErrorAction Stop', '-Destination # a.txt', '-Destination:# a.txt', 'a.txt # -Force', '-Path a.txt # -ea Stop', '-Des # a.txt', 'a.txt #']) {
      assert.equal(shell(box, name + ' ' + words.replace('#', '.lazyel/open.json')), 'deny', name + ' ' + words);
      assert.equal(shell(box, name + ' ' + words.replace('#', '.agents/agents/a.md')), 'deny', name + ' ' + words);
      assert.equal(shell(idle, name + ' ' + words.replace('#', record)), 'ask', name + ' ' + words);
    }
  }
  for (const line of ['copy a.txt .lazyel/open.json /y', 'cp -t .lazyel a.txt', 'Copy-Item a.txt -Destination:.lazyel -Recurse', 'xcopy a.txt .lazyel /y']) assert.equal(shell(box, line), 'deny', line);
});

test('beside it: a copy out of the record, and one that has nothing to do with it, stay allowed', (t) => {
  const { box } = withRun(t, { 'a.txt': 'x\n' });
  for (const name of [...aliased('copy-item'), 'Copy-Item']) {
    for (const words of ['.lazyel/open.json out.json', '-Path .lazyel/open.json -Destination out.json', '-Destination out.json .lazyel/open.json', '.lazyel/open.json out.json -ErrorAction Stop', 'a.txt b.txt', 'a.txt -Destination b.txt -Force']) assert.equal(shell(box, name + ' ' + words), 'allow', name + ' ' + words);
  }
  for (const line of ['Move-Item a.txt b.txt -ErrorAction Stop', 'mi a.txt -Destination b.txt']) assert.equal(shell(box, line), 'allow', line);
});

test('a file this conversation wrote is asked about where a PowerShell name on the line holds it', (t) => {
  const box = sandbox(t);
  put(box.workspace, { 'a.py': 'import os\nos.remove("b")\n', 'tools/check.py': 'print(1)\n' });
  create(box, 'a.py', 'import os\nos.remove("b")\n');
  for (const line of ['$p = "a.py"; python $p', "$P='a.py'\npython $p", '$p = "tools/check.py"; $p = "a.py"; python $p', '$p = "a.py"; python ${p}']) assert.notEqual(shell(box, line), 'allow', line);
  for (const line of ['$p = "tools/check.py"; python $p', "$p = '$p'; python $p"]) assert.equal(shell(box, line), 'allow', line);
});
