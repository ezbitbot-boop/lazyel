import { stripVTControlCharacters } from 'node:util';
import { sha256 } from '../util.mjs';
import { LINE_MAX } from './transcript-text.mjs';

// Match whole tokens, never a path prefix (test/ is not test/price.test.mjs).
// Keep hashes and numeric tokens only, not the command or output text.
const key = text => sha256(text.trim().replace(/\s+/g, ' '));
// mocha counts `passing` and `failing`, JUnit `Tests run:` and `Failures:`, RSpec `examples` and `failures`.
const PASS = 'pass(?:ed|ing)?', FAIL = 'fail(?:ed|ing|ures?)?';
const LABEL = String.raw`(?:\b(?:tests(?: run)?|total|${PASS}|${FAIL}|skipped|errors?|cancelled|todo|suites|examples)\b|통과|성공|실패|건너뜀|오류|테스트|시험)`;
// A line that goes on with the result of the command named on the line before.
const TOTAL = String.raw`(?<![가-힣])(?:총|전체|모두|합계)(?=입니다|이다|[^가-힣]|$)`;
const RESULT_START = new RegExp(String.raw`^\s*(?:[-*]\s+)?(?:출력\s*[:：]\s*)?[\`(]*(?:실행\s*)?(?:종료\s*코드|exit[_ ]?code|${LABEL}|${TOTAL}|\d+\s*(?:${PASS}|${FAIL}|통과|실패))`, 'i');
const UNIT = String.raw`(?:건|개(?!월)의?|cases?\b|tests?\b)`;
const INTEGER = String.raw`(?:\d{1,3}(?:,\d{3}){1,3}|\d{1,12})`;
const COUNT = String.raw`(${INTEGER})(?![\w%]|[.,]\d|[ \t]*(?:%|원|명|초|개월|kg\b|ms\b))(?:[ \t]*${UNIT}(?:이|가|은|는)?)?`;
// "Tests: 1 failed, …" heads a list; it does not mean one test.
// Require a count unit for bare Korean totals: '총 3개월' isn't a test total.
const METRIC = new RegExp(String.raw`(?<![\w.+-]|\d,)${COUNT}[ \t]*(${LABEL}|${TOTAL})|(?!(?:tests|테스트|시험)[ \t]*:[ \t]*${INTEGER}[ \t]+(?:failed|passed|통과|실패))(${LABEL}|${TOTAL}(?=[ \t]*${INTEGER}[ \t]*${UNIT}))[ \t]*(?:[:=][ \t]*)?${COUNT}`, 'gi');

// In “4 of 164 tests failed” it is 4, not 164, that failed. Keep both
// labels in the same summary match; they cannot come from separate runs.
const OF_TESTS = new RegExp(String.raw`(?<![\w.+-]|\d,)(${INTEGER})\s+(?:out\s+)?of\s+(${INTEGER})\s+(?:tests?|cases?)\s+(${PASS}|${FAIL}|skipped)\b`, 'gi');
const OF_KO = new RegExp(String.raw`(?<![\w.+-]|\d,)(${INTEGER})\s*(?:개|건)\s*(?:중|가운데)\s*(?=${INTEGER}\s*(?:개|건)(?:이|가|은|는)?\s*(?:통과|성공|실패|건너뜀)|(?:실패|통과)(?:는|가)?\s*\d)`, 'g');
const FRACTION = new RegExp(String.raw`(?<![\w.+/-]|\d,)(${INTEGER})\s*/\s*(${INTEGER})\s*(?:tests?\s+)?(통과|성공|실패|passed\b|failed\b)`, 'gi');
const ALL_PASSED = new RegExp(String.raw`(?<![\w.+-]|\d,)(${INTEGER})\s*(?:(?:개(?:의)?|건)(?:이|가|은|는)?\s*(?:테스트(?:가)?\s*)?(?:전부|모두)\s*(?:통과|성공)|tests?\s+and\s+all\s+passed\b)`, 'gi');
const EXECUTED = new RegExp(String.raw`(?<![\w.+-]|\d,)(${INTEGER})\s*(?:개|건)\s*실행(?=[,，;])`, 'g');
function labeledCounts(text) {
  return text.replace(OF_TESTS, '$1 tests $3, total $2')
    .replace(FRACTION, '$1 tests $3, total $2')
    .replace(ALL_PASSED, 'total $1, pass $1')
    .replace(EXECUTED, 'total $1')
    .replace(OF_KO, 'total $1, ')
    .replace(/(통과|실패)(?:는|가)\s*(?=\d)/g, '$1 ');
}
const EXIT = /(?:종료\s*코드|\bexit[_ ]?code)\s*(?:(?:는|가|is)\s*)?(?:[:=]\s*)?`?(-?\d{1,12})(?![\w%]|[.,]\d)/gi;
const ALIASES = { passed: 'pass', passing: 'pass', 통과: 'pass', failed: 'fail', failing: 'fail', failure: 'fail', failures: 'fail', 실패: 'fail',
  성공: 'pass', 건너뜀: 'skipped', 오류: 'errors', error: 'errors', 합계: 'tests',
  total: 'tests', 'tests run': 'tests', examples: 'tests', 테스트: 'tests', 시험: 'tests', 총: 'tests', 전체: 'tests', 모두: 'tests' };
function metricKey(firstCount, lastLabel, firstLabel, lastCount) {
  const label = (firstLabel ?? lastLabel).toLowerCase();
  return `${ALIASES[label] ?? label}:${(firstCount ?? lastCount).replaceAll(',', '')}`;
}

function addOutcomeTotal(group, passedOnly) {
  let total = 0, pass = false, fail = false;
  for (const metric of group) {
    const [name, count] = metric.split(':');
    if (name === 'pass') pass = true;
    else if (name === 'fail') fail = true;
    else if (name !== 'skipped' && name !== 'errors') return; // includes explicit tests
    total += Number(count);
  }
  if (pass && passedOnly && group.size === 1) {
    group.add('fail:0');
    fail = true;
  }
  if (pass && fail) group.add(`tests:${total}`);
}

export function recordOutput(index, line, row, step, deadline) {
  if (Date.now() > deadline) return null;
  if (line.length > 4096 || !line.trim()) return;
  const id = key(line);
  // One summary of a run: a label that comes again starts the next one, so the class line and
  // the `Results:` line of JUnit are two, and the three lines of node --test are one.
  const groups = [];
  if (row.status === 'DONE' && typeof row.content === 'string') {
    const marker = /^Command output:[ \t]*\r?$/m.exec(row.content);
    const body = marker ? row.content.slice(marker.index + marker[0].length) : row.content;
    // A colour code right before a count (`\x1b[32m12 passed`) would join it to a word.
    const text = body.includes('\u001b') ? stripVTControlCharacters(body) : body;
    // Vitest prints two breakdowns with the same labels. The first counts
    // files, not cases. Do not infer a case count from the file line.
    const outcomes = text.replace(/^[ \t]*(Test Files|Tests)[ \t]+(?=\d+ (?:failed|passed|skipped)\b)([^\r\n]*\(\d+\))[ \t]*\r?$/gim,
      (_, label, counts) => /^tests$/i.test(label) ? counts : '');
    let scanned = 0, labels;
    for (const [, a, b, c, d] of labeledCounts(outcomes).matchAll(METRIC)) {
      const metric = metricKey(a, b, c, d);
      const label = metric.slice(0, metric.lastIndexOf(':'));
      if (!labels || labels.has(label)) {
        labels = new Set();
        groups.push(new Set());
      }
      labels.add(label);
      groups.at(-1).add(metric);
      if (++scanned >= 1024) break;
      if (scanned % 64 === 0 && Date.now() > deadline) return null;
    }
    const passedOnly = row.exit_code === 0 && groups.length === 1 &&
      /^[ \t]*(?:=+[ \t]*)?[\d,]+ passed in \d+(?:\.\d+)?s[ \t]*(?:=+[ \t]*)?\r?$/m.test(text);
    for (const group of groups) addOutcomeTotal(group, passedOnly);
  }
  if (Date.now() > deadline) return null;
  const code = row.status === 'DONE' && Number.isSafeInteger(row.exit_code) ? row.exit_code : undefined;
  const entry = { id, step, groups, code, finished: step };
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

// "15 tests passed" is a count, not a verdict, only if the named test's
// actual summary reports that count *and* failures. A bare "passed", an
// unobserved run or an "all" qualifier must still go through the run guard.
const COUNTED = new RegExp(String.raw`\d[ \t]*${UNIT}`, 'i');
export function verifiedSubset(clause, output) {
  if (!output?.code || !/\bpassed\b/i.test(clause) || /\b(?:all|every|entire)\b|모두|전부|전체/i.test(clause)) return false;
  const named = /`([^`]+)`/.exec(clause);
  if (!named || key(named[1]) !== output.id) return false;
  const result = labeledCounts(clause.slice(named.index + named[0].length));
  const match = result.matchAll(METRIC).next().value;
  if (!match || !COUNTED.test(match[0]) || !/\bpassed\b/i.test(match[0])) return false;
  const rest = clause.slice(0, named.index) + result.slice(0, match.index) + result.slice(match.index + match[0].length);
  if (/\b(?:pass(?:ed|es|ing)?|green|ok|succeeded|successful|completed)\b|성공|통과|완료/i.test(rest)) return false;
  const metric = metricKey(...match.slice(1));
  return output.groups.some(group => group.has(metric) && [...group].some(item => /^fail:[1-9]/.test(item)));
}

// Mask only verified figures in the numeric guard. In particular, a matching
// document number or pass count can never substitute for the typed exit code.
export function commandNumbers(index, before = Infinity) {
  if (!index?.size) return;
  let carry;
  // The same command may be named twice on one line. Keep one candidate
  // set per command so even separated counts must agree on one invocation,
  // and within it on one summary: `groups` are the summaries still in play.
  function check(part, run, candidates, prior) {
    const all = index.get(run.id).filter(entry => entry.id === run.id && entry.step < before);
    const continuation = prior?.run === run && !/(?:수정|변경)\s*(?:전|후)|처음|최초|이전|\b(?:before|after|first)\b/i.test(part);
    const first = /처음|최초|\bfirst\b/i.test(part);
    const previous = /수정\s*전|변경\s*전|이전|\bbefore\b/i.test(part);
    const selected = first ? all[0] : previous ? all.at(-2) ?? run : continuation ? prior.selected : run;
    let matches = candidates.get(run) ?? (continuation ? prior.matches : all.map(entry => ({ entry, groups: entry.groups })));
    if (first || previous) matches = matches.filter(({ entry }) => entry === selected);
    const text = labeledCounts(part).replace(EXIT, (m, n) => {
      matches = matches.filter(({ entry }) => entry === selected && entry.finished < before && entry.code === Number(n));
      return ' '.repeat(m.length);
    }).replace(METRIC, (m, a, b, c, d) => {
      const metric = metricKey(a, b, c, d);
      matches = matches.flatMap(({ entry, groups }) => {
        const left = groups.filter(group => group.has(metric));
        return left.length ? [{ entry, groups: left }] : [];
      });
      return ' '.repeat(m.length);
    });
    candidates.set(run, matches);
    return { text, selected };
  }
  return (line, number) => {
    const prior = carry && carry.number + 1 === number ? carry : undefined;
    carry = undefined;
    if (line.length > LINE_MAX || (!prior && !/[`:\d]/.test(line))) return;
    const names = /`([^`\n]{1,4096})`|(?:^|(?<=[;,]))\s*(?:[-*]\s+)?([^`\s：:,;][^`：:,;]{0,4095})[:：]/g;
    let start = 0, run, text = '', candidates;
    for (const match of line.matchAll(names)) {
      const found = lookup(index, match[1] ?? match[2], before);
      if (!found) continue;
      candidates ??= new Map();
      if (run) {
        text += check(line.slice(start, match.index), run, candidates).text;
        start = match.index;
      }
      run = found;
    }
    if (!run && prior && RESULT_START.test(line)) {
      run = prior.run;
      candidates = new Map();
    }
    if (!run) return;
    const hasExit = /종료\s*코드|\bexit[_ ]?code\b/i.test(line);
    const startsResult = hasExit && (prior?.hasExit || /(?:pass|fail|tests|통과|실패)/i.test(line));
    const result = check(line.slice(start), run, candidates, startsResult ? undefined : prior);
    text += result.text;
    for (const matches of candidates.values()) if (!matches.length) return { text, mismatch: true };
    if (candidates.size === 1) carry = { number, run, matches: candidates.get(run), selected: result.selected,
      hasExit: hasExit || (prior?.run === run && prior.hasExit) };
    return { text, mismatch: false };
  };
}
