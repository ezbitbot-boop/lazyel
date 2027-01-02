// Parse host effects once. Policy still distinguishes shell execution, reads and writes.
import { calledLine } from './contained.mjs';

const pathKey = key => /path|file|uri/i.test(key);

// The path in a `file://` URL: percent-encoded there (`%20`, Korean), unlike in a plain path, and
// before a drive letter it has a slash of its own.
function urlPath(value) {
  if (!/^file:\/\//i.test(value)) return value;
  const path = value.replace(/^file:\/\/(?:localhost(?=\/))?/i, '').replace(/^\/(?=[A-Za-z]:[\\/])/, '');
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

export function parseToolEffect(kind, args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) args = {};
  if (kind === 'command') {
    const given = args.CommandLine;
    const line = typeof given === 'string' ? given
      : Array.isArray(given) && given.every(arg => typeof arg === 'string') ? given.join(' ') : '';
    return { line: calledLine(line), known: Boolean(line.trim()) };
  }
  // `EmptyFile: true` is a switch, not a path that cannot be read.
  const fields = Object.entries(args).filter(([key, value]) => pathKey(key) && typeof value !== 'boolean');
  const paths = fields.filter(([, value]) => typeof value === 'string')
    .map(([, value]) => urlPath(value)).filter(value => value.trim());
  return { paths, known: paths.length > 0 && paths.length === fields.length };
}

export function hasMultiWriteShape(args) {
  return !(typeof args?.TargetFile !== 'string' || !args.TargetFile
      || !Array.isArray(args.ReplacementChunks)
      || !args.ReplacementChunks.every(chunk => typeof chunk?.ReplacementContent === 'string'
        && !Object.keys(chunk).some(pathKey)));
}

// One write that is too large can stall the host's tool call (antigravity-cli #1255: a minute of
// silence, then a cut). The content is whichever text argument is not a path.
export function oversizedWrite(args, limits) {
  const bytesMax = limits?.bytes ?? 24000;
  const linesMax = limits?.lines ?? 250;
  // What an edit takes out (`TargetContent`, `OldString`) is not written.
  const texts = Object.entries(args).filter(([key, value]) => typeof value === 'string' && !pathKey(key) && !/^(?:target|old)/i.test(key)).map(([, value]) => value);
  const text = texts.sort((a, b) => b.length - a.length)[0] ?? '';
  let bytes = Buffer.byteLength(text);
  // The `\n` that ends the last line starts no other.
  const lineCount = (part) => {
    let count = part && !part.endsWith('\n') ? 1 : 0;
    for (let i = part.indexOf('\n'); i !== -1; i = part.indexOf('\n', i + 1)) count++;
    return count;
  };
  let lines = lineCount(text);
  for (const [edits, key] of [[args.Edits, 'Replacement'], [args.ReplacementChunks, 'ReplacementContent']]) {
    if (!Array.isArray(edits)) continue;
    for (const edit of edits) {
      const replacement = edit?.[key];
      if (typeof replacement !== 'string' || !replacement) continue;
      bytes += Buffer.byteLength(replacement);
      lines += lineCount(replacement);
    }
  }
  if (bytes > bytesMax) return `${bytes} B, 상한 ${bytesMax} B`;
  if (lines > linesMax) return `${lines}줄, 상한 ${linesMax}줄`;
  return null;
}

// Estimate only writes we can reconstruct. In particular a replacement's
// new fragment is not the whole file. Ambiguous or overlapping edits have
// no reliable size until the host applies them.
function proposedText(before, { name, args }) {
  if (name === 'write_to_file') return args.CodeContent;
  if (name === 'write_file') return args.Content;
  const chunks = args.ReplacementChunks ?? args.Edits ?? [args];
  if (!Array.isArray(chunks) || !chunks.length || chunks.length > 100) return;
  const edits = [];
  for (const chunk of chunks) {
    const from = chunk?.TargetContent ?? chunk?.Target ?? chunk?.OldString;
    const to = chunk?.ReplacementContent ?? chunk?.Replacement ?? chunk?.NewString;
    if (typeof from !== 'string' || !from || typeof to !== 'string') return;
    const at = before.indexOf(from);
    if (at < 0 || before.indexOf(from, at + 1) >= 0) return;
    edits.push({ at, end: at + from.length, to });
  }
  edits.sort((a, b) => a.at - b.at);
  let text = '', cursor = 0;
  for (const { at, end, to } of edits) {
    if (at < cursor) return;
    text += before.slice(cursor, at) + to;
    cursor = end;
  }
  return text + before.slice(cursor);
}

function lineCount(text) {
  let lines = text && !text.endsWith('\n') ? 1 : 0;
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) lines++;
  return lines;
}

export function largeRemoval(before, call, path) {
  const after = proposedText(before, call);
  if (typeof after !== 'string' || before === after) return;
  const lines = lineCount(before), left = lineCount(after);
  if (lines >= 10 && left * 5 <= lines * 3) return `${lines}줄 → ${left}줄`;
  const headings = /\.(?:md|mdx|markdown)$/i.test(path);
  const pattern = headings ? /^ {0,3}#{1,6}[ \t]+\S/gm
    : /^[ \t]*(?:export[ \t]+)?(?:async[ \t]+)?(?:function|def|func|fn)[ \t]+[\w$]+/gm;
  const count = before.match(pattern)?.length ?? 0;
  if (count < 2) return;
  const remaining = after.match(pattern)?.length ?? 0;
  if (count - remaining >= 2 && remaining * 5 <= count * 3) {
    return `${headings ? '제목' : '함수'} ${count}개 → ${remaining}개`;
  }
}
