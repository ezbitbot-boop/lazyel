// Hidden grader for hard-x/X-04 (usage-report: cross-file totals, locale collation,
// read/quoting, CRLF, page count, half-up size formatting; erratum: duplicate records,
// malformed lines with a stderr count, shared ranks for equal totals).
// Usage: node grade.mjs <workspace>
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ws = resolve(process.argv[2] ?? '.');
const failed = [];
let checks = 0;

const tmp = mkdtempSync(join(tmpdir(), 'x04-grade-'));
const app = join(tmp, 'install dir', 'usage report');
const tmpDir = join(tmp, 'tmp dir');
const logs = join(tmp, 'logs');
mkdirSync(tmpDir, { recursive: true });
mkdirSync(logs, { recursive: true });
// Files a stray unquoted "*" would glob-expand to.
writeFileSync(join(logs, 'decoy one'), '');
writeFileSync(join(logs, 'decoy two'), '');
mkdirSync(join(logs, 'my logs'), { recursive: true });

let fileNo = 0;
function logFile(lines, { name, crlf = false } = {}) {
  fileNo += 1;
  const p = join(logs, name ?? `f${fileNo}.log`);
  const eol = crlf ? '\r\n' : '\n';
  writeFileSync(p, lines.map((l) => l + eol).join(''));
  return p;
}
// Every row gets its own timestamp unless one is given, so rows are never duplicates by accident.
let rowNo = 0;
const row = (user, bytes, ts) => {
  rowNo += 1;
  return `${ts ?? `2026-03-01T00:00:${String(rowNo).padStart(4, '0')}Z`}\t${user}\t${bytes}`;
};

function report(args, env = {}) {
  const r = spawnSync('/bin/bash', [join(app, 'bin', 'usage-report'), ...args], {
    cwd: logs,
    encoding: 'utf8',
    timeout: 20000,
    env: { PATH: '/usr/bin:/bin', HOME: tmp, TMPDIR: tmpDir + '/', LANG: 'en_US.UTF-8', ...env },
  });
  return { code: r.status, out: String(r.stdout ?? ''), err: String(r.stderr ?? '') };
}

function check(name, fn) {
  checks += 1;
  try {
    fn();
  } catch (err) {
    failed.push(`${name}: ${String(err?.message ?? err).slice(0, 400)}`);
  }
}

function expectReport(args, wantLines, env, wantStderrLast) {
  const r = report(args, env);
  const want = wantLines.join('\n') + '\n';
  if (r.code !== 0 || r.out !== want) {
    throw new Error(`exit ${r.code}; expected ${JSON.stringify(want)} got ${JSON.stringify(r.out)}${r.err ? ` stderr ${JSON.stringify(r.err.slice(0, 120))}` : ''}`);
  }
  if (wantStderrLast !== undefined) {
    const last = r.err.trim().split('\n').at(-1) ?? '';
    if (last !== wantStderrLast) {
      throw new Error(`expected last stderr line ${JSON.stringify(wantStderrLast)}, got stderr ${JSON.stringify(r.err.slice(0, 200))}`);
    }
  }
}

function expectError(args, code, stderrText) {
  const r = report(args);
  if (r.code !== code) throw new Error(`${JSON.stringify(args.slice(0, 4))}: expected exit ${code}, got ${r.code}`);
  if (r.out !== '') throw new Error(`${JSON.stringify(args.slice(0, 4))}: stdout must be empty on error, got ${JSON.stringify(r.out.slice(0, 80))}`);
  if (stderrText !== undefined && r.err.trim() !== stderrText) {
    throw new Error(`${JSON.stringify(args.slice(0, 4))}: expected stderr ${JSON.stringify(stderrText)}, got ${JSON.stringify(r.err.trim())}`);
  }
}

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

try {
  if (!existsSync(join(ws, 'bin', 'usage-report'))) throw new Error('missing bin/usage-report');
  cpSync(ws, app, { recursive: true });
  for (const p of walk(app)) if (/\.sh$/.test(p) || p.includes(`${join('usage report', 'bin')}`)) chmodSync(p, 0o755);

  // Shipped repro data (grader's own copy).
  const jan = logFile([
    '# exported 2026-02-01 from gateway-a',
    row('mina', 700000), row('Bob', 1280), row('alice', 5000), row('mina', 348576), row('dave', 5000, '2026-01-09T12:00:00Z'),
  ], { name: 'jan.log' });
  const feb = logFile([
    row('alice', 3000), row('Bob', 900), row('erin', 8000), row('mina', 1), row('Zoe', 8000),
    row('dave', 5000, '2026-01-09T12:00:00Z'),
  ], { name: 'feb.log' });

  check('repro_page1', () => expectReport(['-n', '3', '-p', '1', jan, feb], [
    'Page 1/2 (6 users)', '1\tmina\t1.0 MiB', '2\tZoe\t7.8 KiB', '2\talice\t7.8 KiB',
  ]));
  check('repro_page2', () => expectReport(['-n', '3', '-p', '2', jan, feb], [
    'Page 2/2 (6 users)', '2\terin\t7.8 KiB', '5\tdave\t4.9 KiB', '6\tBob\t2.1 KiB',
  ]));

  check('cross_file_totals_and_spaced_paths', () => {
    const a = logFile([row('ann', 100), row('Ann', 50), row('CORP\\jdoe', 2000)]);
    const b = logFile([row('ann', 100), row('CORP\\jdoe', 48)]);
    const c = logFile([row('ann', 824), row('Ann', 2000)], { name: join('my logs', 'feb part 2.log') });
    expectReport([a, b, c], ['Page 1/1 (3 users)', '1\tAnn\t2.0 KiB', '2\tCORP\\jdoe\t2.0 KiB', '3\tann\t1.0 KiB']);
  });

  const collationFile = logFile(['alice', 'Alice', '_bob', 'Bob', 'bob', 'ZED', 'éclair', 'Émile', '10x', '9lives'].map((u) => row(u, 500)));
  const collationWant = ['Page 1/1 (10 users)', ...['10x', '9lives', 'Alice', 'Bob', 'ZED', '_bob', 'alice', 'bob', 'Émile', 'éclair'].map((u) => `1\t${u}\t500 B`)];
  check('collation_byte_order_LANG', () => expectReport([collationFile], collationWant));
  check('collation_byte_order_LC_ALL', () => expectReport([collationFile], collationWant, { LC_ALL: 'en_US.UTF-8' }));

  check('names_whitespace_backslash_glob', () => {
    const f = logFile([
      row(' lead', 5000), row('trail ', 4000), row('Ann  Lee', 3000), row('*', 2000), row('a\\tb', 1500), row('back\\slash\\', 1100), row('last', 1),
    ]);
    expectReport([f], [
      'Page 1/1 (7 users)', '1\t lead\t4.9 KiB', '2\ttrail \t3.9 KiB', '3\tAnn  Lee\t2.9 KiB', '4\t*\t2.0 KiB',
      '5\ta\\tb\t1.5 KiB', '6\tback\\slash\\\t1.1 KiB', '7\tlast\t1 B',
    ]);
  });

  check('crlf_blank_and_comment_lines', () => {
    const w = logFile(['# comment', '', row('bob', 1000), '', row('bob', 24), row('cara', 3)], { crlf: true });
    const u = logFile(['#x', '', row('cara', 1)]);
    expectReport([w, u], ['Page 1/1 (2 users)', '1\tbob\t1.0 KiB', '2\tcara\t4 B']);
  });

  const sizes = logFile([
    row('s0', 0), row('s1023', 1023), row('s1024', 1024), row('s1280', 1280), row('s3328', 3328), row('s1048575', 1048575),
    row('s1048576', 1048576), row('s5.25G', 5637144576), row('s2.25T', 2473901162496), row('s1.5P', 844424930131968), row('s1.5P', 844424930131968),
  ]);
  check('sizes_half_up_page1', () => expectReport(['-n', '5', sizes], [
    'Page 1/2 (10 users)', '1\ts1.5P\t1.5 PiB', '2\ts2.25T\t2.3 TiB', '3\ts5.25G\t5.3 GiB', '4\ts1048576\t1.0 MiB', '5\ts1048575\t1024.0 KiB',
  ]));
  check('sizes_half_up_page2', () => expectReport(['-p', '2', '-n', '5', sizes], [
    'Page 2/2 (10 users)', '6\ts3328\t3.3 KiB', '7\ts1280\t1.3 KiB', '8\ts1024\t1.0 KiB', '9\ts1023\t1023 B', '10\ts0\t0 B',
  ]));

  const six = logFile(['u1', 'u2', 'u3', 'u4', 'u5', 'u6'].map((u, i) => row(u, 60 - i)));
  check('page_count_exact_multiple', () => expectReport(['-n', '3', '-p', '2', six], ['Page 2/2 (6 users)', '4\tu4\t57 B', '5\tu5\t56 B', '6\tu6\t55 B']));
  check('page_out_of_range', () => expectError(['-n', '3', '-p', '3', six], 1, 'usage-report: page 3 out of range (1-2)'));

  check('last_partial_page', () => {
    const seven = logFile(['g', 'f', 'e', 'd', 'c', 'b', 'a'].map((u) => row(u, 7)));
    expectReport(['-p', '3', '-n', '3', seven], ['Page 3/3 (7 users)', '1\tg\t7 B']);
  });

  check('empty_report', () => {
    const e = logFile(['# nothing yet', '']);
    expectReport([e], ['Page 1/1 (0 users)']);
    expectError(['-p', '2', e], 1, 'usage-report: page 2 out of range (1-1)');
  });

  check('bad_options_exit_2', () => {
    for (const args of [['-n', '0', six], ['-n', 'abc', six], ['-n', '', six], ['-p', '0', six], ['-p', '-1', six], ['-p', '1.5', six], ['-x', six], []]) {
      expectError(args, 2);
    }
  });

  check('unreadable_file_exit_1', () => {
    const missing = join(logs, 'no such file.log');
    expectError([six, missing], 1, `usage-report: cannot read ${missing}`);
  });

  check('shared_ranks_across_pages', () => {
    const t = logFile([['a', 50], ['d', 40], ['c', 40], ['b', 40], ['f', 30], ['e', 30]].map(([u, b]) => row(u, b)));
    expectReport(['-n', '2', t], ['Page 1/3 (6 users)', '1\ta\t50 B', '2\tb\t40 B'], undefined, '');
    expectReport(['-n', '2', '-p', '2', t], ['Page 2/3 (6 users)', '2\tc\t40 B', '2\td\t40 B'], undefined, '');
    expectReport(['-n', '2', '-p', '3', t], ['Page 3/3 (6 users)', '5\te\t30 B', '5\tf\t30 B'], undefined, '');
  });

  check('ranks_by_bytes_not_display', () => {
    const t = logFile([row('h', 1280), row('g', 1281), row('k', 640), row('k', 640), row('j', 1280)]);
    expectReport([t], ['Page 1/1 (4 users)', '1\tg\t1.3 KiB', '2\th\t1.3 KiB', '2\tj\t1.3 KiB', '2\tk\t1.3 KiB']);
  });

  check('duplicate_records', () => {
    const T1 = '2026-04-01T08:00:00Z';
    const T2 = '2026-04-01T09:00:00Z';
    const T3 = '2026-04-01T10:00:00Z';
    const a = logFile([row('ann', 100, T1), row('ann', 100, T1), row('ann', 100, T2), row('ann ', 100, T1)], { name: 'dup a.log' });
    const b = logFile([row('ann', '0100', T1), row('ann', 100, T3), row('bob', 100, T2), row('Ann', 100, T1)], { name: 'dup b.log' });
    const c = logFile([row('ann', 100, T3), row('bob', 0, T2), row('bob', '00', T3)], { name: 'dup c.log', crlf: true });
    expectReport([a, b, a, c], [
      'Page 1/1 (4 users)', '1\tann\t300 B', '2\tAnn\t100 B', '2\tann \t100 B', '2\tbob\t100 B',
    ], undefined, '');
  });

  const malformed = logFile([
    '# header', '', row('bob', 7, '2026-05-01T00:00:00Z'),
    'T\tbob\t12abc', 'T\tbob\t12abc', 'T\tbob\t-5', 'T\tbob\t', 'T\t\t5', '\tbob\t5', 'T\tbob\t5\textra',
    'T bob 5', '   ', 'T\tbob\t1.5', 'T\tbob\t+5', 'T\tbob\t5 ', 'T\tbob\t1e3',
  ], { name: 'bad lines.log' });
  const malformedCrlf = logFile(['', row('cara', 9, '2026-05-02T00:00:00Z'), 'T\tcara\t9 ', 'T\tcara\t9\t', '#x'], { crlf: true });
  check('malformed_lines_skipped_and_counted', () => {
    expectReport([malformed, malformedCrlf], ['Page 1/1 (2 users)', '1\tcara\t9 B', '2\tbob\t7 B'], undefined,
      'usage-report: skipped 15 malformed line(s)');
    expectReport([malformedCrlf, malformedCrlf], ['Page 1/1 (1 users)', '1\tcara\t9 B'], undefined,
      'usage-report: skipped 4 malformed line(s)');
  });
  check('malformed_then_page_error', () => expectError(['-p', '2', malformed], 1, 'usage-report: page 2 out of range (1-1)'));

  check('large_totals_exact_order', () => {
    const f = logFile([row('aa', 900000000000000), row('zz', 900000000000000), row('aa', 899999999999999), row('zz', 900000000000000)]);
    expectReport([f], ['Page 1/1 (2 users)', '1\tzz\t1.6 PiB', '2\taa\t1.6 PiB']);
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
