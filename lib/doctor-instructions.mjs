// Doctor check over the instruction files an AGY session loads: the global ~/.gemini/GEMINI.md,
// the workspace GEMINI.md and AGENTS.md, and Lazyel's own rules/AGENTS.md. It looks for the same
// directive line written twice and for one narrow contradiction shape: the same words under
// always/must in one line and under never/do-not/금지 in another. Deterministic, no model call.
// These files can hold private instructions, so the result names file:line pairs, never text.

import { closeSync, openSync, readSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fenceReader } from './guards/fences.mjs';

const MAX_BYTES = 64 * 1024; // read per file
const MAX_LINES = 3000; // over all files
const MAX_MS = 250;
const SHOWN = 8;
const MIN_CHARS = 8; // shorter lines ("Why:", "---") are layout, not directives

const NEGATIVE = /\bnever\b|\bmust\s+not\b|\bdo\s+not\b|\bdon['’]t\b|절대|금지|하지\s*마|지\s*마(?:라|세요|십시오)?(?![\p{L}])/iu;
const POSITIVE = /\balways\b|\bmust\b|항상|반드시/i;
// Polarity words and fillers carry no topic; the rest of the line is its key.
const FILLER = new Set([
  'always', 'must', 'never', 'not', 'do', 'don', 't', 'a', 'an', 'the', 'to', 'you', 'your', 'we', 'i', 'it', 'this', 'that',
  'of', 'for', 'in', 'on', 'at', 'and', 'or', 'be', 'is', 'are', 'with', 'by', 'as', 'does',
  '항상', '반드시', '절대', '절대로', '금지', '하지', '마', '마라', '마세요', '말', '거', '수', '등',
]);
const ENDINGS = ['에서', '으로', '한다', '하는', '는다', '하고', '을', '를', '이', '가', '은', '는', '에', '로', '의', '도', '다', '지', '고', '며', '면'];

// A Korean word keeps its stem: the particle or ending goes, then the last syllable's final
// consonant, so 돌린다 and 돌리는 meet at 돌리.
function stem(word) {
  if (!/^[\uac00-\ud7a3]+$/.test(word)) return word;
  let out = word;
  const ending = ENDINGS.find((end) => out.length > end.length && out.endsWith(end));
  if (ending) out = out.slice(0, -ending.length);
  const last = out.charCodeAt(out.length - 1) - 0xac00;
  return out.slice(0, -1) + String.fromCharCode(0xac00 + last - (last % 28));
}

// Direction words make order part of the meaning: "copy from staging to production" and "never
// copy from production to staging" do not contradict. Such a line keeps its words in order.
const DIRECTION = /\b(?:from|to|into|onto)\b|→|->|←|<-|에서|으로/i;
// Arrows carry the direction too: → and -> become one token, ← and <- another, kept in place.
const words = (line) => line.toLowerCase().replace(/→|->/g, ' \u0001r ').replace(/←|<-/g, ' \u0001l ')
  .split(/[^\p{L}\p{N}\u0001]+/u).filter(Boolean).map((word) => word.replace('\u0001', '>'));
function keyOf(line) {
  if (DIRECTION.test(line)) return `> ${words(line).filter((word) => word === 'to' || word.startsWith('>') || !FILLER.has(word)).join(' ')}`;
  return [...new Set(words(line).filter((word) => !FILLER.has(word)).map(stem).filter((word) => !FILLER.has(word)))].sort().join(' ');
}

const normal = (line) => line.replace(/^\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+/, '').replace(/\s+/g, ' ').trim().toLowerCase().replace(/[.。!;:]+$/, '');

// A place in the input: file index in load order, then line. Kept as numbers until shown.
const at = (files, [file, line]) => `${files[file].label}:${line}`;
const before = ([fa, la], [fb, lb]) => fa < fb || (fa === fb && la < lb);

// Positions are kept up to the sample size; the rest is counted.
function note(group, place) {
  group.count += 1;
  if (group.at.length < SHOWN) group.at.push(place);
}

function bounded(text) {
  if (Buffer.byteLength(text) <= MAX_BYTES) return { text, cut: false };
  return { text: Buffer.from(text).subarray(0, MAX_BYTES).toString('utf8'), cut: true };
}

// files: [{ label, text, truncated? }] in load order. Returns file:line samples and counts; never the text.
export function lintInstructions(files) {
  const started = Date.now();
  const late = () => Date.now() - started > MAX_MS;
  let lines = 0;
  let truncated = false;
  const seen = new Map();
  const polar = new Map();
  files.forEach((file, index) => {
    const { text, cut } = bounded(file.text);
    if (cut || file.truncated) truncated = true;
    const fenced = fenceReader({ deep: true });
    const rows = text.split(/\r?\n/);
    for (let i = 0; i < rows.length; i += 1) {
      if (lines >= MAX_LINES || late()) { truncated = true; break; }
      lines += 1;
      const raw = rows[i];
      // Headings, table rows and labels that introduce what follows ("Example usage:") are layout.
      if (fenced(raw) || /^\s*#/.test(raw) || /^\s*\|/.test(raw) || /[:：]\s*$/.test(raw)) continue;
      const line = normal(raw);
      if (line.length < MIN_CHARS) continue;
      const place = [index, i + 1];
      if (!seen.has(line)) seen.set(line, { at: [], count: 0 });
      note(seen.get(line), place);
      const negative = NEGATIVE.test(line);
      const positive = !negative && POSITIVE.test(line);
      // A line with both words, or neither, says nothing this heuristic can weigh.
      if (negative === positive || (negative && /\balways\b|항상|반드시/i.test(line))) continue;
      const key = keyOf(line);
      if (key.replace(/^> /, '').split(' ').length < 2) continue;
      if (!polar.has(key)) polar.set(key, { pos: { at: [], count: 0 }, neg: { at: [], count: 0 } });
      note(polar.get(key)[positive ? 'pos' : 'neg'], place);
    }
  });
  const groups = [...seen.values()].filter((group) => group.count > 1);
  const duplicates = groups.map((group) => ({ at: group.at.map((place) => at(files, place)), count: group.count }));
  // Pairs are counted by multiplication; only the shown sample is built.
  let conflictCount = 0;
  const conflicts = [];
  for (const { pos, neg } of polar.values()) {
    conflictCount += pos.count * neg.count;
    for (const a of pos.at) {
      if (conflicts.length >= SHOWN || late()) break;
      for (const b of neg.at) {
        if (conflicts.length >= SHOWN) break;
        conflicts.push(before(a, b) ? [at(files, a), at(files, b)] : [at(files, b), at(files, a)]);
      }
    }
  }
  return { duplicates, duplicateCount: duplicates.length, conflicts, conflictCount, truncated };
}

// Reads at most MAX_BYTES; one byte more tells whether the file went on.
function readBounded(path) {
  let fd;
  try {
    if (!statSync(path).isFile()) return null;
    fd = openSync(path, 'r');
    const buffer = Buffer.alloc(MAX_BYTES + 1);
    const read = readSync(fd, buffer, 0, buffer.length, 0);
    return { text: buffer.subarray(0, Math.min(read, MAX_BYTES)).toString('utf8'), truncated: read > MAX_BYTES };
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

const listed = (items, total, show) => `${items.slice(0, SHOWN).map(show).join('; ')}${total > SHOWN ? ` 외 ${total - SHOWN}건` : ''}`;

export function checkInstructions({ root, workspace, env }, add) {
  const userHome = env.HOME || env.USERPROFILE || homedir();
  const candidates = [
    ['~/.gemini/GEMINI.md', join(userHome, '.gemini', 'GEMINI.md')],
    ['GEMINI.md', join(workspace, 'GEMINI.md')],
    ['AGENTS.md', join(workspace, 'AGENTS.md')],
    ['rules/AGENTS.md (Lazyel)', join(root, 'rules', 'AGENTS.md')],
  ];
  const real = new Set();
  const files = [];
  for (const [label, path] of candidates) {
    let key;
    try { key = realpathSync.native(path); } catch { continue; }
    if (real.has(key)) continue;
    const read = readBounded(path);
    if (read === null) continue;
    real.add(key);
    files.push({ label, ...read });
  }
  const { duplicates, duplicateCount, conflicts, conflictCount, truncated } = lintInstructions(files);
  const over = files.filter((file) => file.truncated).map((file) => file.label);
  const cut = truncated ? ` 크기·시간 한도에서 앞부분만 읽었다${over.length ? ` (${over.join(', ')})` : ''} (파일당 ${MAX_BYTES / 1024} KiB, ${MAX_LINES}줄, ${MAX_MS} ms).` : '';
  if (!duplicateCount && !conflictCount) {
    return add('PASS', 'rules.lint', `읽는 지시 파일 ${files.length}개(${files.map((f) => f.label).join(', ')})에서 중복·상충 의심 없음.${cut}`);
  }
  const parts = [];
  if (duplicateCount) parts.push(`중복 ${duplicateCount}건: ${listed(duplicates, duplicateCount, ({ at, count }) => `${at.join(' = ')}${count > at.length ? ` 외 ${count - at.length}곳` : ''}`)}`);
  if (conflictCount) parts.push(`상충 의심 ${conflictCount}건 (항상·반드시 / 절대·금지, 같은 말): ${listed(conflicts, conflictCount, ([a, b]) => `${a} vs ${b}`)}`);
  return add('WARN', 'rules.lint', `${parts.join('. ')}. 같은 지시는 한 곳에 두고 상충은 사람이 정한다. 줄 내용은 내보내지 않는다.${cut}`);
}
