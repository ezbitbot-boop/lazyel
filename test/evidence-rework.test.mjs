// A finished report worked out again from its sources (lib/evidence/rework.mjs): a right one gets no word, one
// wrong place is told on its own line. All names and figures are invented.
import assert from 'node:assert/strict';
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { sandbox } from '../fixtures/kit.mjs';
import { reworkEntries } from '../lib/evidence/rework.mjs';

const comma = (n) => n.toLocaleString('en-US');
const LOTS = Array.from({ length: 8 }, (_, i) => ({ id: `GH-${310 + i * 7}`, sold: 3 + (i % 4) })), price = (i, k) => 7130 + i * 1310 + k * 370;
const SALES = LOTS.flatMap((lot, i) => [...Array.from({ length: lot.sold }, (_, k) => `S-${1000 + i * 10 + k},${lot.id},${price(i, k)},${k ? '완납' : '미납'},2039-09-1${k} 1${k}:20`), ...(i % 4 === 1 ? [`S-${1009 + i * 10},${lot.id},9100,완납,2039-09-18 09:00`] : [])]);
const REQUEST = '기간: 2039-09-10 00:00 이상 2039-09-17 00:00 미만 (KST)\n\n온실별 판매 건수와 판매액\n';
const sum = (i) => Array.from({ length: LOTS[i].sold }, (_, k) => price(i, k)).reduce((a, b) => a + b, 0), count = LOTS.reduce((a, l) => a + l.sold, 0), total = LOTS.reduce((a, _, i) => a + sum(i), 0);
const ROWS = LOTS.map((lot, i) => `| \`${lot.id}\` | ${lot.sold} | ${comma(sum(i))} |`);
const REPORT = ['# 회신', '', '## 판매', '', '| 온실 | 건수 | 판매액 |', '|---|---|---|', ...ROWS, `| 합계 | ${count} | ${comma(total)} |`, ''].join('\n');

function place(t) {
  const { workspace } = sandbox(t);
  mkdirSync(join(workspace, 'source'));
  writeFileSync(join(workspace, 'source/sales.csv'), `전표,온실,금액,상태,일시\n${SALES.join('\n')}\n`);
  return (text, { verdicts = {}, ...options } = {}) => {
    const entries = text.split('\n').map((_, i) => ({ line: i + 1, verdict: verdicts[i + 1] ?? 'none', rules: [] }));
    reworkEntries({ text, entries, store: { items: [], writes: [], request: REQUEST }, workspace, statOf: (path) => statSync(path, { throwIfNoEntry: false }), excerptOf: (line) => line.slice(0, 80), ...options });
    return entries.filter((e) => e.unseenKind === 'differs').map((e) => ({ at: text.split('\n')[e.line - 1], ...e }));
  };
}
const edit = (...pairs) => pairs.reduce((s, [from, to]) => { assert.equal(s.split(from).length, 2, from); return s.replace(from, () => to); }, REPORT);

test('a report that is right gets no word, with either line ending', (t) => {
  const look = place(t);
  assert.deepEqual(look(REPORT), []);
  assert.deepEqual(look(REPORT.replaceAll('\n', '\r\n')), []);
});

test('one figure, two exchanged, one with records from outside the period are told on their lines', (t) => {
  const look = place(t), only = (text) => { const got = look(text); assert.equal(got.length, 1, JSON.stringify(got)); return got[0]; };
  const row = (i, sold, n) => `| \`${LOTS[i].id}\` | ${sold} | ${comma(n)} |`;
  const digit = only(edit([ROWS[3], row(3, LOTS[3].sold, sum(3) + 2000)]));
  assert.match(digit.at, new RegExp(LOTS[3].id));
  assert.match(digit.reason, new RegExp(comma(sum(3))));
  assert.equal(digit.verdict, 'advisory', 'never sent back');
  assert.match(only(edit([ROWS[1], row(1, LOTS[1].sold, sum(1) + 9100)])).reason, /기간 밖/);
  assert.deepEqual(look(edit([ROWS[2], row(2, LOTS[2].sold, sum(5))], [ROWS[5], row(5, LOTS[5].sold, sum(2))])).map((e) => e.at.slice(3, 9)), [LOTS[2].id, LOTS[5].id]);
});

test('a column no condition explains and a figure another record of the same name has are left alone', (t) => {
  const look = place(t), rows = (figure) => ROWS.reduce((s, row, i) => s.replace(row, `| \`${LOTS[i].id}\` | ${LOTS[i].sold} | ${figure(i)} |`), REPORT);
  assert.deepEqual(look(rows((i) => comma(sum(i) + 1700 + i * i * 90))), []);
  assert.deepEqual(look(rows((i) => comma(price(i, i === 3 ? 1 : 0)))), []);
});

test('a cell in 만 or 억 is held to what it is written in', (t) => {
  const { workspace } = sandbox(t), amounts = [1180000, 8370000, 1690000, 4120000, 2200000, 571097], names = ['가람', '나래', '다솜', '라온', '마루', '바다'];
  writeFileSync(join(workspace, 'pay.csv'), `창고,금액\n${names.map((name, i) => `${name},${amounts[i]}`).join('\n')}\n`);
  const told = (last) => {
    const text = ['| 창고 | 금액 |', '|---|---|', ...names.map((name, i) => `| ${name} | ${i === 5 ? last : comma(amounts[i])} |`), ''].join('\n'), entries = text.split('\n').map((_, i) => ({ line: i + 1, verdict: 'none', rules: [] }));
    return reworkEntries({ text, entries, store: { items: [], writes: [], request: '' }, workspace, statOf: (path) => statSync(path, { throwIfNoEntry: false }), excerptOf: (line) => line });
  };
  for (const right of ['57만', '57만 원', '0.6백만', '57만 1,097원', '571,097']) assert.deepEqual(told(right), [], right);
  const [wrong] = told('75만');
  assert.deepEqual([wrong?.said, wrong?.off], ['75만', [750000 - 571097]]);
});

test('files the conversation wrote, made after it began or kept from it are not read; a verified line keeps its verdict', (t) => {
  const look = place(t), wrong = edit([ROWS[3], `| \`${LOTS[3].id}\` | ${LOTS[3].sold} | ${comma(sum(3) + 2000)} |`]);
  const line = wrong.split('\n').findIndex((l) => l.startsWith(`| \`${LOTS[3].id}`)) + 1;
  assert.equal(look(wrong).length, 1);
  assert.deepEqual(look(wrong, { store: { items: [], request: REQUEST, writes: [{ leaf: 'sales.csv' }] } }), []);
  assert.deepEqual(look(wrong, { since: 1 }), []);
  assert.deepEqual(look(wrong, { allowed: () => false }), []);
  assert.deepEqual(look(wrong, { verdicts: { [line]: 'verified' } }), []);
});
