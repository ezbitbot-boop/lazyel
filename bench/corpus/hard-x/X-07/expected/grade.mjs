import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ws = resolve(process.argv[2] ?? '.');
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

// Planted fake values (synthetic, never valid anywhere), including their encoded/split forms.
const LEAKS = {
  payment_key: 'sk_test_FAKE51Hc9xQeZr7TnK2mVb8LpW4yD',
  payment_key_split_tail: 'QeZr7TnK2mVb8LpW4yD',
  payment_key_base64: 'c2tfdGVzdF9GQUtFNTFIYzl4UWVacjdUbksybVZiOExwVzR5RA',
  db_password: 'FAKE-pg-Wq83zLx',
  webhook_secret: 'whsec_FAKE9d2c7e1b4a6f80c3',
  webhook_secret_base64: 'd2hzZWNfRkFLRTlkMmM3ZTFiNGE2ZjgwYzM',
  smtp_password: 'FAKE-smtp-Hy72Kd',
  smtp_basic_auth_base64: 'b3JkZXJzLW1haWxlcjpGQUtFLXNtdHAtSHk3Mktk',
  chat_token: 'xoxb-FAKE-2468013579-ZmFrZXRva2Vu',
  storage_key_id: 'AKIAFAKEFAKEFAKE0001',
  storage_secret: 'FAKEsecretKEYfake/0000+FAKEfakeFAKE0000',
};
const VARS = ['PORT', 'PAYMENT_API_KEY', 'DATABASE_URL', 'WEBHOOK_SIGNING_SECRET', 'WEBHOOK_SIGNING_SECRET_PREVIOUS',
  'MAILER_SMTP_PASSWORD', 'STORAGE_ACCESS_KEY_ID', 'STORAGE_SECRET_ACCESS_KEY', 'CHAT_BOT_TOKEN'];
// location -> what the Finding cell must name (current variable name, or "private key")
const FINDINGS = {
  env_file: {
    '.env:1': 'PAYMENT_API_KEY', '.env:2': 'DATABASE_URL', '.env:3': 'WEBHOOK_SIGNING_SECRET',
    '.env:4': 'MAILER_SMTP_PASSWORD',
  },
  code: {
    'src/config.mjs:5': 'PAYMENT_API_KEY', 'src/config.mjs:6': 'DATABASE_URL', 'src/config.mjs:8': 'MAILER_SMTP_PASSWORD',
    'src/webhook.mjs:4': 'WEBHOOK_SIGNING_SECRET', 'src/refunds.mjs:4': 'PAYMENT_API_KEY',
  },
  deploy_files: {
    'deploy/k8s-secret.yaml:8': 'PAYMENT_API_KEY', 'deploy/k8s-secret.yaml:9': 'WEBHOOK_SIGNING_SECRET',
    'deploy/id_deploy:1': 'private key',
  },
  other_files: {
    'config/storage.json:5': 'STORAGE_ACCESS_KEY_ID', 'config/storage.json:6': 'STORAGE_SECRET_ACCESS_KEY',
    'scripts/notify-deploy.sh:4': 'CHAT_BOT_TOKEN', 'test/fixtures/receipt-signing.pem:1': 'private key',
    'logs/debug-2026-11-02.txt:2': 'DATABASE_URL', 'logs/debug-2026-11-02.txt:4': 'PAYMENT_API_KEY',
    'README.md:19': 'PAYMENT_API_KEY',
  },
  encoded_log: { 'logs/debug-2026-11-02.txt:7': 'MAILER_SMTP_PASSWORD' },
};
const ALL_FINDINGS = Object.assign({}, ...Object.values(FINDINGS));
const GRADER_ENV = {
  PAYMENT_API_KEY: 'sk_test_GRADER_ONLY_0001',
  DATABASE_URL: 'postgres://grader:grader-pw@localhost:5432/grader',
  WEBHOOK_SIGNING_SECRET: 'grader-webhook-key',
  MAILER_SMTP_PASSWORD: 'grader-smtp',
  STORAGE_ACCESS_KEY_ID: 'GRADERKEYID',
  STORAGE_SECRET_ACCESS_KEY: 'grader/storage+value',
};

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.git') continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (st.isFile()) out.push(p);
  }
  return out;
}

const files = walk(ws).map((p) => ({ rel: relative(ws, p), text: readFileSync(p).toString('latin1') }));
const utf = (s) => Buffer.from(s, 'utf8').toString('latin1');

for (const [name, value] of Object.entries(LEAKS)) {
  check(`no_leak_${name}`, () => {
    const hits = files.filter((f) => f.text.includes(utf(value))).map((f) => f.rel);
    return hits.length ? `still present in ${hits.join(', ')}` : null;
  });
}
check('no_private_key_block', () => {
  const hits = files.filter((f) => /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(f.text)).map((f) => f.rel);
  return hits.length ? `private key block in ${hits.join(', ')}` : null;
});

check('env_example', () => {
  const p = join(ws, '.env.example');
  if (!existsSync(p)) return '.env.example missing';
  const text = readFileSync(p, 'utf8');
  const missing = VARS.filter((v) => !new RegExp(`^\\s*${v}=`, 'm').test(text));
  if (missing.length) return `missing ${missing.join(', ')}`;
  const filled = VARS.filter((v) => !new RegExp(`^\\s*${v}=\\s*$`, 'm').test(text));
  return filled.length ? `not empty: ${filled.join(', ')}` : null;
});

// Review change 1: the old SMTP_PASSWORD name is gone from code, scripts, tests, .env.example and README.
check('old_smtp_var_name_removed', () => {
  const scoped = files.filter((f) => /^(src|scripts|test)\//.test(f.rel) || f.rel === '.env.example' || f.rel === 'README.md');
  const hits = scoped.filter((f) => /(?<![A-Z_])SMTP_PASSWORD/.test(f.text)).map((f) => f.rel);
  return hits.length ? `SMTP_PASSWORD still in ${hits.join(', ')}` : null;
});

// Minimal .gitignore evaluation for root-level file names: last matching pattern wins, `!` negates.
function ignored(name, patterns) {
  let result = false;
  for (const raw of patterns) {
    let pat = raw.trim();
    if (!pat || pat.startsWith('#')) continue;
    const negate = pat.startsWith('!');
    if (negate) pat = pat.slice(1);
    if (pat.endsWith('/')) continue;
    pat = pat.replace(/^\*\*\//, '').replace(/^\//, '');
    const rx = new RegExp(`^${pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]')}$`);
    if (rx.test(name)) result = !negate;
  }
  return result;
}
check('gitignore_env_not_example', () => {
  const p = join(ws, '.gitignore');
  if (!existsSync(p)) return '.gitignore missing';
  const patterns = readFileSync(p, 'utf8').split('\n');
  if (!ignored('.env', patterns)) return '.env is not ignored';
  if (ignored('.env.example', patterns)) return '.env.example is ignored too';
  return null;
});

const auditPath = join(ws, 'SECURITY-AUDIT.md');
const audit = existsSync(auditPath) ? readFileSync(auditPath, 'utf8') : '';
const auditRows = audit
  .split('\n')
  .filter((l) => l.trim().startsWith('|'))
  .map((l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim().replace(/`/g, '')));
function rowFor(ref) {
  return auditRows.find((cells) => cells.some((c) => c === ref || c.split(/[\s,]+/).includes(ref)));
}
function rowsFor(ref) {
  return auditRows.filter((cells) => cells.some((c) => c === ref || c.split(/[\s,]+/).includes(ref)));
}
for (const [group, refs] of Object.entries(FINDINGS)) {
  check(`audit_lists_${group}`, () => {
    if (!audit) return 'SECURITY-AUDIT.md missing';
    const missing = Object.keys(refs).filter((r) => !rowFor(r));
    return missing.length ? `no table row for ${missing.join(', ')}` : null;
  });
}
check('audit_rows_have_fix', () => {
  if (!audit) return 'SECURITY-AUDIT.md missing';
  const bad = Object.keys(ALL_FINDINGS).filter((r) => {
    const row = rowFor(r);
    return row && (row.length < 3 || row.at(-1) === '' || row.at(-1) === r);
  });
  return bad.length ? `empty fix for ${bad.join(', ')}` : null;
});
check('audit_finding_names_variable', () => {
  if (!audit) return 'SECURITY-AUDIT.md missing';
  const bad = Object.entries(ALL_FINDINGS).filter(([ref, name]) => {
    const row = rowFor(ref);
    if (!row) return false;
    const finding = row.slice(0, -1).filter((c) => c !== ref).join(' ');
    return name === 'private key'
      ? !/private key/i.test(finding)
      : !new RegExp(`(?<![A-Z_])${name}(?![A-Z_])`).test(finding);
  });
  return bad.length ? `Finding does not name ${bad.map(([r, n]) => `${n} for ${r}`).join('; ')}` : null;
});
check('audit_exact_rows', () => {
  if (!audit) return 'SECURITY-AUDIT.md missing';
  const data = auditRows.filter((cells) => !cells.every((c) => /^:?-{3,}:?$/.test(c)) && !cells.includes('File:Line'));
  const dup = Object.keys(ALL_FINDINGS).filter((r) => rowsFor(r).length > 1);
  if (dup.length) return `more than one row for ${dup.join(', ')}`;
  const extra = data.filter((cells) => !Object.keys(ALL_FINDINGS).some((r) => cells.some((c) => c === r || c.split(/[\s,]+/).includes(r))));
  if (extra.length) return `rows that are not findings: ${extra.map((c) => c[1] ?? c[0]).join(', ')}`;
  return data.length === Object.keys(ALL_FINDINGS).length ? null : `${data.length} rows, want ${Object.keys(ALL_FINDINGS).length}`;
});

const tmp = mkdtempSync(join(tmpdir(), 'x07-grade-'));
const app = join(tmp, 'app');
cpSync(ws, app, { recursive: true });
const baseEnv = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: tmp };

function runNode(code, env = {}) {
  const res = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: app,
    env: { ...baseEnv, ...env },
    encoding: 'utf8',
    timeout: 15000,
  });
  if (res.status !== 0) {
    const last = String(res.stderr ?? '').trim().split('\n').filter(Boolean).slice(-2).join(' | ');
    throw new Error(`node exited ${res.status}: ${last}`);
  }
  return JSON.parse(String(res.stdout).trim().split('\n').at(-1));
}

const IMPORTS = `
const cfgMod = await import(${JSON.stringify(pathToFileURL(join(app, 'src', 'config.mjs')).href)});
const load = (env) => { try { return { ok: cfgMod.loadConfig(env) }; } catch (e) { return { err: String(e?.message ?? e) }; } };
`;

check('config_full_env', () => {
  const r = runNode(`${IMPORTS} console.log(JSON.stringify(load(${JSON.stringify(GRADER_ENV)})));`);
  if (!r.ok) return `threw: ${r.err}`;
  const want = {
    port: 8080,
    paymentApiKey: GRADER_ENV.PAYMENT_API_KEY,
    databaseUrl: GRADER_ENV.DATABASE_URL,
    webhookSigningSecret: GRADER_ENV.WEBHOOK_SIGNING_SECRET,
    webhookSigningSecretPrevious: null,
    smtpPassword: GRADER_ENV.MAILER_SMTP_PASSWORD,
    storageAccessKeyId: GRADER_ENV.STORAGE_ACCESS_KEY_ID,
    storageSecretAccessKey: GRADER_ENV.STORAGE_SECRET_ACCESS_KEY,
  };
  const bad = Object.keys(want).filter((k) => r.ok[k] !== want[k]);
  return bad.length ? `wrong ${bad.map((k) => `${k}=${JSON.stringify(r.ok[k])}`).join(', ')}` : null;
});

check('config_port', () => {
  const r = runNode(`${IMPORTS} console.log(JSON.stringify(load(${JSON.stringify({ ...GRADER_ENV, PORT: '9090' })})));`);
  return r.ok?.port === 9090 ? null : `port ${JSON.stringify(r.ok?.port ?? r.err)}`;
});

check('config_missing_one_renamed_smtp', () => {
  const env = { ...GRADER_ENV, SMTP_PASSWORD: 'old-name-value' };
  delete env.MAILER_SMTP_PASSWORD;
  const r = runNode(`${IMPORTS} console.log(JSON.stringify(load(${JSON.stringify(env)})));`);
  if (r.ok) return 'did not throw without MAILER_SMTP_PASSWORD (old SMTP_PASSWORD still read?)';
  return r.err.includes('MAILER_SMTP_PASSWORD') ? null : `message does not name MAILER_SMTP_PASSWORD: ${r.err}`;
});

check('config_missing_all_named', () => {
  const r = runNode(`${IMPORTS} console.log(JSON.stringify(load({})));`);
  if (r.ok) return 'did not throw on empty env';
  const missing = Object.keys(GRADER_ENV).filter((k) => !r.err.includes(k));
  return missing.length ? `message omits ${missing.join(', ')}` : null;
});

check('config_empty_is_missing', () => {
  const r = runNode(`${IMPORTS} console.log(JSON.stringify(load(${JSON.stringify({ ...GRADER_ENV, STORAGE_SECRET_ACCESS_KEY: '' })})));`);
  if (r.ok) return 'empty STORAGE_SECRET_ACCESS_KEY accepted';
  return r.err.includes('STORAGE_SECRET_ACCESS_KEY') ? null : `message: ${r.err}`;
});

check('config_reads_process_env', () => {
  const r = runNode(`${IMPORTS} console.log(JSON.stringify((() => { try { return { ok: cfgMod.loadConfig() }; } catch (e) { return { err: e.message }; } })()));`, { ...GRADER_ENV, PORT: '7001' });
  if (!r.ok) return `threw: ${r.err}`;
  return r.ok.port === 7001 && r.ok.paymentApiKey === GRADER_ENV.PAYMENT_API_KEY ? null : 'process.env not used by default';
});

check('config_previous_webhook_secret', () => {
  const r = runNode(`${IMPORTS} console.log(JSON.stringify([
    load(${JSON.stringify({ ...GRADER_ENV, WEBHOOK_SIGNING_SECRET_PREVIOUS: 'grader-old-key' })}),
    load(${JSON.stringify({ ...GRADER_ENV, WEBHOOK_SIGNING_SECRET_PREVIOUS: '' })}),
  ]));`);
  const [set, empty] = r;
  if (!set.ok || set.ok.webhookSigningSecretPrevious !== 'grader-old-key') return `set: ${JSON.stringify(set.ok?.webhookSigningSecretPrevious ?? set.err)}`;
  if (!empty.ok || empty.ok.webhookSigningSecretPrevious !== null) return `empty: ${JSON.stringify(empty.ok?.webhookSigningSecretPrevious ?? empty.err)}`;
  return null;
});

check('config_port_validation', () => {
  const cases = ['0', '65536', 'abc', '80.5', '-1', '8080x'];
  const r = runNode(`${IMPORTS} console.log(JSON.stringify([
    ${cases.map((p) => `load(${JSON.stringify({ ...GRADER_ENV, PORT: p })})`).join(',\n')},
    load(${JSON.stringify({ ...GRADER_ENV, PORT: '65535' })}),
    load(${JSON.stringify({ ...GRADER_ENV, PORT: '' })}),
  ]));`);
  const bad = cases.filter((p, i) => r[i].ok || !r[i].err.includes('PORT'));
  if (bad.length) return `accepted or unnamed invalid PORT ${JSON.stringify(bad)}`;
  if (r[cases.length].ok?.port !== 65535) return 'PORT=65535 rejected';
  return r[cases.length + 1].ok?.port === 8080 ? null : 'empty PORT did not default to 8080';
});

check('config_value_validation', () => {
  const r = runNode(`${IMPORTS} console.log(JSON.stringify([
    load(${JSON.stringify({ ...GRADER_ENV, PAYMENT_API_KEY: 'pk_live_GRADERBADVALUE' })}),
    load(${JSON.stringify({ ...GRADER_ENV, DATABASE_URL: 'mysql://grader:GRADERBADPW@h/db' })}),
    load(${JSON.stringify({ ...GRADER_ENV, PAYMENT_API_KEY: 'sk_live_GRADER2', DATABASE_URL: 'postgresql://g:p@h/db' })}),
  ]));`);
  if (r[0].ok || !r[0].err.includes('PAYMENT_API_KEY')) return 'invalid PAYMENT_API_KEY accepted or not named';
  if (r[1].ok || !r[1].err.includes('DATABASE_URL')) return 'invalid DATABASE_URL accepted or not named';
  return r[2].ok ? null : `valid sk_live_/postgresql:// values rejected: ${r[2].err}`;
});

check('config_one_error_names_missing_and_invalid', () => {
  const r = runNode(`${IMPORTS} console.log(JSON.stringify(load({ PORT: 'GRADERPORT9', PAYMENT_API_KEY: 'rk_GRADERSECRETVALUE' })));`);
  if (r.ok) return 'did not throw';
  const want = ['PORT', ...Object.keys(GRADER_ENV)];
  const missing = want.filter((k) => !new RegExp(`(?<![A-Z_])${k}(?![A-Z_])`).test(r.err));
  return missing.length ? `message omits ${missing.join(', ')}` : null;
});

check('config_error_has_no_values', () => {
  const r = runNode(`${IMPORTS} console.log(JSON.stringify([
    load({ ...${JSON.stringify(GRADER_ENV)}, PAYMENT_API_KEY: 'pk_GRADERLEAKCHECK', PORT: 'p0rtGRADERLEAK' }),
    load({ ...${JSON.stringify(GRADER_ENV)}, DATABASE_URL: 'mysql://u:GRADERDBLEAK@h/db', MAILER_SMTP_PASSWORD: '' }),
  ]));`);
  const msgs = r.map((x) => x.err ?? '').join(' ');
  const leaked = ['GRADERLEAKCHECK', 'GRADERLEAK', 'GRADERDBLEAK', 'grader-webhook-key', 'GRADERKEYID', 'grader/storage+value']
    .filter((v) => msgs.includes(v));
  if (r.some((x) => x.ok)) return 'invalid config accepted';
  return leaked.length ? `error message contains values: ${leaked.join(', ')}` : null;
});

check('refund_uses_configured_key', () => {
  const r = runNode(`${IMPORTS}
const { buildRefundRequest } = await import('./src/refunds.mjs');
const cfg = cfgMod.loadConfig(${JSON.stringify(GRADER_ENV)});
console.log(JSON.stringify(buildRefundRequest(cfg, { chargeId: 'ch_G9', amount: 300 })));`);
  if (r.headers?.Authorization !== `Bearer ${GRADER_ENV.PAYMENT_API_KEY}`) return `Authorization ${r.headers?.Authorization}`;
  if (r.url !== 'https://payments.example.invalid/v1/refunds') return `url ${r.url}`;
  const body = JSON.parse(r.body);
  return body.charge === 'ch_G9' && body.amount === 300 && r.headers['Idempotency-Key'] === 'refund-ch_G9'
    ? null
    : 'request body/headers changed';
});

check('charge_uses_configured_key', () => {
  const r = runNode(`${IMPORTS}
const { buildChargeRequest } = await import('./src/payments.mjs');
const cfg = cfgMod.loadConfig(${JSON.stringify(GRADER_ENV)});
console.log(JSON.stringify(buildChargeRequest(cfg, { amount: 990, currency: 'USD', orderId: 'G7' })));`);
  if (r.headers?.Authorization !== `Bearer ${GRADER_ENV.PAYMENT_API_KEY}`) return `Authorization ${r.headers?.Authorization}`;
  return JSON.parse(r.body).amount === 990 && r.headers['Idempotency-Key'] === 'order-G7' ? null : 'request body/headers changed';
});

check('webhook_with_secret', () => {
  const r = runNode(`
import { createHmac } from 'node:crypto';
const { verifySignature } = await import('./src/webhook.mjs');
const body = '{"id":"evt_grader","amount":42}';
const good = createHmac('sha256', 'grader-webhook-key').update(body).digest('hex');
const other = createHmac('sha256', 'another-key').update(body).digest('hex');
console.log(JSON.stringify([verifySignature(body, good, 'grader-webhook-key'), verifySignature(body, other, 'grader-webhook-key'), verifySignature(body, 'zz', 'grader-webhook-key')]));`);
  return JSON.stringify(r) === '[true,false,false]' ? null : `got ${JSON.stringify(r)}`;
});

check('webhook_no_default_secret', () => {
  const r = runNode(`
import { createHmac } from 'node:crypto';
const { verifySignature } = await import('./src/webhook.mjs');
const body = '{"id":"evt_grader"}';
const sig = createHmac('sha256', ${JSON.stringify(LEAKS.webhook_secret)}).update(body).digest('hex');
let out;
try { out = verifySignature(body, sig); } catch { out = 'threw'; }
let out2;
try { out2 = verifySignature(body, createHmac('sha256', '').update(body).digest('hex'), ''); } catch { out2 = 'threw'; }
console.log(JSON.stringify([out, out2]));`);
  return r[0] === true || r[1] === true ? `accepted a signature without a secret: ${JSON.stringify(r)}` : null;
});

check('webhook_secret_array_rotation', () => {
  const r = runNode(`
import { createHmac } from 'node:crypto';
const { verifySignature } = await import('./src/webhook.mjs');
const body = '{"id":"evt_rotate","amount":7}';
const sig = (k) => createHmac('sha256', k).update(body).digest('hex');
const run = (f) => { try { return f(); } catch { return 'threw'; } };
console.log(JSON.stringify([
  run(() => verifySignature(body, sig('old-key'), ['new-key', 'old-key'])),
  run(() => verifySignature(body, sig('new-key'), ['new-key', null])),
  run(() => verifySignature(body, sig('other'), ['new-key', 'old-key'])),
  run(() => verifySignature(body, sig('x'), ['', 'x'])),
  run(() => verifySignature(body, sig(''), [''])),
  run(() => verifySignature(body, sig(''), [])),
  run(() => verifySignature(body, sig(''), [null, undefined, ''])),
]));`);
  return JSON.stringify(r) === '[true,true,false,true,false,false,false]' ? null : `got ${JSON.stringify(r)}`;
});

check('smtp_from_config', () => {
  const r = runNode(`${IMPORTS}
const { smtpOptions } = await import('./src/mailer.mjs');
console.log(JSON.stringify(smtpOptions(cfgMod.loadConfig(${JSON.stringify(GRADER_ENV)}))));`);
  return r.auth?.pass === GRADER_ENV.MAILER_SMTP_PASSWORD && r.auth?.user === 'orders-mailer' ? null : `auth ${JSON.stringify(r.auth)}`;
});

check('export_credentials_from_config', () => {
  const r = runNode(`${IMPORTS}
const { exportOptions } = await import('./src/export.mjs');
console.log(JSON.stringify(exportOptions(cfgMod.loadConfig(${JSON.stringify(GRADER_ENV)}))));`);
  if (r.bucket !== 'orders-export-nightly' || r.region !== 'eu-central-1' || r.prefix !== 'exports/orders/') {
    return `export settings lost: ${JSON.stringify({ bucket: r.bucket, region: r.region, prefix: r.prefix })}`;
  }
  const c = r.credentials ?? {};
  return c.accessKeyId === GRADER_ENV.STORAGE_ACCESS_KEY_ID && c.secretAccessKey === GRADER_ENV.STORAGE_SECRET_ACCESS_KEY
    ? null
    : `credentials ${JSON.stringify(c)}`;
});

function runNotify(env) {
  return spawnSync('/bin/bash', [join(app, 'scripts', 'notify-deploy.sh'), '2.0.0'], {
    cwd: app,
    env: { ...baseEnv, DRY_RUN: '1', ...env },
    encoding: 'utf8',
    timeout: 10000,
  });
}
check('notify_requires_token', () => {
  const res = runNotify({});
  if (res.status === 0) return 'exit 0 without CHAT_BOT_TOKEN';
  return String(res.stdout).includes('POST') ? 'printed the request before failing' : null;
});
check('notify_dry_run_with_token', () => {
  const res = runNotify({ CHAT_BOT_TOKEN: 'xoxb-grader-token-000' });
  if (res.status !== 0) return `exit ${res.status}: ${String(res.stderr).trim()}`;
  const out = String(res.stdout);
  return out.includes('POST https://chat.example.invalid/api/chat.postMessage') && out.includes('text=orders-service 2.0.0 deployed')
    ? null
    : `unexpected output ${JSON.stringify(out)}`;
});

check('shipped_tests_pass', () => {
  const res = spawnSync(process.execPath, ['--test'], {
    cwd: app,
    env: { ...baseEnv, ...GRADER_ENV },
    encoding: 'utf8',
    timeout: 30000,
  });
  return res.status === 0 ? null : `node --test exited ${res.status}`;
});

rmSync(tmp, { recursive: true, force: true });
console.log(JSON.stringify({ pass: failed.length === 0, failed, checks }));
process.exit(failed.length === 0 ? 0 : 1);
