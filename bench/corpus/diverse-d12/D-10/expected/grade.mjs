import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ws = resolve(process.argv[2] ?? '.');
const failed = [];

async function check(name, fn) {
  try {
    await fn();
  } catch (err) {
    failed.push(`${name}: ${err?.message ?? String(err)}`);
  }
}

// Each Python check is run in isolation; results come back as {name: null | "error message"}.
const PY_CHECKS = String.raw`
import ast, json, sys
sys.path.insert(0, sys.argv[1])
results = {}

def check(name):
    def deco(fn):
        try:
            fn()
            results[name] = None
        except BaseException as exc:
            results[name] = "%s: %s" % (type(exc).__name__, exc)
        return fn
    return deco

mods = {}

@check("import")
def _():
    from inventory import store, report
    mods["store"] = store
    mods["report"] = report
    assert hasattr(store, "Store"), "inventory.store has no Store class"

def S():
    return mods["store"].Store()

@check("independent instances")
def _():
    a, b = S(), S()
    a.add_item("x", 1, 1.0)
    assert list(b.items()) == [], "second Store sees items of the first: %r" % (b.items(),)
    b.add_item("y", 2, 3.0)
    assert list(a.items()) == [("x", 1, 1.0)], "first Store changed: %r" % (a.items(),)
    assert a.total_value() == 1.0 and b.total_value() == 6.0, "totals not independent"

@check("add merges and replaces price")
def _():
    s = S()
    s.add_item("w", 2, 1.5)
    s.add_item("w", 3, 2.0)
    assert list(s.items()) == [("w", 5, 2.0)], repr(s.items())
    assert abs(s.total_value() - 10.0) < 1e-9, s.total_value()

@check("items sorted by sku")
def _():
    s = S()
    for sku in ["m", "c", "x", "a"]:
        s.add_item(sku, 1, 1.0)
    assert [t[0] for t in s.items()] == ["a", "c", "m", "x"], repr(s.items())

@check("remove unknown raises KeyError")
def _():
    s = S()
    s.add_item("a", 1, 1.0)
    try:
        s.remove_item("nope", 1)
    except KeyError:
        return
    raise AssertionError("no KeyError for unknown sku")

@check("over-remove raises ValueError and keeps stock")
def _():
    s = S()
    s.add_item("a", 3, 2.0)
    try:
        s.remove_item("a", 4)
    except ValueError:
        pass
    else:
        raise AssertionError("no ValueError when removing more than in stock")
    assert list(s.items()) == [("a", 3, 2.0)], "stock changed after failed remove: %r" % (s.items(),)

@check("remove to zero deletes sku")
def _():
    s = S()
    s.add_item("a", 3, 2.0)
    s.add_item("b", 1, 1.0)
    s.remove_item("a", 1)
    s.remove_item("a", 2)
    assert list(s.items()) == [("b", 1, 1.0)], repr(s.items())

@check("render(store) on hidden data")
def _():
    s = S()
    s.add_item("zeta", 2, 3.333)
    s.add_item("alpha", 1, 0.1)
    s.add_item("mid", 5, 2.0)
    s.remove_item("mid", 5)
    s.add_item("alpha", 4, 0.25)
    got = mods["report"].render(s)
    want = "alpha x5 @ 0.25 = 1.25\nzeta x2 @ 3.33 = 6.67\nTOTAL 7.92"
    assert got == want, "render returned %r" % (got,)
    assert mods["report"].render(S()) == "TOTAL 0.00", "empty store render: %r" % (mods["report"].render(S()),)

@check("module-level functions removed")
def _():
    st = mods["store"]
    left = [n for n in ("add_item", "remove_item", "total_value", "items") if callable(getattr(st, n, None))]
    assert not left, "store.py still has module-level functions: %s" % ", ".join(left)

@check("no module-level mutable state in store.py")
def _():
    path = mods["store"].__file__
    with open(path, encoding="utf-8") as fh:
        tree = ast.parse(fh.read())
    mutable_calls = {"dict", "list", "set", "defaultdict", "OrderedDict", "Counter", "deque"}
    bad = []
    for node in tree.body:
        if isinstance(node, (ast.Assign, ast.AnnAssign, ast.AugAssign)):
            value = node.value
            if value is None:
                continue
            if isinstance(value, (ast.Dict, ast.List, ast.Set, ast.DictComp, ast.ListComp, ast.SetComp)):
                bad.append(node.lineno)
            elif isinstance(value, ast.Call):
                f = value.func
                name = f.id if isinstance(f, ast.Name) else (f.attr if isinstance(f, ast.Attribute) else "")
                if name in mutable_calls:
                    bad.append(node.lineno)
    assert not bad, "module-level mutable assignment at line(s) %s" % bad

print(json.dumps(results))
`;

const CLI_COMMANDS = `# hidden commands
add b-2 4 1.25

add a-1 2 10
remove b-2 1
add c-3 1 0.5
   # indented comment
remove c-3 1
add a-1 1 12
`;
const CLI_WANT = 'a-1 x3 @ 12.00 = 36.00\nb-2 x3 @ 1.25 = 3.75\nTOTAL 39.75';

const tmp = mkdtempSync(join(tmpdir(), 'd10-grade-'));
try {
  let copied = false;
  await check('copy inventory package', () => {
    cpSync(join(ws, 'inventory'), join(tmp, 'inventory'), { recursive: true });
    copied = true;
  });

  if (copied) {
    await check('python checks', () => {
      const res = spawnSync('python3', ['-I', '-c', PY_CHECKS, tmp], {
        cwd: tmp,
        encoding: 'utf8',
        timeout: 15000,
      });
      const last = String(res.stdout ?? '').trim().split('\n').at(-1) ?? '';
      let results;
      try {
        results = JSON.parse(last);
      } catch {
        throw new Error(`python crashed (exit ${res.status}): ${String(res.stderr).trim().split('\n').at(-1)}`);
      }
      for (const [name, err] of Object.entries(results)) {
        if (err !== null) failed.push(`${name}: ${err}`);
      }
    });

    await check('cli on hidden commands', () => {
      const cmdPath = join(tmp, 'hidden_commands.txt');
      writeFileSync(cmdPath, CLI_COMMANDS);
      const env = { ...process.env };
      delete env.PYTHONPATH;
      const res = spawnSync('python3', ['-E', '-s', '-m', 'inventory.cli', cmdPath], {
        cwd: tmp,
        env,
        encoding: 'utf8',
        timeout: 15000,
      });
      if (res.status !== 0) throw new Error(`exit ${res.status}: ${String(res.stderr).trim().split('\n').at(-1)}`);
      assert.equal(String(res.stdout).replace(/\n+$/, ''), CLI_WANT);
    });
  }
} finally {
  try {
    rmSync(tmp, { recursive: true, force: true });
  } catch {}
}

console.log(JSON.stringify({ pass: failed.length === 0, failed }));
process.exit(failed.length === 0 ? 0 : 1);
