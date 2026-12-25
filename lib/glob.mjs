// A glob for one name, read the way sh, find and PowerShell read it. The only place a glob becomes a test, so that
// every guard means the same by `[^a]`, `[!a]` and `[[:digit:]]`.

const CLASSES = {
  alpha: '\\p{L}', digit: '\\d', alnum: '\\p{L}\\p{N}', upper: '\\p{Lu}', lower: '\\p{Ll}', space: '\\s', blank: ' \\t', word: '\\p{L}\\p{N}_',
  punct: '\\p{P}\\p{S}', xdigit: '\\dA-Fa-f', cntrl: '\\p{Cc}', print: '\\P{Cc}', graph: '\\p{L}\\p{M}\\p{N}\\p{P}\\p{S}',
};

// The bracket that opens at `from`: `{ source, end }`, undefined where it never closes and is a letter,
// null for one that is not read (`[[.a.]]`, `[[:nope:]]`). `open`: the places from which an earlier look came to the
// end without a `]`, and the closers it did not find. No place is looked at twice, however many `[` there are.
function bracket(text, from, open) {
  const seen = [];
  let k = from + 1, source = '[';
  if (text[k] === '!' || text[k] === '^') { source += '^'; k += 1; }
  for (const first = k; k < text.length; k += 1) {
    const ch = text[k];
    if (ch === ']' && k > first) return { source: `${source}]`, end: k };
    if (k > first) { if (open.has(k)) break; seen.push(k); }
    if (ch === '[' && /[:.=]/.test(text[k + 1] ?? '') && !open.has(text[k + 1])) {
      const close = text.indexOf(`${text[k + 1]}]`, k + 2);
      if (close === -1) open.add(text[k + 1]);
      else {
        const held = text[k + 1] === ':' && CLASSES[text.slice(k + 2, close)];
        if (!held) return null;
        source += held;
        k = close + 1;
        continue;
      }
    }
    const point = ch === '\\' && k + 1 < text.length ? text[(k += 1)] : ch;
    source += /[\\[\]^]/.test(point) || (point === '-' && ch === '\\') ? `\\${point}` : point;
  }
  for (const at of seen) open.add(at);
  return undefined;
}

// `{ test(name) }`, or null for a pattern this does not read. `*` takes a leading dot and a `/` as well: what a
// shell leaves out is for the caller. `folded`: letters in either case are one. Matched without going back more
// than one `*`, so that a pattern of many costs no more than its length times the name's.
export function globOf(text, folded = false) {
  const parts = [], open = new Set();
  for (let k = 0; k < text.length; k += 1) {
    const ch = text[k];
    if (ch === '*') { parts.push('*'); continue; }
    if (ch === '?') { parts.push(/[^]/u); continue; }
    const set = ch === '[' ? bracket(text, k, open) : undefined;
    if (set === null) return null;
    if (set) {
      try { parts.push(new RegExp(`^${set.source}$`, folded ? 'iu' : 'u')); } catch { return null; }
      k = set.end;
      continue;
    }
    const point = String.fromCodePoint(text.codePointAt(ch === '\\' && k + 1 < text.length ? (k += 1) : k)), plain = folded ? point.toLowerCase() : point;
    k += point.length - 1;
    parts.push({ test: (one) => (folded ? one.toLowerCase() : one) === plain });
  }
  return { test: (name) => {
    const letters = [...name];
    let i = 0, k = 0, star = -1, from = 0;
    while (i < letters.length) {
      if (parts[k] === '*') { star = k; from = i; k += 1; } else if (k < parts.length && parts[k].test(letters[i])) { i += 1; k += 1; } else if (star !== -1) { k = star + 1; from += 1; i = from; } else return false;
    }
    while (parts[k] === '*') k += 1;
    return k === parts.length;
  } };
}
