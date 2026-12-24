// Lines the hook asked about or refused at 7353e43, and those reviewers got past it since
// (bench/guard-baseline/baseline.json), are still asked about or refused. A change that means to let one through takes it out of that file in the same commit.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { decisions } from '../bench/guard-baseline/judge.mjs';

const STRICT = { allow: 0, ask: 1, force_ask: 1, deny: 2 };

test('no line that was asked about or refused is let through', { skip: process.platform === 'win32' && 'the lines are written for a POSIX shell' }, async () => {
  const baseline = JSON.parse(readFileSync(new URL('../bench/guard-baseline/baseline.json', import.meta.url), 'utf8'));
  const now = await decisions(Object.values(baseline).flat());
  const looser = Object.entries(baseline).flatMap(([was, lines]) => lines.filter((line) => !(STRICT[now[line]] >= STRICT[was])).map((line) => `${was} -> ${now[line]}: ${line}`));
  assert.deepEqual(looser, []);
});
