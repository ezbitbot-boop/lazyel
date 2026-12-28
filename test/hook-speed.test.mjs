// How the time of a hook grows with what it is handed. The host stops waiting at some point, and a call the hook had no
// time to read is put to a person: an everyday command must not get there by its length alone.
import assert from 'node:assert/strict';
import test from 'node:test';
import { handle } from '../lib/hooks.mjs';
import { sandbox, worked } from '../fixtures/kit.mjs';

test('one long word, an image in base64, takes time by its length and not by the square of it', (t) => {
  const box = sandbox(t), env = { HOME: box.dir, LAZYEL_HOME: box.home, LAZYEL_ADDONS_DIR: box.dir };
  let calls = 0;
  const cost = (length) => Math.min(...Array.from({ length: 3 }, () => {
    const word = Buffer.alloc(length).map((_, i) => (i * 7919 + (i >> 5) * 31 + calls) & 255).toString('base64').slice(0, length);
    const start = worked();
    const { decision } = handle('PreToolUse', { cwd: box.workspace, conversationId: `c-${(calls += 1)}`, toolCall: { name: 'run_command', args: { CommandLine: `echo '${word}' | base64 -d > logo.png` } } }, env);
    assert.equal(decision, 'allow');
    return worked() - start;
  }));
  cost(100);
  const short = cost(8000), long = cost(32000);
  // Four times the length: by the square it is sixteen times the work.
  assert.ok(long < short * 9, `${Math.round(short)} ms for 8,000 characters, ${Math.round(long)} ms for 32,000`);
});
