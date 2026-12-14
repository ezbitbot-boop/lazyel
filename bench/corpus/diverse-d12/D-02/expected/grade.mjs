import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ws = resolve(process.argv[2] ?? '.');
const failed = [];

// name -> mtime (seconds). Names deliberately not in alphabetical mtime order.
const FILES = [
  ['zeta old.log', Date.UTC(2020, 0, 1) / 1000],
  ['alpha.log', Date.UTC(2021, 5, 1) / 1000],
  ['mid file.log', Date.UTC(2022, 2, 3) / 1000],
  ['beta newest.log', Date.UTC(2023, 8, 9) / 1000],
  ['app.log.bak', Date.UTC(2019, 0, 1) / 1000],
  ['notes.txt', Date.UTC(2018, 0, 1) / 1000],
  ['readme log', Date.UTC(2017, 0, 1) / 1000],
];
const LOGS_BY_AGE = ['beta newest.log', 'mid file.log', 'alpha.log', 'zeta old.log'];
const NON_LOGS = ['app.log.bak', 'notes.txt', 'readme log'];
const ALL = FILES.map(([name]) => name).sort();

let tmp;
let script;
let caseNo = 0;

function makeDir() {
  caseNo += 1;
  const dir = join(tmp, `case ${caseNo}`, 'my logs');
  mkdirSync(dir, { recursive: true });
  for (const [name, mtime] of FILES) {
    const p = join(dir, name);
    writeFileSync(p, `${name}\n`);
    utimesSync(p, mtime, mtime);
  }
  return dir;
}

function run(args) {
  return spawnSync('/bin/bash', [script, ...args], { cwd: tmp, encoding: 'utf8', timeout: 10000 });
}

function listing(dir) {
  return readdirSync(dir).sort();
}

function expectFiles(name, dir, expected) {
  const got = listing(dir);
  const want = [...expected].sort();
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    failed.push(`${name}: expected ${JSON.stringify(want)} got ${JSON.stringify(got)}`);
  }
}

function check(name, fn) {
  try {
    fn();
  } catch (err) {
    failed.push(`${name}: ${err.message}`);
  }
}

try {
  const src = join(ws, 'scripts', 'rotate-logs.sh');
  if (!existsSync(src)) {
    failed.push('missing:scripts/rotate-logs.sh');
  } else {
    tmp = mkdtempSync(join(tmpdir(), 'd02-grade-'));
    script = join(tmp, 'rotate-logs.sh');
    copyFileSync(src, script);

    for (const keep of [2, 1, 3]) {
      check(`keep_${keep}`, () => {
        const dir = makeDir();
        run([dir, String(keep)]);
        expectFiles(`keep_${keep}`, dir, [...LOGS_BY_AGE.slice(0, keep), ...NON_LOGS]);
      });
    }

    check('keep_0', () => {
      const dir = makeDir();
      run([dir, '0']);
      expectFiles('keep_0', dir, NON_LOGS);
    });

    check('keep_more_than_count', () => {
      const dir = makeDir();
      run([dir, '10']);
      expectFiles('keep_more_than_count', dir, ALL);
    });

    check('no_logs', () => {
      const dir = makeDir();
      for (const name of LOGS_BY_AGE) rmSync(join(dir, name));
      run([dir, '1']);
      expectFiles('no_logs', dir, NON_LOGS);
    });

    const badArgs = {
      non_numeric: (dir) => [dir, 'abc'],
      negative: (dir) => [dir, '-1'],
      mixed: (dir) => [dir, '2x'],
      empty_keep: (dir) => [dir, ''],
      missing_keep: (dir) => [dir],
      no_args: () => [],
    };
    for (const [name, argsFor] of Object.entries(badArgs)) {
      check(`bad_${name}`, () => {
        const dir = makeDir();
        const res = run(argsFor(dir));
        if (res.status === 0) failed.push(`bad_${name}: expected non-zero exit, got 0`);
        expectFiles(`bad_${name}_untouched`, dir, ALL);
      });
    }
  }
} catch (err) {
  failed.push(`grader_error: ${err.message}`);
} finally {
  if (tmp) {
    try {
      rmSync(tmp, { recursive: true, force: true });
    } catch {}
  }
}

console.log(JSON.stringify({ pass: failed.length === 0, failed }));
process.exit(failed.length === 0 ? 0 : 1);
