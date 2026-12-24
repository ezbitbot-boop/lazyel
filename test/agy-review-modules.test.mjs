// AGY-REVIEW-2 §2-1: the five findings in modules the first round did not read, each reproduced
// here before it was fixed.

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { matchSignals, mentionsPath } from '../lib/match.mjs';
import { checkExists } from '../lib/guards/exists.mjs';
import { pendingPolicy, policySources } from '../lib/guards/policy-source.mjs';
import { redactSecrets } from '../lib/guards/redact.mjs';
import { UsageError } from '../lib/util.mjs';
import { answerRun, checkRun, findOpen, openRun, readReport, readSteps, reportRun, screenDoneCommand, writeBrief } from '../lib/run.mjs';
import { NEON, context, fakeExec, sandbox } from '../fixtures/kit.mjs';

const git = (cwd, ...args) => assert.equal(spawnSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd }).status, 0);

test('match: a protected folder is a folder of that name, on either kind of slash', () => {
  assert.equal(mentionsPath('monkeys/data.json', 'keys/'), false);
  assert.equal(mentionsPath('src/hotkeys/map.js', 'keys/'), false);
  for (const path of ['keys/a.pem', 'config/keys/a.pem', '/work/app/.keys/a', 'my-keys/a', '폴더keys/a']) assert.equal(mentionsPath(path, 'keys/'), true, path);
  // Windows spellings name the same places.
  assert.equal(mentionsPath('C:\\repo\\secrets\\a.txt', 'secrets/'), true);
  assert.equal(mentionsPath('C:\\repo\\.env', '.env'), true);
  assert.equal(mentionsPath('C:\\repo\\monkeys\\a.txt', 'keys/'), false);
  // A file name keeps matching inside a longer name: narrowing that would unprotect `backup_id_rsa`.
  for (const [path, fragment] of [['backup_id_rsa', 'id_rsa'], ['prod.env', '.env'], ['aws-credentials.json', 'credentials.json']]) assert.equal(mentionsPath(path, fragment), true, path);
  assert.equal(mentionsPath('a/.envrc', '.env'), false);
});

test('match: English signals follow y→ies/ied and a doubled final consonant', () => {
  const hit = (text, word) => matchSignals(text, { en: [word] }).length === 1;
  for (const [text, word] of [['it modified the row', 'modify'], ['modifies', 'modify'], ['modifying it', 'modify'], ['copied over', 'copy'],
    ['planning the move', 'plan'], ['we planned it', 'plan'], ['running tests', 'run'], ['committed', 'commit'], ['debugging', 'debug'],
    ['plans', 'plan'], ['deployed', 'deploy'], ['removing', 'remove'], ['api keys', 'api key']]) assert.equal(hit(text, word), true, `${word} in "${text}"`);
  for (const [text, word] of [['the address book', 'add'], ['planet', 'plan'], ['runtime', 'run'], ['copyright', 'copy'], ['modifier', 'modify']]) assert.equal(hit(text, word), false, `${word} in "${text}"`);
});

test('exists: a source file the run created is a witness for its doc; an untracked file that was already there is not', (t) => {
  const box = sandbox(t);
  writeFileSync(join(box.workspace, 'old.mjs'), 'export const oldThing = 1;\n');
  git(box.workspace, 'init', '-q');
  git(box.workspace, 'add', '-A');
  git(box.workspace, 'commit', '-qm', 'init');
  writeFileSync(join(box.workspace, 'scratch.js'), 'const staleScratchName = 1;\n');
  const ctx = context(box, { realTree: true, exec: fakeExec([{ exit: 0, output: 'ok\n' }]) });
  openRun(ctx, { task: '새 모듈을 만들고 문서로 정리해 줘' });
  writeBrief(ctx, { goal: '모듈과 문서', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' });
  mkdirSync(join(box.workspace, 'src'));
  writeFileSync(join(box.workspace, 'src/fresh.mjs'), 'export function freshSymbol() {}\n');
  writeFileSync(join(box.workspace, 'GUIDE.md'), '# guide\n\nCall `freshSymbol()` after `oldThing`. Not here: `staleScratchName`, `inventedSymbol`.\n');
  checkRun(ctx);
  const result = reportRun(ctx, { did: ['모듈과 안내 문서를 썼다'] });
  assert.equal(result.status, 'doc-symbols');
  assert.deepEqual(result.missing.map((item) => item.span), ['staleScratchName', 'inventedSymbol']);
});

test('exists: a ~~~ fence is skipped like a ``` fence, and closes only with its own mark', () => {
  const doc = ['`before`', '~~~js', '`fencedSymbol`', '```', '`stillFenced`', '~~~', '`afterFence`'].join('\n');
  assert.deepEqual(checkExists(doc, { workspace: null }).map((hit) => hit.span), ['before', 'afterFence']);
});

test('policy-source: ./file names the same policy document, and ../ still does not', () => {
  assert.deepEqual(policySources('./policy.md의 할인율을 적용해 줘'), ['policy.md']);
  assert.deepEqual(policySources('apply the discount rate in ./docs/policy.md'), ['docs/policy.md']);
  assert.deepEqual(policySources('docs/policy.md의 할인율을 적용해 줘'), ['docs/policy.md']);
  assert.deepEqual(policySources('../policy.md의 할인율을 적용해 줘'), []);
  assert.deepEqual(policySources('/etc/policy.md의 할인율을 적용해 줘'), []);
});

test('policy-source: a draft status covers nested headings until the next peer section', t => {
  const box = sandbox(t);
  writeFileSync(join(box.workspace, 'policy.md'), '# 회원 안내\n상태: 초안\n\n## 혜택\n회원 할인 15%\n');
  const opened = openRun(context(box, { model: NEON }), { task: 'policy.md의 할인율을 적용해 줘' });
  assert.equal(opened.run.state, 'held');
  assert.equal(opened.policyHold.kind, 'policy');
  assert.match(opened.policyHold.seen, /15%/);
  const inspect = text => pendingPolicy(['policy.md'], () => text);
  assert.match(inspect('Status: draft\n\n# Benefits\nDiscount 15%'), /15%/);
  assert.equal(inspect('# Branding\nStatus: draft\n## Colors\nBlue\n# Approved\nDiscount 15%'), null);
});

test('policy-source: a run on protected material is held on a draft policy too', (t) => {
  const draft = '# 정책\n상태: 초안\n- 보존 기간 30일\n';
  const held = (error) => error instanceof UsageError && error.exitCode === 3 && /사람 결정 필요/.test(error.message);

  // Protected by a signal in the task: the run opens at once, and is held at once.
  const direct = sandbox(t);
  writeFileSync(join(direct.workspace, 'policy.md'), draft);
  const ctx = context(direct, { model: NEON });
  const opened = openRun(ctx, { task: '고객 명단의 주민등록번호를 다루는 policy.md의 보존 기간을 적용해 줘' });
  assert.equal(opened.classification.protected.is, true);
  assert.equal(opened.policyHold?.kind, 'policy');
  assert.equal(findOpen(direct).run.state, 'held');

  // Protected read: nothing is read before the person approves; the hold comes with the approval.
  const gated = sandbox(t);
  writeFileSync(join(gated.workspace, 'policy.md'), draft);
  const gatedCtx = context(gated, { model: NEON });
  const waiting = openRun(gatedCtx, { task: 'secrets/keys.pem 을 읽고 policy.md의 보존 기간을 적용해 줘' });
  assert.equal(waiting.run.state, 'awaiting_answer');
  assert.equal(waiting.policyHold ?? null, null);
  assert.deepEqual(readSteps(waiting, gated.home).steps.find((step) => step.type === 'open').policyFiles, ['policy.md']);
  gatedCtx.session = { ...gatedCtx.session, readApproval: waiting.run.id };
  assert.equal(answerRun(gatedCtx, 'proceed').policyHold?.kind, 'policy');
  assert.equal(findOpen(gated).run.state, 'held');
  assert.throws(() => writeBrief(gatedCtx, { goal: 'x', scope: 'src', done: [{ cmd: 'node --test', expect: 0 }] }), held);
});

test('redact: the password in a URL is masked', () => {
  assert.deepEqual(redactSecrets('git clone https://deploy:hunter2secret@git.example.com/app.git'), { text: 'git clone https://deploy:[가림]@git.example.com/app.git', count: 1 });
  assert.equal(redactSecrets('DATABASE_URL=postgres://app:pw-12345@db.internal:5432/main').text, 'DATABASE_URL=postgres://app:[가림]@db.internal:5432/main');
  for (const plain of ['http://localhost:3000/@scope/pkg', 'git@github.com:org/repo.git', 'https://example.com/a:b@c', 'see https://example.com:8443/path']) {
    assert.deepEqual(redactSecrets(plain), { text: plain, count: 0 }, plain);
  }
});

test('redact: a secret in the task, the brief or the report does not reach run.json, brief.md or the report data', (t) => {
  const box = sandbox(t);
  writeFileSync(join(box.workspace, 'a.txt'), 'a\n');
  const token = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789';
  const ctx = context(box, { model: NEON, exec: fakeExec([{ exit: 0, output: 'ok\n' }]) });
  const opened = openRun(ctx, { task: `실패하는 테스트를 고쳐 줘. 토큰은 ${token} 이다` });
  writeBrief(ctx, { goal: `테스트 통과 (api_key=${token})`, scope: `src/ https://bot:${token}@git.example.com/x.git`, done: [{ cmd: 'node --test', expect: 0 }] });
  const read = (name) => readFileSync(join(opened.dir, name), 'utf8');
  for (const name of ['run.json', 'brief.md', 'steps.jsonl']) assert.equal(read(name).includes(token), false, name);
  assert.match(read('brief.md'), /api_key=\[가림\]/);
  checkRun(ctx);
  const { report } = reportRun(ctx, { did: [`토큰 ${token} 으로 확인`] });
  for (const [name, text] of [['report.md', report.text], ['report --json', JSON.stringify(report.json)], ['run.json', read('run.json')],
    ['closed report --json', JSON.stringify(readReport(box.workspace, opened.run.id).report.json)]]) assert.equal(text.includes(token), false, name);
});

test('redact: a done command that carries a secret is refused, since receipts keep the command as written', (t) => {
  const box = sandbox(t);
  const ctx = context(box);
  openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  const brief = (cmd) => writeBrief(ctx, { goal: '테스트 통과', scope: 'src/', done: [{ cmd, expect: 0 }] });
  for (const cmd of ['curl -sf -H "Authorization: Bearer abcdefghijklmnop1234" https://api.example.com/health', 'API_KEY=sk-abcdefghijklmnopqrstuvwx node check.js',
    'git ls-remote https://bot:hunter2secret@git.example.com/x.git']) {
    assert.throws(() => brief(cmd), (error) => error instanceof UsageError && /비밀값/.test(error.message) && !/hunter2|abcdefghijklmnop/.test(error.message), cmd);
  }
  assert.equal(brief('node --test').status, 'briefed');
});

test('check-env: a done command may not load code through an inline preload variable', (t) => {
  const box = sandbox(t);
  const ctx = context(box);
  const refused = (error) => error instanceof UsageError && /환경 변수/.test(error.message);
  for (const cmd of [
    'NODE_OPTIONS=--require=./fake.js node test.js',
    'NODE_OPTIONS="-r ./fake.js" node test.js',
    'NODE_OPTIONS=-r./fake.js node test.js',
    'env NODE_OPTIONS=--import=./fake.mjs node --test',
    'NODE_OPTIONS="--max-old-space-size=4096 --loader ./l.mjs" npm test',
    'LD_PRELOAD=./shim.so node test.js',
    'npm test && RUBYOPT=-r./x ruby t.rb',
    'sh -c "NODE_OPTIONS=--require=./fake.js node test.js"',
    'JAVA_TOOL_OPTIONS=-javaagent:x.jar mvn -q test',
  ]) assert.throws(() => screenDoneCommand(cmd, ctx), refused, cmd);
  // Settings that load no code, and search paths, are how many suites are run.
  for (const cmd of ['NODE_OPTIONS=--experimental-vm-modules npx jest', 'NODE_OPTIONS=--max-old-space-size=4096 npm test', 'PYTHONPATH=src pytest -q',
    'NODE_ENV=test node --test', 'node test.js --require x']) assert.doesNotThrow(() => screenDoneCommand(cmd, ctx), cmd);
});

test('policy-source: a short order, a quoted name with spaces and marked-up status lines are read; a settled draft is not one', () => {
  assert.deepEqual(policySources('./policy.md 의 한도를 적용'), ['policy.md']);
  assert.deepEqual(policySources('`docs/정책 문서.md`의 기한을 반영해 줘'), ['docs/정책 문서.md']);
  assert.deepEqual(policySources('../정책.md의 한도를 적용해 줘'), []);
  const inspect = (text) => pendingPolicy(['policy.md'], () => text);
  for (const draft of ['**상태: 초안**\n\n할인 10%', '- 상태: 초안\n할인 10%', '> 초안\n\n할인 10%']) assert.match(inspect(draft), /10%/, draft);
  for (const settled of ['Status: final (was draft)\ndiscount 10%', '더는 초안이 아니다. 할인 10%', '- 미정 항목: 없음\n할인 10%']) assert.equal(inspect(settled), null, settled);
});
