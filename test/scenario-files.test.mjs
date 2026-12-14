import test from 'node:test';
import assert from 'node:assert/strict';
import { linkSync, mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sandbox } from '../fixtures/kit.mjs';
import { sha256 } from '../lib/util.mjs';
import { approvedScenarios, scenarioFiles, scenarioPin } from '../lib/scenario-files.mjs';

const fence = body => '```scenario\n' + body + '\n```\n';
const sample = fence('run echo hi\nexpect hi');
const rel = '.lazyel/scenarios/';
function fixture(t) {
  const box = sandbox(t), dir = join(box.workspace, '.lazyel', 'scenarios');
  mkdirSync(dir, { recursive: true });
  return { ...box, dir, put: (name, text) => writeFileSync(join(dir, name), text) };
}

test('absent directory is optional; each Markdown block yields ordered, literal steps', t => {
  const { workspace } = sandbox(t);
  assert.deepEqual(scenarioFiles(workspace), []);
  const box = fixture(t), body = ('# Human notes\n\n````example\n' + sample + '````\n' +
    fence('run printf hi\nexpect  hi  \n\nurl http://127.0.0.1:8400/a\nclick #one\nclick .next\ntext ready') +
    fence('url http://[::1]:8400/\ntext already visible\nrun true\nexpect ')).replaceAll('\n', '\r\n');
  box.put('z.md', sample); box.put('a.md', body); box.put('notes.txt', 'not a scenario');
  assert.deepEqual(scenarioFiles(box.workspace), [
    { file: rel + 'a.md', digest: sha256(Buffer.from(body)), steps: [
      { type: 'cli', command: 'printf hi', expected: ' hi  ' },
      { type: 'web', url: 'http://127.0.0.1:8400/a', clicks: ['#one', '.next'], expected: 'ready' },
      { type: 'web', url: 'http://[::1]:8400/', clicks: [], expected: 'already visible' },
      { type: 'cli', command: 'true', expected: '' },
    ] },
    { file: rel + 'z.md', digest: sha256(sample), steps: [{ type: 'cli', command: 'echo hi', expected: 'hi' }] },
  ]);
});

test('semantic equivalence is requested explicitly and only for supported facts', t => {
  const { workspace, put } = fixture(t), fact = '로그를 7일 보관';
  put('facts.md', fence(`run echo one\nexpect ${fact}\nrun echo two\nexpect-fact ${fact}`));
  assert.deepEqual(scenarioFiles(workspace)[0].steps, [
    { type: 'cli', command: 'echo one', expected: fact },
    { type: 'cli', command: 'echo two', expected: fact, semantic: true },
  ]);
  put('facts.md', fence('run echo unknown\nexpect-fact an unrecognized fact'));
  assert.throws(() => scenarioFiles(workspace));
});

test('pins bind exact bytes, paths and canonical workspace but not caller enumeration order', t => {
  const box = fixture(t), other = fixture(t);
  box.put('a.md', sample); box.put('b.md', sample);
  const files = scenarioFiles(box.workspace), pin = scenarioPin(box.workspace, files);
  assert.match(pin, /^[a-f0-9]{64}$/);
  assert.equal(scenarioPin(box.workspace, [...files].reverse()), pin);
  assert.notEqual(scenarioPin(other.workspace, files), pin);
  box.put('a.md', sample + ' \n');
  assert.notEqual(scenarioPin(box.workspace, scenarioFiles(box.workspace)), pin);
  box.put('a.md', sample); renameSync(join(box.dir, 'b.md'), join(box.dir, 'c.md'));
  assert.notEqual(scenarioPin(box.workspace, scenarioFiles(box.workspace)), pin);
  for (const alias of [files[0].file, rel + 'A.md', rel + '../a.md']) {
    assert.throws(() => scenarioPin(box.workspace, [files[0], { file: alias, digest: files[0].digest }]));
  }
});

test('malformed blocks fail as a unit and never disclose private statements or raw bytes', t => {
  const box = fixture(t);
  for (const source of [
    '# no block', sample + '```scenario\nrun private-input\nexpect ok', sample + fence(''),
    sample + fence('run private-input'), fence('expect private-input'), fence('run x\ntext private-input'),
    fence('url http://localhost/\nclick #a'), fence('run x\nexpect yes\nprivate-input'),
    fence('url https://localhost.example/\ntext private-input'), fence('url http://user@localhost/\ntext private-input'),
    fence('url file:///private-input\ntext ok'), fence('run \nexpect x'), fence('url http://localhost/\nclick \ntext ok'),
    fence('url http://localhost/\ntext   '), fence('run test\rprivate-input\nexpect ok'),
    sample + '```scenario extra\nprivate-input\n```', Buffer.concat([Buffer.from(sample), Buffer.from([0xff])]),
  ]) {
    box.put('private-input.md', source);
    assert.throws(() => scenarioFiles(box.workspace), e => e instanceof Error && !e.message.includes('private-input'));
  }
});

test('reject linked directories and files, case aliases, oversized files and excess files', t => {
  const { dir, workspace, home, put } = fixture(t), outside = join(home, 'other.md');
  writeFileSync(outside, sample);
  for (const link of [symlinkSync, linkSync]) {
    const path = join(dir, 'alias.md'); link(outside, path);
    assert.throws(() => scenarioFiles(workspace)); rmSync(path);
  }
  put('alias.MD', sample); assert.throws(() => scenarioFiles(workspace)); rmSync(join(dir, 'alias.MD'));
  put('large.md', sample + ' '.repeat(1024 * 1024)); assert.throws(() => scenarioFiles(workspace)); rmSync(join(dir, 'large.md'));
  for (let i = 0; i < 65; i++) put(i + '.md', sample);
  assert.throws(() => scenarioFiles(workspace));
  rmSync(dir, { recursive: true }); symlinkSync(home, dir, 'dir');
  assert.throws(() => scenarioFiles(workspace)); rmSync(dir);
  rmSync(join(workspace, '.lazyel'),{recursive:true}); symlinkSync(join(home, 'missing'), join(workspace, '.lazyel'), 'dir');
  assert.throws(() => scenarioFiles(workspace));
});

test('only an exact independent home approval authorizes a pin; linked homes and configs do not', t => {
  const box = fixture(t), { workspace, home } = box;
  box.put('a.md', sample);
  const pin = scenarioPin(workspace, scenarioFiles(workspace)), name = 'scenario-approvals.json';
  const approval = JSON.stringify({ approvals: [{ workspace, pin }] });
  const path = join(home, name), fake = join(workspace, name);
  assert.equal(approvedScenarios(home, workspace, pin), false);
  writeFileSync(fake, approval);
  assert.equal(approvedScenarios(workspace, workspace, pin), false);
  for (const link of [symlinkSync, linkSync]) {
    link(fake, path); assert.equal(approvedScenarios(home, workspace, pin), false); rmSync(path);
  }
  writeFileSync(path, approval);
  assert.equal(approvedScenarios(home, workspace, pin), true);
  assert.equal(approvedScenarios(home, workspace, '0'.repeat(64)), false);
  assert.equal(approvedScenarios(home, fixture(t).workspace, pin), false);
  const alias = join(box.dir, 'trusted-home'); symlinkSync(home, alias, 'dir');
  assert.equal(approvedScenarios(alias, workspace, pin), false);
});
