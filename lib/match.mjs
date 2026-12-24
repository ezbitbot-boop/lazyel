// Word signals. Korean entries match as substrings, and a space in one is optional, as it is in
// Korean writing ("개인 정보" is also "개인정보"); English entries match whole words (with common
// endings) so "add" does not fire on "address". Text is composed first: a name copied from macOS
// arrives with its syllables taken apart (NFD) and would match no Korean entry.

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
const plain = (text) => String(text).normalize('NFC').toLowerCase();

function koreanPattern(word) {
  if (!cache.has(word)) cache.set(word, new RegExp(escape(plain(word)).replace(/ +/g, '\\s*')));
  return cache.get(word);
}

export function matchSignals(text, { ko = [], en = [] } = {}) {
  const lower = plain(text);
  const hits = ko.filter((word) => koreanPattern(word).test(lower));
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

// `process.env` and `import.meta.env` are code, not the file `.env`. Behind a folder they are a file
// name again, so a resolved path is always read as a path.
const ENV_OBJECT = '(?<!(?<![\\w./-])(?:process|import\\.meta))';

// A fragment that ends in a slash names a folder: `keys/` is the folder `keys`, not the end of
// `monkeys/`. A file-name fragment still matches inside a longer name, so `backup_id_rsa` stays
// covered by `id_rsa`. Backslashes are slashes: `C:\repo\secrets\a.txt` is in `secrets/`.
// `name:비밀번호` is a file whose whole name is that: bare, or with the ending of a note, a list or a
// setting (`비밀번호.txt`, `비밀번호 목록.xlsx`, `API_KEY`), and not code or a page about it
// (`password.ts`, `password-reset.md`, `locales/ko/password.json`).
export const NAMED = 'name:';
const NOTE_ENDING = '(?:txt|csv|tsv|xlsx?|docx?|hwpx?|pdf|rtf|numbers|pages|key|env|ini|cfg|conf|ya?ml)';
export function mentionsPath(text, fragment) {
  if (fragment.startsWith(NAMED)) {
    const name = escape(plain(fragment.slice(NAMED.length))).replace(/[ _-]/g, '[ _-]?');
    return new RegExp(`(?:^|/)${name}(?:[ _-]?(?:목록|모음|정리|메모|list|\\d{1,4}))?(?:\\.${NOTE_ENDING})?$`).test(plain(text).replace(/\\/g, '/'));
  }
  const part = plain(fragment).replace(/\\/g, '/');
  const folder = part.endsWith('/');
  const before = part === '.env' ? ENV_OBJECT : folder && /^[a-z0-9]/.test(part) ? '(?<![a-z0-9])' : '';
  return new RegExp(`${before}${escape(part)}${folder ? '' : '(?![a-z0-9_])'}`).test(plain(text).replace(/\\/g, '/'));
}
