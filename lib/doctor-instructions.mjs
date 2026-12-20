// Doctor check over the instruction files an AGY session loads: the global ~/.gemini/GEMINI.md,
// the workspace GEMINI.md and AGENTS.md, and Lazyel's own rules/AGENTS.md. It looks for the same
// directive line written twice and for one narrow contradiction shape: the same words under
// always/must in one line and under never/do-not/금지 in another. Deterministic, no model call.
// These files can hold private instructions, so the result names file:line pairs, never text.

import { closeSync, openSync, readSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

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

const keyOf = (line) => [...new Set(line.toLowerCase().split(/[^\p{L}\p{N}]+/u)
  .filter((word) => word && !FILLER.has(word)).map(stem).filter((word) => !FILLER.has(word)))].sort().join(' ');

const normal = (line) => line.replace(/^\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+/, '').replace(/\s+/g, ' ').trim().toLowerCase().replace(/[.。!;:]+$/, '');

// files: [{ label, text }] in load order. Returns file:line groups; never the text.
export function lintInstructions(files) {
  const started = Date.now();
  let lines = 0;
  let truncated = false;
  const seen = new Map();
  const polar = new Map();
  for (const { label, text } of files) {
    let fenced = false;
    const rows = text.slice(0, MAX_BYTES).split(/\r?\n/);
    if (text.length > MAX_BYTES) truncated = true;
    for (let i = 0; i < rows.length; i += 1) {
      if (lines >= MAX_LINES || Date.now() - started > MAX_MS) { truncated = true; break; }
      lines += 1;
      const raw = rows[i];
      if (/^\s*(```|~~~)/.test(raw)) { fenced = !fenced; continue; }
      if (fenced || /^\s*#/.test(raw) || /^\s*\|/.test(raw)) continue;
      const line = normal(raw);
      if (line.length < MIN_CHARS) continue;
      const at = `${label}:${i + 1}`;
      if (!seen.has(line)) seen.set(line, []);
      seen.get(line).push(at);
      const negative = NEGATIVE.test(line);
      const positive = !negative && POSITIVE.test(line);
      // A line with both words, or neither, says nothing this heuristic can weigh.
      if (negative === positive || (negative && /\balways\b|항상|반드시/i.test(line))) continue;
      const key = keyOf(line);
      if (key.split(' ').length < 2) continue;
      if (!polar.has(key)) polar.set(key, { pos: [], neg: [] });
      polar.get(key)[positive ? 'pos' : 'neg'].push(at);
    }
  }
  const duplicates = [...seen.values()].filter((at) => at.length > 1);
  const conflicts = [];
  for (const { pos, neg } of polar.values()) {
    // Load order: the earlier place first.
    for (const a of pos) for (const b of neg) conflicts.push(order(a, b, files));
  }
  return { duplicates, conflicts, truncated };
}

function order(a, b, files) {
  const rank = (at) => {
    const cut = at.lastIndexOf(':');
    return [files.findIndex((file) => file.label === at.slice(0, cut)), Number(at.slice(cut + 1))];
  };
  const [fa, la] = rank(a);
  const [fb, lb] = rank(b);
  return fa < fb || (fa === fb && la < lb) ? [a, b] : [b, a];
}

function readBounded(path) {
  let fd;
  try {
    if (!statSync(path).isFile()) return null;
    fd = openSync(path, 'r');
    const buffer = Buffer.alloc(MAX_BYTES + 1);
    const read = readSync(fd, buffer, 0, buffer.length, 0);
    return buffer.subarray(0, read).toString('utf8');
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

const listed = (items, show) => `${items.slice(0, SHOWN).map(show).join('; ')}${items.length > SHOWN ? ` 외 ${items.length - SHOWN}건` : ''}`;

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
    const text = readBounded(path);
    if (text === null) continue;
    real.add(key);
    files.push({ label, text });
  }
  const { duplicates, conflicts, truncated } = lintInstructions(files);
  const cut = truncated ? ` 크기·시간 한도에서 앞부분만 읽었다 (파일당 ${MAX_BYTES / 1024} KiB, ${MAX_LINES}줄, ${MAX_MS} ms).` : '';
  if (!duplicates.length && !conflicts.length) {
    return add('PASS', 'rules.lint', `읽는 지시 파일 ${files.length}개(${files.map((f) => f.label).join(', ')})에서 중복·상충 의심 없음.${cut}`);
  }
  const parts = [];
  if (duplicates.length) parts.push(`중복 ${duplicates.length}건: ${listed(duplicates, (at) => at.join(' = '))}`);
  if (conflicts.length) parts.push(`상충 의심 ${conflicts.length}건 (항상·반드시 / 절대·금지, 같은 말): ${listed(conflicts, ([a, b]) => `${a} vs ${b}`)}`);
  return add('WARN', 'rules.lint', `${parts.join('. ')}. 같은 지시는 한 곳에 두고 상충은 사람이 정한다. 줄 내용은 내보내지 않는다.${cut}`);
}
