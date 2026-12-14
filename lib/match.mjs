// Word signals. Korean entries match as substrings; English entries match whole words
// (with common endings) so "add" does not fire on "address".

const cache = new Map();
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function englishPattern(word) {
  if (cache.has(word)) return cache.get(word);
  const lower = word.toLowerCase();
  // modify → modifies, modified; remove → removing; plan → planned, planning.
  let stem = lower;
  let tail = '(?:s|es|ed|ing)?';
  if (/[^aeiou]y$/.test(lower)) {
    stem = lower.slice(0, -1);
    tail = '(?:y|ies|ied|ying)';
  } else if (lower.endsWith('e')) {
    stem = lower.slice(0, -1);
    tail = '(?:e|es|ed|ing)';
  } else if (/(?:^|[^aeiou])[aeiou][bdgmnprt]$/.test(lower)) {
    tail = `(?:s|es|${lower.at(-1)}?ed|${lower.at(-1)}?ing)?`;
  }
  const body = escape(stem).replace(/[ -]+/g, '[\\s-]+');
  const pattern = new RegExp(`(?<![a-z0-9])${body}${tail}(?![a-z0-9])`);
  cache.set(word, pattern);
  return pattern;
}

const isAscii = (word) => /^[\x20-\x7e]+$/.test(word);

export function matchSignals(text, { ko = [], en = [] } = {}) {
  const lower = String(text).toLowerCase();
  const hits = ko.filter((word) => lower.includes(word.toLowerCase()));
  for (const word of en) if (englishPattern(word).test(lower)) hits.push(word);
  return hits;
}

// Add-on signals arrive as one mixed list; route each word by script.
export function matchMixed(text, words = []) {
  return matchSignals(text, {
    ko: words.filter((word) => !isAscii(word)),
    en: words.filter(isAscii),
  });
}

// A fragment that ends in a slash names a folder: `keys/` is the folder `keys`, not the end of
// `monkeys/`. A file-name fragment still matches inside a longer name, so `backup_id_rsa` stays
// covered by `id_rsa`. Backslashes are slashes: `C:\repo\secrets\a.txt` is in `secrets/`.
export function mentionsPath(text, fragment) {
  const part = fragment.toLowerCase().replace(/\\/g, '/');
  const folder = part.endsWith('/');
  const pattern = `${folder && /^[a-z0-9]/.test(part) ? '(?<![a-z0-9])' : ''}${escape(part)}${folder ? '' : '(?![a-z0-9_])'}`;
  return new RegExp(pattern).test(String(text).toLowerCase().replace(/\\/g, '/'));
}
