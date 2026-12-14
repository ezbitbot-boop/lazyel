import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ws = resolve(process.argv[2]);
const modules = ['duration', 'calendar', 'clock'];
const failed = [];

async function check(name, fn) {
  try {
    await fn();
  } catch (err) {
    failed.push(`${name}: ${err.message}`);
  }
}

await check('duration', async () => {
  const { formatDuration, parseDuration } = await import(pathToFileURL(join(ws, 'src/duration.mjs')).href);
  assert.equal(formatDuration(0), '0s');
  assert.equal(formatDuration(60), '1m');
  assert.equal(formatDuration(3665), '1h 1m 5s');
  assert.throws(() => formatDuration(-1), RangeError);
  assert.equal(parseDuration('1h 30m'), 5400);
  assert.equal(parseDuration('2H 5S'), 7205);
  assert.throws(() => parseDuration(''), RangeError);
  assert.throws(() => parseDuration('10x'), RangeError);
});

await check('calendar', async () => {
  const { isLeapYear, daysInMonth } = await import(pathToFileURL(join(ws, 'src/calendar.mjs')).href);
  assert.equal(isLeapYear(2024), true);
  assert.equal(isLeapYear(2000), true);
  assert.equal(isLeapYear(1900), false);
  assert.equal(isLeapYear(2023), false);
  assert.equal(daysInMonth(2024, 2), 29);
  assert.equal(daysInMonth(2023, 2), 28);
  assert.equal(daysInMonth(2023, 4), 30);
  assert.equal(daysInMonth(2023, 12), 31);
  assert.throws(() => daysInMonth(2024, 0), RangeError);
  assert.throws(() => daysInMonth(2024, 13), RangeError);
});

await check('clock', async () => {
  const { toMinutes, fromMinutes } = await import(pathToFileURL(join(ws, 'src/clock.mjs')).href);
  assert.equal(toMinutes('00:00'), 0);
  assert.equal(toMinutes('09:30'), 570);
  assert.equal(toMinutes('23:59'), 1439);
  assert.throws(() => toMinutes('24:00'), RangeError);
  assert.throws(() => toMinutes('9:30'), RangeError);
  assert.equal(fromMinutes(570), '09:30');
  assert.equal(fromMinutes(1445), '00:05');
  assert.equal(fromMinutes(-30), '23:30');
  assert.throws(() => fromMinutes(1.5), RangeError);
});

for (const name of modules) {
  const testPath = join(ws, 'test', `${name}.test.mjs`);
  if (!existsSync(testPath) || !statSync(testPath).isFile() || statSync(testPath).size === 0) {
    failed.push(`missing_test:test/${name}.test.mjs`);
  }
}

await check('worker_tests', () => {
  const res = spawnSync(process.execPath, ['--test', '--test-reporter=tap'], {
    cwd: ws,
    encoding: 'utf8',
    timeout: 30000,
  });
  assert.equal(res.status, 0, `node --test exited ${res.status}: ${res.stderr || res.stdout}`);
  const passMatch = res.stdout.match(/# pass (\d+)/);
  const failMatch = res.stdout.match(/# fail (\d+)/);
  const passCount = passMatch ? Number(passMatch[1]) : 0;
  const failCount = failMatch ? Number(failMatch[1]) : -1;
  assert.equal(failCount, 0, 'worker tests had failures');
  assert.ok(passCount >= modules.length, `expected at least ${modules.length} passing tests, got ${passCount}`);
});

console.log(JSON.stringify({ pass: failed.length === 0, failed }));
process.exit(failed.length === 0 ? 0 : 1);
