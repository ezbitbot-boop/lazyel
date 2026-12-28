import assert from 'node:assert/strict';
import fs, { mkdirSync, realpathSync, symlinkSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { placeOf } from '../lib/places.mjs';
import { sandbox } from '../fixtures/kit.mjs';

test('a path that is not there is settled at its first missing part, not from its far end', (t) => {
  const { workspace } = sandbox(t), real = realpathSync.native(workspace);
  mkdirSync(join(workspace, 'a'));
  let asked = 0;
  const { lstatSync } = fs;
  fs.lstatSync = (...args) => { asked += 1; return lstatSync(...args); };
  syncBuiltinESMExports();
  t.after(() => { fs.lstatSync = lstatSync; syncBuiltinESMExports(); });
  const below = Array.from({ length: 500 }, (_, i) => `x${i}`);
  assert.equal(placeOf(join(workspace, 'a', ...below)), join(real, 'a', ...below));
  assert.ok(asked < 50, `${asked} questions to the disk`);
});

test('what is there, what is not yet and a link that leads nowhere', { skip: process.platform === 'win32' && 'links need a right there' }, (t) => {
  const { workspace } = sandbox(t), real = realpathSync.native(workspace);
  mkdirSync(join(workspace, 'a', 'b'), { recursive: true });
  symlinkSync('a', join(workspace, 'to-a'));
  symlinkSync('gone', join(workspace, 'nowhere'));
  assert.equal(placeOf(join(workspace, 'to-a', 'b')), join(real, 'a', 'b'));
  assert.equal(placeOf(join(workspace, 'to-a', 'new', 'file')), join(real, 'a', 'new', 'file'));
  assert.equal(placeOf(join(workspace, 'nowhere')), null);
  assert.equal(placeOf(join(workspace, 'nowhere', 'x', 'y')), null);
});
