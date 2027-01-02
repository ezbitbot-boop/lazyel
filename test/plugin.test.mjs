import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { execFileSync } from 'node:child_process';
import { validate } from '../lib/schema.mjs';
import { readSkills } from '../lib/budget.mjs';
import { gitExecutable } from '../lib/win-acl.mjs';
import { ROOT } from '../fixtures/kit.mjs';

const read = (file) => readFileSync(join(ROOT, file), 'utf8');
const json = (file) => JSON.parse(read(file));
const schema = json('contract/plugin.schema.json');
const manifest = json('plugin.json');

// Allowed top-level keys per https://antigravity.google/docs/build-plugins ("Full JSON schema").
const OFFICIAL_KEYS = [
  '$schema', 'name', 'displayName', 'description', 'version', 'disabled', 'logo', 'suggestedPrompts',
  'skills', 'author', 'homepage', 'repository', 'license', 'keywords', 'extensions',
];

function trackedTextFiles() {
  const out = [];
  const visit = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (['.git', 'node_modules', '.lazyel'].includes(entry.name)) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (/\.(md|mjs|json|jsonl|svg|txt)$/.test(entry.name) || entry.name === 'lazyel') out.push(path);
    }
  };
  visit(ROOT);
  return out;
}

test('plugin.json follows the official schema exactly', () => {
  assert.deepEqual(validate(schema, manifest), []);
  assert.deepEqual(Object.keys(schema.properties).sort(), OFFICIAL_KEYS.slice().sort());
  assert.equal(schema.additionalProperties, false);
  assert.equal(manifest.name, 'lazyel');
  assert.ok(existsSync(join(ROOT, manifest.logo)));
});

test('the schema checker rejects what the official schema rejects', () => {
  const errors = (extra) => validate(schema, { ...manifest, ...extra }).map((e) => `${e.path}: ${e.message}`);
  assert.deepEqual(errors({ hooks: {} }), ['$: 모르는 키 "hooks"']);
  assert.deepEqual(errors({ mcpServers: {} }), ['$: 모르는 키 "mcpServers"']);
  assert.deepEqual(errors({ name: 'Lazy_El' }), ['$.name: ^[a-z0-9]+(-[a-z0-9]+)*$ 꼴이 아니다']);
  assert.equal(errors({ suggestedPrompts: ['a', 'b', 'c', 'd'] }).length, 1);
  assert.equal(errors({ suggestedPrompts: ['  '] }).length, 1);
  assert.equal(errors({ author: { name: 'x', twitter: '@x' } }).length, 1);
  assert.equal(errors({ extensions: { lazyel: 'core' } }).length, 1);
  assert.deepEqual(errors({ skills: ['./extra-skills'], author: 'someone' }), []);
  assert.equal(validate(schema, {}).length, 1);
});

test('Lazyel-specific data sits under extensions.lazyel and nowhere else', () => {
  assert.deepEqual(manifest.extensions, { lazyel: { contract: 1, role: 'core' } });
});

test('suggested prompts all start with /lz', () => {
  assert.ok(manifest.suggestedPrompts.length <= 3);
  for (const prompt of manifest.suggestedPrompts) assert.match(prompt, /^\/lz \S/);
});

test('explicit research and legacy entry points reuse /lz and remain user-invoked', () => {
  const skills = readSkills(ROOT);
  assert.deepEqual(skills.map((skill) => skill.dir).sort(), ['lz', 'lz-bench', 'lz-evidence', 'lz-research', 'ulw']);
  for (const skill of skills) {
    assert.equal(skill.fields.name, skill.dir);
    assert.equal(skill.fields['disable-model-invocation'], 'true');
  }
  const alias = skills.find((skill) => skill.dir === 'ulw');
  assert.ok(Buffer.byteLength(alias.fields.description) <= 60);
  assert.ok(alias.body.trim().split('\n').length <= 3);
  assert.match(alias.body, /\.\.\/lz\/SKILL\.md/);
});

test('the old command name appears nowhere a user would read it', () => {
  for (const file of ['README.md', 'rules/AGENTS.md', 'skills/lz/SKILL.md', 'plugin.json']) {
    assert.doesNotMatch(read(file), /\/ulw|ultrawork/i, file);
  }
});

test('the /lz skill names every CLI step it relies on, and the CLI has them', () => {
  const skill = read('skills/lz/SKILL.md');
  const cli = read('lib/cli.mjs');
  for (const command of ['open', 'brief', 'check', 'step', 'finish', 'report']) {
    assert.match(skill, new RegExp(`\`lazyel ${command}\\b`), command);
    assert.match(cli, new RegExp(`case '${command}':`), command);
  }
  // Typed as it stands, an option without its value ends in exit 2.
  assert.doesNotMatch(skill, /--kind(?! <kind>)/);
  for (const word of ['확인됨', '실패', '판정불가']) assert.ok(skill.includes(word), word);
  // 3000 B held astra's shortened skill (2992 B) and, separately, nothing of cataly-sa's
  // owner-check, handoff and spend lines (+437 B). Both are in now; the pin covers the two.
  assert.ok(Buffer.byteLength(skill, 'utf8') <= 3500, `SKILL.md is ${Buffer.byteLength(skill, 'utf8')} bytes`);
});

test('no core, hook or CLI file starts a run on its own or reaches the network', () => {
  for (const file of ['lib/hooks.mjs', 'scripts/hook.mjs']) {
    assert.doesNotMatch(read(file), /openRun|answerRun|reportRun/, file);
  }
  // Programs are started in these files only: the run (the done check, and `git ls-files` to list
  // the tree), the runner that holds a done check to its time limit, the handoff reader, which
  // starts git alone, with every transport switched off, the self-test grader, which starts this
  // same Node under the permission model to run model code against hidden tests, and the bench
  // publisher, which starts git and gh and refuses the base branch, and the look the delete guard
  // takes at what Git does not have, which starts git alone and only to list names, commits and the settings for line ends,
  // and the evidence check's questions to a database, which start this same Node on that file alone, to be ended in time,
  // and the notes under a report, which start this same Node on their one reader, to be ended in time,
  // and the watched run of a script, which starts Python under its audit hook,
  // and the session start, which once a day leaves this CLI's own release check running behind it,
  // and the pictures of a project, whose first one this same Node takes behind the session,
  // and the line that looks for the sandbox itself, which a shell reads (`-n`) and does not run.
  const usesChildProcess = readdirSync(join(ROOT, 'lib'), { recursive: true })
    .filter((file) => file.endsWith('.mjs') && /node:child_process/.test(read(join('lib', file)))).map((file) => file.replaceAll('\\', '/'));
  assert.deepEqual(usesChildProcess.sort(), ['auto-checks.mjs', 'bench-grade.mjs', 'bench-publish.mjs', 'contained.mjs', 'evidence/ask-database.mjs', 'exec-check.mjs', 'handoff.mjs', 'release-notice.mjs', 'run.mjs', 'safe-run.mjs', 'undo.mjs', 'unsaved.mjs', 'update.mjs', 'win-acl.mjs']);
  assert.deepEqual([...read('lib/evidence/ask-database.mjs').matchAll(/spawn(?:Sync)?\(([^{]+),/g)].map((match) => match[1]), ["process.execPath, ['--no-warnings', SELF, 'run']"]);
  assert.match(read('lib/evidence/ask-database.mjs'), /^const SELF = fileURLToPath\(import\.meta\.url\);$/m);
  assert.deepEqual([...read('lib/auto-checks.mjs').matchAll(/spawn(?:Sync)?\(([^{]+),/g)].map((match) => match[1]), ['process.execPath, [worker]']);
  assert.match(read('lib/auto-checks.mjs'), /^const worker = fileURLToPath\(new URL\('\.\/auto-checks-worker\.mjs', import\.meta\.url\)\);$/m);
  assert.deepEqual([...read('lib/release-notice.mjs').matchAll(/\brun\(([^{]+),/g)].map((match) => match[1]), ["process.execPath, [join(root, 'bin', 'lazyel'), 'update', 'daily']"]);
  assert.deepEqual([...read('lib/contained.mjs').matchAll(/spawn(?:Sync)?\(([^{]+),/g)].map((match) => match[1]), ["shell, ['-n', '-c', text]"]);
  assert.deepEqual([...read('lib/undo.mjs').matchAll(/\brun\(([^{]+),/g)].map((match) => match[1]), ["process.execPath, [join(ROOT, 'scripts', 'undo-warm.mjs'), ...words]"]);
  assert.deepEqual([...read('lib/safe-run.mjs').matchAll(/spawn(?:Sync)?\(\s*([\w.]+)[(,]/g)].map((match) => match[1]), ['interpreter']);
  assert.deepEqual([...read('lib/unsaved.mjs').matchAll(/spawn(?:Sync)?\(\s*([\w.]+)\s*,/g)].map((match) => match[1]), ['GIT']);
  assert.deepEqual([...new Set([...read('lib/unsaved.mjs').matchAll(/\bask\('([\w-]+)'/g)].map((match) => match[1]))], ['ls-files', 'rev-list', 'check-attr', 'config']);
  assert.deepEqual([...read('lib/bench-grade.mjs').matchAll(/spawnSync\(([^,]+),/g)].map((match) => match[1]), ['process.execPath']);
  assert.match(read('lib/bench-grade.mjs'), /\[PERMISSION, `--allow-fs-read=\$\{dir\}`/);
  assert.deepEqual([...read('lib/bench-publish.mjs').matchAll(/spawn(?:Sync)?\(\s*['"`]([\w-]+)/g)].map((match) => match[1]), ['git', 'gh']);
  assert.match(read('lib/bench-publish.mjs'), /if \(!branch\.startsWith\(branchPrefix\) \|\| branch === base\) throw/);
  const named = (file) => [...read(file).matchAll(/spawn(?:Sync)?\(\s*['"`]([\w-]+)/g)].map((match) => match[1]);
  // run.mjs starts git only, through the one resolved executable (absolute on Windows, B12).
  assert.deepEqual(named('lib/run.mjs'), []);
  assert.match(read('lib/run.mjs'), /^const GIT = gitExecutable\(\);$/m);
  assert.deepEqual([...read('lib/run.mjs').matchAll(/spawn(?:Sync)?\(\s*([\w.]+)\s*,/g)].map((match) => match[1]).filter((name) => name !== 'process.execPath' && name !== 'powershell'), ['GIT', 'GIT', 'GIT', 'GIT']);
  assert.match(gitExecutable({ env: {}, platform: 'darwin' }), /^git$/);
  assert.deepEqual(named('lib/exec-check.mjs'), ['taskkill']);
  assert.deepEqual(named('lib/handoff.mjs'), ['git']);
  assert.match(read('lib/handoff.mjs'), /'-c','protocol\.allow=never'/);
  assert.match(read('lib/run.mjs'), /^const LOOK = \['-c', 'core\.fsmonitor=false'/m);
  assert.match(read('lib/run.mjs'), /spawnSync\(GIT, \[\.\.\.LOOK, 'ls-files'/);
});

test('hooks.json registers its events through one script', () => {
  const hooks = json('hooks.json');
  assert.deepEqual(Object.keys(hooks), ['lazyel-core']);
  assert.deepEqual(Object.keys(hooks['lazyel-core']).sort(), ['PostToolUse', 'PreInvocation', 'PreToolUse', 'SessionStart', 'Stop']);
  // A tool that comes later is judged by its arguments: none is left out by name.
  assert.equal(hooks['lazyel-core'].PreToolUse[0].matcher, '*');
  for (const file of ['scripts/hook.mjs', 'bin/lazyel']) {
    const stat = statSync(join(ROOT, file));
    assert.ok(stat.isFile());
    // NTFS has no POSIX execute bit. Check the shipped mode in Git's index there.
    if (process.platform === 'win32') {
      const entry = execFileSync('git', ['ls-files', '--stage', '--', file], {cwd: ROOT, encoding: 'utf8'});
      assert.match(entry, /^100755 /, file);
    } else assert.ok(stat.mode & 0o100, file);
  }
});

test('no emoji in any shipped text file', () => {
  for (const file of trackedTextFiles()) {
    const hit = /\p{Extended_Pictographic}/u.exec(readFileSync(file, 'utf8'));
    assert.equal(hit, null, `${relative(ROOT, file)}: ${hit?.[0]}`);
  }
});
