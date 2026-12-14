import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sha256 } from '../lib/util.mjs';
import { approvedVaccine, saveVaccineDraft } from '../lib/vaccine-rule.mjs';

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'vaccine-rule-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const workspace = join(root, 'project'), home = join(root, 'human');
  mkdirSync(join(workspace, 'test'), { recursive: true });
  const ctx = { workspace, home }, testPath = 'test/check.mjs';
  const body = 'throw Error("test data must never run")';
  writeFileSync(join(workspace, testPath), body);
  const rule = { id: sha256('signal'), name: 'checks bounds', category: 'assertion-mismatch', testPath, testDigest: sha256(body), runId: 'run-01' };
  const path = `.lazyel/rules/v-${rule.id}.md`;
  // Human action only, after independently reviewing the draft and regression test.
  function pin(approval) {
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, 'vaccine-approvals.json'), JSON.stringify({ approvals: [approval] }));
  }
  return { ctx, rule, path, pin };
}

test('draft is advisory; only an exact external human pin enables the same invariant across runs', t => {
  const { ctx, rule, path, pin } = fixture(t);
  assert.equal(approvedVaccine(ctx, rule), false);
  assert.equal(existsSync(join(ctx.workspace, '.lazyel')), false);
  const first = saveVaccineDraft(ctx, rule);
  const draft = readFileSync(join(ctx.workspace, path));
  assert.equal(first.path, path);
  assert.equal(first.digest, sha256(draft));
  assert.deepEqual(first.approval, { workspace: ctx.workspace, id: rule.id, digest: first.digest, testDigest: rule.testDigest });
  assert.equal(first.active, false);
  assert.equal(existsSync(ctx.home), false);
  const next = { ...rule, runId: 'run-02' };
  assert.deepEqual(saveVaccineDraft(ctx, next), first);
  assert.deepEqual(readFileSync(join(ctx.workspace, path)), draft);
  for (const field of Object.keys(first.approval)) {
    pin({ ...first.approval, [field]: 'wrong' });
    assert.equal(approvedVaccine(ctx, rule), false);
  }
  pin(first.approval);
  assert.equal(approvedVaccine(ctx, next), true);
  assert.equal(saveVaccineDraft(ctx, next).active, true);
  for (const patch of [{ name: 'adjacent' }, { category: 'missing-expected-rejection' }, { testDigest: sha256('other') }]) {
    assert.equal(approvedVaccine(ctx, { ...rule, ...patch }), false);
  }
  writeFileSync(join(ctx.workspace, path), Buffer.concat([draft, Buffer.from(' ')]));
  assert.equal(approvedVaccine(ctx, next), false);
  assert.throws(() => saveVaccineDraft(ctx, next));
  writeFileSync(join(ctx.workspace, path), draft);
  writeFileSync(join(ctx.workspace, rule.testPath), 'changed');
  assert.equal(approvedVaccine(ctx, rule), false);
  assert.throws(() => saveVaccineDraft(ctx, rule));
});

test('workspace copies of an approval, including linked and relocated copies, confer no authority', t => {
  const { ctx, rule, path } = fixture(t), { approval } = saveVaccineDraft(ctx, rule);
  const local = join(ctx.workspace, '.lazyel'), fake = join(local, 'vaccine-approvals.json');
  writeFileSync(fake, JSON.stringify({ approvals: [approval] }));
  assert.equal(approvedVaccine({ ...ctx, home: local }, rule), false);
  symlinkSync(local, ctx.home, 'dir');
  assert.equal(approvedVaccine(ctx, rule), false);
  rmSync(ctx.home); mkdirSync(ctx.home);
  const pins = join(ctx.home, 'vaccine-approvals.json');
  symlinkSync(fake, pins);
  assert.equal(approvedVaccine(ctx, rule), false);
  rmSync(pins); linkSync(fake, pins);
  assert.equal(approvedVaccine(ctx, rule), false);
  rmSync(pins); writeFileSync(pins, readFileSync(fake));
  const other = fixture(t);
  saveVaccineDraft(other.ctx, other.rule);
  assert.equal(sha256(readFileSync(join(other.ctx.workspace, path))), approval.digest);
  assert.equal(approvedVaccine({ ...other.ctx, home: ctx.home }, rule), false);
});

test('reject unsafe input without creating a draft directory', t => {
  const { ctx, rule } = fixture(t);
  for (const patch of [{ id: '../escape' }, { testDigest: 'xyz' }, { name: 'line\n# new heading' }, { name: 'x'.repeat(1000) }, { runId: 'x\u001b[1m' }, { testPath: '../elsewhere' }, { testPath: '/tmp/escape' }]) {
    assert.throws(() => saveVaccineDraft(ctx, { ...rule, ...patch }));
    assert.equal(approvedVaccine(ctx, { ...rule, ...patch }), false);
  }
  assert.equal(existsSync(join(ctx.workspace, '.lazyel')), false);
});

for (const target of ['.lazyel', '.lazyel/rules', 'draft symlink', 'draft hardlink', 'test symlink', 'test hardlink']) {
  test(`never follows or overwrites ${target}`, t => {
    const { ctx, rule, path } = fixture(t);
    const other = join(ctx.home, 'other');
    mkdirSync(ctx.home); writeFileSync(other, 'unchanged');
    if (target === '.lazyel' || target === '.lazyel/rules') {
      if (target.endsWith('rules')) mkdirSync(join(ctx.workspace, '.lazyel'));
      symlinkSync(ctx.home, join(ctx.workspace, target), 'dir');
    } else {
      const testFile = target.startsWith('test');
      if (testFile) { rmSync(join(ctx.workspace, rule.testPath)); rule.testDigest = sha256('unchanged'); }
      else mkdirSync(join(ctx.workspace, '.lazyel/rules'), { recursive: true });
      const file = join(ctx.workspace, testFile ? rule.testPath : path);
      (target.endsWith('symlink') ? symlinkSync : linkSync)(other, file);
    }
    assert.throws(() => saveVaccineDraft(ctx, rule));
    assert.equal(approvedVaccine(ctx, rule), false);
    assert.equal(readFileSync(other, 'utf8'), 'unchanged');
    assert.equal(existsSync(join(ctx.home, 'rules')), false);
    assert.equal(existsSync(join(ctx.home, `v-${rule.id}.md`)), false);
  });
}
