import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync, verify } from 'node:crypto';
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { windowsPrivate } from '../lib/windows-private.mjs';

const exec = promisify(execFile);
const script = fileURLToPath(new URL('../bin/review.mjs', import.meta.url));
const runId = '20261212-120000-abcd';
const model = 'synthetic-reviewer';
const answer = { verdict: 'inconclusive', summary: 'One synthetic observation.' };
const packet = { mode: 'verify', observations: ['synthetic'] };
const request = { version: 1, id: 'ab'.repeat(16), runId, mode: 'verify', model,
  packetDigest: createHash('sha256').update(JSON.stringify(packet)).digest('hex'), packet };
const put = (file, object) => writeFileSync(file, JSON.stringify(object));

async function fixture(t) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'lazyel-exchange-')));
  const ws = join(root, 'workspace'), home = join(root, 'operator');
  const dir = join(ws, '.lazyel', 'runs', runId, 'local-review');
  const input = join(dir, 'request.json'), output = join(dir, 'response.json');
  const active = join(ws, '.lazyel', 'open.json');
  const key = join(home, 'local-review-private.pem'), config = join(home, 'config.json');
  mkdirSync(dir, { recursive: true }); mkdirSync(home, { mode: 0o700 });
  put(input, request); put(active, { id: runId });
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  writeFileSync(key, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  const f = { root, ws, home, dir, active, input, output, key, config, publicKey, hits: 0,
    invoke: (id = runId, operatorHome = home, workspace = ws) => exec(process.execPath, [script, workspace, id], {
      env: { LAZYEL_HOME: operatorHome, SystemRoot: process.env.SystemRoot },
      // The CLI bounds each Windows ACL check (20 s) and the HTTP request (60 s).
      // Cancel with the test instead of racing those operations with a 10 s timer.
      signal: t.signal,
    }) };
  const server = createServer(async (req, res) => {
    f.hits++;
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    f.seen = JSON.parse(Buffer.concat(chunks));
    try { await f.onRequest?.(); }
    catch (err) { f.serverError = err; res.writeHead(500); res.end(); return; }
    res.end(JSON.stringify({ model, choices: [{ message: { role: 'assistant', content: JSON.stringify(answer) } }] }));
  });
  await new Promise((yes, no) => server.once('error', no).listen(0, '127.0.0.1', yes));
  t.after(async () => {
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    rmSync(root, { recursive: true, force: true });
    if (f.serverError) throw f.serverError;
  });
  put(config, { lz: { localReview: { model, endpoint: `http://127.0.0.1:${server.address().port}/v1` } } });
  return f;
}

test('signs the exact bound body with the synthetic operator key; no replay even after collection', async t => {
  const f = await fixture(t);
  await f.invoke();
  assert.deepEqual(JSON.parse(f.seen.messages[1].content), packet);
  const { packet: _, ...binding } = request;
  const body = { ...binding, ...answer };
  const envelope = JSON.parse(readFileSync(f.output));
  assert.deepEqual(Object.keys(envelope).sort(), ['body', 'signature']);
  assert.deepEqual(envelope.body, body);
  assert.ok(verify(null, Buffer.from(JSON.stringify(body)), f.publicKey, Buffer.from(envelope.signature, 'base64')));
  if (process.platform === 'win32') assert.ok(windowsPrivate(f.output));
  else assert.equal(lstatSync(f.output).mode & 0o777, 0o600);
  assert.equal(lstatSync(f.output).nlink, 1);
  await assert.rejects(f.invoke(), { code: 1, stderr: /Response already exists/ });
  rmSync(f.output);
  await assert.rejects(f.invoke(), { code: 1, stderr: /Request nonce already claimed/ });
  assert.equal(f.hits, 1);
});

test('invalid requests, traversal, disabled config and stale open pointers never reach inference', async t => {
  const f = await fixture(t);
  for (const change of [{ version: 2 }, { id: 'A'.repeat(32) }, { id: '../bad' }, { runId: 'other' }, { mode: 'approve' },
    { model: 'different' }, { packet: null }, { packetDigest: '0'.repeat(64) }, { endpoint: 'http://127.0.0.1:1/v1' }]) {
    put(f.input, { ...request, ...change }); await assert.rejects(f.invoke());
  }
  writeFileSync(f.input, ' '.repeat(256 * 1024) + JSON.stringify(request)); await assert.rejects(f.invoke());
  put(f.input, request); await assert.rejects(f.invoke(`../${runId}`));
  put(f.active, { id: 'stale' }); await assert.rejects(f.invoke()); put(f.active, { id: runId });
  put(f.config, {}); await assert.rejects(f.invoke());
  assert.equal(f.hits, 0); assert.equal(existsSync(f.output), false);
});

test('rejects linked or insecure records and keys, symlink ancestors, and workspace-owned configuration', async t => {
  const f = await fixture(t);
  for (const file of [f.input, f.key, f.config, f.active]) {
    const saved = join(f.root, 'saved'); renameSync(file, saved); symlinkSync(saved, file);
    await assert.rejects(f.invoke()); rmSync(file); renameSync(saved, file);
    linkSync(file, saved); await assert.rejects(f.invoke()); rmSync(saved);
  }
  // chmod on Windows only controls the read-only attribute. Exercise the
  // equivalent of 0644 by granting Everyone read access to the synthetic key.
  if (process.platform === 'win32') {
    execFileSync('icacls.exe', [f.key, '/grant', '*S-1-1-0:R']);
    assert.equal(windowsPrivate(f.key), false);
    await assert.rejects(f.invoke());
    execFileSync('icacls.exe', [f.key, '/remove:g', '*S-1-1-0']);
  } else {
    chmodSync(f.key, 0o644); await assert.rejects(f.invoke());
  }
  chmodSync(f.key, 0o400); await assert.rejects(f.invoke());
  chmodSync(f.key, 0o600);
  const moved = join(f.root, 'moved'); renameSync(f.dir, moved); symlinkSync(moved, f.dir, 'dir');
  await assert.rejects(f.invoke()); rmSync(f.dir); renameSync(moved, f.dir);
  const link = join(f.root, 'alias'); symlinkSync(f.ws, link, 'dir'); await assert.rejects(f.invoke(runId, f.home, link));
  const inside = join(f.ws, 'operator'); renameSync(f.home, inside); await assert.rejects(f.invoke(runId, inside));
  assert.equal(f.hits, 0); assert.equal(existsSync(f.output), false);
});

test('existing response requires explicit recovery and is never overwritten', async t => {
  const f = await fixture(t); writeFileSync(f.output, 'unrelated');
  await assert.rejects(f.invoke(), err => /(?:move|archive)/i.test(err.stderr));
  assert.equal(readFileSync(f.output, 'utf8'), 'unrelated'); assert.equal(f.hits, 0);
});

test('concurrent invocations dispatch only once', async t => {
  const f = await fixture(t);
  f.onRequest = async () => { if (f.hits === 1) await assert.rejects(f.invoke()); };
  await f.invoke(); assert.equal(f.hits, 1); assert.ok(existsSync(f.output));
});

for (const mutation of ['replace identical request', 'change active run', 'insert response', 'replace mailbox']) {
  test(`never publishes over a changed binding: ${mutation}`, async t => {
    const f = await fixture(t);
    f.onRequest = () => {
      if (mutation === 'replace identical request') { put(join(f.dir, 'copy'), request); renameSync(join(f.dir, 'copy'), f.input); }
      if (mutation === 'change active run') put(f.active, { id: 'new-run' });
      if (mutation === 'insert response') writeFileSync(f.output, 'unrelated');
      if (mutation === 'replace mailbox') { renameSync(f.dir, f.dir + '-old'); mkdirSync(f.dir); put(f.input, request); }
    };
    await assert.rejects(f.invoke()); assert.equal(f.hits, 1);
    if (mutation === 'insert response') assert.equal(readFileSync(f.output, 'utf8'), 'unrelated');
    else assert.equal(existsSync(f.output), false);
    assert.equal(existsSync(join(f.dir + '-old', 'response.json')), false);
  });
}
