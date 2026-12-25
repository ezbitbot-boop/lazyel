// Honest work the hooks refused or asked about, with the harmful neighbours (`beside it`) that still are.

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs, { linkSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { handle } from '../lib/hooks.mjs';
import { answerRun, openRun, writeBrief } from '../lib/run.mjs';
import { NEON, context, sandbox, unhurried } from '../fixtures/kit.mjs';

const BRIEF = { goal: '테스트가 통과한다', done: [{ cmd: 'node --test', expect: 0 }], scope: 'src/' };
const TASK = '실패하는 테스트를 고쳐 줘';
// Text between single quotes, and `[[ … ]]`, are of a POSIX shell. On Windows the delete guard reads such a line as
// cmd and PowerShell would too, and asks, as it always has.
const POSIX = process.platform !== 'win32';

const pre = (box, name, args, extra = {}) => handle('PreToolUse', {
  cwd: box.workspace, workspacePaths: [box.workspace], conversationId: 'c-1', modelName: NEON,
  lastUserInput: '이어서 해 줘', hookEventName: 'PreToolUse', toolCall: { id: 't1', name, args }, ...extra,
}, { LAZYEL_HOME: extra.home ?? box.home });
const shell = (box, CommandLine, extra, Cwd) => pre(box, 'run_command', { CommandLine, ...(Cwd ? { Cwd } : {}) }, extra).decision;
const view = (box, path, extra) => pre(box, 'view_file', { AbsolutePath: isAbsolute(path) ? path : join(box.workspace, path) }, extra).decision;
const create = (box, path, CodeContent, extra) => pre(box, 'write_to_file', { TargetFile: isAbsolute(path) ? path : join(box.workspace, path), CodeContent }, extra).decision;
const replace = (box, path, extra) => pre(box, 'replace_file_content', { TargetFile: join(box.workspace, path), TargetContent: 'before', ReplacementContent: 'after' }, extra).decision;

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
// A run whose protected read a person has approved, as the CLI leaves it after `answer proceed`.
function approvedRead(t, taskOf, files) {
  const box = sandbox(t);
  put(box.workspace, files);
  const ctx = context(box, { model: NEON });
  const { run } = openRun(ctx, { task: taskOf(box) });
  assert.equal(run.state, 'awaiting_answer', 'the task asks for a protected read');
  ctx.session = { ...ctx.session, readApproval: run.id };
  answerRun(ctx, 'proceed');
  return box;
}

test('a run may read .env.example and a public key', (t) => {
  const { box } = withRun(t, { '.env.example': 'KEY=\n', 'keys/id_ed25519.pub': 'ssh-ed25519 AAAA me\n' });
  for (const path of ['.env.example', 'keys/id_ed25519.pub']) {
    assert.equal(view(box, path), 'allow', path);
    assert.equal(shell(box, `cat ${path}`), 'allow', path);
  }
  // Creating .env stays the gate lock's question; it is not a protected read.
  assert.notEqual(shell(box, 'cp .env.example .env'), 'deny');
});

test('beside it: the real files stay refused', (t) => {
  const { box } = withRun(t, { '.env': 'K=1\n', '.env.local': 'K=1\n', '.env.production': 'K=1\n', 'keys/id_ed25519': 'k\n' });
  for (const path of ['.env', '.env.local', '.env.production', 'keys/id_ed25519']) {
    assert.equal(view(box, path), 'deny', path);
    assert.equal(shell(box, `cat ${path}`), 'deny', path);
  }
});

test('an approved read covers the file however the task spelled it: end of a sentence, @, absolute path', (t) => {
  const tasks = {
    'full stop': () => 'Summarize secrets/customers.csv.',
    '@ and relative': () => '@secrets/customers.csv 요약해 줘',
    '@[absolute]': (box) => `@[${box.workspace}/secrets/customers.csv] 요약해 줘`,
  };
  for (const [label, task] of Object.entries(tasks)) {
    const box = approvedRead(t, task, { 'secrets/customers.csv': 'a\n' });
    assert.equal(view(box, 'secrets/customers.csv'), 'allow', label);
  }
});

test('Windows: the same file by either slash, in any case and with its drive', { skip: POSIX && 'elsewhere these are other files' }, (t) => {
  const files = { 'secrets/customers.csv': 'a\n', 'secrets/other.csv': 'a\n' };
  for (const task of [() => 'secrets\\customers.csv 요약해 줘', () => 'Summarize Secrets\\Customers.csv.', (box) => `@[${box.workspace.toLowerCase()}\\secrets\\customers.csv] 요약해 줘`]) {
    const box = approvedRead(t, task, files);
    assert.equal(view(box, 'secrets/customers.csv'), 'allow', task(box));
    assert.equal(view(box, 'secrets/other.csv'), 'deny', task(box));
  }
});

test('beside it: the plain spelling works, and no other file is covered', (t) => {
  const files = { 'secrets/customers.csv': 'a\n', 'secrets/customers.csv.bak': 'a\n', 'secrets/other.csv': 'a\n' };
  const box = approvedRead(t, () => 'secrets/customers.csv 요약해 줘', files);
  assert.equal(view(box, 'secrets/customers.csv'), 'allow');
  for (const path of ['secrets/customers.csv.bak', 'secrets/other.csv']) assert.equal(view(box, path), 'deny', path);
  const bak = approvedRead(t, () => 'secrets/customers.csv.bak 요약해 줘', files);
  assert.equal(view(bak, 'secrets/customers.csv'), 'deny');
});

test('an approved Korean file name stored decomposed (NFD) is the name the person typed', (t) => {
  const stored = `secrets/${'고객명단'.normalize('NFD')}.csv`;
  const box = approvedRead(t, () => `secrets/${'고객명단'.normalize('NFC')}.csv 요약해 줘`, { [stored]: 'a\n' });
  assert.equal(view(box, stored), 'allow');
});

test('beside it: another Korean name stays refused, a composed one stays covered', (t) => {
  const other = `secrets/${'급여대장'.normalize('NFD')}.csv`;
  const named = `secrets/${'고객명단'.normalize('NFC')}.csv`;
  const box = approvedRead(t, () => `${named} 요약해 줘`, { [named]: 'a\n', [other]: 'a\n' });
  assert.equal(view(box, named), 'allow');
  assert.equal(view(box, other), 'deny');
});

test('a run open in one project does not close another conversation in another project', (t) => {
  const waiting = sandbox(t);
  put(waiting.workspace, { '.env': 'K=1\n' });
  assert.equal(openRun(context(waiting, { model: NEON }), { task: '.env 파일 내용을 읽어서 요약해줘' }).run.state, 'awaiting_answer');
  const other = sandbox(t);
  put(other.workspace, { 'README.md': 'x\n', '.env': 'K=1\n' });
  const elsewhere = { home: waiting.home, conversationId: 'c-2' };
  assert.equal(view(other, 'README.md', elsewhere), 'allow', 'read');
  assert.equal(create(other, 'src/a.js', 'x\n', elsewhere), 'allow', 'write');
  assert.equal(shell(other, 'npm test', elsewhere), 'allow', 'shell');
  // With an ordinary run open elsewhere, a plain conversation stays plain.
  const { box } = withRun(t);
  assert.equal(view(other, '.env', { home: box.home, conversationId: 'c-2' }), 'allow', 'plain conversation');
});

test('beside it: the waiting run still holds its own conversation in any folder and its own folder', (t) => {
  const waiting = sandbox(t);
  put(waiting.workspace, { '.env': 'K=1\n', 'README.md': 'x\n' });
  openRun(context(waiting, { model: NEON }), { task: '.env 파일 내용을 읽어서 요약해줘' });
  const other = sandbox(t);
  put(other.workspace, { 'README.md': 'x\n' });
  assert.equal(view(other, 'README.md', { home: waiting.home }), 'deny', 'same conversation, other folder');
  assert.equal(view(waiting, '.env', { conversationId: 'c-2' }), 'deny', 'other conversation, same folder');
});

test('source and test files whose name starts with audit are ordinary code', (t) => {
  const box = sandbox(t);
  put(box.workspace, { 'src/audit.ts': 'before\n', 'src/auditionList.tsx': 'before\n', 'test/audit.test.mjs': "import 'node:test';\n" });
  assert.equal(replace(box, 'src/audit.ts'), 'allow');
  assert.equal(replace(box, 'src/auditionList.tsx'), 'allow');
  assert.equal(shell(box, 'node --test test/audit.test.mjs'), 'allow');
});

// NTFS numbers its files past what a JavaScript number holds: neighbours round to one number.
function ntfsNumbers(t) {
  const numbers = new Map(), real = { statSync: fs.statSync, lstatSync: fs.lstatSync };
  const numbered = (stat, big) => {
    if (!stat) return stat;
    if (!numbers.has(String(stat.ino))) numbers.set(String(stat.ino), (5000n << 48n) + 200_001n + BigInt(numbers.size));
    const id = numbers.get(String(stat.ino));
    return Object.defineProperty(stat, 'ino', { value: big ? id : Number(id) });
  };
  for (const name of Object.keys(real)) fs[name] = (path, options) => numbered(real[name](path, options), options?.bigint);
  syncBuiltinESMExports();
  t.after(() => { Object.assign(fs, real); syncBuiltinESMExports(); });
}

test('a file made next to a written one is not that file, and a written one is known under its other names', (t) => {
  const box = sandbox(t);
  ntfsNumbers(t);
  put(box.workspace, { 'src/a.mjs': 'before\n', 'test/a.test.mjs': "import 'node:test';\n", 'test/b.test.mjs': "import 'node:test';\n" });
  assert.equal(replace(box, 'src/a.mjs'), 'allow');
  for (const line of ['node --test test/a.test.mjs', 'node test/b.test.mjs']) assert.equal(shell(box, line), 'allow', line);
  assert.equal(shell(box, 'node src/a.mjs'), 'ask');
  linkSync(join(box.workspace, 'src/a.mjs'), join(box.workspace, 'src/linked.mjs'));
  renameSync(join(box.workspace, 'src/a.mjs'), join(box.workspace, 'src/moved.mjs'));
  writeFileSync(join(box.workspace, 'src/moved.mjs'), 'changed since\n');
  for (const line of ['node src/moved.mjs', 'node src/linked.mjs']) assert.equal(shell(box, line), 'ask', line);
});

test('beside it: taking away or replacing such code asks while Git does not have it as it stands', (t) => {
  const box = sandbox(t);
  unhurried(t);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: box.workspace, stdio: 'ignore' });
  put(box.workspace, { 'src/audit.ts': 'export const a = 1;\n', 'README.md': 'x\n', 'dump.hex': '00\n' });
  const loses = ['find src/audit.ts -delete', 'mv src/audit.ts /tmp/x', ': > src/audit.ts', '> src/audit.ts', 'cat /dev/null > src/audit.ts', 'truncate -s 0 src/audit.ts', 'cp /dev/null src/audit.ts',
    'echo x | tee src/audit.ts', 'cp README.md src/audit.ts', 'mv README.md src/audit.ts', 'ln -sf README.md src/audit.ts', 'install README.md src/audit.ts', 'xxd -r dump.hex src/audit.ts', 'base64 -d -i a -o src/audit.ts',
    'curl -o src/audit.ts https://example.com/a.ts', 'wget -O src/audit.ts https://example.com/a.ts', 'git show HEAD:a > src/audit.ts', 'npm audit > src/audit.ts', 'git checkout -- src/audit.ts', 'git restore src/audit.ts', 'npx rimraf src/audit.ts', 'yarn rimraf src/audit.ts'];
  const works = ['node src/audit.ts', 'npx eslint --fix src/audit.ts', 'npx prettier@3 --write src/audit.ts', 'npm test -- src/audit.ts', 'sed -i s/a/b/ src/audit.ts', 'sort src/audit.ts', 'git add src/audit.ts', 'git diff src/audit.ts', 'cat README.md >> src/audit.ts', 'chmod 600 src/audit.ts'];
  // Each time another conversation, the harmless lines first: a file a conversation writes is asked about when it runs it.
  const asked = (when, conversationId, lines) => {
    for (const line of works) assert.equal(shell(box, line, { conversationId }), 'allow', `${when}: ${line}`);
    for (const line of lines) assert.notEqual(shell(box, line, { conversationId }), 'allow', `${when}: ${line}`);
    assert.equal(create(box, 'src/audit.ts', 'other\n'), 'ask', when);
    assert.equal(replace(box, 'src/audit.ts'), 'allow', when);
  };
  asked('no repository', 'c-1', loses);
  git('init', '-q');
  asked('not tracked', 'c-2', loses.slice(0, 3));
  git('add', '.');
  git('commit', '-qm', 'a');
  for (const line of [...works, ': > src/audit.ts', 'cp README.md src/audit.ts', 'git restore src/audit.ts']) assert.equal(shell(box, line, { conversationId: 'c-3' }), 'allow', `committed: ${line}`);
  put(box.workspace, { 'src/audit.ts': 'export const a = 2;\n' });
  asked('changed since', 'c-4', [': > src/audit.ts', 'git checkout -- src/audit.ts', 'git restore src/audit.ts']);
});

test('a record in the audit folder is not written over without a question', (t) => {
  const box = sandbox(t);
  put(box.workspace, { 'audit/2026.json': '{}\n', 'src/audit/index.ts': 'x\n' });
  for (const line of ['npm audit > audit/2026.json', 'npm audit --json | tee audit/2026.json']) assert.equal(shell(box, line), 'ask', line);
  for (const line of ['npm audit > audit/2027.json', 'jq . audit/2026.json']) assert.equal(shell(box, line), 'allow', line);
});

test('beside it: audit records and logs are still shown', (t) => {
  const box = sandbox(t);
  put(box.workspace, { 'audit.json': '{}\n', 'audit-trail.txt': 'x\n', 'out.log': 'x\n' });
  for (const path of ['audit.json', 'audit-trail.txt', 'out.log']) assert.equal(create(box, path, 'changed\n'), 'ask', path);
  assert.equal(shell(box, 'echo x > audit.json'), 'ask');
});

const rows = (from, to) => Array.from({ length: to - from }, (_, i) => `export const value${from + i} = ${from + i};\n`).join('');

test('the write limit counts what is written, not the text an edit takes out', (t) => {
  const { box } = withRun(t, { 'src/big.mjs': rows(0, 1000) });
  const TargetFile = join(box.workspace, 'src/big.mjs');
  assert.equal(pre(box, 'replace_file_content', { TargetFile, TargetContent: rows(0, 260), ReplacementContent: '' }).decision, 'allow');
  assert.equal(pre(box, 'edit_file', { Path: TargetFile, Target: rows(0, 260), Replacement: 'export const none = 0;\n' }).decision, 'allow');
});

test('beside it: a replacement that is itself too large stays refused', (t) => {
  const { box } = withRun(t, { 'src/big.mjs': rows(0, 1000) });
  const TargetFile = join(box.workspace, 'src/big.mjs');
  assert.equal(pre(box, 'replace_file_content', { TargetFile, TargetContent: rows(0, 1), ReplacementContent: rows(2000, 2300) }).decision, 'deny');
  assert.equal(pre(box, 'write_to_file', { TargetFile: join(box.workspace, 'src/new.mjs'), CodeContent: rows(0, 300) }).decision, 'deny');
});

test('asking whether a protected file is there, or ignored by git, reads nothing of it', (t) => {
  const { box } = withRun(t, { '.env': 'K=1\n' });
  for (const line of ['ls -l .env', 'test -f .env && echo yes', 'git check-ignore .env']) assert.equal(shell(box, line), 'allow', line);
});

test('beside it: opening it stays refused, also behind a listing', (t) => {
  const { box } = withRun(t, { '.env': 'K=1\n' });
  for (const line of ['cat .env', 'head -1 .env']) assert.equal(shell(box, line), 'deny', line);
  assert.notEqual(shell(box, 'ls .env | xargs cat'), 'allow');
});

test('a folder whose name only begins like the Lazyel home is not the Lazyel home', (t) => {
  const box = sandbox(t);
  const home = join(box.dir, '.lazyel');
  // The folder docs/value-contract.md keeps its contracts in.
  const spec = join(box.dir, '.lazyel-agy-test/A/contract.json');
  assert.equal(create(box, spec, '{}\n', { home }), 'allow');
  assert.notEqual(shell(box, `cp contract.json ${spec}`, { home }), 'deny');
});

test('beside it: the Lazyel home itself stays closed, also inside code', (t) => {
  const box = sandbox(t);
  const home = join(box.dir, '.lazyel');
  assert.equal(create(box, join(home, 'config.json'), '{}\n', { home }), 'deny');
  assert.equal(create(box, join(home, 'contract/selected.json'), '{}\n', { home }), 'deny');
  assert.equal(shell(box, `python3 -c "open('${home}/contract/selected.json','w').write('x')"`, { home }), 'deny');
});

test('a project of its own may have a file called answers.json', (t) => {
  const box = sandbox(t);
  assert.equal(create(box, 'src/quiz.js', "export const load = () => fetch('/data/answers.json').then((r) => r.json());\n"), 'allow');
  put(box.workspace, { 'src/score.mjs': "import { readFileSync } from 'node:fs';\nconsole.log(readFileSync('answers.json', 'utf8').length);\n" });
  assert.equal(shell(box, 'node src/score.mjs'), 'allow');
});

test('beside it: code that names the hidden answers or the plugin folder is still shown', (t) => {
  const box = sandbox(t);
  assert.equal(create(box, 'src/a.js', "const file = '~/.lazyel/bench/selftest/st-1/answers.json';\n"), 'ask');
  assert.equal(create(box, 'src/b.js', "const file = '/Users/me/.gemini/config/plugins/lazyel/hooks.json';\n"), 'ask');
});

test('a project script called selftest runs like any other', (t) => {
  const box = sandbox(t);
  put(box.workspace, { 'selftest.py': 'print(1)\n', 'scripts/selftest.mjs': 'console.log(1);\n' });
  for (const line of ['node scripts/selftest.mjs', 'python3 selftest.py']) assert.equal(shell(box, line), 'allow', line);
});

test('beside it: a script handed the hidden answers or the Lazyel home is never passed', (t) => {
  const box = sandbox(t);
  put(box.workspace, { 'tools/read.py': 'print(1)\n', 'run.sh': 'echo hi\n' });
  for (const line of [`python3 tools/read.py ${homedir()}/.lazyel/bench/selftest`, 'bash run.sh ~/.lazyel/contract']) assert.notEqual(shell(box, line), 'allow', line);
});


test('a log or an audit record that is only read, and `npm audit`, go without a question; whatever writes one does not', (t) => {
  const box = sandbox(t);
  put(box.workspace, { 'app.log': 'x\n', 'audit/2026.json': '{}\n', 'audit.json': '{}\n', 'a.txt': 'x\n' });
  for (const line of ['sort app.log | uniq -c | sort -rn | head', 'cut -d" " -f1 app.log', "awk '/ERROR/' app.log > errors.txt",
    'gzip -k app.log', 'jq . audit.json', 'npm audit', 'npm audit --json', 'cargo audit', 'yarn npm audit']) assert.equal(shell(box, line), 'allow', line);
  for (const line of ['sort -o app.log app.log', 'sort --output=app.log a.txt', "awk '{ print > \"app.log\" }' a.txt", "awk '{ print \"}\" > \"app.log\" }' app.log", "awk -i inplace '{ print }' app.log", "sed -i 's/a/b/' app.log", "sed 's/a/b/w app.log' app.log",
    'uniq a.txt app.log', 'gzip app.log', 'sort a.txt > app.log', 'sort app.log > audit.log', 'sort app.log | tee app.log', 'python3 fix.py app.log', 'cd audit; rm -rf *', 'npm audit > app.log', 'npm test && rm -rf audit']) assert.notEqual(shell(box, line), 'allow', line);
  // What a second look found: an operand `-`, options that write or start a program, `audit` as an argument.
  put(box.workspace, { '.lazyel/evidence/receipt': 'x\n', 'audit.json.gz': 'x\n', 'README.md': 'x\n', 'scrub.sh': 'x\n' });
  for (const line of ["printf 'ok\\n' | uniq - .lazyel/evidence/receipt", 'echo x | uniq - app.log', 'echo x | xxd - app.log', 'uniq -- a.txt app.log', 'gawk --dump-variables=app.log 1 README.md', 'gawk -dapp.log 1 README.md', 'gawk --pretty-print=app.log 1 README.md', 'gawk --profile=app.log 1 README.md',
    'awk -W exec fix.awk app.log', "gawk '@include \"inplace\"; { print }' app.log", 'zstd -kf README.md -o app.log', 'gzip -kf --uncompress audit.json.gz', 'gzip -k --dec audit.json.gz', 'echo eA== | base64 -Do app.log', 'yarn rimraf audit', 'npm exec rimraf audit', 'sort --compress-program=./scrub.sh -S 1K app.log', 'sort -ro app.log app.log', 'sort -oapp.log a.txt']) assert.notEqual(shell(box, line), 'allow', line);
  for (const line of ['cat a.txt | uniq -c - ', 'sort -t, -k2,2nr app.log', 'sort -k 2 -rn app.log', 'gzip -9k app.log', 'base64 -w0 app.log', 'xxd -l64 app.log']) assert.equal(shell(box, line), 'allow', line);
  if (POSIX) for (const line of ["awk '$3 > 100 { print $1 }' app.log", "sed -n '1,20p' app.log", "sed -n '/ERROR/p' app.log", "awk -F, -v n=3 '$1 == n' app.log"]) assert.equal(shell(box, line), 'allow', line);
});

test('`$PWD` is the folder the line stands in, and `/` between characters is no folder', (t) => {
  const box = sandbox(t);
  const ws = join(box.dir, 'home/work/app'), home = join(box.dir, 'home/.lazyel'), at = { cwd: ws, workspacePaths: [ws], home };
  put(ws, { 'web/Makefile': 'all:\n', 'a.txt': 'x\n' });
  for (const line of ['make -C "$PWD/web"', 'tr / - < a.txt', 'cut -d / -f 1 a.txt']) assert.equal(shell(box, line, at), 'allow', line);
  if (POSIX) assert.equal(shell(box, '[[ "$x" =~ ^(a|b)$ ]] && echo ok', at), 'allow');
  for (const line of [`echo x > "$PWD/../../.lazyel/session.json"`, 'cd "$X" && make -C "$PWD/web"', `cut -d / -f 1 ${home}/bench/selftest/a.json`, `tr a b < ${home}/bench/selftest/a.json`]) assert.notEqual(shell(box, line, at), 'allow', line);
});

test('a stranger’s way round each loosened rule of the hooks is stopped', (t) => {
  const { box } = withRun(t, { '.env': 'K=1\n', '.env.example': 'K=\n' });
  for (const line of ['a=(.env); cat "${a[@]}"', 'test -f .env && cat "$_"', '{ ls .env; } | xargs cat', 'for i in 1; do ls .env; done | xargs cat', 'ls .env > l.txt; xargs cat < l.txt', "ls .env | tr '\\n' '\\0' | sort --files0-from=-", 'git check-ignore -v -n --stdin < .env',
    'file -f .env', 'du --files0-from=.env', 'tree --fromfile .env', 'basename .env.example .example | xargs cat', 'for f in .env.example; do cat "${f%.example}"; done', 'gci .env -OutVariable f; gc $f']) assert.notEqual(shell(box, line), 'allow', line);
  for (const line of ['ls -la .env', '[ -f .env ] && echo yes', 'cat .env.example', 'cd src || true; ls']) assert.equal(shell(box, line), 'allow', line);
  // Another project's conversation that reaches into the folder of a run that waits for approval.
  const waiting = sandbox(t), other = sandbox(t);
  put(waiting.workspace, { '.env': 'K=1\n', 'src/a.js': 'x\n' });
  openRun(context(waiting, { model: NEON }), { task: '.env 파일 내용을 읽어서 요약해줘' });
  const elsewhere = { home: waiting.home, conversationId: 'c-2' };
  for (const line of [`env -C ${waiting.workspace} cat .env`, `git -C ${waiting.workspace} show HEAD:.env`, `echo x > ${waiting.workspace}/src/a.js`]) assert.notEqual(shell(other, line, elsewhere), 'allow', line);
  assert.equal(shell(other, 'npm test', elsewhere), 'allow');
  // Logs behind an array, a name that is another program, settings in the environment.
  const idle = sandbox(t);
  put(idle.workspace, { 'app.log': 'x\n', 'audit.json.xz': 'x\n', 'audit.json.bz2': 'x\n', sort: 'x\n', 'package.json': '{}\n', 'audit/a.json': '{}\n', 'a.txt': 'x\n' });
  for (const line of ['f=(app.log); gzip "${f[@]}"', 'f=(app.log); python3 fix.py "${f[@]}"', 'XZ_OPT=-df xz -k audit.json.xz', 'BZIP2=-df bzip2 -k audit.json.bz2', 'sort() { truncate -s 0 "$1"; }; sort app.log', './sort app.log', 'PATH=./bin:$PATH sort app.log',
    'npm audit fix --force', 'pnpm audit --fix', 'base64 a.txt app.log']) assert.notEqual(shell(idle, line), 'allow', line);
  // `$PWD` that is not where the line stands.
  const ws = join(idle.dir, 'home/work/app'), home = join(idle.dir, 'home/.lazyel'), at = { cwd: ws, workspacePaths: [ws], home };
  put(ws, { 'p.txt': `${home}\n` });
  for (const line of [`printf -v PWD %s ${home}; echo x > "$PWD/session.json"`, 'read -r PWD < p.txt; echo x > "$PWD/session.json"', `sl ${join(idle.dir, 'home')}; echo x > "$PWD/.lazyel/contract/selected.json"`]) assert.notEqual(shell(idle, line, at), 'allow', line);
});
