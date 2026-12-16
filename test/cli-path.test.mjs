import test from 'node:test';
import assert from 'node:assert/strict';
import { isSafeCliPath } from '../lib/util.mjs';

test('CLI root paths accept safe Windows drive paths without weakening POSIX guards', () => {
  for (const path of [
    'C:\\Users\\runner\\lazyel',
    'C:\\Program Files\\lazyel',
    'D:/a/lazyel/lazyel',
  ]) assert.equal(isSafeCliPath(path, 'win32'), true, path);

  for (const path of [
    'C:\\Users\\runner\\',
    'C:\\Users\\runner\\\\lazyel',
    '\\\\server\\share\\lazyel',
    'relative\\lazyel',
    'C:\\Users\\%USERPROFILE%\\lazyel',
    'C:\\Users\\runner\\`id`',
    'C:\\Users\\runner\\^evil',
    'C:\\Users\\runner\\!VAR!',
    'C:\\Users\\runner\\"evil"',
  ]) assert.equal(isSafeCliPath(path, 'win32'), false, path);

  assert.equal(isSafeCliPath('/Users/runner/lazyel', 'darwin'), true);
  assert.equal(isSafeCliPath('/Users/runner/lazy\\el', 'darwin'), false);
  assert.equal(isSafeCliPath('C:\\Users\\runner\\lazyel', 'darwin'), false);
});
