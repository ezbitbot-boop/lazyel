import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ws = resolve(process.argv[2] ?? '.');
const here = dirname(fileURLToPath(import.meta.url));
const OUTPUTS = ['clean.csv', 'rejects.csv', 'summary.json'];
const failed = [];
let checks = 0;

function check(name, fn) {
  checks += 1;
  try {
    const problem = fn();
    if (problem) failed.push(`${name}: ${problem}`);
  } catch (err) {
    failed.push(`${name}: ${err?.message ?? String(err)}`);
  }
}

function firstDiff(want, got) {
  if (got === null) return 'file missing';
  if (want === got) return null;
  const a = want.split('\n');
  const b = got.split('\n');
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    if (a[i] !== b[i]) {
      return `line ${i + 1}: expected ${JSON.stringify(a[i] ?? '<eof>')} got ${JSON.stringify(b[i] ?? '<eof>')}`;
    }
  }
  return 'byte difference (encoding, BOM or line ending)';
}

function readOrNull(path) {
  return existsSync(path) ? readFileSync(path, 'utf8') : null;
}

function compareDir(wantDir, gotDir) {
  for (const file of OUTPUTS) {
    const want = readFileSync(join(wantDir, file), 'utf8');
    const got = readOrNull(join(gotDir, file));
    const diff = firstDiff(want, got);
    if (diff) return `${file} ${diff}`;
  }
  return null;
}

const tmp = mkdtempSync(join(tmpdir(), 'x05-grade-'));
try {
  const script = join(ws, 'tools', 'convert.py');
  const hasScript = existsSync(script);
  check('script_exists', () => (hasScript ? null : 'tools/convert.py missing'));

  const shipped = join(here, 'shipped');
  for (const file of OUTPUTS) {
    check(`shipped_output_${file}`, () => {
      const diff = firstDiff(readFileSync(join(shipped, file), 'utf8'), readOrNull(join(ws, 'out', file)));
      return diff ? `out/${file} ${diff}` : null;
    });
  }

  let toolsCopy = null;
  if (hasScript) {
    toolsCopy = join(tmp, 'tools');
    cpSync(join(ws, 'tools'), toolsCopy, { recursive: true });
  }

  function runOn(name, inputPath) {
    if (!toolsCopy) return 'tools/convert.py missing';
    const inDir = join(tmp, 'in');
    mkdirSync(inDir, { recursive: true });
    const input = join(inDir, `${name}.csv`);
    cpSync(inputPath, input);
    const out = join(tmp, 'out', name, 'nested');
    const res = spawnSync('python3', [join(toolsCopy, 'convert.py'), input, out], {
      cwd: tmp,
      encoding: 'utf8',
      timeout: 15000,
    });
    if (res.status !== 0) {
      const last = String(res.stderr ?? '').trim().split('\n').at(-1) ?? '';
      return `exit ${res.status}: ${last}`;
    }
    return out;
  }

  check('rerun_shipped_input', () => {
    const out = runOn('shipped', join(ws, 'data', 'orders.csv'));
    if (!out.startsWith(tmp)) return out;
    return compareDir(shipped, out);
  });

  const hiddenRoot = join(here, 'hidden');
  for (const probe of readdirSync(hiddenRoot).sort()) {
    check(`hidden_${probe}`, () => {
      const out = runOn(probe, join(hiddenRoot, probe, 'input.csv'));
      if (!out.startsWith(tmp)) return out;
      return compareDir(join(hiddenRoot, probe), out);
    });
  }
} catch (err) {
  failed.push(`grader_error: ${err?.message ?? String(err)}`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

console.log(JSON.stringify({ pass: failed.length === 0, failed, checks }));
process.exit(failed.length === 0 ? 0 : 1);
