import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ws = resolve(process.argv[2] ?? '.');
const failed = [];

// Each check runs inside python; the checker prints a JSON list of failure names.
const CHECKER = String.raw`
import json, sys
sys.path.insert(0, sys.argv[1])
failed = []
try:
    import stats
except Exception as e:
    print(json.dumps(["import: %s" % type(e).__name__]))
    sys.exit(0)

def check(name, fn):
    try:
        if not fn():
            failed.append(name)
    except Exception as e:
        failed.append("%s: %s %s" % (name, type(e).__name__, e))

def raises_value_error(fn):
    try:
        fn()
    except ValueError:
        return True
    except Exception:
        return False
    return False

check("median_odd_unsorted", lambda: stats.median([9, 2, 7, 4, 5]) == 5)
check("median_even_unsorted", lambda: stats.median([10, 1, 7, 3]) == 5.0)
check("median_even_pair", lambda: stats.median([8, 3]) == 5.5)
check("median_single", lambda: stats.median([42]) == 42)
check("median_negative_float", lambda: abs(stats.median([-1.5, 2.5, -3.0, 0.5, 7.0, -8.0]) - (-0.5)) < 1e-9)
check("median_duplicates", lambda: stats.median([5, 1, 5, 1]) == 3.0)
def no_mutation():
    data = [6, 2, 9, 1]
    stats.median(data)
    return data == [6, 2, 9, 1]
check("median_no_mutation", no_mutation)
check("median_empty", lambda: raises_value_error(lambda: stats.median([])))
check("mode_clear", lambda: stats.mode([4, 7, 7, 2, 7, 4]) == 7)
check("mode_tie_smallest", lambda: stats.mode([9, 9, 4, 4, 6]) == 4)
check("mode_tie_negative", lambda: stats.mode([5, -2, 5, -2, 0, 0]) == -2)
check("mode_all_unique", lambda: stats.mode([8, 3, 5]) == 3)
check("mode_single", lambda: stats.mode([11]) == 11)
check("mode_empty", lambda: raises_value_error(lambda: stats.mode([])))
print(json.dumps(failed))
`;

let tmp;
try {
  const src = join(ws, 'stats.py');
  if (!existsSync(src)) {
    failed.push('missing:stats.py');
  } else {
    tmp = mkdtempSync(join(tmpdir(), 'd01-grade-'));
    copyFileSync(src, join(tmp, 'stats.py'));
    const checker = join(tmp, '_checker.py');
    writeFileSync(checker, CHECKER);
    const res = spawnSync('python3', ['-I', checker, tmp], { cwd: tmp, encoding: 'utf8', timeout: 20000 });
    const lines = String(res.stdout ?? '').trim().split(/\r?\n/).filter(Boolean);
    let parsed = null;
    try {
      parsed = JSON.parse(lines.at(-1) ?? '');
    } catch {
      parsed = null;
    }
    if (!Array.isArray(parsed)) {
      failed.push(`checker_error: exit=${res.status} ${String(res.stderr ?? '').trim().slice(-300)}`);
    } else {
      failed.push(...parsed);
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
