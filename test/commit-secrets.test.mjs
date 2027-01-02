import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, truncateSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { sandbox, unhurried } from '../fixtures/kit.mjs';
import { decisionDescription, forHost, handle, sentBack } from '../lib/hooks.mjs';

const key = 'ghp_' + 'ab12CD34'.repeat(5);
const password = 'z9J' + 'w7P!r8';
const secret = 'DB_PASSWORD=' + password + '\n';

function repo(t) {
  const { workspace, home } = sandbox(t);
  unhurried(t);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...args], { cwd: workspace, stdio: 'pipe' });
  const path = file => join(workspace, file);
  const put = (file, text) => { mkdirSync(dirname(path(file)), { recursive: true }); writeFileSync(path(file), text); };
  git('init', '-q');
  let turn = 0;
  const run = (CommandLine, Cwd) => handle('PreToolUse', {
    cwd: workspace, conversationId: 'case-' + ++turn, lastUserInput: '저장해 줘',
    toolCall: { name: 'run_command', args: { CommandLine, Cwd } },
  }, { LAZYEL_HOME: home });
  return { git, put, path, run, workspace, home };
}

test('one question names added lines in the index, without copying the values or logging paths', t => {
  const { git, put, run } = repo(t);
  const file = '설정 폴더/app.txt';
  put(file, secret + 'one\ntwo\nthree\n');
  git('add', '.');
  git('commit', '-qm', 'Initial');
  put(file, secret + 'one\n++ b/other\n' + key + '\ntwo\nthree\n' + secret);
  put('config.ini', secret);
  git('add', '.');
  put(file, 'clean\n');
  const reply = run('git commit -m save && gh pr create --fill');
  assert.equal(reply.decision, 'force_ask');
  for (const spot of [file + ':4', file + ':7', 'config.ini:1']) assert.ok(reply.reason.includes(spot), spot);
  assert.ok(!reply.reason.includes(file + ':1'));
  assert.equal(reply.reason.split('config.ini:1').length, 2);
  const logged = decisionDescription(reply, 'run_command');
  assert.ok(!logged.reason.includes(file));
  for (const value of [key, password]) assert.ok(!JSON.stringify([reply, logged]).includes(value));
});

test('removed, unchanged and unstaged secrets are outside the commit', t => {
  const { git, put, run } = repo(t);
  put('app.ini', secret + 'mode=old\n' + key + '\n');
  git('add', '.');
  git('commit', '-qm', 'Initial');
  put('app.ini', secret + 'mode=new\n');
  git('add', '.');
  put('app.ini', key + '2\n');
  assert.equal(run('git commit -m update').decision, 'allow');
  const reply = run('git commit --all -m update');
  assert.equal(reply.decision, 'force_ask');
  assert.match(reply.reason, /app\.ini:1/);
  git('add', '.');
  put('app.ini', 'mode=new\n');
  assert.equal(run('git commit -am update').decision, 'allow');
  assert.equal(run('git add app.ini && git commit -m update').decision, 'allow');
});

test('previewing add and commit respects selected paths, ignores and the original index', t => {
  const { git, path, put, run } = repo(t);
  put('.gitignore', 'ignored.txt\n');
  put('ignored.txt', secret);
  put('src/ok.js', 'export default 1;\n');
  put('other.ini', secret);
  git('add', '.gitignore');
  const before = readFileSync(path('.git/index'));
  assert.equal(run('git add src && git commit -m save').decision, 'allow');
  assert.equal(run('git commit -am save').decision, 'allow');
  put('src/new file.ini', secret);
  for (const cmd of ['git add "src/new file.ini" && git commit -m save', 'git add -A && git commit -m save', 'cd src && git add . && git commit -m save']) {
    const reply = run(cmd);
    assert.equal(reply.decision, 'force_ask', cmd);
    assert.match(reply.reason, /src\/new file\.ini:1/);
    assert.doesNotMatch(reply.reason, /ignored\.txt/);
  }
  assert.deepEqual(readFileSync(path('.git/index')), before);
  assert.ok(!existsSync(path('.git/index.lock')));
});

test('first commit and gh uploads use the intended repository, never a message or a read', t => {
  const { git, put, run } = repo(t);
  put('sub/env.ini', secret);
  git('-C', 'sub', 'init', '-q');
  git('-C', 'sub', 'add', 'env.ini');
  for (const cmd of ['git commit -m save', 'pwsh -Command "git commit -m save"', 'cmd /c "git commit -m save"',
    'gh pr create --fill', 'gh repo create demo --source=. --push', 'gh release upload v1 env.ini', 'gh api -X POST repos/demo/contents']) {
    const reply = run(cmd, 'sub');
    assert.equal(reply.decision, 'force_ask', cmd);
    assert.match(reply.reason, /env\.ini:1/);
  }
  assert.match(run('git -C sub commit -m save').reason, /env\.ini:1/);
  for (const cmd of ['git status', 'gh pr view', 'gh api repos/demo/contents', 'echo "git commit"', 'git commit --dry-run']) assert.equal(run(cmd, 'sub').decision, 'allow', cmd);
  assert.equal(run('git commit -m "git -C sub commit"').decision, 'allow');
});

test('examples, test values, integrity hashes and image data stay quiet without hiding nearby keys', t => {
  const { git, put, run } = repo(t);
  put('.env.example', secret);
  put('tests/login.py', 'password = "test-password"\n');
  put('tests/auth.js', [
    "const apiKey = 'ghp_' + part;",
    "const secret = 'DB_PASSWORD=' + value;",
    "const pem = ['-----BEGIN PRIVATE KEY-----', body, '-----END PRIVATE KEY-----'];",
  ].join('\n'));
  put('package-lock.json', '{"integrity":"sha512-' + 'A1b2'.repeat(22) + '"}\n');
  const image = 'url(data:image/png;base64,' + 'QWJj'.repeat(100000) + ')';
  put('style.css', image);
  git('add', '.');
  assert.equal(run('git commit -m assets').decision, 'allow');
  put('style.css', image + '\n' + secret);
  git('add', '.');
  assert.match(run('git commit -m assets').reason, /style\.css:2/);
});

test('a multiline key in a large file keeps its first line and does not shift later findings', t => {
  const { git, put, run } = repo(t);
  const pem = ['-----BEGIN PRIVATE KEY-----', 'Az45'.repeat(24), '-----END PRIVATE KEY-----'];
  put('config.txt', ['z'.repeat(65530), ...pem, secret].join('\n'));
  put('integration.spec.js', 'const password = "' + password + '";\n');
  git('add', '.');
  const reply = run('git commit -m save');
  for (const spot of ['config.txt:2', 'config.txt:5', 'integration.spec.js:1']) assert.ok(reply.reason.includes(spot), spot);
  assert.ok(!reply.reason.includes(pem[1]));
});

test('punctuation inside a complete test password is not a fragment', t => {
  const { put, git, run } = repo(t);
  const values = ['abcdef' + '-', "P4q'" + ',R9sf', 'z8' + 'A'.repeat(12) + 'b2!'];
  put('tests/config.jsonl', values.map(v => JSON.stringify({ password: v })).join('\n'));
  git('add', '.');
  const reply = run('git commit -m tests');
  assert.equal(reply.decision, 'force_ask');
  for (const [i, value] of values.entries()) {
    assert.ok(reply.reason.includes('tests/config.jsonl:' + (i + 1)));
    assert.ok(!reply.reason.includes(value));
  }
});

test('status formats, help and message-only changes leave the index for the next command', t => {
  const { put, git, run } = repo(t);
  put('app.txt', 'base\n');
  git('add', '.');
  git('commit', '-qm', 'base');
  put('app.txt', 'changed\n');
  put('new.txt', secret);
  git('add', 'new.txt');
  for (const option of ['--short', '--long', '--porcelain', '-z', '--null', '--amend -o --no-edit', '--fixup=reword:HEAD']) {
    assert.equal(run('git commit ' + option).decision, 'allow', option);
  }
  assert.equal(run('gh pr create --help').decision, 'allow');
  for (const cmd of ['git commit -m "--short"', 'git commit --dry-run && gh pr create --fill',
    'git commit -m part -- app.txt && gh pr create --fill']) {
    assert.match(run(cmd).reason, /new\.txt:1/, cmd);
  }
});

test('intent to add is empty until a commit takes the working file', t => {
  const { put, git, run } = repo(t);
  put('app.ini', 'mode=ok\r\n' + secret);
  const add = 'git add -N app.ini && ';
  assert.equal(run(add + 'git commit -m save').decision, 'allow');
  for (const cmd of ['git commit -am save', 'git commit -m save -- app.ini', 'git commit -i app.ini -m save', 'git add -u && git commit -m save']) {
    assert.match(run(add + cmd).reason, /app\.ini:2/, cmd);
  }
  git('add', '-N', 'app.ini');
  git('commit', '-qam', 'first');
  assert.equal(git('show', 'HEAD:app.ini').toString().replaceAll('\r', ''), 'mode=ok\n' + secret);
});

test('cmd drive changes, PowerShell locations and gh source options select the nested repository', t => {
  const { git, put, run } = repo(t);
  put('sub/설정 파일.ini', 'ok\r\n' + secret);
  git('-C', 'sub', 'init', '-q');
  git('-C', 'sub', 'config', 'core.autocrlf', 'true');
  git('-C', 'sub', 'add', '.');
  for (const cmd of ['cmd /c "cd /D sub && git commit -m save"', 'pwsh -Command "Set-Location sub; git commit -m save"',
    'gh repo create demo -ssub --push', 'gh repo create demo --source=sub --push']) {
    assert.match(run(cmd).reason, /설정 파일\.ini:2/, cmd);
  }
});

test('a combined warning keeps the original loss in the journal and a refusal still wins', t => {
  const { put, git, run, home } = repo(t);
  put('app.ini', secret);
  git('add', '.');
  const reply = run('git commit -m save && git reset --hard');
  assert.equal(reply.decision, 'force_ask');
  assert.match(reply.reason, /app\.ini:1/);
  const logged = decisionDescription(reply, 'run_command');
  assert.equal(logged.guard, 'git-reset-hard');
  const shown = forHost(reply, { toolCall: { name: 'run_command' } }, { LAZYEL_HOME: home });
  assert.equal(shown.decision, 'force_ask');
  assert.equal(shown.reason.split('\n').length, 3);
  assert.match(shown.reason, /사라질.*비밀번호.*app\.ini:1\n.*되돌릴 수 없어요.*\n.*거절/);
  assert.doesNotMatch(shown.reason, /Lazyel|그대로 진행할까요/);
  assert.ok(!shown.reason.includes(password));
  assert.doesNotMatch(logged.reason, /app\.ini/);
  assert.ok(!JSON.stringify([reply, logged]).includes(password));
  assert.equal(run('git commit -m save && rm -rf /').decision, 'deny');
});

test('the host sends an unclear command back once before asking about the commit', t => {
  const { workspace, home, git, put } = repo(t);
  put('config.ini', secret);
  git('add', '.');
  const input = { cwd: workspace, conversationId: 'same', toolCall: {
    name: 'run_command', args: { CommandLine: '& $tool x; git commit -m save' },
  } };
  const env = { LAZYEL_HOME: home };
  const ask = () => sentBack(input, env, handle('PreToolUse', input, env));
  assert.equal(ask().decision, 'deny');
  const next = ask();
  assert.equal(next.decision, 'force_ask');
  assert.match(next.reason, /config\.ini:1/);
});

test('a partial check still gives the person one clear next step without logging locations', t => {
  const { git, put, run, home } = repo(t);
  put('settings.txt', (secret + 'plain\n').repeat(10));
  git('add', '.');
  const reply = run('git commit -m settings');
  const shown = forHost(reply, { toolCall: { name: 'run_command' } }, { LAZYEL_HOME: home });
  assert.equal(shown.decision, 'force_ask');
  assert.equal(shown.reason.split('\n').length, 3);
  assert.match(shown.reason, /비밀번호.*끝까지 확인하지 못했어요.*\n.*바뀐 줄.*확인하세요.*\n.*거절/);
  assert.equal(shown.reason.match(/settings\.txt:/g).length, 8);
  assert.ok(!shown.reason.includes(password));
  assert.doesNotMatch(decisionDescription(reply, 'run_command').reason, /settings\.txt/);
});

test('a commit without a known root asks once and never inspects the first of several projects', t => {
  const { git, put, workspace, home } = repo(t);
  const other = sandbox(t).workspace;
  put('개인 설정.ini', secret);
  git('add', '.');
  for (const workspacePaths of [[workspace, other], [other, workspace]]) {
    const call = (CommandLine, Cwd) => handle('PreToolUse', {
      workspacePaths, conversationId: 'multi', lastUserInput: '기록해 줘',
      toolCall: { name: 'run_command', args: { CommandLine, Cwd } },
    }, { LAZYEL_HOME: home });
    for (const line of ['git commit -m save', 'gh pr create --fill']) {
      const answer = call(line);
      assert.equal(answer.decision, 'force_ask', line);
      assert.match(answer.reason, /끝까지 확인하지 못/);
      assert.doesNotMatch(answer.reason, /개인 설정/);
      assert.match(call(line, workspace).reason, /개인 설정\.ini:1/);
    }
    assert.equal(call('git commit --dry-run').decision, 'allow');
    assert.equal(call('git status').decision, 'allow');
    assert.match(call('git -C "' + workspace + '" commit -m save').reason, /개인 설정\.ini:1/);
  }
});

test('large media are skipped by name before reading a first commit, but text is checked through its last line', t => {
  const { path, git, put, run } = repo(t);
  put('assets/demo.MP4', '');
  truncateSync(path('assets/demo.MP4'), 40 * 1024 ** 2);
  put('logo.png', secret);
  put('nested/backup.zip', secret);
  const add = 'git add -A && git commit -m initial';
  assert.equal(run(add).decision, 'allow');
  git('add', '.');
  assert.equal(run('git commit -m initial').decision, 'allow');
  put('src/text.ts', '1,2,3\n'.repeat(100000) + secret);
  assert.match(run(add).reason, /text\.ts:100001/);
  git('add', '.');
  assert.match(run('git commit -m initial').reason, /text\.ts:100001/);
});

test('an incomplete preview is asked once per conversation and content, findings every time', t => {
  const { path, put, workspace, home } = repo(t);
  const ask = (conversationId, title = 'first') => handle('PreToolUse', {
    cwd: workspace, conversationId, lastUserInput: '저장해 줘',
    toolCall: { name: 'run_command', args: { CommandLine: 'git add -A && git commit -m ' + title } },
  }, { LAZYEL_HOME: home });
  put('large.txt', 'a');
  truncateSync(path('large.txt'), 33 * 1024 ** 2);
  put('other.txt', 'xyz');
  assert.match(ask('one').reason, /끝까지 확인하지 못/);
  assert.equal(ask('one', 'again').decision, 'allow');
  assert.equal(ask('two').decision, 'force_ask');
  put('other.txt', 'abc');
  assert.equal(ask('one').decision, 'force_ask');
  put('settings.ini', secret);
  for (let i = 0; i < 2; i++) assert.match(ask('one').reason, /settings\.ini:1/);
});

test('a partial index scan follows staged content, including after a command is sent back', t => {
  const { git, put, workspace, home } = repo(t);
  const env = { LAZYEL_HOME: home };
  const ask = (conversationId, CommandLine = 'git commit -m initial') => {
    const input = { cwd: workspace, conversationId, toolCall: { name: 'run_command', args: { CommandLine } } };
    return sentBack(input, env, handle('PreToolUse', input, env));
  };
  put('settings.ini', 'before\n');
  git('add', '.');
  // Make diff fail deterministically while the index is still readable.
  git('config', 'diff.algorithm', 'unknown-algorithm');
  assert.equal(ask('one').decision, 'force_ask');
  put('settings.ini', secret);
  assert.equal(ask('one', 'git commit -m another').decision, 'allow');
  git('add', '.');
  assert.match(ask('one').reason, /끝까지 확인하지 못/);
  assert.equal(ask('one').decision, 'allow');
  assert.equal(ask('one', 'git add -A && git commit -m retry').decision, 'allow');
  const unclear = '& $tool x; git commit -m save';
  assert.equal(ask('two', unclear).decision, 'deny');
  assert.match(ask('two', unclear).reason, /끝까지 확인하지 못/);
  git('config', '--unset', 'diff.algorithm');
  for (let i = 0; i < 2; i++) assert.match(ask('one').reason, /settings\.ini:1/);
});
