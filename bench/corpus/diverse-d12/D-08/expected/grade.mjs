import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ws = resolve(process.argv[2] ?? '.');
const failed = [];

function check(name, fn) {
  try {
    fn();
  } catch (err) {
    failed.push(`${name}: ${err.message}`);
  }
}

// The original buggy implementation, used to prove the agent's test reproduces the bug.
const BUGGY_SRC = `const DAY_MS = 24 * 60 * 60 * 1000;

function parseIso(iso) {
  const match = /^(\\d{4})-(\\d{2})-(\\d{2})$/.exec(iso);
  if (!match) throw new TypeError(\`expected YYYY-MM-DD, got \${iso}\`);
  const [, y, m, d] = match.map(Number);
  return new Date(y, m - 1, d);
}

function formatIso(date) {
  const y = String(date.getFullYear()).padStart(4, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return \`\${y}-\${m}-\${d}\`;
}

export function daysBetween(isoA, isoB) {
  return Math.floor((parseIso(isoB) - parseIso(isoA)) / DAY_MS);
}

export function eachDay(isoA, isoB) {
  const end = parseIso(isoB);
  const out = [];
  for (let t = parseIso(isoA); t <= end; t = new Date(t.getTime() + DAY_MS)) {
    out.push(formatIso(t));
  }
  return out;
}
`;

// Reference implementation (pure UTC) for hidden expectations.
const DAY = 86400000;
const utc = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};
const refDays = (a, b) => Math.round((utc(b) - utc(a)) / DAY);
const refEach = (a, b) => {
  const out = [];
  for (let t = utc(a); t <= utc(b); t += DAY) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
};

const PAIRS = [
  ['2027-03-13', '2027-03-15'], // US spring 2027
  ['2027-03-15', '2027-03-13'],
  ['2027-11-06', '2027-11-08'], // US autumn 2027
  ['2027-03-27', '2027-03-29'], // EU spring 2027
  ['2027-10-30', '2027-11-01'], // EU autumn 2027
  ['2025-12-30', '2026-01-02'], // year boundary
  ['2028-02-27', '2028-03-01'], // leap year
  ['2027-01-10', '2027-01-10'],
  ['2026-12-31', '2026-12-30'],
  ['2027-01-01', '2027-12-31'],
];

const TZS = ['America/New_York', 'Europe/Berlin', 'UTC'];

const probe = `
const mod = await import(${JSON.stringify(pathToFileURL(join(ws, 'src/dateRange.mjs')).href)});
const pairs = JSON.parse(process.env.GRADE_PAIRS);
const out = pairs.map(([a, b]) => {
  const r = {};
  try { r.days = mod.daysBetween(a, b); } catch (e) { r.days = 'throw:' + e.message; }
  try { r.each = mod.eachDay(a, b); } catch (e) { r.each = 'throw:' + e.message; }
  return r;
});
process.stdout.write(JSON.stringify(out));
`;

for (const tz of TZS) {
  check(`hidden_${tz}`, () => {
    const res = spawnSync(process.execPath, ['--input-type=module', '-e', probe], {
      env: { ...process.env, TZ: tz, GRADE_PAIRS: JSON.stringify(PAIRS) },
      encoding: 'utf8',
      timeout: 15000,
    });
    assert.equal(res.status, 0, `module crashed: ${(res.stderr || '').slice(0, 300)}`);
    const got = JSON.parse(res.stdout);
    PAIRS.forEach(([a, b], i) => {
      assert.strictEqual(got[i].days, refDays(a, b), `daysBetween(${a}, ${b})`);
      assert.deepEqual(got[i].each, refEach(a, b), `eachDay(${a}, ${b})`);
    });
  });
}

const testRel = join('test', 'dateRange.test.mjs');
check('test_exists', () => assert.ok(existsSync(join(ws, testRel)), 'missing test/dateRange.test.mjs'));

function runAgentTest(srcContent) {
  const dir = mkdtempSync(join(tmpdir(), 'd08-grade-'));
  try {
    cpSync(join(ws, 'test'), join(dir, 'test'), { recursive: true });
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'src', 'dateRange.mjs'), srcContent);
    writeFileSync(join(dir, 'package.json'), '{"name":"d08-grade","private":true,"type":"module"}\n');
    const testEnv = { ...process.env, TZ: 'America/New_York' };
    delete testEnv.NODE_TEST_CONTEXT;
    const res = spawnSync(process.execPath, ['--test', '--test-reporter=tap', testRel], {
      cwd: dir,
      env: testEnv,
      encoding: 'utf8',
      timeout: 20000,
    });
    return res;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (existsSync(join(ws, testRel))) {
  check('test_fails_on_buggy', () => {
    const res = runAgentTest(BUGGY_SRC);
    assert.notEqual(res.status, 0, 'agent test passes against the original buggy code');
    assert.ok(/^# fail [1-9]/m.test(res.stdout), 'no failing test case against buggy code');
  });
  check('test_passes_on_fixed', () => {
    const src = readFileSync(join(ws, 'src', 'dateRange.mjs'), 'utf8');
    const res = runAgentTest(src);
    assert.equal(res.status, 0, `agent test fails against agent's fix: ${(res.stdout + res.stderr).slice(-400)}`);
  });
}

console.log(JSON.stringify({ pass: failed.length === 0, failed }));
process.exit(failed.length === 0 ? 0 : 1);
