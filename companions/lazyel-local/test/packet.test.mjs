import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { context, fakeExec, NEON, sandbox } from '../../../fixtures/kit.mjs';
import { answerRun, checkRun, openRun, recordStep, writeBrief } from '../../../lib/run.mjs';
import { localReviewPacket } from '../../../lib/local-review-packet.mjs';

function setup(t, options = {}) {
  const box = sandbox(t), ctx = context(box, { model: NEON, realTree: true, ...options });
  const write = (path, body) => writeFileSync(join(box.workspace, path), body);
  const packet = (mode = 'verify', flags = { artifact: 'note.md' }) => localReviewPacket(ctx, mode, flags);
  const start = (task = 'fix a failing test') => {
    const found = openRun(ctx, { task });
    if (found.run.state === 'awaiting_answer') answerRun(ctx, 'proceed');
    writeBrief(ctx, { goal: 'test the change', scope: 'note.md', done: [{ cmd: 'node --test', expect: 0 }] });
    return found;
  };
  return { box, ctx, packet, start, write };
}

test('only current sealed successful checks qualify; building the packet does not change the ledger', t => {
  const { write, start, ctx, packet } = setup(t);
  write('note.md', 'The trial had two groups.');
  assert.equal(packet().eligible, false);
  const found = start(); assert.equal(packet().eligible, false);
  checkRun(ctx);
  const ledger = join(found.dir, 'steps.jsonl'), before = readFileSync(ledger);
  const result = packet(); assert.equal(result.eligible, true); assert.equal(result.runId, found.run.id);
  assert.deepEqual(packet(), result); assert.deepEqual(readFileSync(ledger), before);
  write('note.md', 'The trial had three groups.'); assert.equal(packet().eligible, false);
  checkRun(ctx); assert.equal(packet().eligible, true);
  appendFileSync(ledger, 'not a receipt\n'); assert.equal(packet().eligible, false);
});

test('failed checks, changed logs, open holds and a foreign open run do not qualify', t => {
  const { box, ctx, write, start, packet } = setup(t, { exec: fakeExec([{ exit: 1 }, { exit: 0 }]) });
  write('note.md', 'Notes.'); const found = start(); checkRun(ctx); assert.equal(packet().eligible, false);
  const {results} = checkRun(ctx); assert.equal(packet().eligible, true);
  const other = sandbox(t); const foreign = { ...ctx, workspace: other.workspace };
  assert.equal(localReviewPacket(foreign, 'verify', { artifact: 'note.md' }).eligible, false);
  const log = join(found.dir, results[0].log), original = readFileSync(log);
  writeFileSync(log, 'replacement'); assert.equal(packet().eligible, false); writeFileSync(log, original);
  recordStep(ctx, { name: 'uncertain effect', uncertain: true }); assert.equal(packet().eligible, false);
  assert.equal(JSON.stringify(packet()).includes(box.home), false);
});

test('a passed command does not settle a pending policy decision or make a screenshot a CSV source', t => {
  const { write, start, ctx, packet } = setup(t);
  write('note.md', 'Rate: 12% (pending human approval).'); start(); checkRun(ctx);
  assert.equal(packet().eligible, false);
  write('note.md', 'The CSV screenshot shows matching totals.'); checkRun(ctx);
  assert.equal(packet().eligible, false);
});

test('without a named artifact only qualified sealed observations can support review', t => {
  const {start, ctx, packet} = setup(t, {exec:fakeExec([{output:''}, {output:'# tests 3\n# pass 3\n# fail 0\n'}])});
  start(); checkRun(ctx); assert.equal(packet('verify', {}).eligible, false);
  checkRun(ctx); const result = packet('verify', {}); assert.equal(result.eligible, true);
  assert.deepEqual(result.packet.checks.observations[0].counts, {tests:3,pass:3,fail:0});
});

test('standalone text is advisory; exact byte coverage distinguishes absent and clipped tails', t => {
  const { write, packet } = setup(t);
  for (const mode of ['summary', 'slop']) {
    const text = 'Two participants declined.\n'; write('note.md', text);
    const result = packet(mode); assert.equal(result.eligible, true); assert.equal(result.runId, null);
    assert.equal(result.packet.verifierEvidence, false);
    assert.ok(JSON.stringify(result).includes(text.trim()));
    write('note.md', '측정'.repeat(36000) + 'unseen conclusion');
    const clipped = packet(mode); assert.equal(clipped.eligible, false);
    const { readBytes, omittedBytes, totalBytes } = clipped.packet.artifact;
    assert.ok(omittedBytes > 0); assert.equal(readBytes + omittedBytes, totalBytes);
    assert.ok(Buffer.byteLength(JSON.stringify(clipped)) < 12000);
    const missing = packet(mode, {artifact:'absent.md'});
    assert.equal(missing.eligible, false); assert.equal(missing.packet.artifact.omittedBytes, null);
  }
});

test('protected runs never export raw artifact, task, paths, commands or output; standalone secrets stay out', t => {
  const { box, ctx, write, start, packet } = setup(t);
  write('note.md', 'password: "secret-canary here"\nBearer token-canary\n');
  for (const mode of ['verify', 'summary', 'slop']) assert.doesNotMatch(JSON.stringify(packet(mode)), /secret-canary|token-canary/);
  write('note.md', 'private-personal-canary'); start('고객 명단에서 주민등록번호를 마스킹해 줘'); checkRun(ctx);
  for (const mode of ['verify', 'summary', 'slop']) assert.doesNotMatch(JSON.stringify(packet(mode)), /private-personal-canary|고객 명단|node --test|note\.md/);
  const sub = join(box.workspace, 'home'); mkdirSync(sub); write('home/config.json', 'private-config-canary');
  assert.doesNotMatch(JSON.stringify(localReviewPacket({ ...ctx, home: sub }, 'summary', {artifact:'home/config.json'})), /private-config-canary/);
});

test('parity needs two distinct complete CSVs, not a screenshot or matching aggregate totals', t => {
  const { start, ctx, write, packet } = setup(t), flags = { source:'src.csv', artifact:'out.csv', id:'code', amount:'value' };
  const csv = 'code,value\nprivate-id,1\nb,2\n'; write('src.csv', csv); write('out.csv', csv); start(); checkRun(ctx);
  const result = packet('verify', flags); assert.equal(result.eligible, true); assert.equal(result.packet.csv.rows, 2);
  assert.doesNotMatch(JSON.stringify(result), /private-id/);
  assert.equal(packet('verify', {...flags, source:'out.csv'}).eligible, false);
  write('out.csv', 'code,value\nprivate-id,2\nb,1\n'); checkRun(ctx); assert.equal(packet('verify', flags).eligible, false);
  write('proof.png', csv); checkRun(ctx); assert.equal(packet('verify', {artifact:'proof.png'}).eligible, false);
});

for (const [name, before, after] of [['unchanged', 'a', 'a'], ['preexisting then edited', 'a', 'b'], ['new', null, 'c'], ['unrelated edit', 'a', 'a']]) {
  test(`unrecorded diff authorship stays unknown: ${name}`, t => {
    const {start, ctx, write, packet} = setup(t);
    if (before) write('note.md', before); start(); write('note.md', after);
    if (name === 'unrelated edit') write('other.txt', 'c'); checkRun(ctx);
    assert.equal(packet().packet.provenance.unrecordedDiffAuthorship, 'unknown');
  });
}
