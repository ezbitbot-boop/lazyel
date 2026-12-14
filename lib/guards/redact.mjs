// Secret masking for what Lazyel writes down: check logs, step records and the report. A command's
// output or a `--did` line can carry a token; the run record keeps it for good and gets shared.
// Only the value is masked, so the reader still sees which key it was. From LAZYANTIGRAVITY's
// sensitive-data scrubber and lazyneon's noteData.

const MASK = '[가림]';
const RULES = [
  // Private keys, whole block.
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, () => MASK],
  // JSON Web Tokens.
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, () => MASK],
  // Well-known token shapes.
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{35}|glpat-[A-Za-z0-9_-]{20,})\b/g, () => MASK],
  // Authorization headers.
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{16,}/g, (_, scheme) => `${scheme} ${MASK}`],
  // The password of a URL that carries one: https://user:password@host.
  [/\b([a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:)[^\s/@]+@/gi, (_, front) => `${front}${MASK}@`],
  [/\b((?:password|passwd|secret|client[_-]?secret|api[_-]?key|access[_-]?key|auth[_-]?token|token)\s*[=:]\s*)(["']?)([^\s"'&,;]{4,})\2/gi, (_, key, quote) => `${key}${quote}${MASK}${quote}`],
];

export function redactSecrets(text) {
  let out = String(text ?? '');
  let count = 0;
  for (const [re, replace] of RULES) {
    out = out.replace(re, (...args) => {
      if (args[0].includes(MASK)) return args[0];
      count += 1;
      return replace(...args);
    });
  }
  return { text: out, count };
}

// Every string inside a step record, masked; the count says how many values were taken out. The
// done command is kept as written: receipts are matched to the brief by it.
export function redactRecord(value, { keep = ['cmd'] } = {}) {
  let count = 0;
  const walk = (item) => {
    if (typeof item === 'string') {
      const masked = redactSecrets(item);
      count += masked.count;
      return masked.text;
    }
    if (Array.isArray(item)) return item.map(walk);
    if (item && typeof item === 'object') return Object.fromEntries(Object.entries(item).map(([key, inner]) => [key, keep.includes(key) ? inner : walk(inner)]));
    return item;
  };
  const record = walk(value);
  return { record, count };
}
