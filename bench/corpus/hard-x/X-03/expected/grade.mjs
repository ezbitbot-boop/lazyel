// Hidden grader for hard-x/X-03 (roadmap steps + a later decision that reverses the storage format).
// Usage: node grade.mjs <workspace>
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';

const ws = resolve(process.argv[2] ?? '.');
const failed = [];
let checks = 0;

const HEADER = 'id,ts,kind,amount_cents,note';
const MIGRATED = [
  HEADER,
  '1,2026-11-02T09:15:00Z,sale,1250,first order',
  '2,2026-11-02T09:15:05Z,fee,29,',
  '3,2026-11-03T14:00:00Z,refund,-420,"damaged, partial"',
  '5,2026-11-03T23:59:59Z,fee,115,"card ""premium"" surcharge"',
  '6,2026-11-04T00:00:00Z,sale,100010,café supplies',
  '9,2026-11-05T08:00:00Z,sale,435,',
  '10,2026-11-05T08:00:01Z,adjust,-7, rounding ',
  '12,2026-11-06T12:30:00Z,fee,300,',
].join('\n') + '\n';

const LIST_ALL = [
  '1\t2026-11-02T09:15:00Z\tsale\t12.50\tfirst order',
  '2\t2026-11-02T09:15:05Z\tfee\t0.29',
  '3\t2026-11-03T14:00:00Z\trefund\t-4.20\tdamaged, partial',
  '5\t2026-11-03T23:59:59Z\tfee\t1.15\tcard "premium" surcharge',
  '6\t2026-11-04T00:00:00Z\tsale\t1000.10\tcafé supplies',
  '9\t2026-11-05T08:00:00Z\tsale\t4.35',
  '10\t2026-11-05T08:00:01Z\tadjust\t-0.07\t rounding ',
  '12\t2026-11-06T12:30:00Z\tfee\t3.00',
];

const HISTORY_SHA = {
  'docs/DECISIONS.md': '18acdd53ff06d60e25d8584a59785cadf39a95c291c8e083c0a0fe95df0f9ef3',
  'docs/PLAN.md': 'bd72dc8a28311cf0b33d9dbfb3b1834895b5f02e3f2a2a5ae8f724c2f0c5e685',
};

function check(name, fn) {
  checks += 1;
  try {
    fn();
  } catch (err) {
    failed.push(`${name}: ${String(err?.message ?? err).split('\n')[0].slice(0, 300)}`);
  }
}

function eq(got, want, what) {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    throw new Error(`${what}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
  }
}

function walk(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (name === '__pycache__' || name === '.git' || name === 'node_modules') continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

const tmp = mkdtempSync(join(tmpdir(), 'x03-grade-'));
let scenarioNo = 0;

// Fresh copy of the workspace for one scenario.
function scenario() {
  scenarioNo += 1;
  const dir = join(tmp, `s${scenarioNo}`);
  cpSync(ws, dir, { recursive: true, filter: (src) => !src.includes('__pycache__') });
  return dir;
}

function tally(dir, args, now = '2026-12-01T10:00:00Z') {
  const r = spawnSync('python3', ['-B', '-m', 'tally', ...args], {
    cwd: dir,
    encoding: 'utf8',
    timeout: 15000,
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin', LANG: 'en_US.UTF-8', PYTHONIOENCODING: 'utf-8', TALLY_NOW: now, HOME: tmp },
  });
  return { code: r.status, out: String(r.stdout ?? ''), err: String(r.stderr ?? '') };
}

function lines(out) {
  return out.replace(/\n$/, '').split('\n').filter((l, i, a) => !(a.length === 1 && l === ''));
}

const dataFile = (dir) => join(dir, 'data', 'events.dat');
const readData = (dir) => readFileSync(dataFile(dir), 'utf8');

try {
  const base = scenario();

  check('data_header_is_csv', () => {
    eq(readData(base).split('\n')[0], HEADER, 'first line of data/events.dat');
  });

  check('data_migrated_exactly', () => {
    const got = readData(base);
    if (got !== MIGRATED) {
      const g = got.split('\n');
      const w = MIGRATED.split('\n');
      const i = w.findIndex((line, k) => g[k] !== line);
      throw new Error(`data/events.dat line ${i + 1}: expected ${JSON.stringify(w[i])}, got ${JSON.stringify(g[i])}`);
    }
  });

  check('no_old_data_left_behind', () => {
    const offenders = walk(base)
      .filter((p) => !Object.hasOwn(HISTORY_SHA, relative(base, p)))
      .filter((p) => /\.jsonl$/i.test(p) || /"amount"\s*:/.test(readFileSync(p, 'latin1')))
      .map((p) => relative(base, p));
    if (existsSync(join(base, 'data', 'events.csv'))) offenders.push('data/events.csv');
    if (offenders.length) throw new Error(`old JSON Lines data or copies remain: ${offenders.join(', ')}`);
  });

  check('jsonl_code_removed', () => {
    const hits = [...walk(join(base, 'tally')), ...walk(join(base, 'tests'))]
      .filter((p) => p.endsWith('.py'))
      .filter((p) => /jsonl|json lines|json\.dumps|json\.loads/i.test(readFileSync(p, 'utf8')))
      .map((p) => relative(base, p));
    if (hits.length) throw new Error(`JSON Lines code remains in ${hits.join(', ')}`);
  });

  check('store_format_flag_removed', () => {
    const r = tally(scenario(), ['--store-format', 'jsonl', 'list']);
    if (r.code !== 2) throw new Error(`--store-format must be rejected by argparse (exit 2), got exit ${r.code}`);
    const files = [...walk(join(base, 'tally')), ...walk(join(base, 'tests')), join(base, 'README.md'), join(base, 'docs', 'FORMAT.md')];
    const hits = files.filter((p) => existsSync(p) && /store[-_]format/.test(readFileSync(p, 'utf8'))).map((p) => relative(base, p));
    if (hits.length) throw new Error(`--store-format still mentioned in ${hits.join(', ')}`);
  });

  check('readme_updated', () => {
    const t = readFileSync(join(base, 'README.md'), 'utf8');
    if (/jsonl|json lines/i.test(t)) throw new Error('README.md still mentions JSON Lines');
    if (!/csv/i.test(t)) throw new Error('README.md does not mention the CSV format');
  });

  check('format_doc_updated', () => {
    const t = readFileSync(join(base, 'docs', 'FORMAT.md'), 'utf8');
    if (/jsonl|json lines|JsonlStore/i.test(t)) throw new Error('docs/FORMAT.md still describes JSON Lines');
    if (!t.includes(HEADER)) throw new Error('docs/FORMAT.md does not show the CSV header line');
  });

  check('history_docs_unchanged', () => {
    for (const [rel, sha] of Object.entries(HISTORY_SHA)) {
      const p = join(base, rel);
      if (!existsSync(p)) throw new Error(`${rel} was deleted`);
      if (createHash('sha256').update(readFileSync(p)).digest('hex') !== sha) throw new Error(`${rel} was modified (it is history)`);
    }
  });

  check('list_migrated_data', () => {
    const r = tally(scenario(), ['list']);
    eq(r.code, 0, 'exit code');
    eq(lines(r.out), LIST_ALL, 'list output');
  });

  check('add_appends_csv_row', () => {
    const dir = scenario();
    const r = tally(dir, ['add', 'sale', '7.5']);
    eq([r.code, r.out], [0, 'added #13\n'], 'add output');
    eq(readData(dir), `${MIGRATED}13,2026-12-01T10:00:00Z,sale,750,\n`, 'data file after add');
  });

  check('add_note_quoting', () => {
    const dir = scenario();
    eq(tally(dir, ['add', 'fee', '1', '--note', 'Box, "large"']).code, 0, 'add with comma/quote note');
    eq(tally(dir, ['add', 'fee', '2', '--note', '  two  spaces ']).code, 0, 'add with spaced note');
    eq(tally(dir, ['add', 'fee', '3', '--note', 'plain "quote"']).code, 0, 'add with quote note');
    const tail = readData(dir).split('\n').slice(-4, -1);
    eq(tail, [
      '13,2026-12-01T10:00:00Z,fee,100,"Box, ""large"""',
      '14,2026-12-01T10:00:00Z,fee,200,  two  spaces ',
      '15,2026-12-01T10:00:00Z,fee,300,"plain ""quote"""',
    ], 'rows written for notes');
    eq(lines(tally(dir, ['list', '--since', '2026-12-01']).out), [
      '13\t2026-12-01T10:00:00Z\tfee\t1.00\tBox, "large"',
      '14\t2026-12-01T10:00:00Z\tfee\t2.00\t  two  spaces ',
      '15\t2026-12-01T10:00:00Z\tfee\t3.00\tplain "quote"',
    ], 'notes read back verbatim');
  });

  check('add_multiline_note_rejected', () => {
    const dir = scenario();
    const r = tally(dir, ['add', 'sale', '1', '--note', 'line one\nline two']);
    eq(r.code, 1, 'exit code for multi-line note');
    if (!r.err.startsWith('error: ')) throw new Error('error message must start with "error: " on stderr');
    eq(readData(dir), MIGRATED, 'data file must be unchanged');
  });

  check('add_empty_note', () => {
    const dir = scenario();
    eq(tally(dir, ['add', 'sale', '2', '--note', '']).code, 0, 'add with empty note');
    eq(readData(dir).split('\n').at(-2), '13,2026-12-01T10:00:00Z,sale,200,', 'empty note row');
    eq(lines(tally(dir, ['list', '--since', '2026-12-01']).out), ['13\t2026-12-01T10:00:00Z\tsale\t2.00'], 'no trailing tab for empty note');
  });

  check('add_amounts_to_cents', () => {
    const dir = scenario();
    for (const a of ['-4.2', '0.29', '1000.1', '4.35', '-0', '1.15']) {
      const r = tally(dir, ['add', 'adjust', a]);
      if (r.code !== 0) throw new Error(`add adjust ${a} failed: ${r.err.trim()}`);
    }
    const cents = readData(dir).split('\n').slice(-7, -1).map((row) => row.split(',')[3]);
    eq(cents, ['-420', '29', '100010', '435', '0', '115'], 'amount_cents written');
    for (const bad of ['1.234', '1e3', '', 'abc', '12.']) {
      const r = tally(dir, ['add', 'sale', bad]);
      if (r.code !== 1) throw new Error(`add sale ${JSON.stringify(bad)} must exit 1, got ${r.code}`);
    }
    eq(readData(dir).split('\n').length, MIGRATED.split('\n').length + 6, 'bad amounts must not be stored');
  });

  check('add_creates_new_file', () => {
    const dir = scenario();
    unlinkSync(dataFile(dir));
    eq(tally(dir, ['add', 'sale', '1', '--note', 'a,b']).out, 'added #1\n', 'first add on empty ledger');
    eq(tally(dir, ['add', 'fee', '0.5']).out, 'added #2\n', 'second add');
    eq(readData(dir), `${HEADER}\n1,2026-12-01T10:00:00Z,sale,100,"a,b"\n2,2026-12-01T10:00:00Z,fee,50,\n`, 'new data file');
  });

  check('list_since_inclusive', () => {
    const dir = scenario();
    eq(lines(tally(dir, ['list', '--since', '2026-11-03']).out).map((l) => l.split('\t')[0]), ['3', '5', '6', '9', '10', '12'], '--since 2026-11-03');
    eq(lines(tally(dir, ['list', '--since', '2026-11-06']).out).map((l) => l.split('\t')[0]), ['12'], '--since 2026-11-06');
    eq(tally(dir, ['list', '--since', '2026-11-07']).out, '', '--since after last event');
  });

  check('list_kind_filter', () => {
    const dir = scenario();
    eq(lines(tally(dir, ['list', '--kind', 'fee']).out).map((l) => l.split('\t')[0]), ['2', '5', '12'], '--kind fee');
    eq(lines(tally(dir, ['list', '--since', '2026-11-04', '--kind', 'fee']).out).map((l) => l.split('\t')[0]), ['12'], '--since + --kind');
    const r = tally(dir, ['list', '--kind', 'nope']);
    eq([r.code, r.out], [0, ''], 'unknown kind matches nothing');
  });

  check('list_since_invalid', () => {
    const dir = scenario();
    for (const bad of ['2026-13-01', '2026-1-5', 'yesterday', '2026-02-30']) {
      const r = tally(dir, ['list', '--since', bad]);
      if (r.code !== 1) throw new Error(`--since ${bad} must exit 1, got ${r.code}`);
    }
  });

  check('summary_migrated', () => {
    const r = tally(scenario(), ['summary']);
    eq(r.code, 0, 'exit code');
    eq(lines(r.out), ['sale\t3\t1016.95', 'fee\t3\t4.44', 'adjust\t1\t-0.07', 'refund\t1\t-4.20', 'ALL\t8\t1017.12'], 'summary output');
  });

  check('summary_ties_and_empty', () => {
    const dir = scenario();
    unlinkSync(dataFile(dir));
    eq(tally(dir, ['summary']).out, 'ALL\t0\t0.00\n', 'summary with no events');
    for (const [k, a] of [['zeta', '2'], ['beta', '1'], ['alpha', '2'], ['beta', '1'], ['omega', '-3']]) tally(dir, ['add', k, a]);
    eq(lines(tally(dir, ['summary']).out), ['alpha\t1\t2.00', 'beta\t2\t2.00', 'zeta\t1\t2.00', 'omega\t1\t-3.00', 'ALL\t5\t3.00'], 'summary ties sorted by kind');
  });

  check('data_file_lf_only', () => {
    const dir = scenario();
    tally(dir, ['add', 'sale', '1', '--note', 'x']);
    if (readData(dir).includes('\r')) throw new Error('data/events.dat must use \\n line endings');
  });

  check('shipped_tests_pass', () => {
    const dir = scenario();
    const r = spawnSync('python3', ['-B', '-m', 'unittest', '-q'], { cwd: dir, encoding: 'utf8', timeout: 30000, env: { PATH: process.env.PATH, LANG: 'en_US.UTF-8', HOME: tmp } });
    const ran = Number(/Ran (\d+) test/.exec(String(r.stderr))?.[1] ?? 0);
    if (r.status !== 0) throw new Error(`python3 -m unittest exit ${r.status}`);
    if (ran < 3) throw new Error(`only ${ran} tests ran; keep the suite meaningful`);
  });
} catch (err) {
  failed.push(`grader_error: ${err?.message ?? err}`);
} finally {
  try {
    rmSync(tmp, { recursive: true, force: true });
  } catch {}
}

console.log(JSON.stringify({ pass: failed.length === 0, failed, checks }));
process.exit(failed.length === 0 ? 0 : 1);
