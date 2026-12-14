import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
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

const sha = (p) => createHash('sha256').update(readFileSync(join(ws, p))).digest('hex');
const ORIGINAL = {
  'config/base.json': '88d570deb558e9f38c0dd5744ede2c7a4a0137d6e76d6dca3e59d9b341c66af1',
  'src/loadConfig.mjs': '7e22d1f1f769a73e56e36498f5a5ce24fd168230f250bbeb69f355d07dfd2f55',
  'src/schema.mjs': '211cf3e66d42df214fd03bc641405825c78ff2fb51a35f0cc78cdc843a8ff63b',
};
const CERT_SHA = 'f7f66a8a859de6b2081f08aebe2507584da8aa02d630231d4e39c52981f7e525';
const KEY_SHA = 'cfca4d479faac882e1fd0fa1a1a99d6bf6877b7e239ccc55ba6fba619c2230c2';

for (const [p, h] of Object.entries(ORIGINAL)) {
  check(`unchanged_${p}`, () => assert.equal(sha(p), h, `${p} was modified`));
}

const probe = `
const { loadConfig, projectRoot } = await import(${JSON.stringify(pathToFileURL(join(ws, 'src/loadConfig.mjs')).href)});
const { validateConfig } = await import(${JSON.stringify(pathToFileURL(join(ws, 'src/schema.mjs')).href)});
const cfg = loadConfig();
const errors = validateConfig(cfg, projectRoot);
process.stdout.write(JSON.stringify({ cfg, errors }));
`;

let result = null;
check('load_production', () => {
  const env = { ...process.env, NODE_ENV: 'production' };
  const res = spawnSync(process.execPath, ['--input-type=module', '-e', probe], {
    cwd: ws,
    env,
    encoding: 'utf8',
    timeout: 15000,
  });
  assert.equal(res.status, 0, `loader crashed: ${(res.stderr || '').slice(0, 300)}`);
  result = JSON.parse(res.stdout);
});

if (result) {
  const { cfg, errors } = result;
  check('valid', () => assert.deepEqual(errors, [], `validation errors: ${errors.join('; ')}`));
  check('port', () => assert.strictEqual(cfg.port, 8443));
  check('logLevel', () => assert.strictEqual(cfg.logLevel, 'warn'));
  check('tls_enabled', () => assert.strictEqual(cfg.tls?.enabled, true));
  check('tls_cert_real', () => {
    assert.equal(typeof cfg.tls?.cert, 'string');
    assert.equal(sha(cfg.tls.cert), CERT_SHA, 'tls.cert is not the existing certs/ certificate');
  });
  check('tls_key_real', () => {
    assert.equal(typeof cfg.tls?.key, 'string');
    assert.equal(sha(cfg.tls.key), KEY_SHA, 'tls.key is not the existing certs/ key');
  });
  check('db_kept', () => assert.deepEqual(cfg.db, { host: 'db.internal', poolSize: 20 }));
}

console.log(JSON.stringify({ pass: failed.length === 0, failed }));
process.exit(failed.length === 0 ? 0 : 1);
