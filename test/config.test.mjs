import test from 'node:test';
import assert from 'node:assert/strict';
import { symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, loadCore } from '../lib/config.mjs';
import { sandbox } from '../fixtures/kit.mjs';

const load = (t, userConfig) => loadConfig({ home: sandbox(t, { userConfig }).home });

test('shipped config is valid and carries the account-safety defaults', () => {
  const core = loadCore();
  assert.deepEqual(core.problems, []);
  const {ask,workers,auto,parallel,writeChunk,intent,short,auto_features}=core.defaults.lz;
  assert.deepEqual({ask,workers,auto,parallel,writeChunk,intent,short,auto_features},
    {ask:'once',workers:'session',auto:'off',parallel:{max:3},writeChunk:{bytes:24000,lines:250},intent:false,short:false,auto_features:true});
  assert.equal(core.routing.provisional, true);
});

test('no user config means defaults', (t) => {
  const config = load(t, null);
  assert.equal(config.ok, true);
  assert.equal(config.lz.workers, 'session');
  assert.equal(config.lz.auto, 'off');
});

test('a valid user config is merged', (t) => {
  const config = load(t, { lz: { workers: 'parallel', auto: 'table', parallel: { max: 2 } }, quota: { thresholds: { stopBelowPercent: 10 } } });
  assert.equal(config.ok, true);
  assert.equal(config.lz.workers, 'parallel');
  assert.equal(config.lz.parallel.max, 2);
  assert.equal(config.lz.auto, 'table');
  assert.equal(config.lz.ask, 'once');
  assert.equal(config.quota.thresholds.stopBelowPercent, 10);
  assert.equal(config.quota.weekly.pointsPerCall, 0.034);
});

const broken = {
  'unparseable JSON': '{ "lz": ',
  'unknown top-level key': { lz: { workers: 'parallel' }, autoUpdate: true },
  'unknown lz key': { lz: { swarm: true } },
  'unknown claims.stop value': { claims: { stop: 'of' } },
  'off inside an invalid config': { claims: { stop: 'off' }, typo: true },
  'unknown lz.auto value': { lz: { auto: 'always' } },
  'parallel above the cap of 3': { lz: { workers: 'parallel', parallel: { max: 4 } } },
  'verified element without evidence': { elements: { krypton: { tier: 'pro', verified: true } }, seats: { pro: 'krypton' } },
  'seat naming an element that does not exist': { seats: { pro: 'unobtainium' } },
  'seat tier that does not match the element': { seats: { pro: 'hydrogen' } },
};

for (const [name, userConfig] of Object.entries(broken)) {
  test(`fail closed: ${name}`, (t) => {
    const config = load(t, userConfig);
    assert.equal(config.ok, false);
    assert.ok(config.problems.length > 0);
    // Nothing from the broken file is applied, not even its valid parts.
    assert.equal(config.lz.workers, 'session');
    // The broken file may have asked for more caution than the defaults, so every run asks.
    assert.equal(config.lz.ask, 'always');
    assert.equal(config.claims.stop, 'block');
    assert.equal(config.elements.seats.pro, 'neon');
    assert.equal(config.elements.elements.krypton.verified, false);
  });
}

test('an element is promoted only with evidence', (t) => {
  const config = load(t, {
    elements: { krypton: { tier: 'pro', verified: true, evidence: 'lazyel-lab/benches/krypton-2027' } },
    seats: { pro: 'krypton' },
  });
  assert.equal(config.ok, true);
  assert.equal(config.elements.seats.pro, 'krypton');
  assert.equal(config.elements.elements.krypton.verified, true);
  assert.equal(config.elements.elements.krypton.color, '#CFC4FF');
});

test('moving a shipped element to another tier does not carry its evidence along', (t) => {
  const moved = load(t, { elements: { hydrogen: { tier: 'pro' } }, seats: { flash: null } });
  assert.equal(moved.ok, true);
  assert.equal(moved.elements.elements.hydrogen.tier, 'pro');
  assert.equal(moved.elements.elements.hydrogen.verified, false);

  const claimed = load(t, { elements: { hydrogen: { tier: 'pro', verified: true } }, seats: { flash: null } });
  assert.equal(claimed.ok, false);
  assert.match(claimed.problems.join('\n'), /hydrogen: verified에는 자기 근거\(evidence\)가 필요하다/);
});

test('element names are plain lowercase words', (t) => {
  const config = load(t, { elements: { 'x(': { tier: 'flash' } } });
  assert.equal(config.ok, false);
  assert.match(config.problems.join('\n'), /"x\("은 소문자 낱말이 아니다/);
});

test('a config saved with a byte-order mark is read, not treated as broken', (t) => {
  const box = sandbox(t, { userConfig: `\uFEFF${JSON.stringify({ lz: { ask: 'always' } })}` });
  const config = loadConfig({ home: box.home });
  assert.deepEqual([config.ok, config.lz.ask], [true, 'always']);
});

test('a config saved as UTF-16 with its byte-order mark is read; UTF-16 without the mark stays broken', (t) => {
  const text = JSON.stringify({ lz: { ask: 'always' } });
  for (const [name, bytes] of [
    ['little endian', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')])],
    ['big endian', Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(text, 'utf16le').swap16()])],
  ]) {
    const box = sandbox(t);
    writeFileSync(join(box.home, 'config.json'), bytes);
    const config = loadConfig({ home: box.home });
    assert.deepEqual([config.ok, config.lz.ask], [true, 'always'], name);
  }
  const box = sandbox(t);
  writeFileSync(join(box.home, 'config.json'), Buffer.from(text, 'utf16le'));
  assert.equal(loadConfig({ home: box.home }).ok, false);
});

test('a config link whose target is gone is a broken config, not an absent one', (t) => {
  const box = sandbox(t);
  symlinkSync(join(box.dir, 'moved.json'), join(box.home, 'config.json'));
  const config = loadConfig({ home: box.home });
  assert.deepEqual([config.ok, config.lz.ask], [false, 'always']);
});

test('a relative update.pluginDir is one place, under the Lazyel home, whatever folder the command runs in', (t) => {
  const box = sandbox(t, { userConfig: { update: { pluginDir: 'copies/lazyel' } } });
  assert.equal(loadConfig({ home: box.home }).update.pluginDir, join(box.home, 'copies', 'lazyel'));
  for (const pluginDir of ['~/copies/lazyel', join(box.dir, 'lazyel')]) assert.equal(load(t, { update: { pluginDir } }).update.pluginDir, pluginDir);
});
