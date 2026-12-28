import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sandbox } from '../fixtures/kit.mjs';
import { loadConfig } from '../lib/config.mjs';
import { appendLog, learnedRecords, loadBench, readLog, writeState } from '../lib/bench-scores.mjs';
import { applyPending, loopStatus } from '../lib/bench-loop.mjs';
import { assign } from '../lib/bench-route.mjs';

for (const name of ['changes.jsonl', 'applies.jsonl']) {
  for (const [position, text] of [
    ['first', '{\n{"bundle":"old"}\n'], ['middle', '{"bundle":"old"}\n{"x":\n{"bundle":"next"}\n'],
    ['last', '{"bundle":"old"}\n['], ['CRLF', '{"bundle":"old"}\r\n"a\r\n'], ['blank lines', '\n{"bundle":"old"}\n\n}\n'],
  ]) test(`apply across torn ${name} row ${position}`, t => {
    const {home} = sandbox(t), config = loadConfig({home}), bench = loadBench({home, config});
    const env = 'agy-mac', kind = 'doc_judgment';
    const record = {kind, env, model:'helium', level:'high', pack:'a', date:'2026-12-22', n:10, score:10, max:10};
    writeState(home, 'pending.json', {items:[{id:'a', pack:'a', kind, env, type:'change',
      old:'neon:high', new:'helium:high', records:[record], n:10}]});
    writeFileSync(join(home, 'bench', name), text);
    const args = {home, config, bench, release:true};
    const result = applyPending(args);
    assert.equal(result.status, 'applied');
    assert.equal(applyPending(args).status, 'empty');
    assert.equal(assign(bench, config, home, kind, {env}).label, 'helium:high');
    assert.equal(learnedRecords(home).length, 1);
    assert.equal(loopStatus(args).changes.at(-1).bundle, result.bundle);
    const problems = [], rows = readLog(home, name, problems);
    assert.equal(problems.length, 1);
    assert.deepEqual(rows.map(row => row.bundle), ['old', ...(position === 'middle' ? ['next'] : []), result.bundle]);
  });
}

test('append never joins the next receipt to an unterminated row', t => {
  const {home} = sandbox(t);
  mkdirSync(join(home, 'bench'));
  for (const name of ['changes.jsonl', 'applies.jsonl']) {
    const file = join(home, 'bench', name);
    writeFileSync(file, '{"bundle":"old"}');
    appendLog(home, name, {bundle:'new'});
    assert.equal(readFileSync(file, 'utf8'), '{"bundle":"old"}\n{"bundle":"new"}\n');
  }
});
