// The "same call six times" question is for a loop that changes nothing, not for an
// edit-then-test cycle or for repeated status checks while waiting.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { handle } from '../lib/hooks.mjs';

const BOX = realpathSync.native(mkdtempSync(join(tmpdir(), 'lazyel-hook-repeat-')));
const HOME = join(BOX, 'home');
const WS = join(BOX, 'ws');
const LZ_HOME = join(HOME, '.lazyel');
const savedHome = process.env.HOME;
const savedProfile = process.env.USERPROFILE;
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;
for (const dir of [WS, LZ_HOME]) mkdirSync(dir, { recursive: true });
test.after(() => {
  process.env.HOME = savedHome;
  if (savedProfile === undefined) delete process.env.USERPROFILE;
  else process.env.USERPROFILE = savedProfile;
  rmSync(BOX, { recursive: true, force: true });
});

const ENV = { LAZYEL_HOME: LZ_HOME };
const call = (conversationId, name, args) => handle('PreToolUse', {
  hookEventName: 'PreToolUse', cwd: WS, workspacePaths: [WS], conversationId, modelName: 'gemini-3-pro', lastUserInput: '/lz 계속',
  toolCall: { id: 't1', name, args },
}, ENV);
const shell = (conv, CommandLine) => call(conv, 'run_command', { CommandLine, Cwd: WS });
const write = (conv, content) => call(conv, 'write_to_file', { TargetFile: join(WS, 'fix.js'), CodeContent: content, Overwrite: true });
const LOOP = /6번 반복/;

test('the same failing command six times with nothing changed in between is asked about', () => {
  const got = Array.from({ length: 6 }, () => shell('c-loop', 'npm test'));
  for (const g of got.slice(0, 5)) assert.equal(g.decision, 'allow', g.reason);
  assert.equal(got[5].decision, 'ask');
  assert.match(got[5].reason, LOOP);
});

test('an edit-then-test cycle starts the count again after each new edit', () => {
  for (let i = 0; i < 8; i += 1) {
    assert.equal(write('c-cycle', `export const v = ${i};\n`).decision, 'allow');
    const got = shell('c-cycle', 'npm test');
    assert.equal(got.decision, 'allow', `round ${i + 1}: ${got.reason}`);
  }
});

test('status and diff checks while waiting are not counted', () => {
  for (let i = 0; i < 8; i += 1) {
    for (const line of ['git status', 'git diff', 'ls', 'gh run view 123']) {
      const got = shell('c-status', line);
      assert.equal(got.decision, 'allow', `${line} #${i + 1}: ${got.reason}`);
    }
  }
});

test('writing the same content six times is still a loop', () => {
  const got = Array.from({ length: 6 }, () => write('c-rewrite', 'export const v = 1;\n'));
  for (const g of got.slice(0, 5)) assert.equal(g.decision, 'allow', g.reason);
  assert.equal(got[5].decision, 'ask');
  assert.match(got[5].reason, LOOP);
});

// Found by a TLA-ts model of this rule: rewriting the content a file already holds is not a change.
test('rewriting the same content between test runs does not start the count again', () => {
  const conv = 'c-same-rewrite';
  assert.equal(write(conv, 'export const v = 1;\n').decision, 'allow');
  const got = [];
  for (let i = 0; i < 6; i += 1) {
    if (i === 3) assert.equal(write(conv, 'export const v = 1;\n').decision, 'allow');
    got.push(shell(conv, 'npm test'));
  }
  for (const g of got.slice(0, 5)) assert.equal(g.decision, 'allow', g.reason);
  assert.equal(got[5].decision, 'ask');
  assert.match(got[5].reason, LOOP);
});

test('a status line chained with another command is still counted', () => {
  const got = Array.from({ length: 6 }, () => shell('c-chain', 'git status && npm test'));
  assert.equal(got[5].decision, 'ask');
  assert.match(got[5].reason, LOOP);
});
