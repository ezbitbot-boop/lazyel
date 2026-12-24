import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { discoverAddons, satisfies } from '../lib/registry.mjs';
import { FIXTURES, ROOT, addonRegistry } from '../fixtures/kit.mjs';

test('only valid sibling manifests become add-ons', () => {
  const registry = addonRegistry();
  assert.deepEqual(registry.addons.map((addon) => addon.id), ['good-pack', 'injected-line', 'second-pack', 'soft-pack']);
  assert.equal(registry.scanned, join(FIXTURES, 'addons'));
});

test('a valid add-on is read in full: capabilities, namespaced routing, protected declarations', () => {
  const good = addonRegistry().addons.find((addon) => addon.id === 'good-pack');
  assert.deepEqual(good.provides, ['sample.judge']);
  assert.deepEqual(good.uses, ['doc.parse']);
  assert.deepEqual(Object.keys(good.kinds), ['good-pack.verdict']);
  assert.deepEqual(good.roles['good-pack.verdict'], {
    tier: 'pro',
    level: 'high',
    gate: false,
    delegation: 'forbidden',
    neverTiers: ['flash', 'flash-lite'],
    rule: '판정마다 근거(파일:줄, 해시)를 붙인다.',
    measured: null,
  });
  assert.deepEqual(good.protected, { kinds: ['good-pack.verdict'], signals: ['증거', 'evidence'], paths: ['evidence/'] });
  assert.equal(good.sessionLine, '표본 팩: 증거 쓰기 잠금 켜짐');
  assert.equal(good.rulesBytes, 300);
});

const skipped = {
  'broken-json': /건너뜀/,
  'future-contract': /모르는 contract 2/,
  'extra-key': /모르는 키 "hooks"/,
  'names-model': /routing이 모델 이름을 적었다 \("neon"\)/,
  escapes: /routing 경로가 애드온 폴더 밖으로 나간다/,
};

for (const [name, message] of Object.entries(skipped)) {
  test(`a bad add-on is skipped with a warning, never an error: ${name}`, () => {
    const registry = addonRegistry();
    assert.ok(!registry.addons.some((addon) => addon.id === name));
    const problem = registry.problems.find((p) => p.addon === name);
    assert.match(problem.message, message);
  });
}

test('conflicts are reported, not silently resolved', () => {
  const { problems, providers } = addonRegistry();
  const text = problems.map((p) => `${p.addon}: ${p.message}`).join('\n');
  assert.match(text, /second-pack: "sample.judge"를 good-pack도 제공한다/);
  assert.match(text, /good-pack: zz-duplicate의 id가 겹친다/);
  assert.match(text, /second-pack: lazyel >=9\.0\.0이 필요한데 코어는 0\.3\.3이다/);
  assert.equal(providers['sample.judge'], 'good-pack');
  assert.equal(providers['doc.parse'], 'second-pack');
});

test('a session line that reads like an instruction is dropped, the add-on stays', () => {
  const registry = addonRegistry();
  const addon = registry.addons.find((a) => a.id === 'injected-line');
  assert.equal(addon.sessionLine, null);
  assert.deepEqual(addon.provides, ['sample.inject']);
  assert.match(registry.problems.find((p) => p.addon === 'injected-line').message, /sessionLine 버림/);
});

test('add-on code is never imported or executed', () => {
  addonRegistry();
  assert.equal(existsSync(join(FIXTURES, 'addons/good-pack/IMPORTED')), false);
  const source = readFileSync(join(ROOT, 'lib/registry.mjs'), 'utf8');
  assert.doesNotMatch(source, /\bimport\s*\(|\brequire\s*\(|child_process|node:(http|https|net)/);
});

test('a missing or unreadable parent folder yields an empty registry', () => {
  const registry = discoverAddons({ coreRoot: ROOT, parent: join(FIXTURES, 'no-such-folder') });
  assert.deepEqual(registry.addons, []);
  assert.equal(registry.problems.length, 1);
});

test('the core checkout is not its own add-on and its real siblings load without error', () => {
  const registry = discoverAddons({ coreRoot: ROOT });
  assert.ok(Array.isArray(registry.addons));
  assert.ok(!registry.addons.some((addon) => addon.dir === ROOT));
});

test('version ranges', () => {
  assert.equal(satisfies('0.1.0', '>=0.1.0 <1.0.0'), true);
  assert.equal(satisfies('1.0.0', '>=0.1.0 <1.0.0'), false);
  assert.equal(satisfies('0.1.0', '>=1.0.0'), false);
  assert.equal(satisfies('0.1.0', '0.1.0'), true);
  assert.equal(satisfies('0.1.0', 'latest'), false);
});

test('a manifest that is a link to a file outside the add-on folder is not read', (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'lazyel-registry-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'parent/linked'), { recursive: true });
  writeFileSync(join(dir, 'outside.txt'), 'root:x:0:0:not json at all\n');
  symlinkSync(join(dir, 'outside.txt'), join(dir, 'parent/linked/lazyel.addon.json'));
  const registry = discoverAddons({ coreRoot: ROOT, parent: join(dir, 'parent') });
  assert.deepEqual(registry.addons, []);
  assert.deepEqual(registry.problems, [{ addon: 'linked', message: '건너뜀: 매니페스트가 애드온 폴더 밖의 파일로 이어지는 링크다' }]);
});

test('an unreadable manifest does not quote its content in the warning', () => {
  const problem = addonRegistry().problems.find((p) => p.addon === 'broken-json');
  assert.equal(problem.message, '건너뜀: 올바른 JSON이 아니다');
});

test('a manifest saved with a byte-order mark still brings its protected signals', (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'lazyel-registry-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'pack'));
  const text = JSON.stringify({ contract: 1, id: 'pack', version: '1.0.0', protected: { signals: ['증거'] } });
  for (const bytes of [Buffer.from(`\uFEFF${text}`), Buffer.from(`\uFEFF${text}`, 'utf16le')]) {
    writeFileSync(join(dir, 'pack', 'lazyel.addon.json'), bytes);
    const registry = discoverAddons({ coreRoot: ROOT, parent: dir });
    assert.deepEqual([registry.problems, registry.addons[0]?.protected.signals], [[], ['증거']]);
  }
});
