// Coverage audit against a named source: every table row and list item of the source must turn up
// in one of the targets. There is no audit without a source: "21/21 all matched" checked against
// the output itself is the circular audit of 2026-08-30 this exists to prevent. From LAZYANTIGRAVITY
// coverage_audit.

import { fenceReader } from './fences.mjs';

const unmarked = (text) => text.replace(/`([^`]*)`/g, '$1').replace(/\*\*|__|~~/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');

// The text an item is known by: a table row's first cell (the next one with words after a running
// number), or a list item's words, with Markdown marks and a trailing explanation after " — " /
// ": " removed.
function keyOf(text) {
  return unmarked(text)
    .split(/\s+[—–-]\s+|:\s/)[0]
    .replace(/\s+/g, ' ')
    .trim();
}

const SEPARATOR_RE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
// What a reader sees of a text: no HTML comment, struck-through words (`~~…~~`, `<del>`, `<s>`), element shown nowhere
// (`hidden`, `display:none`, `visibility:hidden`, `font-size:0`, `<template>`) or tag with what its attributes say. A
// link in angle brackets (`<https://…>`) stays. Each line stays where it was.
const keepLines = (part) => part.replace(/[^\n]/g, '');
const shown = (text) => String(text ?? '').replace(/<!--[\s\S]*?-->/g, keepLines)
  .replace(/<(template|del|s|strike)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, keepLines)
  .replace(/<([A-Za-z][\w-]*)\b(?=[^>]*\s(?:hidden(?=[\s/>=])|style\s*=\s*["'][^"']*(?:display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?![.\d]*[1-9]))))[^>]*>[\s\S]*?<\/\1\s*>/gi, keepLines)
  // `~~취소~~` but not the dashes of `3~~5일` or `1~~3`.
  .replace(/(?<![\p{L}\p{N}~])~~(?=\S)[^\n]*?(?<=\S)~~(?![\p{L}\p{N}~])/gu, '').replace(/<\/?[A-Za-z][\w-]*(?=[\s/>])[^>]*>/g, ' ');

// Comments and fences hide each other, whichever opens first. Each line stays where it was.
export function readable(text, { hideUnclosed = false, deep = false } = {}) {
  const source = String(text ?? '').split(/\r?\n/), fenced = fenceReader({ deep });
  const lastClose = source.findLastIndex(line => line.includes('-->'));
  let hidden = false;
  return source.map((raw, index) => {
    let line = raw;
    if (hidden) {
      const end = line.indexOf('-->');
      if (end < 0) return '';
      hidden = false;
      line = line.slice(end + 3);
    }
    if (fenced(line)) return '';
    line = line.replace(/<!--.*?-->/g, '');
    const open = line.indexOf('<!--');
    if (open < 0 || (!hideUnclosed && lastClose <= index)) return line;
    hidden = true;
    return line.slice(0, open);
  }).join('\n');
}
// A row that goes on under a blank first cell is known by its next words: no bare figure, no subtotal.
const continued = cell => cell && named(cell) && !TOTAL.test(cell) && !/^N\/?A$/i.test(cell) ? cell : '';
// `2차 검수` and `(추가) 검수` name something. A quantity, date or time with whatever unit or qualifier (`3시간 이내`, `5 pcs`) does not.
const QUALIFIER = /^(?:이내|이상|이하|미만|초과|이후|이전|까지|부터|내외|가량|정도|소요|예정|완료|대기|보류|취소|포함|별도|제외|없음|미정|상반기|하반기|초순|중순|하순|부가세|vat)$/i;
const named = cell => /^\p{L}/u.test(cell) || !/^[^\p{L}]*\d[^\p{L}]*\p{L}+$/u.test(cell)
  && cell.split(/[\s()[\]/~–-]+/).some(word => !QUALIFIER.test(word) && /\p{L}{2}/u.test(word.replace(/\d[^\p{L}]*\p{L}{0,3}/gu, '')));
const TOTAL = /^(?:소계|합계|총계|총합|누계|계|(?:sub|grand )?total|sum)$/i;
const STATUS = /^(?:완료|미완료|진행\s*중|대기|보류|취소|예정|done|completed?|pending|in progress|blocked|on hold|cancelled|canceled)$/i;

function sourceItemsWithNumbers(text, numbers) {
  const items = [];
  const lines = shown(readable(text)).split('\n');
  const piped = (index) => /\|/.test(lines[index] ?? '');
  // The second line of a table and no later one: a row of dashes further down is a row.
  const separator = (index) => piped(index) && SEPARATOR_RE.test(lines[index]) && piped(index - 1) && !piped(index - 2);
  let table = false, numberedColumn = false, count = NaN;
  lines.forEach((line, index) => {
    table = piped(index) && (table || separator(index));
    const row = /^\s*\|(.*)\|\s*$/.exec(line) ?? (table || separator(index + 1) ? /^\s*\|?(.*?)\|?\s*$/.exec(line) : null);
    if (row) {
      // The header row is the one right above the separator; it names columns, not items.
      if (separator(index)) return;
      if (separator(index + 1)) {
        numberedColumn = /^(?:번호|순번|no\.?|number|#)$/i.test(keyOf(row[1].split('|', 1)[0]));
        return;
      }
      const cells = row[1].split(/(?<!\\)\|/).map(cell => keyOf(cell.replaceAll('\\|', '|')));
      // `| 1 | 서버 이전 |`: a running number stands in any text, so the row is known by its first words.
      // Past 999 only the next number of a counted column runs on: `1001` standing first may be an order's own number.
      const n = /^\d+[.)]?$/.test(cells[0]) ? parseInt(cells[0], 10) : NaN;
      const ordinal = /^\d{1,3}[.)]?$/.test(cells[0]) || table && numberedColumn && n === count + 1;
      count = ordinal ? n : NaN;
      const key = ordinal ? cells.find((cell) => /\p{L}/u.test(cell)) ?? cells[0] : cells[0] || continued(cells.find(Boolean));
      // Only a status by itself under a blank leading cell is a note.
      if (!cells[0] && STATUS.test(key) && cells.filter(Boolean).length === 1) return;
      if (key) {
        const item = { line: index + 1, kind: 'row', key };
        items.push(item);
        if (ordinal && key !== cells[0]) numbers.set(item, cells[0].replace(/[.)]$/, ''));
      }
      return;
    }
    const item = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+)$/.exec(line);
    if (item) {
      const key = keyOf(item[1]);
      if (key) items.push({ line: index + 1, kind: 'item', key });
    }
  });
  return items;
}

export function sourceItems(text) {
  return sourceItemsWithNumbers(text, new Map());
}

// Marks taken out line by line: an item that is marked in part is the same item.
const fold = (text) => shown(text).normalize('NFC').split('\n').map(unmarked).join('\n').replace(/`/g, '').replace(/\s+/g, ' ').toLowerCase();

const literally = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// A word of denial starts a word (`미승인`) or follows the word it qualifies (`최종미승인`). Behind other letters only
// 미 and 불 are read so, and not where they end a word of their own (`흥미`, `지불`); 비 and 무 there end one too often
// (`경비`, `업무`).
const DENIED = '(?<![가-힣])[미비불무]|(?<![의재취흥별음심감])미|(?<![지환선후촛등산숯횃닥물])불';
// A number read as the row's own: not part of a longer one, not a quantity; `101~103번` names 102 as well.
const numbersIn = (text) => {
  const found = new Set([...text.matchAll(/(?<![\w.,])0*(\d+)(?!\d|[.,]\d|\s*(?:원|명|개|건|회|%))/g)].map(match => match[1]));
  const ranges = [...text.matchAll(/(?<![\w.,-])(\d{1,9})(?:번|호)?\s*[~∼–-]\s*(\d{1,9})(?![\w.,-]*\d)/g)].map(match => [Number(match[1]), Number(match[2])]);
  return (number) => found.has(String(Number(number))) || ranges.some(([from, to]) => from <= number && number <= to);
};
export function coverAudit(sourceText, targets) {
  const folded = targets.map((target) => ({ file: target.file, text: fold(target.text) }));
  const numbers = new Map(), byTitle = new Map();
  const items = sourceItemsWithNumbers(sourceText, numbers), keys = [...new Set(items.map((item) => fold(item.key)))];
  for (const [item, number] of numbers) {
    const title = fold(item.key);
    if (!byTitle.has(title)) byTitle.set(title, new Set());
    byTitle.get(title).add(number);
  }
  const all = folded.map((target) => target.text).join('\n'), written = numbersIn(all);
  return items.map((item) => {
    const needle = fold(item.key);
    // `H1` is not in `H10`, nor `3` in `2013`. A Korean particle may follow at once.
    // Korean compounds are written together (`판매가격` is about `가격`), so only a word of denial (`미승인`) or
    // another item of the source that ends in this one makes it a different word.
    const heads = /^[가-힣]/.test(needle) ? keys.filter((key) => key !== needle && key.endsWith(needle)).map((key) => key.slice(0, -needle.length)).filter((head) => /[가-힣]$/.test(head)) : [];
    const left = /^\w/.test(needle) ? '(?<!\\w)' : /^[가-힣]/.test(needle) ? `(?<!${DENIED}${heads.map((head) => `|${literally(head)}`).join('')})` : '';
    const literal = literally(needle);
    const pattern = item.kind === 'row' ? literal.replaceAll('\\|', '\\\\?\\|') : literal;
    // A compound may end with a separate negative predicate. In 교환불가, 불 belongs to
    // 불가, while 전액환불가능 and 환불가 still start or contain a complete item.
    const overlap = /^[가-힣]+불$/.test(needle)
      ? `(?<![가-힣]${literal.slice(0, -1)}불(?=(?:가|허|능)(?:[다한함로인임이였했하은는를도]|[^가-힣]|$)))` : '';
    const whole = new RegExp(`${left}${pattern}${overlap}${/\w$/.test(needle) ? '(?!\\w)' : ''}`);
    const hit = folded.find((target) => whole.test(target.text));
    // Rows under one title are told apart by their numbers, where the result numbers any of them. A result
    // that writes the title once for each row, or lists without numbers, has them all.
    const number = numbers.get(item), rows = number ? byTitle.get(needle) : null;
    if (hit && rows?.size > 1 && !written(number) && [...rows].some(written)
        && [...all.matchAll(new RegExp(whole, 'g'))].length < rows.size) return { ...item, found: false, where: null };
    return { ...item, found: Boolean(hit), where: hit?.file ?? null };
  });
}
