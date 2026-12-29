import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { existsSync, writeFileSync } from 'node:fs';
import { context, mark, NEON, sandbox } from '../fixtures/kit.mjs';
import { sha256 } from '../lib/util.mjs';
import { main } from '../lib/cli.mjs';
import { criterionEvidence } from '../lib/criterion-evidence.mjs';

function setup(t, bytes = '봄 납품') {
  const box = sandbox(t), { workspace, home, dir } = box;
  const ctx = context(box, { model:NEON, realTree:true });
  const put = (file, data) => {
    writeFileSync(join(workspace, file), data);
    return { file, sha256:sha256(data) };
  };
  const criterion = { id:'consumer', artifact:'output.bin', kind:'consumer', check:'reopen', input:'봄' };
  const epoch = { tree:'release', environment:'fixture' };
  const artifactSha256 = put(criterion.artifact, bytes).sha256;
  const record = (outcome, prefix = '') => put(outcome + '.json', prefix + JSON.stringify({ ...criterion, ...epoch, artifactSha256, outcome }));
  const manifest = (observations, criteria = [criterion]) => put('handoff.json', JSON.stringify({ ...epoch, criteria, observations }));
  const audit = (path = 'handoff.json') => criterionEvidence(ctx, path);
  const cli = async args => {
    let out = '';
    const code = await main(args, { cwd:workspace, env:{ ...process.env, LAZYEL_HOME:home, LAZYEL_ADDONS_DIR:join(dir,'none'), LAZYEL_CHECK:'' },
      stdout:{ write(chunk) { out += chunk; } } });
    return { code, out };
  };
  const finish = async () => {
    put('check.mjs', 'import {readFileSync} from "node:fs";process.exitCode=readFileSync("output.bin").length?0:1;');
    mark(box, 'open');
    const opened = await cli(['open','납품 파일 검사','--goal','납품 확인','--scope',criterion.artifact,'--done','node check.mjs']);
    assert.equal(opened.code, 0, opened.out);
    return cli(['finish','--criteria','handoff.json','--did','납품 파일 검사','--json']);
  };
  return { put, record, manifest, criterion, audit, finish, open:() => existsSync(join(workspace, '.lazyel/open.json')) };
}

test('an unresolved observation retains the matching evidence but cannot close a run', async t => {
  const f = setup(t);
  f.manifest([f.record('pass'), { file:'unavailable.json', sha256:sha256('absent') }]);
  const { code, out } = await f.finish();
  assert.equal(code, 4, out);
  const table = JSON.parse(out);
  assert.equal(table.observations, 1);
  assert.equal(table.criteria[0].status, 'unconfirmed');
  assert.match(table.criteria[0].observation, /^[a-f0-9]{64}$/);
  assert.equal(table.incomplete[0].file, 'unavailable.json');
  assert.ok(f.open());
});

test('a BOM is part of the fingerprint but not the JSON syntax', t => {
  const f = setup(t);
  const pass = f.record('pass', '\uFEFF');
  f.manifest([pass]);
  assert.equal(f.audit().criteria[0].status, 'observed');
  f.manifest([pass, f.record('fail', '\uFEFF')]);
  assert.deepEqual(f.audit().unconfirmed, ['consumer']);
  f.record('pass');
  assert.equal(f.audit().incomplete[0].file, pass.file);
});

test('a consumer observation binds to artifact bytes without trying to decode them', t => {
  const f = setup(t, Buffer.from([0, 1, 255]));
  f.manifest([f.record('pass')]);
  assert.equal(f.audit().criteria[0].status, 'observed');
  f.put(f.criterion.artifact, Buffer.from([0, 1, 254]));
  assert.deepEqual(f.audit().unconfirmed, ['consumer']);
});

test('the aggregate byte limit leaves earlier failures visible', t => {
  const f = setup(t);
  const extra = Array.from({ length:21 }, (_, i) => {
    const artifact = 'part' + i + '.txt';
    f.put(artifact, Buffer.alloc(200 * 1024, 65));
    return { ...f.criterion, artifact, id:'part' + i };
  });
  f.manifest([f.record('fail')], [f.criterion, ...extra]);
  const audit = f.audit();
  assert.deepEqual(audit.failed, ['consumer']);
  assert.ok(audit.readBytes <= 4 * 1024 * 1024);
  assert.match(audit.incomplete[0].reason, /한도/);
  assert.ok(audit.unconfirmed.includes('part20'));
});

test('a successful JSON handoff is one document containing both audit and report', async t => {
  const f = setup(t);
  f.manifest([f.record('pass')]);
  const { code, out } = await f.finish();
  assert.equal(code, 0, out);
  const data = JSON.parse(out);
  assert.equal(data.criteria[0].status, 'observed');
  assert.ok(data.report);
  assert.equal(f.open(), false);
});

test('a leading current-directory component does not invalidate a handoff manifest', t => {
  const f = setup(t);
  f.manifest([f.record('pass')]);
  assert.deepEqual(f.audit('./handoff.json'), f.audit());
  assert.throws(() => f.audit('../handoff.json'));
});
