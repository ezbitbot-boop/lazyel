// Interpret host file-tool arguments; authorization remains in hooks.mjs.
const stripFilePrefix = value => value.replace(/^file:\/\//, '');

export function readTargets(args) {
  return Object.values(args).filter(value => typeof value === 'string').map(stripFilePrefix);
}

// Path-like arguments only: Target in edit_file is the text being replaced, not a path.
export function writeTargets(args) {
  return Object.entries(args)
    .filter(([key, value]) => typeof value === 'string' && /path|file|uri/i.test(key))
    .map(([, value]) => stripFilePrefix(value));
}

export function hasMultiWriteShape(args) {
  return !(typeof args?.TargetFile !== 'string' || !args.TargetFile
      || !Array.isArray(args.ReplacementChunks)
      || !args.ReplacementChunks.every(chunk => typeof chunk?.ReplacementContent === 'string'
        && !Object.keys(chunk).some(key => /path|file|uri/i.test(key))));
}

// One write that is too large can stall the host's tool call (antigravity-cli #1255: a minute of
// silence, then a cut). The content is whichever text argument is not a path.
export function oversizedWrite(args, limits) {
  const bytesMax = limits?.bytes ?? 24000;
  const linesMax = limits?.lines ?? 250;
  const texts = Object.entries(args).filter(([key, value]) => typeof value === 'string' && !/path|file|uri/i.test(key)).map(([, value]) => value);
  const text = texts.sort((a, b) => b.length - a.length)[0] ?? '';
  let bytes = Buffer.byteLength(text);
  let lines = text ? text.split('\n').length : 0;
  for (const [edits, key] of [[args.Edits, 'Replacement'], [args.ReplacementChunks, 'ReplacementContent']]) {
    if (!Array.isArray(edits)) continue;
    for (const edit of edits) {
      const replacement = edit?.[key];
      if (typeof replacement !== 'string' || !replacement) continue;
      bytes += Buffer.byteLength(replacement);
      lines++;
      for (let i = replacement.indexOf('\n'); i !== -1; i = replacement.indexOf('\n', i + 1)) lines++;
    }
  }
  if (bytes > bytesMax) return `${bytes} B, 상한 ${bytesMax} B`;
  if (lines > linesMax) return `${lines}줄, 상한 ${linesMax}줄`;
  return null;
}
