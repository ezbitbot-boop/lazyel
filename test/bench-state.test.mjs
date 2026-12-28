import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sandbox } from '../fixtures/kit.mjs';
import { loadConfig } from '../lib/config.mjs';
import { loadBench, readLog, writeState } from '../lib/bench-scores.mjs';
import { applyPending } from '../lib/bench-loop.mjs';
import { buildExport } from '../lib/bench-publish.mjs';
import { readJson, ROOT } from '../lib/util.mjs';

const env = 'agy-mac', kind = 'doc_judgment';
function setup(t) {
  const { home } = sandbox(t);
  const config = loadConfig({ home });
  const bench = loadBench({ home, config });
  const apply = () => applyPending({ home, bench, config, release: true });
  const queue = (...items) => writeState(home, 'pending.json', { items });
  const path = name => join(home, 'bench', name);
  return { home, config, bench, queue, path, apply };
}

test('a damaged ledger cannot authorize replacement of scores, pins or the queue', t => {
  for (const name of ['active.json', 'pending.json', 'scores.json']) {
    const { queue, path, apply, home } = setup(t);
    queue({ id: 'm', kind, env, type: 'measure', records: [] });
    writeFileSync(path(name), '{"incomplete":');
    const pending = readFileSync(path('pending.json'));
    assert.throws(apply, error => error.message.includes(name));
    assert.equal(readFileSync(path(name), 'utf8'), '{"incomplete":');
    assert.deepEqual(readFileSync(path('pending.json')), pending);
    assert.deepEqual(readLog(home, 'applies.jsonl'), []);
  }
});

test('a failed local queue read preserves the previous export and reports the problem', t => {
  const { home, config, bench, path, queue } = setup(t);
  const file = 'bench/router/pending.json', items = [{ id: 'previous', env }];
  const build = () => buildExport({ home, bench, routing: config.routing, env,
    baseTable: readJson(join(ROOT, 'config/bench-scores.json')), published: { [file]: JSON.stringify({ items }) } });
  queue();
  assert.deepEqual(JSON.parse(build().files[file]).items, []);
  writeFileSync(path('pending.json'), '{}');
  const result = build();
  assert.match(result.problems.join(' '), /pending\.json/);
  assert.deepEqual(JSON.parse(result.files[file]).items, items);
});
