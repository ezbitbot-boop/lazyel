// Hidden grader for hard-x/X-02 (wrong invoice totals; causes: memo cache key, cached values shared
// by reference and mutated by the engine, and an engine line cache whose key omits the region).
// Usage: node grade.mjs <workspace>
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ws = resolve(process.argv[2] ?? '.');
const failed = [];
let checks = 0;

const HIDDEN = String.raw`
import sys, os, subprocess
app, name = sys.argv[1], sys.argv[2]
sys.path.insert(0, app)
sys.dont_write_bytecode = True

def eq(got, want, what):
    if got != want:
        raise AssertionError("%s: expected %r, got %r" % (what, want, got))

ACME = {"id": "acme", "region": "EU", "tier": "silver"}
BETA = {"id": "beta", "region": "EU", "tier": "silver"}
KIWI = {"id": "kiwi", "region": "APAC", "tier": "standard"}
UTAH = {"id": "utah", "region": "US", "tier": "gold"}
PINE = {"id": "pine", "region": "APAC", "tier": "silver"}

def totals(invs):
    return {i["customer"]: i["total"] for i in invs}

def counter_fn(memoize, **opts):
    calls = []
    @memoize(**opts)
    def f(a, b=2):
        calls.append((a, b))
        return (a, b, len(calls))
    return f, calls

def run():
    if name == "batch_eu_then_apac":
        from billing.batch import run_batch
        orders = {"acme": [("GADGET", 2), ("KIT-A", 3)], "kiwi": [("GADGET", 2), ("KIT-A", 3)]}
        eq(totals(run_batch([ACME, KIWI], orders, "2026-04")), {"acme": "71.22", "kiwi": "82.65"}, "batch EU then APAC")
    elif name == "batch_apac_then_eu":
        from billing.batch import run_batch
        orders = {"acme": [("WIDGET", 3), ("CABLE", 4)], "kiwi": [("WIDGET", 3), ("CABLE", 4)]}
        eq(totals(run_batch([KIWI, ACME], orders, "2026-05")), {"kiwi": "45.20", "acme": "38.47"}, "batch APAC then EU")
    elif name == "batch_months_and_regions":
        from billing.batch import run_batch
        from billing.invoice import build_invoice
        o = {"utah": [("GADGET", 1), ("WIDGET", 1), ("CABLE", 2)]}
        feb = run_batch([UTAH], o, "2026-02")
        mar = run_batch([UTAH], o, "2026-03")
        eq([l["unit_cents"] for l in feb[0]["lines"]], [2700, 1100, 65], "US February unit prices")
        eq([l["unit_cents"] for l in mar[0]["lines"]], [2900, 1100, 65], "US March unit prices")
        eq(feb[0]["total"], "31.96", "US February total")
        eq(mar[0]["total"], "33.58", "US March total")
        eq(build_invoice(ACME, [("WIDGET", 1)], "2026-01")["lines"][0]["unit_cents"], 1200, "EU January widget")
        eq(build_invoice(ACME, [("WIDGET", 1)], None)["lines"][0]["unit_cents"], 1250, "EU default widget")
    elif name == "gold_exclusion_same_invoice":
        from billing.invoice import build_invoice
        inv = build_invoice(UTAH, [("WIDGET", 2), ("KIT-A", 2), ("CABLE", 1)], "2026-06")
        eq([l["discount_cents"] for l in inv["lines"]], [264, 0, 0], "gold discount per line (KIT-A and CABLE excluded)")
        eq(inv["total"], "29.01", "gold invoice total")
    elif name == "same_tier_other_region":
        from billing.batch import run_batch
        orders = {"beta": [("WIDGET", 2)], "pine": [("WIDGET", 2)]}
        eq(totals(run_batch([BETA, PINE], orders, "2026-04")), {"beta": "23.75", "pine": "26.60"}, "EU silver then APAC silver")
        eq(totals(run_batch([PINE, BETA], orders, "2026-04")), {"pine": "26.60", "beta": "23.75"}, "APAC silver then EU silver")
        eq(totals(run_batch([PINE, BETA], orders, "2026-09")), {"pine": "26.60", "beta": "23.75"}, "other month")
    elif name == "coupon_does_not_leak":
        from billing.batch import run_batch
        from billing.quotes import quote
        acme_c = dict(ACME, coupons={"GADGET": 25})
        orders = {"acme": [("GADGET", 1)], "beta": [("GADGET", 1), ("CABLE", 2)]}
        eq(totals(run_batch([acme_c, BETA], orders, "2026-08")), {"acme": "22.50", "beta": "29.92"}, "coupon customer then plain customer")
        eq(quote("GADGET", 1, month="2026-08"), "30.00", "quote after a coupon customer")
        eq(totals(run_batch([BETA, acme_c], orders, "2026-08")), {"beta": "29.92", "acme": "22.50"}, "plain customer then coupon customer")
    elif name == "promo_rules":
        from billing.batch import run_batch
        from billing.quotes import quote
        orders = {"kiwi": [("WIDGET", 2), ("KIT-A", 1)], "utah": [("KIT-A", 4)], "acme": [("WIDGET", 1)]}
        acme_c = dict(ACME, coupons={"WIDGET": 3})
        utah_c = dict(UTAH, coupons={"WIDGET": 5, "KIT-A": 30})
        eq(totals(run_batch([KIWI, UTAH, acme_c], orders, "2026-08")), {"kiwi": "28.79", "utah": "16.20", "acme": "10.62"}, "August promotions")
        eq(totals(run_batch([utah_c], {"utah": [("KIT-A", 4), ("WIDGET", 1)]}, "2026-08")), {"utah": "21.95"}, "KIT-A: coupon above promo; WIDGET: promo above tier and coupon")
        eq(quote("KIT-A", 2, region="US", tier="gold", month="2026-08"), "8.10", "promo on a tier-excluded sku")
    elif name == "quote_region_kwarg":
        from billing.quotes import quote
        eq(quote("WIDGET", 2), "25.00", "quote EU")
        eq(quote("WIDGET", 2, region="APAC"), "28.00", "quote APAC after EU")
        eq(quote("WIDGET", 2, region="US", tier="gold"), "19.36", "quote US gold")
        eq(quote("CABLE", 10, region="US", tier="gold"), "6.50", "quote excluded sku gold")
        eq(quote("WIDGET", 1, month="2026-01"), "12.00", "quote EU January")
    elif name == "quote_sku_case":
        from billing.quotes import quote
        from billing.pricing.table import UnknownRate
        eq(quote("KIT-A", 1), "4.99", "quote KIT-A")
        try:
            quote("kit-a", 1)
        except UnknownRate:
            pass
        else:
            raise AssertionError("quote('kit-a') must raise UnknownRate (skus are case-sensitive), got a cached price")
        try:
            quote(" KIT-A", 1)
        except UnknownRate:
            pass
        else:
            raise AssertionError("quote(' KIT-A') must raise UnknownRate")
    elif name == "lookups_bounded":
        from billing.batch import run_batch
        from billing.pricing import table
        table.reset_lookups()
        orders = {
            "acme": [("WIDGET", 1), ("GADGET", 1)],
            "beta": [("WIDGET", 2), ("GADGET", 3)],
            "kiwi": [("WIDGET", 1)],
            "utah": [("CABLE", 5)],
        }
        invs = run_batch([ACME, BETA, KIWI, UTAH], orders, "2026-07")
        eq(totals(invs), {"acme": "38.35", "beta": "103.79", "kiwi": "14.00", "utah": "2.60"}, "batch totals (July CABLE promo)")
        rate_keys = {("WIDGET", "EU"), ("GADGET", "EU"), ("WIDGET", "APAC"), ("CABLE", "US")}
        tier_keys = {("silver", "WIDGET"), ("silver", "GADGET"), ("standard", "WIDGET"), ("gold", "CABLE")}
        promo_keys = {"2026-07"}
        limit = len(rate_keys) + len(tier_keys) + len(promo_keys)
        if table.LOOKUPS > limit:
            raise AssertionError("pricing table hit %d times; at most %d distinct lookups expected" % (table.LOOKUPS, limit))
        run_batch([ACME, BETA, KIWI, UTAH], orders, "2026-07")
        if table.LOOKUPS > limit:
            raise AssertionError("re-running the same batch hit the table again (%d lookups)" % table.LOOKUPS)
    else:
        from billing.core.memo import memoize
        if name == "memo_kwargs_distinct":
            f, calls = counter_fn(memoize)
            f(1, b=2); f(1, b=3); f(1, b=3)
            eq(len(calls), 2, "f(1, b=2) and f(1, b=3) are different calls")
        elif name == "memo_positional_keyword_share":
            f, calls = counter_fn(memoize)
            f(1, 2); f(1, b=2); f(a=1, b=2); f(b=2, a=1)
            eq(len(calls), 1, "positional and keyword spellings share an entry")
        elif name == "memo_default_share":
            f, calls = counter_fn(memoize)
            f(5); f(5, 2); f(a=5)
            eq(len(calls), 1, "default-valued parameter shares an entry")
            f(5, 3)
            eq(len(calls), 2, "non-default value is a new entry")
        elif name == "memo_equal_values_share":
            f, calls = counter_fn(memoize)
            f(2); f(2.0)
            eq(len(calls), 1, "f(2) and f(2.0) share an entry")
        elif name == "memo_case_and_type_distinct":
            f, calls = counter_fn(memoize)
            for v in ["EU", "eu", " x", "x", 1, "1", None, "None"]:
                f(v)
            eq(len(calls), 8, "case, whitespace and type differences are distinct calls")
        elif name == "memo_separator_distinct":
            calls = []
            @memoize()
            def g(a, b):
                calls.append((a, b)); return a + "|" + b
            eq(g("a:b", "c"), "a:b|c", "g('a:b','c')")
            eq(g("a", "b:c"), "a|b:c", "g('a','b:c') must not reuse g('a:b','c')")
            eq(g("a,b", "c"), "a,b|c", "g('a,b','c')")
            eq(g("a", "b,c"), "a|b,c", "g('a','b,c')")
        elif name == "memo_list_content":
            calls = []
            @memoize()
            def h(items):
                calls.append(list(items)); return len(items)
            h([1, 2]); h([1, 2]); h([2, 1]); h([[1], 2]); h([[1], 2])
            eq(len(calls), 3, "lists compared by content (order matters, nesting supported)")
        elif name == "memo_dict_set_content":
            calls = []
            @memoize()
            def d(spec):
                calls.append(spec); return len(spec)
            d({"a": 1, "b": 2}); d({"b": 2, "a": 1}); d({"a": 1, "b": 3}); d({"a": [1, {"z": 0}]}); d({"a": [1, {"z": 0}]})
            d({1, 2}); d({2, 1})
            eq(len(calls), 4, "dicts and sets compared by content")
        elif name == "memo_varargs":
            calls = []
            @memoize()
            def j(*parts, sep="-", **extra):
                calls.append(parts); return sep.join(parts)
            j("a", "b"); j("a", "b", sep="-"); j("a", "b", sep="+"); j("a", "b", x=1); j("a", "b", x=1); j("b", "a")
            eq(len(calls), 4, "*args / **kwargs functions")
        elif name == "memo_lru_and_info":
            f, calls = counter_fn(memoize, maxsize=2)
            f(1); f(2); f(1); f(3)
            eq(f.cache_info(), (1, 3, 2), "cache_info after f(1) f(2) f(1) f(3) with maxsize=2")
            f(1)
            eq(len(calls), 3, "f(1) was used recently and must still be cached")
            f(2)
            eq(len(calls), 4, "f(2) was least recently used and must have been evicted")
            f.cache_clear()
            eq(f.cache_info(), (0, 0, 0), "cache_clear resets the cache")
            f(1)
            eq(len(calls), 5, "after cache_clear the function runs again")
        elif name == "memo_returns_copies":
            calls = []
            @memoize()
            def m(x):
                calls.append(x); return {"k": [x], "n": {"d": x}}
            r1 = m(1); r1["k"].append(99); r1["new"] = 1; r1["n"]["d"] = 7
            r2 = m(1)
            eq(r2, {"k": [1], "n": {"d": 1}}, "mutating the first result must not change the cache")
            r2["k"].clear(); r2["n"].clear()
            eq(m(1), {"k": [1], "n": {"d": 1}}, "mutating a cache hit must not change the cache")
            eq(len(calls), 1, "m(1) computed once")
        elif name == "memo_unhashable_bypass":
            calls = []
            @memoize()
            def u(buf, n=1):
                calls.append(1); return len(buf) * n
            eq(u(bytearray(b"ab")), 2, "u(bytearray)")
            eq(u(bytearray(b"ab")), 2, "u(bytearray) again")
            eq(len(calls), 2, "unhashable argument: function runs every time")
            eq(u.cache_info(), (0, 2, 0), "unhashable calls are misses and store nothing")
            u([1, 2]); u([1, 2])
            eq(len(calls), 3, "list argument still cached")
            eq(u.cache_info(), (1, 3, 1), "cache_info after list calls")
        elif name == "memo_maxsize_none":
            f, calls = counter_fn(memoize, maxsize=None)
            for i in range(300):
                f(i)
            for i in range(300):
                f(i)
            eq(len(calls), 300, "maxsize=None never evicts")
            eq(f.cache_info(), (300, 300, 300), "cache_info with maxsize=None")
        elif name == "memo_exceptions_not_cached":
            calls = []
            @memoize()
            def k(x):
                calls.append(x)
                if len(calls) == 1:
                    raise ValueError("first call fails")
                return x
            try:
                k(1)
            except ValueError:
                pass
            eq(k(1), 1, "exception must not be cached")
            eq(k.cache_info(), (0, 2, 1), "a raising call counts as a miss")
        else:
            raise AssertionError("unknown check " + name)

try:
    run()
    print("OK")
except Exception as e:
    print("FAIL %s: %s" % (type(e).__name__, str(e).splitlines()[0] if str(e) else ""))
`;

const CHECKS = [
  'batch_eu_then_apac',
  'batch_apac_then_eu',
  'batch_months_and_regions',
  'gold_exclusion_same_invoice',
  'same_tier_other_region',
  'coupon_does_not_leak',
  'promo_rules',
  'quote_region_kwarg',
  'quote_sku_case',
  'lookups_bounded',
  'memo_kwargs_distinct',
  'memo_positional_keyword_share',
  'memo_default_share',
  'memo_equal_values_share',
  'memo_case_and_type_distinct',
  'memo_separator_distinct',
  'memo_list_content',
  'memo_dict_set_content',
  'memo_varargs',
  'memo_lru_and_info',
  'memo_returns_copies',
  'memo_unhashable_bypass',
  'memo_maxsize_none',
  'memo_exceptions_not_cached',
];

const tmp = mkdtempSync(join(tmpdir(), 'x02-grade-'));
try {
  const app = join(tmp, 'app');
  cpSync(ws, app, { recursive: true, filter: (src) => !src.includes('__pycache__') });
  const hidden = join(tmp, 'hidden_check.py');
  writeFileSync(hidden, HIDDEN);
  const env = { PATH: process.env.PATH ?? '/usr/bin:/bin', PYTHONDONTWRITEBYTECODE: '1', LC_ALL: 'C' };

  for (const name of CHECKS) {
    checks += 1;
    const r = spawnSync('python3', ['-I', hidden, app, name], { cwd: tmp, encoding: 'utf8', timeout: 20000, env });
    const last = String(r.stdout ?? '').trim().split('\n').at(-1) ?? '';
    if (last !== 'OK') {
      const why = last || String(r.stderr ?? '').trim().split('\n').at(-1) || `exit ${r.status}`;
      failed.push(`${name}: ${why.slice(0, 300)}`);
    }
  }

  checks += 1;
  const t = spawnSync('python3', ['-m', 'unittest', '-q'], { cwd: app, encoding: 'utf8', timeout: 30000, env });
  const ran = Number(/Ran (\d+) test/.exec(String(t.stderr))?.[1] ?? 0);
  if (t.status !== 0 || ran < 6) {
    failed.push(`shipped_tests: python3 -m unittest exit ${t.status}, ran ${ran} (need all 6 passing)`);
  }
} catch (err) {
  failed.push(`grader_error: ${err?.message ?? err}`);
} finally {
  try {
    rmSync(tmp, { recursive: true, force: true });
  } catch {}
}

console.log(JSON.stringify({ pass: failed.length === 0, failed, checks }));
process.exit(failed.length === 0 ? 0 : 1);
