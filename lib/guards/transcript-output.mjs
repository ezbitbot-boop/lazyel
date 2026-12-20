import { sha256 } from '../util.mjs';

// Match whole tokens, never a path prefix (test/ is not test/price.test.mjs).
// Keep hashes and numeric tokens only, not the command or output text.
const key = text => sha256(text.trim().replace(/\s+/g, ' '));
const NUMBER = /(?<![\w.+-])[-+]?\d{1,20}(?:\.\d{1,20})?%?(?![\w%]|[.,]\d)/g;
const METRIC = /\b(tests|pass|fail|skipped|cancelled|todo|suites)\b[ \t]*(?:[:=][ \t]*)?(\d{1,12})(?![\w%]|[.,]\d)/gi;
const EXIT = /(?:종료\s*코드|\bexit[_ ]?code)\s*(?:(?:는|가|is)\s*)?(?:[:=]\s*)?`?(-?\d{1,12})(?![\w%]|[.,]\d)/gi;
const metricKey = (label, number) => `${label.toLowerCase()}:${number}`;

export function recordOutput(index, line, row, step) {
  if (line.length > 4096 || !line.trim()) return;
  const id = key(line);
  const values = new Set();
  if (row.status === 'DONE' && typeof row.content === 'string') {
    const marker = /^Command output:[ \t]*\r?$/m.exec(row.content);
    const text = marker ? row.content.slice(marker.index + marker[0].length) : row.content;
    for (const [, label, number] of text.matchAll(METRIC)) {
      values.add(metricKey(label, number));
      if (values.size >= 1024) break;
    }
    for (const [number] of text.matchAll(NUMBER)) {
      values.add(number);
      if (values.size >= 2048) break;
    }
  }
  const code = row.status === 'DONE' && Number.isSafeInteger(row.exit_code) ? row.exit_code : undefined;
  const entry = { id, step, values, code, finished: step };
  const words = line.trim().split(/\s+/);
  const keys = new Set([id]);
  if (words.length <= 32) {
    for (let n = 2; n < words.length; n++) keys.add(key(words.slice(0, n).join(' ')));
    if (words.length > 2 && words[1].startsWith('-')) keys.add(key(words.slice(1).join(' ')));
    for (const word of words.slice(1)) if (/[./\\]/.test(word)) keys.add(key(word));
  }
  for (const hash of keys) {
    if (!index.has(hash)) index.set(hash, []);
    index.get(hash).push(entry);
  }
  return entry;
}

function lookup(index, fragment, before) {
  const hash = key(fragment);
  let hit, ambiguous = false;
  for (const entry of index.get(hash) ?? []) {
    if (entry.step >= before) break;
    if (hit && hit.id !== entry.id) ambiguous = true;
    if (entry.id === hash || hit?.id !== hash) hit = entry;
  }
  return !ambiguous || hit?.id === hash ? hit : undefined;
}

// Mask only verified figures in the numeric guard. In particular, a matching
// document number or pass count can never substitute for the typed exit code.
export function commandNumbers(index, before = Infinity) {
  if (!index?.size) return;
  return line => {
    if (line.length > 8192 || !/\d/.test(line)) return;
    const head = /^(?:[-*]\s+)?([^`\s：:][^`：:]{0,4095})[:：]/.exec(line.trimStart());
    let run = head && lookup(index, head[1], before);
    for (const [, fragment] of line.matchAll(/`([^`\n]{1,4096})`/g)) {
      const found = lookup(index, fragment, before);
      if (found && run && found !== run) return;
      if (found) run = found;
    }
    if (!run) return;
    let mismatch = false;
    const mask = (match, number, valid) => {
      if (!valid) mismatch = true;
      return match.slice(0, -number.length) + ' '.repeat(number.length);
    };
    const text = line.replace(EXIT, (m, n) => mask(m, n, run.finished < before && Number(n) === run.code))
      .replace(METRIC, (m, label, n) => mask(m, n, run.values.has(metricKey(label, n))));
    return { text, mismatch, values: run.values };
  };
}
