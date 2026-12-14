#!/usr/bin/env node
// Offline diagnostics: inspect declarations and parser behavior; never contact a model.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { address, validateModel } from '../lib/client.mjs';

const json = path => JSON.parse(readFileSync(path, 'utf8'));
try {
  const plugin = json(new URL('../plugin.json', import.meta.url));
  const addon = json(new URL('../lazyel.addon.json', import.meta.url));
  assert.equal(plugin.name, 'lazyel-local');
  assert.match(plugin.version, /^\d+\.\d+\.\d+$/);
  assert.deepEqual(plugin.extensions.lazyel, { contract: 1, role: 'addon' });
  assert.deepEqual(addon, { contract: 1, id: plugin.name, version: plugin.version,
    requires: { lazyel: '>=0.1.0 <1.0.0', optional: true }, provides: ['local.review'] });
  for (const [host, literal] of [['localhost', '127.0.0.1'], ['127.0.0.1', '127.0.0.1'], ['[::1]', '::1']]) {
    assert.deepEqual(address(`http://${host}:1234/v1`), { hostname: literal, port: 1234 });
  }
  for (const host of ['example.invalid', 'localhost.', '127.1', '0.0.0.0', '[::]']) {
    assert.throws(() => address(`http://${host}:1234/v1`));
  }
  let config;
  if (process.env.LAZYEL_HOME) {
    try { config = json(join(process.env.LAZYEL_HOME, 'config.json')); }
    catch (err) { if (err.code !== 'ENOENT') throw err; }
  }
  const review = config?.lz?.localReview;
  if (review !== undefined) {
    assert.deepEqual(Object.keys(review).sort(), ['endpoint', 'model']);
    address(review.endpoint);
    validateModel(review.model);
  }
  console.log(`lazyel-local: offline checks passed; ${review === undefined ? 'optional configuration absent' : 'configuration valid'}.`);
} catch {
  console.error('lazyel-local: offline manifest, address or configuration check failed.');
  process.exitCode = 1;
}
