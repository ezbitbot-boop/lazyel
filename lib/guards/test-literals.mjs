// Source code written for the visible tests: an added line that compares with a value those tests feed in
// (`if (n === 7919) return 104729`), or a table keyed on it. A constant the task itself needs looks the same, so
// this is a warning for the reader and never a verdict. What anyone might write is passed over: round and well-known
// numbers, single words, names of formats, values the task states or a file outside the tests already holds.
// The rule idea is Truthgate's R7 and testwire's TW010 (both MIT); no code of either is used.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDependencyLock } from '../filekind.mjs';
import { runGit } from '../run.mjs';
import { literalsOf } from './test-cases.mjs';
import { TEST_DATA, atBase, isTestText } from './tests-audit.mjs';

const LIT = String.raw`("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\`[^\`$\\]*\`|-?(?<![\w.])\d[\d_]*(?:\.\d+)?(?![\w.]))`;
const EQUALS = String.raw`(?<![<>=!])[!=]==?`;
const COMPARED = [
  new RegExp(String.raw`(?:${EQUALS}|\bis(?:\s+not)?\b|\.(?:equals|eql\?)\()\s*${LIT}`, 'g'),
  new RegExp(String.raw`${LIT}\s*(?:${EQUALS}|\.equals\()`, 'g'),
];
const BRANCH = /^\s*(?:case|when)\s+(.+?)(?::|\bthen\b|=>|->|$)/;
const MEMBER = [/\bin\s*[([{]([^)\]}]*)[)\]}]/g, /\[([^\]]*)\]\s*\.(?:includes|contains|include\?)\(/g];
// A key with what stands beside it: `'2 + 3': 5`, `7919 => 104729`, `['a b c', 3]`, `known['a b c'] = 3`.
const KEYED = [
  new RegExp(String.raw`(?:^|[{,(|])\s*${LIT}\s*(?::(?!:)|=>|->)\s*(.+)`, 'g'),
  new RegExp(String.raw`(?:^|[[,(])\s*\[\s*${LIT}\s*,\s*([^\]]+)\]`, 'g'),
  new RegExp(String.raw`\w\[\s*${LIT}\s*\]\s*=(?![=>])\s*(.+)`, 'g'),
];
// What stands on the other side names a code, a kind or a protocol field: its values come from a specification.
const FIELD = /(?:code|errno|status|state|type|kind|role|event|message|msg|reason|method|version|port|year|header|mime|encoding|charset|locale|lang|language|magic|signature)\s*(?:\)|\(\))?\s*$/i;
const NOTE = /^\s*(?:\/\/|#|\/?\*)|\bassert/;
const EXAMPLES = /(?:^|\/)(?:examples?|demos?|seeds?|mocks?|__mocks__|stories|locales?|i18n|migrations?)\//i;

const COMMON = new Set([1337, 1433, 1440, 1521, 2375, 3001, 3306, 3389, 4096, 4173, 4200, 5173, 5432, 5672, 6379, 8000, 8080, 8081, 8088, 8443, 8888, 9092, 9229, 9999, 11211, 27017,
  604, 625, 644, 655, 664, 755, 775, 777, 3600, 43200, 86400, 86399, 604800, 2592000, 31536000, 65536, 1e9 + 7]);
function distinctNumber(text) {
  const plain = text.replace(/_/g, '').replace(/^-/, ''), value = Number(plain);
  if (plain.includes('.')) return plain.replace(/[.0]*$/, '').replace(/^[0.]+/, '').replace('.', '').length >= 3 && !/^(?:3\.14|2\.71|1\.41|1\.61|9\.8)/.test(plain);
  if (!Number.isSafeInteger(value)) return true;
  if (COMMON.has(value) || /^(\d)\1+$/.test(plain) || [value - 1, value, value + 1].some((n) => Number.isInteger(Math.log2(n)))) return false;
  if (value < 1000) return value >= 600 && value % 10 !== 0;
  return value % 100 !== 0 && !(value >= 1900 && value <= 2100);
}
const FORMAT = /^(?:sha-?\d|md\d|base\d|utf|ucs|iso[-_ ]?\d|euc|cp\d|ks_?c|windows-|aes|rsa|ecdsa|ed\d|hs\d|rs\d|es\d|x\d|arm|amd|i\d86|win\d|u?int\d|float\d|h\.?26|mp\d|http|tls|ipv|oauth|utc|gmt|v?\d+(?:\.(?:\d+|x|\*))+$)/i;
function distinctText(text) {
  const value = text.trim();
  if (/^-?\d[\d_]*(?:\.\d+)?$/.test(value)) return distinctNumber(value);
  if (value.length < 6 || value.length > 400 || FORMAT.test(value)) return false;
  // Options, routes, addresses, markup, templates and bracketed tags are vocabulary.
  if (/^[-/.<@#$%]|:\/\/|^[\w.+-]+\/[\w.+*-]+$|%[sd]|\$\{|\{\w*\}|\\[dwsnrt]|^\[\w+(?: \w+)?\]$|\b(?:YYYY|HH:mm)\b/.test(value)) return false;
  if (/\s/.test(value)) return value.length >= 10 && !/^[^a-z가-힣]*$/.test(value.replace(/\d/g, '')) || /\d.*[-+*/=].*\d/.test(value);
  if (/^[^\s@]+@[^\s@]+\.\w+$/.test(value) || /^\d{4}-\d\d-\d\d/.test(value)) return true;
  return /\d{3}/.test(value) || (value.match(/[()[\]{}+*^=<>!|&]/g)?.length ?? 0) >= 3;
}
const bare = (token) => (/^["'`]/.test(token) ? token.slice(1, -1) : token.replace(/_/g, ''));
const distinct = (token) => (/^["'`]/.test(token) ? distinctText(bare(token)) : distinctNumber(token));
const TOKENS = new RegExp(LIT, 'g');

// The values a line compares with or keys a table on: `{ value, beside }`, `beside` the text a key stands for.
function pinned(text) {
  if (NOTE.test(text) || text.length > 2000) return [];
  const out = [], take = (token, beside = null) => { if (distinct(token)) out.push({ value: bare(token), beside }); };
  for (const [side, shape] of COMPARED.entries()) {
    for (const match of text.matchAll(shape)) {
      const other = side ? /^\s*[\w$.]+(?:\(\))?/.exec(text.slice(match.index + match[0].length))?.[0] ?? '' : text.slice(0, match.index);
      if (!FIELD.test(other)) take(match[1]);
    }
  }
  const branch = BRANCH.exec(text)?.[1];
  for (const list of [branch, ...MEMBER.flatMap((shape) => [...text.matchAll(shape)].map((match) => match[1]))]) {
    for (const [token] of (list ?? '').matchAll(TOKENS)) take(token);
  }
  if (!branch) for (const shape of KEYED) for (const match of text.matchAll(shape)) take(match[1], match[2]);
  return out;
}

const read = (path) => { try { return readFileSync(path, 'utf8'); } catch { return ''; } };
const plain = (text) => String(text ?? '').replace(/(?<=\d)[,_](?=\d{3}(?!\d))/g, '');

// `added`: Map of file to `[{ text }]`, the lines a run added. `untracked`: files Git does not hold; one the run did not
// touch was there before it. Tests the run wrote itself are not what it was given. Returns `[{ file, line }]`.
export function testLiterals(workspace, base, added, { untracked = [], touched = null, task = '' } = {}) {
  const told = plain(task), found = [];
  for (const [file, lines] of added) {
    if (TEST_DATA.test(file) || EXAMPLES.test(file)) continue;
    for (const { text } of lines) for (const pin of pinned(text)) if (!told.includes(pin.value)) found.push({ file, line: text, ...pin });
  }
  const values = [...new Set(found.map(({ value }) => value))].slice(0, 200);
  if (!values.length) return [];
  const grep = runGit(workspace, ['grep', '--no-color', '--no-textconv', '-IFowz', ...values.flatMap((value) => ['-e', value]), base, '--']);
  const inTests = new Map(), elsewhere = new Set(), kinds = new Map();
  // A value may stand on every line of a file: whether the file is a test is settled once, and its text read once.
  const kindOf = (file) => {
    if (!kinds.has(file)) {
      let kept;
      const text = () => (kept === undefined ? kept = atBase(workspace, base, file) : kept);
      kinds.set(file, { test: isTestText(file, text), text });
    }
    return kinds.get(file);
  };
  // `base:path NUL match`, one per line.
  for (const line of grep.ok ? grep.stdout.split('\n') : []) {
    const [place, value] = line.split('\0'), file = place.slice(base.length + 1);
    if (value === undefined || TEST_DATA.test(file) || isDependencyLock(file)) continue;
    const kind = kindOf(file);
    if (!kind.test) elsewhere.add(value);
    else if (inTests.size < 50) inTests.set(file, kind.text);
  }
  if (touched) for (const file of untracked.filter((name) => !touched.has(name) && isTestText(name, () => read(join(workspace, name)))).slice(0, 50)) inTests.set(file, () => read(join(workspace, file)));
  const tests = [...inTests.values()].map((text) => new Set(literalsOf(text() ?? '').map((value) => value.replace(/(?<=\d)_(?=\d)/g, ''))));
  const seen = new Set();
  return found.filter(({ file, line, value, beside }) => {
    const key = `${file}\0${line.trim()}`;
    if (elsewhere.has(value) || seen.has(key) || !tests.some((set) => set.has(value) && (beside === null || literalsOf(beside).some((one) => set.has(one))))) return false;
    return seen.add(key);
  }).map(({ file, line }) => ({ file, line }));
}
