import { sha256 } from '../util.mjs';

// Match whole tokens, never a path prefix (test/ is not test/price.test.mjs).
// Keep hashes and numeric tokens only, not the command or output text.
const key = text => sha256(text.trim().replace(/\s+/g, ' '));
const LABEL = String.raw`(?:\b(?:tests|total|pass(?:ed)?|fail(?:ed)?|skipped|cancelled|todo|suites)\b|통과|실패|테스트|시험)`;
const COUNT = String.raw`(\d{1,12})(?![\w%]|[.,]\d)(?:건|개)?`;
// "Tests: 1 failed, …" heads a list; it does not mean one test.
const METRIC = new RegExp(String.raw`(?<![\w.+-])${COUNT}[ \t]*(${LABEL})|(?!(?:tests|테스트|시험)[ \t]*:[ \t]*\d+[ \t]+(?:failed|passed|통과|실패))(${LABEL})[ \t]*(?:[:=][ \t]*)?${COUNT}`, 'gi');
const EXIT = /(?:종료\s*코드|\bexit[_ ]?code)\s*(?:(?:는|가|is)\s*)?(?:[:=]\s*)?`?(-?\d{1,12})(?![\w%]|[.,]\d)/gi;
const ALIASES = { passed: 'pass', 통과: 'pass', failed: 'fail', 실패: 'fail', total: 'tests', 테스트: 'tests', 시험: 'tests' };
function metricKey(firstCount, lastLabel, firstLabel, lastCount) {
  const label = (firstLabel ?? lastLabel).toLowerCase();
  return `${ALIASES[label] ?? label}:${firstCount ?? lastCount}`;
}

export const withoutPassCounts = text => text.replace(METRIC, (m, a, b, c, d) =>
  metricKey(a, b, c, d).startsWith('pass:') ? ' ' : m);

export function recordOutput(index, line, row, step) {
  if (line.length > 4096 || !line.trim()) return;
  const id = key(line);
  const values = new Set();
  if (row.status === 'DONE' && typeof row.content === 'string') {
    const marker = /^Command output:[ \t]*\r?$/m.exec(row.content);
    const text = marker ? row.content.slice(marker.index + marker[0].length) : row.content;
    for (const [, a, b, c, d] of text.matchAll(METRIC)) {
      values.add(metricKey(a, b, c, d));
      if (values.size >= 1024) break;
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
    const runs = index.get(run.id).filter(entry => entry.id === run.id && entry.step < before);
    const selected = /처음|최초|\bfirst\b/i.test(line) ? runs[0]
      : /수정\s*전|변경\s*전|이전|\bbefore\b/i.test(line) ? runs.at(-2) ?? run : run;
    let mismatch = false;
    const mask = (match, valid) => {
      if (!valid) mismatch = true;
      return ' '.repeat(match.length);
    };
    const text = line.replace(EXIT, (m, n) => mask(m, selected.finished < before && Number(n) === selected.code))
      .replace(METRIC, (m, a, b, c, d) => {
        const metric = metricKey(a, b, c, d);
        return mask(m, runs.some(entry => entry.values.has(metric)));
      });
    return { text, mismatch };
  };
}
