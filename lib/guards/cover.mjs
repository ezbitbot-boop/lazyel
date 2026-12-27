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
const withoutComments = (text) => String(text ?? '').replace(/<!--[\s\S]*?-->/g, (comment) => comment.replace(/[^\n]/g, ''));

export function sourceItems(text) {
  const items = [];
  const lines = withoutComments(text).split(/\r?\n/);
  const piped = (index) => /\|/.test(lines[index] ?? '');
  // The second line of a table and no later one: a row of dashes further down is a row.
  const separator = (index) => piped(index) && SEPARATOR_RE.test(lines[index]) && piped(index - 1) && !piped(index - 2);
  let table = false, numberedColumn = false;
  const fenced = fenceReader();
  lines.forEach((line, index) => {
    if (fenced(line)) return;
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
      const ordinal = (table && numberedColumn ? /^\d+[.)]?$/ : /^\d{1,3}[.)]?$/).test(cells[0]);
      const key = ordinal ? cells.find((cell) => /\p{L}/u.test(cell)) ?? cells[0] : cells[0];
      if (key) items.push({ line: index + 1, kind: 'row', key });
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

// Marks taken out line by line: an item that is marked in part is the same item.
const fold = (text) => withoutComments(text).normalize('NFC').split('\n').map(unmarked).join('\n').replace(/`/g, '').replace(/\s+/g, ' ').toLowerCase();

export function coverAudit(sourceText, targets) {
  const folded = targets.map((target) => ({ file: target.file, text: fold(target.text) }));
  return sourceItems(sourceText).map((item) => {
    const needle = fold(item.key);
    // `H1` is not in `H10`, nor `3` in `2013`. A Korean particle may follow at once.
    const left = /^\w/.test(needle) ? '(?<!\\w)' : /^[가-힣]/.test(needle) ? '(?<![가-힣])' : '';
    const literal = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = item.kind === 'row' ? literal.replaceAll('\\|', '\\\\?\\|') : literal;
    const whole = new RegExp(`${left}${pattern}${/\w$/.test(needle) ? '(?!\\w)' : ''}`);
    const hit = folded.find((target) => whole.test(target.text));
    return { ...item, found: Boolean(hit), where: hit?.file ?? null };
  });
}
