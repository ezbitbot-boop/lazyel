import {evidenceReader} from './evidence-input.mjs';
import {bytes,sha256,UsageError} from './util.mjs';

// K08: hand back the lines a question needs from a long output, and how much was left out.
// The whole readable file is scanned on disk; only returned sections reach the model. A log
// whose end was never read and shows no failure is "undetermined", never a pass.
const FAILURE = [
  /^\s*not ok\b/,
  // `FAIL 0, WARN 1` counts none. `ERROR: 0 is not a port` goes on, and is a failure.
  // In `0 failed 12 passed` the number in front is its own.
  /(?<!\b0[ \t]{1,8})\b(?:FAIL(?:ED|URE|ING)?|ERROR)\b(?![ \t]{0,8}[:=]?[ \t]{0,8}0[ \t]{0,8}(?:[,;|)\]]|$))|\bERR!/,
  /\b[1-9]\d*\s+(?:failed|failing|failures?|errors?)\b/i,
  /(?<!\b0[ \t]{1,8})\b(?:fail(?:ed|ures?)?|errors?)\b\s*[:=]?\s*[1-9]\d*\b/i,
  /^\s*(?:[\w$]+\.)*[\w$]*(?:Error|Exception)\b(?::|\s|$)/,
  /^\s*(?:error|fatal)(?:\[\w+\])?:/i,
  /\bTraceback \(most recent call last\)|\bpanic:|\bSegmentation fault\b|[\u2716\u2717](?!\s*0\b)/,
  /\bexit(?:ed)?(?: with)? (?:code|status) [1-9]\d*/i,
];
const LINE_BYTES = 1024;
const isFailure = line => FAILURE.some(r => r.test(line));
const int = (value, name, min, max, fallback) => {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new UsageError(`excerpt --${name}: ${min}..${max} 정수`);
  return n;
};
// A long single line keeps its head; the cut is counted as omitted, not hidden.
function shown(line, limit) {
  const length = bytes(line);
  if (length <= Math.min(LINE_BYTES,limit)) return {text:line, source:length};
  const notice = n => ` …(+${n} B)`;
  const cap = Math.min(LINE_BYTES,limit-bytes(notice(length)));
  const head = new TextDecoder('utf-8',{ignoreBOM:true}).decode(Buffer.from(line).subarray(0,cap),{stream:true});
  const source = bytes(head);
  return {text:head+notice(length-source), source};
}
const sample = list => list.length <= 20 ? list : [...list.slice(0,10), ...list.slice(-10)];

export function excerptLog(ctx, file, options = {}) {
  const context = int(options.context,'context',0,20,2), tail = int(options.tail,'tail',1,50,5);
  const maxBytes = int(options.maxBytes,'max-bytes',256,65536,4096);
  let grep = null;
  if (options.grep !== undefined) {
    if (typeof options.grep !== 'string' || !options.grep || options.grep.length > 200) throw new UsageError('excerpt --grep: 1..200자 정규식');
    try { grep = new RegExp(options.grep,'i'); } catch { throw new UsageError('excerpt --grep: 정규식이 아니다'); }
  }
  const input = evidenceReader(ctx,{prefix:true})(file);
  if (!input) throw new UsageError(`excerpt: 작업 폴더 안의 보호되지 않은 UTF-8 파일이 아니다: ${file}`);
  const complete = input.ok;
  const lines = input.text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  const plain = lines.map(l => l.replace(/\r$/,''));
  const failures = [], asked = [];
  plain.forEach((line,i) => {
    const clean = line.replace(/\x1b\[[0-9;:]*m/g,'');
    const cut = !complete && i === plain.length-1 && !input.text.endsWith('\n');
    if (isFailure(cut ? clean.replace(/(?<!\S)\S+$/, '') : clean)) failures.push(i);
    if (grep?.test(line)) asked.push(i);
  });

  // Priority: the end, the first and last failure, other failures, then the asked-for lines.
  const windows = [[Math.max(0,lines.length-tail), lines.length-1]];
  const around = i => [Math.max(0,i-context), Math.min(lines.length-1,i+context)];
  if (failures.length) windows.push(around(failures[0]), around(failures.at(-1)));
  for (const i of [...failures.slice(1,-1), ...asked]) windows.push(around(i));
  const nl = i => i < lines.length - 1 || input.text.endsWith('\n') ? 1 : 0;
  const display = lines.map((line,i) => shown(line,maxBytes-nl(i)));
  const kept = new Set(), size = i => bytes(display[i].text) + nl(i);
  let used = 0, dropped = 0;
  for (const [index,[from,to]] of windows.entries()) {
    const add = [];
    for (let i = from; i <= to; i++) if (!kept.has(i)) add.push(i);
    const cost = add.reduce((s,i) => s + size(i), 0);
    // The end is always returned, newest lines first, even when one line fills the budget.
    if (index === 0 && cost > maxBytes) {
      for (const i of add.reverse()) { if (used + size(i) > maxBytes) break; kept.add(i); used += size(i); }
      continue;
    }
    if (used + cost > maxBytes) { dropped++; continue; }
    for (const i of add) kept.add(i);
    used += cost;
  }

  // Contiguous runs: returned sections, and the byte size of each line range left out.
  const sections = [], omitted = [];
  let returnedBytes = 0;
  for (let i = 0; i < lines.length;) {
    const inside = kept.has(i);
    let j = i, gap = 0;
    for (; j < lines.length && kept.has(j) === inside; j++) {
      if (inside) returnedBytes += display[j].source + nl(j);
      else gap += bytes(lines[j]) + nl(j);
    }
    if (inside) sections.push({startLine:i+1, endLine:j, text:display.slice(i,j).map(l => l.text).join('\n')});
    else omitted.push({startLine:i+1, endLine:j, bytes:gap});
    i = j;
  }
  return {
    feature:'K08', file, fingerprint:complete ? sha256(input.text) : null,
    totalBytes:input.totalBytes, readBytes:input.readBytes, unreadBytes:input.totalBytes - input.readBytes,
    totalLines:complete ? lines.length : null, tailRead:complete,
    verdict:failures.length ? 'failure' : complete ? 'no-failure-marker' : 'undetermined',
    failures:{count:failures.length, lines:sample(failures).map(i => i+1)},
    matches:grep ? {pattern:options.grep, count:asked.length, lines:sample(asked).map(i => i+1)} : null,
    returnedBytes, omittedBytes:input.totalBytes - returnedBytes, droppedWindows:dropped, sections, omitted,
  };
}
