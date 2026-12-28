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
