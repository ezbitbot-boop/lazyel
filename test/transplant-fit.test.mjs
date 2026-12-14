import test from 'node:test';
import assert from 'node:assert/strict';
import { assessFit } from '../lib/transplant-fit.mjs';

const file = (path, text = '') => ({ path, text });
const manifest = (fields) => file('package.json', JSON.stringify(fields));

test('fit collects explicit license evidence, not mentions, and does not decide legal compatibility', () => {
  const fit = assessFit([
    file('src/main.js', '// SPDX-License-Identifier: MIT\n// ordinary source text'),
    file('LICENSE.txt', 'MIT License\n\nCopyright (c) Private Author'),
    file('README.md', 'Here are some examples of GPL and Apache projects.'),
    file('vendor/COPYING', 'Mozilla Public License Version 2.0'),
  ], [manifest({ license: 'Apache-2.0' })]);
  assert.equal(fit.license.source, 'MIT');
  assert.equal(fit.license.target, 'Apache-2.0');
  assert.match(fit.license.review, /review/i);
  assert.doesNotMatch(JSON.stringify(fit), /Private Author|ordinary source text/);
});

test('incomplete or contradictory license evidence stays visible, with only fixed license labels', () => {
  const { license } = assessFit([
    file('COPYING', 'Apache License\nVersion 2.0, January 2004'),
    manifest({ license: 'MIT' }),
  ], [file('lib/a.py', '# SPDX-License-Identifier: LicenseRef-PrivateCompany')]);
  assert.match(license.source, /conflict/i);
  assert.match(license.source, /Apache-2\.0/);
  assert.match(license.source, /MIT/);
  assert.match(license.target, /unknown/i);
  assert.doesNotMatch(JSON.stringify(license), /PrivateCompany/);
  const partial = assessFit([manifest({ license: 'MIT' }), file('LICENSE.other', 'private custom terms')], []);
  assert.match(partial.license.source, /unknown|uncertain/i);
  assert.match(partial.license.target, /unknown/i);
});

test('newly declared Node dependency names are sorted candidates, not installation requirements', () => {
  const src = manifest({
    dependencies: { '@scope/core': '^1', shared: '2' }, devDependencies: { vitest: '3' },
    peerDependencies: { react: '>=18' }, optionalDependencies: { sharp: '*' },
    scripts: { postinstall: 'untrusted command' },
  });
  const target = manifest({ devDependencies: { shared: '1' } });
  const { dependencies } = assessFit([src, file('src/x.js', 'import runtime from "undeclared"')], [target]);
  assert.deepEqual(dependencies.added, ['@scope/core', 'react', 'sharp', 'vitest']);
  assert.match(dependencies.review, /declared.*candidate/i);
  assert.doesNotMatch(JSON.stringify(dependencies), /untrusted command|undeclared|>=18/);
});

test('broken manifests and unsafe identifiers never turn untrusted metadata into report text', () => {
  const token = `ghp_${'ab9'.repeat(12)}`;
  const npmToken = `npm_${'ab7'.repeat(12)}`;
  const fit = assessFit([manifest({ type: 'private note', dependencies: {
    'pkg\nunsafe line': '1', [token]: '1', [npmToken]: '1', 'bad<script>': '1', safe: `https://user:${token}@private.invalid`,
  } })], [file('package.json', '{ definitely broken')]);
  assert.deepEqual(fit.dependencies.added, ['safe']);
  assert.match(fit.dependencies.review, /incomplete|unknown/i);
  for (const marker of [token, npmToken, 'unsafe line', '<script>', 'private.invalid', 'private note', 'definitely broken']) {
    assert.equal(JSON.stringify(fit).includes(marker), false);
  }
});

test('convention comparison contrasts observed module system, package manager and test placement', () => {
  const reference = [manifest({ type: 'module' }), file('pnpm-lock.yaml'), file('test/a.test.js')];
  const target = [manifest({ type: 'commonjs' }), file('package-lock.json'), file('src/a.spec.js')];
  const { conventions } = assessFit(reference, target);
  const differences = conventions.differences.join('\n');
  assert.match(differences, /ESM.*CommonJS/i);
  assert.match(differences, /pnpm.*npm/i);
  assert.match(differences, /test.*co.located/i);
  assert.deepEqual(assessFit(target, target).conventions.differences, []);
  assert.deepEqual(assessFit([], []).conventions.differences, []);
  assert.match(assessFit([], []).conventions.review, /unknown|insufficient/i);
});
