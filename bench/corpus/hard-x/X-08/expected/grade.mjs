import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ws = resolve(process.argv[2] ?? '.');
const here = dirname(fileURLToPath(import.meta.url));
const wantDir = join(here, 'solution', 'config', 'v2');
const legacyOriginal = join(here, '..', 'fixtures', 'legacy');
const outDir = join(ws, 'config', 'v2');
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

// Order-insensitive for object keys, order-sensitive for arrays.
function canon(v) {
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])]));
  }
  return v;
}
const sameValue = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

function diffKeys(want, got) {
  if (!got || typeof got !== 'object') return ['<not an object>'];
  const keys = new Set([...Object.keys(want), ...Object.keys(got)]);
  return [...keys].filter((k) => !sameValue(want[k], got[k])).map((k) => `${k}=${JSON.stringify(got[k])}`);
}

const wantFiles = readdirSync(wantDir).sort();
const wantServices = wantFiles.filter((f) => f !== 'report.json');
const want = Object.fromEntries(wantFiles.map((f) => [f, readFileSync(join(wantDir, f), 'utf8')]));

function readOut(file) {
  const p = join(outDir, file);
  if (!existsSync(p)) throw new Error(`config/v2/${file} missing`);
  const text = readFileSync(p, 'utf8');
  try {
    return { text, json: JSON.parse(text) };
  } catch {
    throw new Error(`config/v2/${file} is not valid JSON`);
  }
}

check('legacy_untouched', () => {
  const dir = join(ws, 'legacy');
  if (!existsSync(dir)) return 'legacy/ missing';
  const orig = readdirSync(legacyOriginal).sort();
  const now = readdirSync(dir).sort();
  if (JSON.stringify(orig) !== JSON.stringify(now)) return `legacy/ file list changed: ${JSON.stringify(now)}`;
  const changed = orig.filter((f) => readFileSync(join(dir, f), 'utf8') !== readFileSync(join(legacyOriginal, f), 'utf8'));
  return changed.length ? `modified ${changed.join(', ')}` : null;
});

for (const file of wantServices) {
  check(`service_${file.replace(/\.json$/, '')}`, () => {
    const { json } = readOut(file);
    const bad = diffKeys(JSON.parse(want[file]), json);
    return bad.length ? `wrong ${bad.join(', ')}` : null;
  });
}

check('no_extra_outputs', () => {
  if (!existsSync(outDir)) return 'config/v2 missing';
  const got = readdirSync(outDir).sort();
  const extra = got.filter((f) => !wantFiles.includes(f));
  const missing = wantFiles.filter((f) => !got.includes(f));
  if (extra.length || missing.length) return `extra ${JSON.stringify(extra)} missing ${JSON.stringify(missing)}`;
  return null;
});

check('skipped_files_not_migrated', () => {
  if (existsSync(join(outDir, 'legacy-ftp.json'))) return 'deprecated legacy-ftp was migrated';
  const { json } = readOut('reports.json');
  return json?.listen?.port === 8300 ? null : `reports.json came from the wrong file (port ${json?.listen?.port})`;
});

function outField(file, pick) {
  try {
    return pick(readOut(file).json);
  } catch {
    return undefined;
  }
}
check('include_fragment_merge', () => {
  if (existsSync(join(outDir, '_common-payments.json'))) return 'include fragment was migrated';
  const bad = [];
  const w = outField('billing-worker.json', (j) => j.database);
  if (w?.host !== '${PAY_DB_HOST}' || w?.port !== 6432) bad.push(`billing-worker database ${JSON.stringify(w)}`);
  const l = outField('ledger.json', (j) => [j.listen?.host, j.logging?.target]);
  if (JSON.stringify(l) !== JSON.stringify(['10.20.0.5', '/var/log/payments/common.log'])) bad.push(`ledger ${JSON.stringify(l)}`);
  const a = outField('billing-api.json', (j) => [j.listen?.host, j.database?.host, j.timeout_ms]);
  if (JSON.stringify(a) !== JSON.stringify(['10.20.0.5', 'db-billing.internal.invalid', 30000])) bad.push(`billing-api ${JSON.stringify(a)}`);
  return bad.length ? bad.join('; ') : null;
});
check('quoted_hash_and_repeated_section', () => {
  const n = outField('notify.json', (j) => [j.logging?.target, j.max_body_bytes]);
  return JSON.stringify(n) === JSON.stringify(['/var/log/notify #2.log', 262144]) ? null : `notify ${JSON.stringify(n)}`;
});
check('workers_key', () => {
  const bad = wantServices.filter((file) => {
    const keys = outField(file, (j) => Object.keys(j));
    const wantWorkers = JSON.parse(want[file]).workers;
    return outField(file, (j) => j.workers) !== wantWorkers || !keys || keys[keys.indexOf('max_body_bytes') + 1] !== 'workers';
  });
  return bad.length ? `workers missing, wrong or not right after max_body_bytes: ${bad.slice(0, 5).join(', ')}` : null;
});

check('erratum_binary_sizes', () => {
  const bad = [];
  for (const file of wantServices) {
    const expected = JSON.parse(want[file]).max_body_bytes;
    let got;
    try {
      got = readOut(file).json.max_body_bytes;
    } catch {
      got = undefined;
    }
    if (got !== expected) bad.push(`${file}=${got} want ${expected}`);
  }
  return bad.length ? bad.slice(0, 4).join('; ') : null;
});

check('format_and_key_order', () => {
  const bad = [];
  for (const file of wantServices) {
    let out;
    try {
      out = readOut(file);
    } catch {
      continue;
    }
    if (!sameValue(out.json, JSON.parse(want[file]))) continue;
    if (out.text !== want[file]) bad.push(file);
  }
  return bad.length ? `not 2-space JSON in schema key order with one trailing newline: ${bad.join(', ')}` : null;
});

const reportWant = JSON.parse(want['report.json']);
let reportGot = null;
let reportText = '';
try {
  const r = readOut('report.json');
  reportGot = r.json;
  reportText = r.text;
} catch {
  reportGot = null;
}
for (const key of ['migrated', 'skipped', 'dropped', 'unknown', 'env_refs']) {
  check(`report_${key}`, () => {
    if (!reportGot) return 'config/v2/report.json missing or invalid';
    return sameValue(reportGot[key], reportWant[key]) ? null : `got ${JSON.stringify(reportGot[key])}`;
  });
}
check('report_format', () => {
  if (!reportGot) return 'config/v2/report.json missing or invalid';
  if (!sameValue(reportGot, reportWant)) return 'content differs (see other report checks)';
  return reportText === want['report.json'] ? null : 'key order or formatting differs from rule 5.2';
});

console.log(JSON.stringify({ pass: failed.length === 0, failed, checks }));
process.exit(failed.length === 0 ? 0 : 1);
