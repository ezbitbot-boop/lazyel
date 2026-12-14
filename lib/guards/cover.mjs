// Coverage audit against a named source: every table row and list item of the source must turn up
// in one of the targets. There is no audit without a source: "21/21 all matched" checked against
// the output itself is the circular audit of 2026-08-30 this exists to prevent. From LAZYANTIGRAVITY
// coverage_audit.

// The text an item is known by: a table row's first cell, or a list item's words, with Markdown
// marks and a trailing explanation after " — " / ": " removed.
function keyOf(text) {
  return text
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\*\*|__|~~/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .split(/\s+[—–-]\s+|:\s/)[0]
    .replace(/\s+/g, ' ')
    .trim();
}

const SEPARATOR_RE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;

export function sourceItems(text) {
  const items = [];
  const lines = String(text ?? '').split(/\r?\n/);
  let inFence = false;
  lines.forEach((line, index) => {
    if (/^ {0,3}(`{3,}|~{3,})/.test(line)) {
      inFence = !inFence;
      return;
    }
    if (inFence) return;
    const row = /^\s*\|(.*)\|\s*$/.exec(line);
    if (row) {
      // The header row is the one right above the separator; it names columns, not items.
      if (SEPARATOR_RE.test(line) || SEPARATOR_RE.test(lines[index + 1] ?? '')) return;
      const key = keyOf(row[1].split('|')[0]);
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

const fold = (text) => String(text ?? '').replace(/`/g, '').replace(/\s+/g, ' ').toLowerCase();

export function coverAudit(sourceText, targets) {
  const folded = targets.map((target) => ({ file: target.file, text: fold(target.text) }));
  return sourceItems(sourceText).map((item) => {
    const needle = fold(item.key);
    const hit = folded.find((target) => target.text.includes(needle));
    return { ...item, found: Boolean(hit), where: hit?.file ?? null };
  });
}
