import { redactSecrets } from './guards/redact.mjs';
import { UsageError, bytes } from './util.mjs';

function lines(value, field, maxLines, maxBytes) {
  if (typeof value !== 'string' || bytes(value) > maxBytes) {
    throw new UsageError(`sketch: ${field} must be text within ${maxBytes} UTF-8 bytes`);
  }
  const rows = value.split(/\r?\n/);
  if (rows.length > maxLines || rows.some(row => !row.trim() || bytes(row) > 240 || /[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/u.test(row))) {
    throw new UsageError(`sketch: ${field} needs 1–${maxLines} nonempty lines of at most 240 UTF-8 bytes, without controls`);
  }
  if (redactSecrets(value).count || /\[가림\]|-----BEGIN [A-Z ]*PRIVATE KEY-----|:\/\/[^\s/@]+:[^\s/@]+@/.test(value)) {
    throw new UsageError('sketch: remove credentials before recording a comparison');
  }
  return rows.map(row => row.trim());
}

// Character references display literally without opening markup or dividing a table row.
const cell = text => text.replace(/[&<>|\\`*_~\[\]]/g, ch => `&#${ch.charCodeAt(0)};`);
const comparable = rows => rows.join(' ').normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ');

export function sketchCard(input) {
  const { a, b, choose, why } = input ?? {};
  if (choose !== 'A' && choose !== 'B') throw new UsageError('sketch: choose A or B');
  const left = lines(a, 'skeleton A', 10, 1024);
  const right = lines(b, 'skeleton B', 10, 1024);
  if (comparable(left) === comparable(right)) throw new UsageError('sketch: provide two distinct implementation skeletons');
  const [reason] = lines(why, 'reason', 1, 240);
  const card = ['| A | B |', '| --- | --- |'];
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    card.push(`| ${cell(left[i] ?? '')} | ${cell(right[i] ?? '')} |`);
  }
  card.push('', `Chosen: ${choose} — ${cell(reason)}`);
  return card.join('\n');
}
