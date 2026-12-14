import test from 'node:test';
import assert from 'node:assert/strict';
import { classify } from '../lib/classify.mjs';
import { loadConfig } from '../lib/config.mjs';
import { NEON, addonRegistry, sandbox } from '../fixtures/kit.mjs';

const config = loadConfig({ home: '/nonexistent-lazyel-home' });
const PII = '고객 명단에서 주민등록번호를 마스킹해 줘';

test('protected work passes the gate only on a verified pro element', () => {
  const pass = classify(PII, { config, model: NEON });
  assert.deepEqual([pass.gate.required, pass.gate.pass, pass.blocked], [true, true, false]);
});

const closed = {
  'verified element below the tier': ['gemini-4-hydrogen-high', /등급 부족: flash < pro/],
  'element in the table without evidence': ['gemini-5-krypton-high', /미확인 원소: krypton/],
  'verified element outside the tier ladder': ['gemini-4-carbon-high', /등급 부족/],
  'element missing from the table': ['gemini-3.6-flash-medium', /모르는 원소: flash/],
  'unknown element whose name says pro': ['gemini-9-pro-high', /모르는 원소: pro/],
  'name that does not parse': ['Neon High', /모르는 원소/],
  'Orchestrator session': ['Orchestrator (Neon)', /Orchestrator 세션/],
  'no model reported': [null, /세션 모델을 알 수 없다/],
};

for (const [name, [model, reason]] of Object.entries(closed)) {
  test(`protected gate stays shut: ${name}`, () => {
    const got = classify(PII, { config, model });
    assert.equal(got.gate.pass, false);
    assert.equal(got.blocked, true);
    assert.match(got.gate.reasons.join('; '), reason);
  });
}

test('a broken user config shuts the protected gate even on a verified element', (t) => {
  const home = sandbox(t, { userConfig: '{ broken' }).home;
  const got = classify(PII, { config: loadConfig({ home }), model: NEON });
  assert.equal(got.gate.pass, false);
  assert.equal(got.blocked, true);
  assert.match(got.gate.reasons.join('; '), /fail closed/);
});

test('a broken config never blocks ordinary work, it only tightens it', (t) => {
  const home = sandbox(t, { userConfig: { lz: { workers: 'parallel' }, bogus: 1 } }).home;
  const got = classify('Fix the parser', { config: loadConfig({ home }), model: NEON });
  assert.equal(got.blocked, false);
  assert.deepEqual([got.workers, got.workerCap], ['session', 0]);
});

test('a gate role on an unverified seat is not blocked but needs an independent check', () => {
  const got = classify('Review the address parser', { config, model: 'gemini-3.6-flash-medium' });
  assert.equal(got.protected.is, false);
  assert.equal(got.gate.pass, false);
  assert.equal(got.blocked, false);
  assert.equal(got.risk, 'high');
  assert.equal(got.independent.required, true);
});

test('pattern hits are named, the matched personal data is not echoed', () => {
  const got = classify('연락처 010-1234-5678 로 안내 문자를 준비해 줘', { config, model: NEON });
  assert.deepEqual(got.protected.reasons, [{ source: 'core', type: 'pattern', value: 'kr-mobile' }]);
  assert.doesNotMatch(JSON.stringify(got.protected), /1234/);
});

test('an add-on adds evidence signals, paths and kinds to the gate', () => {
  const registry = addonRegistry();
  const task = 'evidence/ 폴더의 통화 녹음 목록을 정리해 줘';
  assert.equal(classify(task, { config, model: NEON }).protected.is, false);

  const got = classify(task, { config, model: NEON, registry });
  assert.equal(got.protected.is, true);
  assert.deepEqual(got.protected.reasons.map((r) => `${r.source}:${r.type}`).sort(), ['good-pack:path', 'good-pack:signal']);
  assert.equal(got.delegation, 'forbidden');
  assert.equal(got.blocked, false);

  const flash = classify('이 파일의 위변조 여부를 판정해 줘', { config, model: 'gemini-4-hydrogen-high', registry });
  assert.equal(flash.blocked, true);
  assert.match(flash.gate.reasons.join('; '), /금지 등급: flash/);
});

test('an add-on cannot lift core protection', () => {
  const got = classify(PII, { config, model: 'gemini-4-hydrogen-high', registry: addonRegistry() });
  assert.equal(got.protected.is, true);
  assert.equal(got.blocked, true);
});

test('names that collide with built-in object keys are just unknown names', (t) => {
  const got = classify(PII, { config, model: 'gemini-4-constructor-high' });
  assert.equal(got.session.known, false);
  assert.equal(got.blocked, true);
  assert.throws(() => classify('do it', { config, model: NEON, flags: { kinds: ['constructor'] } }), /모르는 종류/);
  assert.deepEqual(
    classify('do it', { config, model: NEON, flags: { needs: ['toString'] } }).capabilities,
    [{ name: 'toString', provider: null, status: '미설치' }],
  );

  for (const userConfig of ['{"constructor":{"x":1}}', '{"lz":{"__proto__":{"workers":"parallel"}}}', '{"__proto__":{"lz":{"workers":"parallel"}}}']) {
    const loaded = loadConfig({ home: sandbox(t, { userConfig }).home });
    assert.equal(loaded.ok, false, userConfig);
    assert.equal(loaded.lz.workers, 'session');
  }
});

test('a second matching kind can add to a gate but never remove it', () => {
  const registry = addonRegistry();
  const task = 'Review the parser';
  const alone = classify(task, { config, model: 'gemini-4-hydrogen-high' });
  const withAddon = classify(task, { config, model: 'gemini-4-hydrogen-high', registry });
  assert.deepEqual(withAddon.kinds.sort(), ['review', 'soft-pack.soft']);
  for (const got of [alone, withAddon]) {
    assert.deepEqual([got.gate.required, got.gate.pass, got.risk, got.independent.required], [true, false, 'high', true]);
  }
  assert.equal(withAddon.level, 'xhigh');
});
