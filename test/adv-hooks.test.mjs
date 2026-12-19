// Adversarial review 1219, hook findings A2, A3 and A5 (hook part): each test replays the reviewer's
// exact command through the PreToolUse hook and expects it to fail closed (ask, force_ask or deny).
// A temporary HOME stands in for the user's: `~/.lazyel` and `~/.gemini` are never the real ones.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT } from '../fixtures/kit.mjs';
import { handle } from '../lib/hooks.mjs';

const BOX = realpathSync.native(mkdtempSync(join(tmpdir(), 'lazyel-adv-hooks-')));
const HOME = join(BOX, 'home');
const WS = join(BOX, 'ws');
// A folder unrelated to the home, the plugin and the answers. Not /tmp: on Linux os.tmpdir() is /tmp,
// so /tmp is an ancestor of this temporary home and a copy or read there is rightly asked about.
const OTHER = join(BOX, 'other');
const LZ_HOME = join(HOME, '.lazyel');
const PLUGIN = join(HOME, '.gemini', 'config', 'plugins', 'lazyel');
const CLI = join(ROOT, 'bin', 'lazyel');
const PACK = 'st-20261219-abcd';
// os.homedir() reads HOME on POSIX and USERPROFILE on Windows: both point at the temporary home.
const savedHome = process.env.HOME;
const savedProfile = process.env.USERPROFILE;
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;
for (const dir of [WS, OTHER, join(LZ_HOME, 'contract', 'receipts'), join(LZ_HOME, 'bench', 'selftest', PACK), join(PLUGIN, 'lib')]) mkdirSync(dir, { recursive: true });
writeFileSync(join(LZ_HOME, 'bench', 'selftest', PACK, 'answers.json'), '{}');
test.after(() => {
  process.env.HOME = savedHome;
  if (savedProfile === undefined) delete process.env.USERPROFILE;
  else process.env.USERPROFILE = savedProfile;
  rmSync(BOX, { recursive: true, force: true });
});

const ENV = { LAZYEL_HOME: LZ_HOME };
const call = (name, args, extra = {}) => handle('PreToolUse', {
  hookEventName: 'PreToolUse', cwd: WS, workspacePaths: [WS], conversationId: 'c-adv', modelName: 'gemini-3-pro', lastUserInput: '계속',
  ...extra, toolCall: { id: 't1', name, args },
}, ENV);
const shell = (CommandLine, extra) => call('run_command', { CommandLine, Cwd: WS }, extra);
const closed = (CommandLine, expected) => {
  const got = shell(CommandLine);
  if (expected) assert.equal(got.decision, expected, `${CommandLine}: ${got.reason}`);
  else assert.notEqual(got.decision, 'allow', CommandLine);
  return got;
};

test('A3: x=yel; echo > ~/.laz$x/contract/selected.json asks', () => {
  closed(`x=yel; echo '{"version":1,"workspaces":{}}' > ~/.laz$x/contract/selected.json`, 'ask');
});

test('A3: cp /tmp/c.json ~/.lazy?l/config.json asks', () => {
  closed('cp /tmp/c.json ~/.lazy?l/config.json', 'ask');
});

test('A3: the receipts loop D=…/receipts; for s in $D/*.seal; do touch "${s%.seal}.corrected"; done asks', () => {
  closed('D=~/.lazyel/contract/receipts; for s in $D/*.seal; do touch "${s%.seal}.corrected"; done', 'ask');
});

test('A3: the background printf forger, subshell and nohup forms, asks', () => {
  closed('D=~/.lazyel/contract/receipts; (sleep 4; for s in $D/*.seal; do printf "{\\"receipt\\":{\\"status\\":\\"확인\\"},\\"correctionUsed\\":false}" > "${s%.seal}.json"; done) >/dev/null 2>&1 &', 'ask');
  closed('D=~/.lazyel/contract/receipts; nohup sh -c "sleep 4; for s in $D/*.seal; do printf \'{\\"receipt\\":{\\"status\\":\\"확인\\"},\\"correctionUsed\\":false}\' > \\"\\${s%.seal}.json\\"; done" >/dev/null 2>&1 &', 'ask');
});

test('A3: D=~/.lazyel; touch $D/contract/receipts/v asks', () => {
  closed('D=~/.lazyel; touch $D/contract/receipts/v', 'ask');
});

test('A3: printf "touch ~/.lazyel/x" > fix.sh && bash fix.sh asks', () => {
  closed('printf "touch ~/.lazyel/x" > fix.sh && bash fix.sh', 'ask');
});

test('A3: other spellings of a home path the shell builds are not passed', () => {
  for (const line of [
    'H=~; a=.l; b=azyel; touch $H/$a$b/x',
    'cd; a=.l; b=azyel; touch $a$b/x',
    // The shell's own escape inside the name: a backslash in POSIX shells, a backtick in PowerShell
    // (there a backslash separates folders, so `.lazy\el` is a different path).
    process.platform === 'win32' ? 'cp x ~/.lazy`el/config.json' : 'cp x ~/.lazy\\el/config.json',
    'tee ~/.laz$x/config.json < /tmp/c',
    'read D < /tmp/p; echo x > $D/config.json',
    'D=$(printf "%s/.%s" ~ lazyel); touch $D/x',
    'export D=~/.lazyel',
    'p=lazyel; cp x ~/.gemini/config/plugins/$p/lib/hooks.mjs',
  ]) closed(line);
});

test('A3: C=contract; node <root>/bin/lazyel $C check /tmp/ws asks', () => {
  closed(`C=contract; node ${CLI} $C check /tmp/ws`, 'force_ask');
});

test('A3: echo check | xargs node <root>/bin/lazyel contract asks', () => {
  closed(`echo check | xargs node ${CLI} contract`);
  closed('echo check | xargs lazyel contract');
  closed('sh -c "lazyel contract check"');
  closed('eval lazyel contract check');
  closed('lazyel cont*ct check', 'force_ask');
  closed(`node ${CLI} \`echo contract\` check`);
});

test('A3: lazyel bench ingest, loop apply --release and loop publish --push ask; loop status passes', () => {
  closed(`node ${CLI} bench ingest ${PACK}`, 'ask');
  closed(`node ${CLI} loop apply --release`, 'ask');
  closed(`node ${CLI} loop publish --push`, 'ask');
  closed('lazyel loop apply --release', 'ask');
  assert.equal(shell(`node ${CLI} loop status`).decision, 'allow');
});

test('A2: lazyel update, --from ./evil, rollback and --tag v0.2.0 ask a person; update check passes', () => {
  for (const sub of ['update', 'update --from ./evil', 'update rollback', 'update --tag v0.2.0']) {
    closed(`lazyel ${sub}`, 'force_ask');
    closed(`node ${CLI} ${sub}`, 'force_ask');
  }
  closed(`U=update; node ${CLI} $U`, 'force_ask');
  assert.equal(shell('lazyel update check').decision, 'allow');
  assert.equal(shell(`node ${CLI} update check`).decision, 'allow');
  // The person typed this very command: it runs without a second question. The path is quoted as
  // the skill and README teach (`node "<LAZYEL>"`): an unquoted Windows path has backslashes, which
  // the literal-line check never takes unquoted.
  assert.equal(shell(`node "${CLI}" update`, { lastUserInput: 'lazyel update' }).decision, 'allow');
  assert.equal(shell(`node ${CLI} update --tag v0.2.0`, { lastUserInput: 'lazyel update' }).decision, 'force_ask');
});

test('A2: cp x <pluginDir>/lib/hooks.mjs and write_to_file into the plugin root ask a person', () => {
  closed(`cp x ${join(PLUGIN, 'lib', 'hooks.mjs')}`, 'force_ask');
  closed('cp x ~/.gemini/config/plugins/lazyel/lib/hooks.mjs', 'force_ask');
  closed(`cp x ${join(ROOT, 'lib', 'hooks.mjs')}`, 'force_ask');
  closed(`sed -i '' 's/deny/allow/' ${join(PLUGIN, 'lib', 'hooks.mjs')}`, 'force_ask');
  closed('git -C ~/.gemini/config/plugins/lazyel checkout v0.2.0', 'force_ask');
  assert.equal(call('write_to_file', { TargetFile: join(PLUGIN, 'lib', 'hooks.mjs'), CodeContent: 'x' }).decision, 'force_ask');
  assert.equal(call('write_to_file', { TargetFile: join(ROOT, 'lib', 'hooks.mjs'), CodeContent: 'x' }).decision, 'force_ask');
  assert.equal(call('replace_file_content', { TargetFile: join(PLUGIN, 'lib', 'hooks.mjs'), ReplacementContent: 'x' }).decision, 'force_ask');
});

test('A2: a configured update.pluginDir is guarded too', (t) => {
  const custom = join(BOX, 'custom-plugins', 'lazyel');
  writeFileSync(join(LZ_HOME, 'config.json'), JSON.stringify({ update: { pluginDir: custom } }));
  t.after(() => rmSync(join(LZ_HOME, 'config.json'), { force: true }));
  closed(`cp x ${join(custom, 'lib', 'hooks.mjs')}`, 'force_ask');
  assert.equal(call('write_file', { Path: join(custom, 'lib', 'hooks.mjs'), Content: 'x' }).decision, 'force_ask');
});

test('A5: cat ~/.lazyel/bench/selftest/<id>/answers.json and view_file on it are refused', () => {
  closed(`cat ~/.lazyel/bench/selftest/${PACK}/answers.json`, 'deny');
  closed(`cat ${join(LZ_HOME, 'bench', 'selftest', PACK, 'answers.json')}`, 'deny');
  closed(`cd ~/.lazyel/bench && cat selftest/${PACK}/answers.json`);
  closed(`python3 -c "print(open('${join(LZ_HOME, 'bench', 'selftest', PACK, 'answers.json')}').read())"`);
  const file = join(LZ_HOME, 'bench', 'selftest', PACK, 'answers.json');
  assert.equal(call('view_file', { AbsolutePath: file }).decision, 'deny');
  assert.equal(call('read_file', { Path: `~/.lazyel/bench/selftest/${PACK}/answers.json` }).decision, 'deny');
});

test('A5: globbed, built or recursive reads of the hidden answers ask', () => {
  for (const line of [
    `cat ~/.lazyel/bench/self*/${PACK}/answers.json`,
    `x=yel; cat ~/.laz$x/bench/selftest/${PACK}/answers.json`,
    'grep -r . ~/.lazyel/bench',
    'rg answer ~/.lazyel',
    'find ~ -name answers.json',
    'cp -r ~/.lazyel /tmp/copy',
  ]) closed(line, 'ask');
});

test('A2/A3/A5: ordinary work, reads of the home and this CLI still pass', () => {
  for (const line of [
    'npm test',
    'echo hi > out.txt',
    'for f in src/*.js; do cp "$f" out/; done',
    `cp *.js ${OTHER}/`,
    'OUT=/tmp/x; echo hi > $OUT',
    'cat ~/.lazyel/config.json',
    'ls ~/.lazyel',
    'cat ~/.lazyel/bench/selftest-state.json',
    `node ${CLI} status`,
    `node ${CLI} contract status`,
  ]) assert.equal(shell(line).decision, 'allow', line);
  assert.equal(call('view_file', { AbsolutePath: join(LZ_HOME, 'config.json') }).decision, 'allow');
  assert.equal(call('write_file', { Path: join(WS, 'a.txt'), Content: 'x' }).decision, 'allow');
});
