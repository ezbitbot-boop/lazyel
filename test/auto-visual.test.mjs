import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { autoVisual, printVisual } from '../lib/auto-visual.mjs';

const provider = 'lazyel-visual';
const capability = 'visual.observe';
const registry = (dir) => ({ providers: { [capability]: provider }, addons: [{ id: provider, provides: [capability], dir }] });

test('unrelated work never consults the registry', () => {
  assert.equal(autoVisual('fix integer overflow', new Proxy({}, { get() { throw Error('not dormant'); } })), null);
});

test('visual observes only the registered, matching provider', () => {
  for (const invalid of [undefined, {}, { ...registry(), providers: { [capability]: 'other' } },
    { ...registry(), addons: [{ id: 'other', provides: [capability] }] },
    { ...registry(), addons: [{ id: provider, provides: [] }] }]) {
    assert.equal(autoVisual('render HTML', invalid), null);
  }
});

test('selects relevant modes and never renders task text as a command', () => {
  for (const [task, modes] of [['build a screen', ['map']], ['check HTML reflow', ['reflow']], ['compare PNG', ['pixels']], ['render a chart', ['chart']]]) {
    const plan = autoVisual(`${task}; touch /tmp/evil`, registry());
    assert.deepEqual(JSON.parse(JSON.stringify(plan)), { provider, capability, modes });
    assert.doesNotMatch(printVisual(plan), /touch|\/tmp\/evil/);
    assert.match(printVisual(plan), /unverified/i);
  }
});

test('attaches only regular scripts inside the discovered addon', (t) => {
  const base = mkdtempSync(join(realpathSync(tmpdir()), 'visual-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const dir = join(base, 'renamed addon');
  mkdirSync(join(dir, 'bin'), { recursive: true });
  const observe = join(dir, 'bin', 'observe.mjs');
  const check = join(dir, 'bin', 'check-report.mjs');
  writeFileSync(observe, 'throw Error("must not run")');
  writeFileSync(check, '');
  const text = printVisual(JSON.parse(JSON.stringify(autoVisual('inspect chart', registry(dir)))));
  assert.ok(text.includes(`node '${observe}' plan.json > observed.json`));
  assert.ok(text.includes(`node '${check}' plan.json observed.json answers.json`));
  rmSync(observe);
  writeFileSync(join(base, 'outside'), '');
  symlinkSync(join(base, 'outside'), observe);
  assert.doesNotMatch(printVisual(autoVisual('inspect chart', registry(dir))), /node '/);
});
