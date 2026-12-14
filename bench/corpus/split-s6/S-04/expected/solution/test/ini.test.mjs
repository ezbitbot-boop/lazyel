import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseIni } from '../src/ini.mjs';

test('parseIni reads default and named sections', () => {
  const res = parseIni('a=1\n; comment\n[db]\nhost = localhost\n');
  assert.deepEqual(res, { default: { a: '1' }, db: { host: 'localhost' } });
});
