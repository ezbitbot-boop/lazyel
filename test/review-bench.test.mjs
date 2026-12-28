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

const learned = {kind:'doc_judgment', env:'agy-mac', model:'helium', level:'high', score:9, max:10};
for (const stamp of [
  {date:'2026-12-22 10:00'}, {date:'2026-01-01 00:00'}, {date:'2024-02-29 23:59'},
  {date:'2026-12-22 10:15:30'}, {date:'2026-12-22 10:00:00.125'},
  {date:'2026-12-22', at:'2026-12-22 10:00'}, {date:'2026-12-22 10:00Z'},
  {date:'2026-12-22 19:00+09:00'}, {date:'2026-12-22 05:00:00-0500'},
  {date:'2026-12-22', at:'2026-12-22 10:12:34.900'},
]) test('assign with learned timestamp ' + JSON.stringify(stamp), t => {
  const {home} = sandbox(t), config = loadConfig({home}), bench = loadBench({home, config});
  const row = {...learned, ...stamp};
  writeState(home, 'scores.json', {records:[row]});
  const result = assign(bench, config, home, row.kind, {env:row.env});
  assert.equal(result.label, 'helium:high');
  assert.equal(result.row.record.origin, 'learned');
  assert.deepEqual(learnedRecords(home), [row]);
});

test('learned times still rank by absolute instant across offsets and edition changes', t => {
  const {home} = sandbox(t), config = loadConfig({home}), bench = loadBench({home, config});
  const rows = ['2026-12-22T10:00:01Z', '2026-12-22T18:30:00+09:00'].map(date => ({...learned, date}));
  writeState(home, 'scores.json', {records:rows});
  const pick = () => assign(bench, config, home, learned.kind, {env:learned.env, since:'2026-12-22T10:00:00Z'});
  assert.equal(pick().row.record.date, rows[0].date);
  writeState(home, 'scores.json', {records:[...rows, {...learned, date:'2026-12-22 10:00'}]});
  assert.equal(pick().row.record.date, rows[0].date);
});
