import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { writeFileSync, appendFileSync, symlinkSync } from 'node:fs';
import { context, NEON, sandbox, ROOT } from '../fixtures/kit.mjs';
import { checkRun, openRun, writeBrief, reportRun } from '../lib/run.mjs';

test('operator attestation signs a closed receipt only and never treats an unsigned one as verified', t => {
  const box = sandbox(t);
  const ctx = context(box, { model: NEON });
  const opened = openRun(ctx, { task: '실패하는 테스트를 고쳐 줘' });
  const id = opened.run.id;
  const attest = (...args) => {
    const result = spawnSync(process.execPath, [join(ROOT, 'scripts/receipt-attest.mjs'), ...args], { encoding: 'utf8' });
    return { code: result.status, data: JSON.parse(result.stdout) };
  };
  assert.equal(attest('sign', box.workspace, id).code, 1);
  writeBrief(ctx, { goal: 'synthetic check', scope: 'src/', done: [{ cmd: 'node --test', expect: 0 }] });
  checkRun(ctx);
  reportRun(ctx);
  const pem = format => generateKeyPairSync('ed25519', {
    privateKeyEncoding: { type: 'pkcs8', format }, publicKeyEncoding: { type: 'spki', format },
  });
  const { publicKey, privateKey } = pem('pem');
  const pk = join(box.dir, 'operator.pem');
  const pub = join(box.dir, 'trusted.pem');
  const envelope = join(box.dir, 'envelope.json');
  writeFileSync(pk, privateKey, { mode: 0o600 });
  writeFileSync(pub, publicKey);
  const unsigned = attest('sign', box.workspace, id);
  assert.equal(unsigned.data.status, '미서명');
  writeFileSync(envelope, JSON.stringify(unsigned.data));
  assert.equal(attest('verify', box.workspace, id, pub, envelope).code, 1);
  const misplaced = join(box.workspace, 'fixture-key.pem');
  writeFileSync(misplaced, privateKey, { mode: 0o600 });
  assert.deepEqual(attest('sign', box.workspace, id, misplaced), { code: 1, data: { status: 'not-verified', reason: '키는 작업 폴더 밖에 있어야 한다' } });

  const attested = attest('sign', box.workspace, id, pk);
  if (process.platform === 'win32') {
    assert.equal(attested.code, 1);
    assert.match(attested.data.reason, /POSIX/);
    return;
  }
  assert.equal(attested.data.status, 'signed');
  writeFileSync(envelope, JSON.stringify(attested.data));
  assert.deepEqual(attest('verify', box.workspace, id, pub, envelope), { code: 0, data: { status: 'signature-verified', runId: id } });
  // macOS names its temp folder through root's own link (/var → /private/var); a link anyone else made is refused.
  const usual = path => path.replace(/^\/private(?=\/(?:var|tmp)\/)/, '');
  assert.equal(attest('verify', box.workspace, id, usual(pub), usual(envelope)).data.status, 'signature-verified');
  const linked = join(box.dir, 'linked.pem');
  symlinkSync(pub, linked);
  assert.match(attest('verify', box.workspace, id, linked, envelope).data.reason, /링크를 거치는 경로/);
  writeFileSync(pub, pem('pem').publicKey);
  assert.equal(attest('verify', box.workspace, id, pub, envelope).code, 1);
  writeFileSync(pub, publicKey);
  appendFileSync(join(opened.dir, 'report.md'), '\nSynthetic addendum.\n');
  assert.equal(attest('verify', box.workspace, id, pub, envelope).code, 1);
  assert.match(attest('sign', box.workspace, id, pk).data.reason, /닫은 뒤에 바뀌었다/);
});
