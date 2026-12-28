import test from 'node:test';
import assert from 'node:assert/strict';

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sandbox } from '../fixtures/kit.mjs';
import { appendLog, readLog, benchProblems, rankKind } from '../lib/bench-scores.mjs';

test('append preserves an unterminated record and a corrupt line is reported', t => {
  const {home} = sandbox(t), file = join(home,'bench','usage.jsonl');
  mkdirSync(join(home,'bench'));
  writeFileSync(file, '{"ok":true}');
  appendLog(home, 'usage.jsonl', {ok:false});
  assert.deepEqual(readLog(home, 'usage.jsonl'), [{ok:true},{ok:false}]);
  writeFileSync(file, '{}\n{');
  assert.throws(() => readLog(home,'usage.jsonl'), /usage.jsonl:2/);
});

const bench = {version:1,catalog:{models:{test:{levels:['high'],defaultLevel:'high',slug:'test-{level}'}}},fileKinds:{},kinds:{},loop:{}};
test('rank uses the latest instant across offsets', t => {
  const {home} = sandbox(t);
  const records = ['2026-12-01T12:00:00+09:00','2026-12-01T06:00:00Z'].map((date,i) =>
    ({date,score:i,max:1,source:'test',model:'test',level:'high',env:'mac'}));
  assert.equal(rankKind(bench,home,'ocr',{env:'mac',records}).pick.record.date,records[1].date);
});
