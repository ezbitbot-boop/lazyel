import { redactSecrets } from './guards/redact.mjs';
import { UsageError, bytes } from './util.mjs';

function lines(value, field, maxLines, maxBytes) {
  if (typeof value !== 'string' || bytes(value) > maxBytes) {
    throw new UsageError(`sketch: ${field}는 UTF-8 ${maxBytes}바이트 이내 텍스트여야 한다`);
  }
  const rows = value.split(/\r?\n/);
  if (rows.length > maxLines || rows.some(row => !row.trim() || bytes(row) > 240 || /[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/u.test(row))) {
    throw new UsageError(`sketch: ${field}는 제어 문자 없이 줄당 UTF-8 240바이트 이하, 비어 있지 않은 1–${maxLines}줄이어야 한다`);
  }
  if (redactSecrets(value).count || /\[가림\]|-----BEGIN [A-Z ]*PRIVATE KEY-----|:\/\/[^\s/@]+:[^\s/@]+@/.test(value)) {
    throw new UsageError('sketch: 비교를 기록하기 전에 자격 증명을 지운다');
  }
  return rows.map(row => row.trim());
}

// Character references display literally without opening markup or dividing a table row.
const cell = text => text.replace(/[&<>|\\`*_~\[\]]/g, ch => `&#${ch.charCodeAt(0)};`);
const comparable = rows => rows.join(' ').normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ');

export function sketchCard(input) {
  const { a, b, choose, why } = input ?? {};
  if (choose !== 'A' && choose !== 'B') throw new UsageError('sketch: A나 B를 고른다');
  const left = lines(a, 'skeleton A', 10, 1024);
  const right = lines(b, 'skeleton B', 10, 1024);
  if (comparable(left) === comparable(right)) throw new UsageError('sketch: 서로 다른 구현 골격 두 개를 준다');
  const [reason] = lines(why, 'reason', 1, 240);
  const card = ['| A | B |', '| --- | --- |'];
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    card.push(`| ${cell(left[i] ?? '')} | ${cell(right[i] ?? '')} |`);
  }
  card.push('', `선택: ${choose} — ${cell(reason)}`);
  return card.join('\n');
}
