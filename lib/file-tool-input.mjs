// Parse host effects once. Policy still distinguishes shell execution, reads and writes.
const pathKey = key => /path|file|uri/i.test(key);

export function parseToolEffect(kind, args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) args = {};
  if (kind === 'command') {
    const given = args.CommandLine;
    const line = typeof given === 'string' ? given
      : Array.isArray(given) && given.every(arg => typeof arg === 'string') ? given.join(' ') : '';
    return { line, known: Boolean(line.trim()) };
  }
  const fields = Object.entries(args).filter(([key]) => pathKey(key));
  const paths = fields.filter(([, value]) => typeof value === 'string')
    .map(([, value]) => value.replace(/^file:\/\//, '')).filter(value => value.trim());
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
  const texts = Object.entries(args).filter(([key, value]) => typeof value === 'string' && !pathKey(key)).map(([, value]) => value);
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
