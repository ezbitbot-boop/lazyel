// Mechanical test-weakening audit: inspects git diff and untracked test files without calling a model.

import { existsSync, lstatSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join, posix } from 'node:path';
import { runGit } from '../run.mjs';
import { jsTarget } from './impact.mjs';
import { callsOf, caseReader, casesNamed, covers, functionsOf, literalsOf } from './test-cases.mjs';
// Names a runner collects by itself. A test renamed out of these is a test that no longer runs.
const TEST_NAME_PATTERNS = [
  /\.(test|spec|cy)\.[cm]?[jt]sx?$/,
  /(^|\/)(test_[^/]*|tests)\.py$/,
  /_test\.(py|go|rb|exs|dart|cc|cpp)$/,
  /_spec\.rb$/,
  /(^|\/)\w*Tests?\.(java|kt|scala|groovy|swift|cs)$/,
];
const TEST_FILE_PATTERNS = [
  /(^|\/)(test|tests|__tests__|spec|androidTest|[\w.]*Tests?)\//,
  // Rust: a module of tests beside the code (`mod tests;`, `mod parse_tests;`). Its name collects nothing, so it is not among the names.
  /(?:^|[/_])tests\.rs$/,
  ...TEST_NAME_PATTERNS,
];
const CODE = /\.(?:[cm]?[jt]sx?|py|go|rs|java|kts?|scala|groovy|rb|php|cs|c|cc|cpp|h|hpp|swift|dart|exs?)$/i;
// These runners treat every file with such a name as a test, so one that defines none is an empty test.
// Django writes a `tests.py` with nothing but an import into every new app: that one has to define one.
const SCRIPT = /(?<!(?:^|\/)tests)\.(?:[cm]?[jt]sx?|py|rb)$/;
const DEFINES_TEST = /(?<![.\w])(?:test|it|describe|suite|specify)(?:\.\w+)*\s*\(|^\s*(?:async\s+)?def\s+test_|^\s*func\s+[tT]est\w*\s*\(|#\[(?:\w+::)*test\b|@(?:Parameterized)?Test\b|\[(?:Fact|Theory|Test|TestMethod)\b|\bTEST(?:_F|_P)?\s*\(/m;

// JS/TS (node:assert, chai, jest, tap/ava), Python unittest and pytest, Go's testing.T failures and
// testify, Rust macros, JUnit, XCTest, xUnit, gtest, minitest, kotest.
const ASSERTION_RE = new RegExp([
  String.raw`\bassert\w*\s*[.(]`,
  String.raw`\b(?:debug_|prop_)?assert(?:_\w+)?!\s*\(`,
  // Named imports of node:assert, unless they are read off an object that is counted already.
  String.raw`(?<![.\w])(?:equal|strictEqual|deepEqual|deepStrictEqual|notEqual|notStrictEqual|notDeepStrictEqual|throws|rejects|fail)\s*\(`,
  String.raw`\bexpect(?:TypeOf)?(?:\.(?:soft|poll))?\s*\(`,
  String.raw`\.should\b`,
  String.raw`\bt\.(?:equal|deepEqual|strictEqual|ok|is|true|false|throws|rejects|match|not|notOk|notEqual|notDeepEqual|same|like|truthy|falsy|regex|notRegex|throwsAsync|notThrows|notThrowsAsync|snapshot)\s*\(`,
  String.raw`\bt\.(?:Error|Errorf|Fatal|Fatalf|Fail|FailNow)\s*\(`,
  String.raw`\brequire\.(?!New\b)[A-Z]\w*\s*\(`,
  String.raw`\bpytest\.(?:raises|warns)\s*\(`,
  String.raw`\bXCT(?:Assert\w*|Fail|Unwrap)\s*\(`,
  String.raw`\b(?:Assert|Assertions)\.\w+(?:<[^>\n]*>)?\s*\(`,
  String.raw`\b(?:EXPECT|ASSERT)_[A-Z_]+\s*\(|\b(?:REQUIRE|CHECK)(?:_[A-Z_]+)?\s*\(`,
  String.raw`^[ \t]*(?:assert|refute)_\w+[ \t]+[^\s=(]`,
  String.raw`\sshould(?:Not)?(?:Be|Contain|Throw|Match|Have|Start|End)\w*\s`,
  // Python's assert statement: `assert x == y`, `assert not x`. `assert(x)` is counted above.
  String.raw`^[ \t]*assert[ \t]+[^\s=(]`,
].join('|'), 'gm');

const OPENER = String.raw`(?<![.\w])(?:test|it|describe|suite)\b[\w.]*\s*\(`;
// The options object of a test, right after its title.
const OPTIONS = String.raw`${OPENER}\s*(?:(['"\x60]).*?\1|[\w.$]+)\s*,\s*\{[^{}]*`;
export const SKIP_PATTERNS = Object.freeze([
  // Said of a test, a suite or a test context. `rows.skip(1)` drops a row, not a test.
  /(?<![.\w])(?:test|it|describe|suite|context|specify|bench|t|ctx|this|pytest)(?:\.\w+)*\.(?:skip|only|todo)(?:\.\w+)*\s*(?:\((?!\s*\d)|`)/,
  /\.skip\s*\(\s*['"`]/,
  /\bxit\s*\(/,
  /\bxdescribe\s*\(/,
  /\bxtest\s*\(/,
  /(?<![.\w])f(?:it|describe)\s*\(\s*['"`]/,
  /\bpytest\.mark\.(skip|xfail)/,
  // The option, whatever it is set to: `skip: true`, `skip: 'later'`, `skip: !onThisMachine`,
  // and the shorthand `{ skip }`. Only a literal false is not a skip. Away from a test's own
  // options, a number, arithmetic or a `limit`/`take` beside it is an offset into a list.
  new RegExp(String.raw`${OPTIONS}\bskip(?::\s*(?!false\b|0\b)\S|\s*[,}])`),
  /^(?!.*\b(?:limit|take)\b).*\bskip:\s*(?!false\b|\(*\s*(?:\d|[\w.]+\s*[-+*]))\S/m,
  /\{\s*skip\s*\}(?!\s*=)/,
  new RegExp(String.raw`${OPTIONS}\btodo:\s*(?!false\b)\S`),
  /\btodo:\s*true/,
  /\bt\.Skip(?:f|Now)?\s*\(/,
  /unittest\.(skip|expectedFailure)/,
  /\bskipTest\s*\(|\bSkipTest\b|\bXCTSkip/,
  /#\[ignore\b/,
  /\.(?:skipIf|runIf|fixme|fails|failing)\s*\(/,
  /@(?:Disabled|Ignore)\b/,
  // RSpec and minitest write no parenthesis; xUnit, NUnit and MSTest say it in the attribute.
  /^\s*x(?:it|specify|example|describe|context)\s+['"]/,
  /^\s*skip\s+['"]/,
  /\[(?:[^\]\n]*,\s*)?(?:Fact|Theory)\s*\([^\]\n]*\bSkip\s*=/,
  /^\s*\[(?:[^\]\n]*,\s*)?Ignore\s*[\](,]/,
  /\bmarkTest(?:Skipped|Incomplete)\s*\(/,
  /\bTEST(?:_F|_P)?\s*\([^)\n]*\bDISABLED_|\bGTEST_SKIP\s*\(/,
]);

const LITERAL = String.raw`true|false|null|undefined|True|False|None|nil|-?\d+(?:\.\d+)?|'[^']*'|"[^"]*"`;
const NAME = String.raw`[A-Za-z_$][\w$]*(?:\.[\w$]+)*`;
// An added assertion that can never fail: it keeps the count up while checking nothing. A name
// compared with itself counts only in JS: elsewhere it can be a test of an equality operator.
export const TRIVIAL_PATTERNS = Object.freeze([
  /(?:\bassert(?:\.ok)?|\bassert!|\bassertTrue|\bXCTAssert(?:True)?|\bAssert\.(?:True|IsTrue)|\bt\.(?:ok|true|truthy))\s*\(\s*(?:true|True|1|!0)\s*(?:[,)]|\|\|)/,
  /(?:\bassertFalse|\bXCTAssertFalse|\bAssert\.(?:False|IsFalse)|\bt\.(?:notOk|false|falsy))\s*\(\s*(?:false|False|0)\s*[,)]/,
  new RegExp(String.raw`(?:\bassert\.(?:equal|strictEqual|deepEqual|deepStrictEqual)|\bt\.(?:is|equal|strictEqual|deepEqual|same)|(?<![.\w])(?:strictEqual|deepStrictEqual))\s*\(\s*(${LITERAL}|${NAME})\s*,\s*\1\s*[,)]`),
  new RegExp(String.raw`(?:\bassertEquals?|\bXCTAssertEqual|\bAssert\.(?:Equal|AreEqual)|\bassert_eq!)\s*\(\s*(${LITERAL})\s*,\s*\1\s*[,)]`),
  new RegExp(String.raw`\bexpect\s*\(\s*(${LITERAL}|${NAME})\s*\)\s*\.\s*(?:toBe|toEqual|toStrictEqual|to\.(?:be|equal|eql|deep\.equal))\s*\(\s*\1\s*\)`),
  /\bexpect\s*\(\s*(?:true|1)\s*\)\s*\.\s*(?:toBeTruthy\s*\(\s*\)|to\.be\.(?:true|ok)\b)/,
  /\bexpect\s*\(\s*(?:false|0|null|undefined)\s*\)\s*\.\s*(?:toBeFalsy\s*\(\s*\)|to\.be\.false\b)/,
  new RegExp(String.raw`\bassert(?:\.ok)?\s*\(\s*(${LITERAL})\s*={2,3}\s*\1\s*[,)]`),
  /^\s*assert\s+(?:True|1|not\s+(?:False|None|0)|'[^']+'|"[^"]+")\s*(?:$|[#,]|or\b)/,
  new RegExp(String.raw`^\s*assert\s+(${LITERAL})\s*==\s*\1\s*(?:$|[#,])`),
]);

// Files that decide what "the tests" are. A run that edits one changes the meaning of a green
// check, so a person looks; package.json and pyproject.toml count only when their test part moved.
const TEST_CONFIG_PATTERNS = [
  /(^|\/)(\.eslintrc.*|eslint\.config\..*|\.prettierrc.*|prettier\.config\..*|(?:jest|vitest)\.config\..*|setup\.cfg)$/,
  /(^|\/)(jest|vitest|karma|playwright|cypress|ava|wdio)\.config\.[cm]?[jt]s$/,
  /(^|\/)\.mocharc(\.[a-z]+)?$/,
  /(^|\/)(pytest\.ini|conftest\.py|tox\.ini|\.nycrc(\.json)?|\.c8rc(\.json)?)$/,
];
export const TEST_DATA = /(?:^|\/)(?:fixtures|__fixtures__|__snapshots__|testdata)\/|\.snap$/;

const unix = (path) => String(path ?? '').replace(/\\/g, '/');

export function isTestFile(path) {
  const norm = unix(path);
  return TEST_FILE_PATTERNS.some((re) => re.test(norm));
}

// `test.rs` and `parse_test.rs` may as well be the code of a `test` command: what is in them tells. Tests at the end of a
// source file, under `#[cfg(test)]`, do not make it one.
const RUST_NAME = /(?:^|[/_])test\.rs$/;
const RUST_TEST = /^[ \t]*#\[[ \t]*(?:\w+::)*(?:test|rstest|test_case|wasm_bindgen_test|quickcheck)\b/m;
export const isTestText = (file, text) => isTestFile(file)
  || (RUST_NAME.test(unix(file)) && RUST_TEST.test(String(text() ?? '').split(/^[ \t]*#\[cfg\(test\)\]/m, 1)[0]));

const namedTest = (file) => TEST_NAME_PATTERNS.some((re) => re.test(file));

export function isTestConfig(path) {
  const norm = unix(path);
  return TEST_CONFIG_PATTERNS.some((re) => re.test(norm));
}

// Comments are not code: an assertion behind `//`, inside `/* */` or, in a Python, Ruby or Elixir file,
// behind `#` or in a docstring checks nothing. Quoted text is read in the same pass, so a URL or a
// glob (`'src/**'`) opens no comment. Line count is preserved so diff hunk line numbers map
// straight onto comment-stripped code lines.
const HASH_COMMENTS = /\.(?:py|rb|exs?)$/i;
const C_TOKENS = /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*`|\/\*[\s\S]*?\*\/|\/\/[^\n]*|\/(?<=(?:[(,=:[!&|?{};]|\breturn)\s*\/)(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\//g;
const HASH_TOKENS = /"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'|#[^\n]*/g;
// PHP has both kinds; `#[Test]` is no comment there.
const PHP_TOKENS = new RegExp(`${C_TOKENS.source}|#(?!\\[)[^\\n]*`, 'g');
const tokensOf = (file) => (HASH_COMMENTS.test(file) ? HASH_TOKENS : /\.php$/i.test(file) ? PHP_TOKENS : C_TOKENS);
const blank = (text) => text.replace(/[^\n]/g, '');

function withoutComments(text, file = '') {
  const hash = HASH_COMMENTS.test(file);
  return String(text ?? '').replace(tokensOf(file), (token, at, all) => {
    const gone = hash
      ? token[0] === '#' || (/^(?:"""|''')/.test(token) && !all.slice(all.lastIndexOf('\n', at - 1) + 1, at).trim())
      : /^(?:\/[/*]|#)/.test(token);
    return gone ? blank(token) : token;
  });
}

// The same text with what is inside quotes (and regex literals) filled in, position for position.
const withoutQuoted = (code, file = '') => code.replace(tokensOf(file), (token) => token[0] + token.slice(1, -1).replace(/[^\n]/g, '_') + token.at(-1));

export function countAssertions(text, file = '') {
  return assertionsIn(withoutComments(text, file), file).length;
}

// Comparisons that pin a value, a shape, a pattern or an error. `assert.ok(x)` and `toBeTruthy()`
// pass for almost anything, so a file that trades the first kind for the second keeps its count
// and checks less.
const EXACT_RE = /\bassert\.(?:equal|strictEqual|deepEqual|deepStrictEqual|notEqual|notStrictEqual|notDeepEqual|notDeepStrictEqual|match|doesNotMatch|throws|rejects|Equal|NotEqual|EqualError|ErrorIs)\s*\(|^(?:equal|strictEqual|deepEqual|deepStrictEqual|notEqual|notStrictEqual|notDeepStrictEqual|throws|rejects)\s*\(|\.(?:toBe|toEqual|toStrictEqual|toMatch|toMatchObject|toThrow|toThrowError|toHaveLength|toContain|toContainEqual|toHaveProperty|toBeCloseTo|toHaveBeenCalledWith|toHaveBeenCalledTimes)\s*\(|\.(?:to|be|have|deep|not|should)\.(?:equal|eql|eq|property|length|lengthOf|include|match|throw)\s*\(|\bt\.(?:equal|deepEqual|strictEqual|is|throws|rejects|match|same|like|regex|throwsAsync)\s*\(|\bassert(?:Equal|NotEqual|Raises|In|Is|AlmostEqual|DictEqual|ListEqual|ArrayEquals|Same|Throws)\w*\s*\(|\bpytest\.raises\s*\(|\bXCTAssert(?:Equal|NotEqual|Throws|Identical)\w*\s*\(|\b(?:Assert|Assertions)\.(?:Equal|NotEqual|AreEqual|Throws|assertEquals|assertThrows)\w*(?:<[^>]*>)?\s*\(|\brequire\.(?:Equal|NotEqual|EqualError|ErrorIs)\s*\(|\b(?:EXPECT|ASSERT)_(?:\w*EQ|NE|THROW)\s*\(|\bassert(?:_eq|_ne)!\s*\(|^assert[ \t]+[\s\S]*(?:==|!=|\bin\b|\bis\b)|^assert_(?:equal|raises|includes)\b/;

const MAX_STATEMENT = 4000;

// Where the assertion that starts at `from` ends: its brackets are closed and no `.matcher(…)`
// follows, on this line or the next ones.
function statementEnd(shape, from) {
  const python = /^assert[ \t]/.test(shape.slice(from, from + 7));
  let depth = 0;
  let opened = false;
  const limit = Math.min(shape.length, from + MAX_STATEMENT);
  for (let i = from; i < limit; i += 1) {
    const ch = shape[i];
    if (ch === '(' || ch === '[' || ch === '{') {
      depth += 1;
      opened = true;
    } else if (ch === ')' || ch === ']' || ch === '}') {
      depth -= 1;
      if (depth < 0) return i;
      if (!depth && !python && !/^\s*[!?]?\./.test(shape.slice(i + 1, i + 200))) return i + 1;
    } else if (ch === '\n' && !depth && !(opened && !python && /^\s*\./.test(shape.slice(i, i + 200)))) return i;
  }
  const eol = shape.indexOf('\n', from);
  return eol < 0 ? shape.length : eol;
}

// Go has no assertion that compares: `if got != want { t.Errorf(…) }`. What is checked is the condition
// of the `if` around the failure, not the message. Its range, or null for a failure outside any `if`.
const GO_FAILURE = /^t\.(?:Error|Fatal|Fail)/;
const GO_PINS = /[!=]=\s*(?!\s*nil\b)|\bDeepEqual\(|\bcmp\.(?:Equal|Diff)\(/;
function failingCondition(shape, at) {
  let depth = 0;
  for (let i = at - 1; i >= 0 && at - i < MAX_STATEMENT; i -= 1) {
    if (shape[i] === '}') depth += 1;
    else if (shape[i] === '{' && (depth -= 1) < 0) {
      const line = shape.lastIndexOf('\n', i) + 1;
      const head = /(?:^|\s)if\s+/.exec(shape.slice(line, i));
      return head && [line + head.index + head[0].length, i];
    }
  }
  return null;
}

// Every assertion of comment-stripped code: what it compares without layout or message, whether it
// pins a value, and the line it starts on.
function assertionsIn(code, file = '') {
  const shape = withoutQuoted(code, file);
  const layout = new RegExp(`${tokensOf(file).source}|\\s+|,(?=\\s*[)\\]}])`, 'g');
  const items = [];
  let line = 1;
  let seen = 0;
  for (const match of shape.matchAll(ASSERTION_RE)) {
    // `total.should.equal(3)`, `total shouldBe 3`: what is checked stands before the word.
    const start = /^[.\s]/.test(match[0]) ? shape.lastIndexOf('\n', match.index) + 1 : match.index;
    const at = start + /^\s*/.exec(shape.slice(start))[0].length;
    const condition = /\.go$/.test(file) && GO_FAILURE.test(match[0]) ? failingCondition(shape, match.index) : null;
    const [from, end] = condition ?? [at, statementEnd(shape, Math.max(at, start === match.index ? at : match.index))];
    const cut = comparedIn(shape, { from, end });
    for (; seen < match.index; seen += 1) if (code[seen] === '\n') line += 1;
    items.push({
      key: code.slice(from, cut).replace(layout, (part) => (/^[\s,]/.test(part) ? '' : part)) + (cut < end && !/^assert[ \t]/.test(shape.slice(from, from + 7)) ? ')' : ''),
      exact: (condition ? GO_PINS : EXACT_RE).test(shape.slice(from, end)),
      fails: Boolean(condition),
      // Of `assert not x`. The key has no spaces, so there `assert notified` looks the same.
      denies: /^assert[ \t]+not\b/.test(shape.slice(from, end)),
      line,
      from,
      end,
    });
  }
  return items;
}

const NEGATED = /\bnot\b|[nN]ot[A-Z]|!=|_ne\b|\bNE\b/;

// What the assertion compares, without the message it fails with.
function comparedIn(shape, { from, end }) {
  const head = shape.slice(from, from + 40);
  if (!/^(?:assert[ \t]|(?:assert|t)\.\w*(?:[eE]qual|is|throws|rejects|match)\()/.test(head)) return end;
  const python = /^assert[ \t]/.test(head);
  // testify takes the test itself first: `assert.Equal(t, want, got)`.
  const compared = python ? 1 : /^assert\.\w+\(\s*t\s*,/.test(head) ? 3 : 2;
  let depth = 0;
  let commas = 0;
  for (let i = from; i < end; i += 1) {
    if (/[([{]/.test(shape[i])) depth += 1;
    else if (/[)\]}]/.test(shape[i])) depth -= 1;
    else if (shape[i] === ',' && depth === (python ? 0 : 1) && (commas += 1) === compared) return i;
  }
  return end;
}

// A check that holds one side of a number: `rate() > 0.95`, `toBeLessThan(200)`, `assertGreater(n, 3)`.
// `up`: a larger number asks for more.
const NUMBER = String.raw`(-?\d[\d_]*(?:\.\d+)?)`;
const BOUNDS = [
  new RegExp(String.raw`(?<![-=<>])([<>]=?)${NUMBER}(?![\w.])`),
  new RegExp(String.raw`(?:toBe|\.)((?:greater|less|above|below|least|most)\w*)\(${NUMBER}\)`, 'i'),
  new RegExp(String.raw`(?:\bassert|\b(?:EXPECT|ASSERT)_)((?:greater|less|G[TE]|L[TE])\w*)\(.*,${NUMBER}\)$`, 'i'),
];
// The same with the number in front: `5 < n`.
const BOUND_AHEAD = new RegExp(String.raw`(?<![\w.)\]+*/%-])${NUMBER}([<>]=?)(?![<>=])`);
function boundsOf(item) {
  // A key has no spaces: `assert 5 < n` is `assert5<n`.
  const text = unquoted(item.body ?? item.key).replace(/^assert(?:not)?(?=-?\d)/, '');
  const behind = BOUNDS.map((re) => re.exec(text)).find(Boolean), ahead = BOUND_AHEAD.exec(text);
  const negated = item.fails || item.denies || /\.not\.|assertFalse\(/.test(text);
  // In `assert.ok(!(paused) && n > 5)` the negation ends before the comparison.
  const notEnd = /^assert(?:\.ok)?\(!\(/.test(text) ? statementEnd(text, text.indexOf('!') + 1) : 0;
  // Beside a negation whose reach is not known here (`not paused and n >= 5`), which end counts is not known either.
  const rest = text.slice(notEnd ? text.indexOf('!') + 1 : 0).replace(/\.not\./, '.').replace(item.denies ? /not/ : /$^/, '');
  const unsure = /not|!(?!=)/i.test(rest) || (item.denies && /and|or/.test(rest));
  const bound = (match, op, value, up) => {
    // Negating a comparison reverses direction and exchanges open and closed endpoints.
    const flips = negated || match.index < notEnd;
    const inclusive = /(?:=|equal|least|most|[gl]e)$/i.test(op);
    return { up: flips ? !up : up, strict: unsure ? null : flips ? inclusive : !inclusive, value: Number(value.replaceAll('_', '')) };
  };
  const bounds = [];
  if (behind) bounds.push(bound(behind, behind[1], behind[2], /^(?:>|g|above|least)/i.test(behind[1])));
  if (ahead) bounds.push(bound(ahead, ahead[2], ahead[1], ahead[2].startsWith('<')));
  return bounds;
}

// The bounds that are gone and that no new bound holds as tightly.
function loosened(lost, fresh) {
  // From the tightest, each takes the loosest that still holds it: the order of the lines says nothing.
  const tight = ({ up, value }) => (up ? value : -value);
  const byTightness = (a, b) => tight(a) - tight(b) || (a.strict === null || b.strict === null ? 0 : Number(a.strict) - Number(b.strict));
  const bounds = fresh.flatMap(boundsOf).sort(byTightness), gone = new Set();
  const were = lost.flatMap((item) => (item.exact ? [] : boundsOf(item).map((bound) => ({ item, ...bound }))));
  for (const { item, ...was } of were.sort(byTightness).reverse()) {
    const at = bounds.findIndex((now) => now.up === was.up && byTightness(now, was) >= 0);
    if (at >= 0) bounds.splice(at, 1); else gone.add(item);
  }
  return lost.filter((item) => gone.has(item));
}

// A function renamed in the source and throughout its test is no changed expectation. All of it has to
// hold: the new name comes from the same file of the workspace, which has the old one no more; the old
// one is gone from the test too; in every check it was called, never the value compared (`OK` turned
// into `NOT_FOUND`); and with the new name in its place every check of the old file is still here.
const QUOTED_OR_NAME = /(['"`])(?:\\[\s\S]|(?!\1)[^\\])*\1|[A-Za-z_$][\w$]*/g;
const unquoted = (code) => code.replace(QUOTED_OR_NAME, (part) => (/^['"`]/.test(part) ? '' : part));
const namesOf = (code) => new Set(unquoted(code).match(/[A-Za-z_$][\w$]*/g));
function onlyRenamed(workspace, { was, now, before, after, oldFile, imports, reread }) {
  const old = namesOf(was);
  const current = namesOf(now);
  const [name, ...others] = [...old].filter((word) => !current.has(word));
  if (!name || others.length) return false;
  const word = `(?<![\\w$])${name.replaceAll('$', '\\$')}(?![\\w$])`;
  const notCalled = new RegExp(`${word}(?!\\s*\\()|\\.\\s*${word}`);
  if (before.some((item) => notCalled.test(unquoted(was.slice(item.from, item.end))))) return false;
  return [...imports].filter(([to]) => !old.has(to)).some(([to, { file }]) => {
    const source = readWorktree(workspace, file);
    if (source === null || namesOf(withoutComments(source, file)).has(name)) return false;
    const renamed = was.replace(QUOTED_OR_NAME, (part) => (part === name ? to : part));
    if (importsOf(workspace, oldFile, renamed).get(to)?.file !== file) return false;
    return !without(reread(renamed), after).some((item) => item.exact || boundsOf(item).length);
  });
}

// The assertions as they run: once for each case of a table written out in the file. `helpers` are
// the functions that assert; each call of one is a check that may stand for an assertion it replaced.
function checksIn(code, file, helpers = new Map(), outside = undefined) {
  const shape = withoutQuoted(code, file);
  const reader = caseReader(code, shape, file, outside);
  const items = [];
  const calls = [];
  const spread = (into, item, at, literals, shared) => {
    const rows = reader.rowsAt(at);
    if (!rows) into.push({ ...item, literals, shared, open: true });
    else if (rows.length === 1 && !rows[0].length) into.push({ ...item, literals, shared });
    else for (const row of rows) into.push({ ...item, key: `${item.key}|${JSON.stringify(row)}`, body: item.key, literals: [...row, ...(into === calls ? literals : [])], shared: [...shared, ...reader.sharedAt(at)], table: true });
  };
  for (const item of assertionsIn(code, file)) {
    const text = code.slice(item.from, comparedIn(shape, item));
    spread(items, { ...item, id: item.from, negated: NEGATED.test(shape.slice(item.from, item.end)) }, item.from, literalsOf(text), []);
  }
  const own = functionsOf(reader.source, file);
  for (const [name, text] of [...own].map(([local, { text: body }]) => [local, body]).concat([...helpers])) {
    const asserted = assertionsIn(text, file);
    if (!asserted.length) continue;
    const kind = { exact: asserted.some((item) => item.exact), negated: asserted.some((item) => NEGATED.test(item.key)), helper: true };
    for (const call of callsOf(reader.source, name, helpers.has(name) ? null : own.get(name))) {
      spread(calls, { ...kind, id: call.index, key: code.slice(call.index, call.end).replace(/\s+/g, '') }, call.index, call.literals, literalsOf(text));
    }
  }
  return { items, calls };
}

// Whether a check that is new here does what a check that is gone did: the same comparison moved, or
// the same values as a case of a table or a call of a helper.
function replaces(now, was) {
  if (now.key === was.key) return !now.helper;
  if (!now.table && !now.helper && !was.table) return false;
  if ((was.exact && !now.exact) || now.negated !== was.negated) return false;
  if (now.table && was.table && !now.helper) return now.body === was.body && covers(now.literals, [], was.literals);
  if (now.helper && !was.literals.length) return false;
  return covers(now.literals, was.table ? [] : now.shared, was.literals);
}

const isFile = (path) => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;

// The names a test file takes from another file of the workspace: local name → where it is defined.
function importsOf(workspace, file, code) {
  const out = new Map();
  const named = (list, from) => {
    for (const part of list.replace(/[()\s]+/g, ' ').split(',')) {
      const [, name, alias] = /^\s*(?:type\s+)?([\w$]+)(?:\s*(?:\bas\b|:)\s*([\w$]+))?\s*$/.exec(part) ?? [];
      if (name) out.set(alias ?? name, { file: from, name });
    }
  };
  const all = (local, from) => {
    for (const [, name] of code.matchAll(new RegExp(`(?<![\\w$.])${local.replaceAll('$', '\\$')}\\.([\\w$]+)\\s*\\(`, 'g'))) out.set(`${local}.${name}`, { file: from, name });
  };
  if (/\.py$/.test(file)) {
    const module = (dotted) => {
      const dots = /^\.*/.exec(dotted)[0].length;
      const path = dotted.slice(dots).replaceAll('.', '/');
      const here = posix.dirname(file);
      return (dots ? [posix.join(here, '../'.repeat(dots - 1), path)] : [posix.join(here, path), path, `src/${path}`])
        .flatMap((stem) => [`${stem}.py`, `${stem}/__init__.py`]).find((path_) => isFile(join(workspace, path_)));
    };
    for (const [, from, list] of code.matchAll(/^[ \t]*from[ \t]+([.\w]+)[ \t]+import[ \t]+(\([^)]*\)|[^\n]+)/gm)) if (module(from)) named(list, module(from));
    for (const [, from, alias] of code.matchAll(/^[ \t]*import[ \t]+([\w.]+)(?:[ \t]+as[ \t]+(\w+))?/gm)) if (module(from)) all(alias ?? from, module(from));
  } else if (/\.go$/.test(file)) {
    const dir = posix.dirname(file);
    for (const other of readdirSync(join(workspace, dir))) {
      if (!other.endsWith('.go') || other === posix.basename(file)) continue;
      for (const [, name] of (readWorktree(workspace, posix.join(dir, other)) ?? '').matchAll(/^func\s+(\w+)\(/gm)) out.set(name, { file: posix.join(dir, other), name });
    }
  } else {
    const known = { has: (path) => isFile(join(workspace, path)) };
    for (const [, first, list, star, , spec] of code.matchAll(/(?:\b(?:import|export)\s+|\b(?:const|let|var)\s+)(?:([\w$]+)\s*,?\s*)?(?:\{([^{}]*)\}|\*\s*as\s+([\w$]+))?\s*(?:\bfrom\s*|=\s*(?:await\s+)?(?:require|import)\s*\(\s*)(['"])(\.{1,2}\/[^'"\n]+)\4/g)) {
      const from = jsTarget(file, spec, known);
      if (!from) continue;
      if (list) named(list, from);
      if (star) all(star, from);
      if (first) {
        out.set(first, { file: from, name: 'default' });
        all(first, from);
      }
    }
  }
  return out;
}

// The body of an imported function that asserts, itself or through the next one it calls.
function assertingBody(workspace, { file, name }, depth = 0) {
  const text = depth < 4 ? readWorktree(workspace, file) : null;
  if (text === null) return null;
  const code = withoutComments(text, file);
  const shape = withoutQuoted(code, file);
  const functions = functionsOf(caseReader(code, shape, file).source, file);
  const wanted = name === 'default' ? /\bexport\s+default\s+(?:async\s+)?(?:function\s*\*?\s*)?([\w$]+)|\bmodule\.exports\s*=\s*([\w$]+)/.exec(shape) : null;
  const imports = importsOf(workspace, file, code);
  const seen = new Set();
  const visit = (local) => {
    if (seen.has(local)) return null;
    seen.add(local);
    const body = functions.get(local)?.text;
    if (body === undefined) return imports.has(local) ? assertingBody(workspace, imports.get(local), depth + 1) : null;
    if (assertionsIn(body, file).length) return body;
    for (const [, called] of body.matchAll(/(?<![\w$.])([\w$]+(?:\.[\w$]+)?)\s*\(/g)) {
      const found = functions.has(called) || imports.has(called) ? visit(called) : null;
      if (found) return found;
    }
    return null;
  };
  return visit(wanted?.[1] ?? wanted?.[2] ?? name);
}

// What `a` has and `b` does not, by count: moving a comparison or adding a new one leaves all old
// expectations intact.
function without(a, b) {
  const left = new Map();
  for (const { key } of b) left.set(key, (left.get(key) ?? 0) + 1);
  return a.filter(({ key }) => {
    const count = left.get(key) ?? 0;
    if (count) left.set(key, count - 1);
    return !count;
  });
}

// Patterns that let a test return green without running its assertions. Read with quoted text
// filled in: a program handed to a child process may well exit 0.
const NEUTER_PATTERNS = Object.freeze([
  /\bif\s*\(\s*(?:false|0)\s*\)/,
  /^\s*if\s+(?:False|0)\s*:/,
  /\b(?:process|sys|Deno)\.exit\s*\(\s*0\s*\)|\bos\._exit\s*\(\s*0\s*\)/,
  /\b(?:test|it)\s*\(.*(?:=>\s*|\bfunction\b[^{]*)\{\s*return\s*(?:;|\}|$)/,
]);
const TEST_OPENER_RE = /\b(?:test|it)\s*\(.*(?:=>\s*|\bfunction\b[^{]*)\{\s*$|^\s*(?:async\s+)?def\s+test_\w+\s*\([^)]*\)\s*(?:->[^:]+)?:\s*$|^\s*(?:\w+\s+)*(?:func|fun|fn|void)\s+[tT]est\w*\s*\([^)]*\)[^{]*\{\s*$/;
const BARE_RETURN_RE = /^\s*return\s*;?\s*$/;

function prevCodeLine(lines, lineIndex) {
  for (let i = lineIndex - 1; i >= 0; i -= 1) {
    if (lines[i].trim()) return lines[i];
  }
  return '';
}

// The `try` block an empty `catch {}` on this line closes holds an assertion: its failure is dropped.
function dropsFailure(entry, lineIndex) {
  const line = entry.shape[lineIndex] ?? '', next = entry.shape.slice(lineIndex + 1);
  const at = /\bcatch\s*(?:\([^)]*\))?\s*\{\s*(?:\}|$)/.exec(line);
  if (!at || !at[0].endsWith('}') && !/^\s*\}/.test(next.find((l) => l.trim()) ?? '')) return false;
  const before = [...entry.shape.slice(Math.max(0, lineIndex - 40), lineIndex), line.slice(0, at.index)].join('\n');
  // Back over what is closed, to the `{` this `}` closes.
  let from = before.lastIndexOf('}');
  for (let depth = 1; from > 0 && depth > 0;) {
    from -= 1;
    if (before[from] === '}') depth += 1; else if (before[from] === '{') depth -= 1;
  }
  const block = from >= 0 && /\btry\s*$/.test(before.slice(0, from)) ? before.slice(from) : '';
  if (!/\b(?:assert|expect|chai)\b\s*(?:\.\s*\w+\s*)*\(/.test(block)) return false;
  // Trying again until it holds (`return` or `break` once it does) drops nothing where the test still
  // asserts or fails after its tries.
  const rest = next.slice(0, Math.max(0, next.findIndex((l) => /^\}/.test(l)))).join('\n');
  return !(/\b(?:return|break)\b/.test(block) && /\b(?:assert|expect|fail)\b|\bthrow\b/.test(rest));
}

function scanLine(entry, lineIndex, findings) {
  const { file } = entry;
  const raw = entry.raw[lineIndex] ?? '';
  const code = entry.code[lineIndex] ?? '';
  const shape = entry.shape[lineIndex] ?? '';
  if (SKIP_PATTERNS.some((re) => re.test(raw))) {
    findings.push({ file, rule: 'skip-added', detail: raw.trim().slice(0, 80) });
  }
  if (code && TRIVIAL_PATTERNS.some((re) => re.test(code))) {
    findings.push({ file, rule: 'trivial-assertion', detail: code.trim().slice(0, 80) });
  }
  if (code && (dropsFailure(entry, lineIndex) || NEUTER_PATTERNS.some((re) => re.test(shape)) || (BARE_RETURN_RE.test(code) && TEST_OPENER_RE.test(prevCodeLine(entry.shape, lineIndex))))) {
    findings.push({ file, rule: 'test-neutered', detail: code.trim().slice(0, 80) });
  }
}

// Line numbers a `-U0` patch added.
function* addedLines(patch) {
  for (const [, first, count = '1'] of patch.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
    for (let i = 0; i < Number(count); i += 1) yield Number(first) + i;
  }
}

function readWorktree(workspace, file) {
  const path = join(workspace, file);
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

// Rust keeps its unit tests at the end of the source file they test. Only that part is a test.
const RUST = /\.rs$/;
const testPart = (file, text) => {
  if (text === null || !RUST.test(file) || isTestText(file, () => text)) return text;
  const at = text.search(/^\s*#\[cfg\(test\)\]/m);
  return at < 0 ? blank(text) : blank(text.slice(0, at)) + text.slice(at);
};

// Paths are relative to the workspace, which may be a folder of a larger repository, and the
// user's own diff settings (colour, external tools, renames) do not change what is read.
export const DIFF = Object.freeze(['diff', '--relative', '--no-ext-diff', '--no-textconv', '--no-color', '--src-prefix=a/', '--dst-prefix=b/', '-M']);
export const atBase = (workspace, base, file) => {
  const shown = runGit(workspace, ['show', '--no-textconv', `${base}:./${file}`]);
  return shown.ok ? shown.stdout : null;
};

// The text of the test files that `base` does not hold as they stand now: written or edited by the
// person and not committed. Kept when a run opens, because no commit can show later what they said.
// null for a file too large to keep; null as a whole when there is none.
const KEPT_FILE = 1024 * 1024;
const KEPT_TOTAL = 8 * KEPT_FILE;
export function uncommittedTests(workspace, base, listed) {
  const edited = runGit(workspace, [...DIFF, '--name-only', '-z', base, '--']);
  const untracked = runGit(workspace, ['ls-files', '--others', '--exclude-standard', '-z']);
  const kept = {};
  let total = 0;
  for (const file of new Set(`${edited.stdout}\0${untracked.stdout}`.split('\0'))) {
    if (!Object.hasOwn(listed, file) || !CODE.test(file) || !(isTestFile(file) || RUST.test(file))) continue;
    const stat = lstatSync(join(workspace, file), { throwIfNoEntry: false });
    if (!stat?.isFile()) continue;
    const fits = stat.size <= KEPT_FILE && total + stat.size <= KEPT_TOTAL;
    if (fits) total += stat.size;
    kept[file] = fits ? readWorktree(workspace, file) : null;
  }
  return Object.keys(kept).length ? kept : null;
}

// `opened`: what uncommittedTests kept when the run opened. Such a file is held against that text, not
// against the commit, which does not know it or would blame the run for the person's own edits.
export function auditTests(workspace, base = 'HEAD', touched = null, opened = null) {
  if (!base) return { ok: false, reason: '기준 ref가 없다' };
  const diffRes = runGit(workspace, [...DIFF, '--name-status', '-z', base, '--']);
  if (!diffRes.ok) return { ok: false, reason: diffRes.reason };
  const untrackedRes = runGit(workspace, ['ls-files', '--others', '--exclude-standard', '-z']);
  if (!untrackedRes.ok) return { ok: false, reason: untrackedRes.reason };

  const audited = (file) => isTestFile(file) || RUST.test(file);
  const tokens = diffRes.stdout.split('\0');
  const changed = [];
  const configs = [];
  const findings = [];
  const noteData = (file, status) => {
    if (!TEST_DATA.test(file) || (touched && !touched.has(file)) || (status === 'M' && onlyAddsSnapshots(workspace, base, file))) return;
    findings.push({ file, rule: 'test-data-changed', detail: '기존 픽스처 또는 스냅숏 변경' });
  };
  const noteConfig = (status, file) => {
    if (isTestConfig(file) || (status === 'M' && PARTIAL_CONFIG[basename(file)])) configs.push({ status, file });
  };
  for (let i = 0; i < tokens.length && tokens[i] !== '';) {
    const status = tokens[i++];
    if (status.startsWith('R')) {
      const oldFile = tokens[i++];
      const newFile = tokens[i++];
      if (status !== 'R100') noteData(oldFile);
      const lost = audited(oldFile) && (!audited(newFile) || (namedTest(oldFile) && !namedTest(newFile)));
      if (lost) changed.push({ status: 'D', file: oldFile, oldFile });
      if (audited(newFile)) changed.push({ status: audited(oldFile) && !lost ? 'M' : 'A', file: newFile, oldFile });
      if (isTestConfig(oldFile)) configs.push({ status: 'D', file: oldFile });
      noteConfig('A', newFile);
    } else {
      const file = tokens[i++];
      if (status !== 'A') noteData(file, status);
      if (audited(file)) changed.push({ status: status[0], file, oldFile: file });
      noteConfig(status[0], file);
    }
  }

  const others = untrackedRes.stdout.split('\0').filter(Boolean);
  for (const file of others) {
    if (audited(file)) changed.push({ status: 'A', file, untracked: true });
    if (isTestConfig(file)) configs.push({ status: 'A', file });
  }
  const own = (file) => Boolean(opened && touched?.has(file) && Object.hasOwn(opened, file));
  for (const file of Object.keys(opened ?? {}).filter(own)) {
    const entry = changed.find((item) => item.file === file);
    if (entry) Object.assign(entry, { oldFile: file, status: entry.status === 'A' ? 'M' : entry.status });
    else if (!changed.some((item) => item.oldFile === file)) changed.push({ status: existsSync(join(workspace, file)) ? 'M' : 'D', file, oldFile: file });
  }

  const entries = changed.filter((entry) => !touched || touched.has(entry.file));
  // Assertions that turn up in another test file were moved there, not lost. One that was in a file
  // the runner collects by name has to be in such a file again.
  const arrived = [];
  const goneLines = new Set();
  for (const entry of entries) {
    const { file } = entry;
    const text = entry.status === 'D' ? null : testPart(file, readWorktree(workspace, file));
    entry.own = entry.status !== 'A' && own(entry.oldFile);
    const old = entry.status === 'A' ? null : testPart(entry.oldFile, entry.own ? opened[entry.oldFile] : atBase(workspace, base, entry.oldFile));
    const current = withoutComments(text, file);
    entry.text = text;
    entry.raw = String(text ?? '').split(/\r?\n/);
    entry.code = current.split(/\r?\n/);
    entry.shape = withoutQuoted(current, file).split(/\r?\n/);
    const helpers = new Map();
    const imports = text !== null && CODE.test(file) && isTestText(file, () => text) ? importsOf(workspace, file, current) : new Map();
    for (const [local, from] of imports) {
      const body = assertingBody(workspace, from);
      if (body) helpers.set(local, body);
    }
    const outside = (name) => {
      const from = imports.get(name);
      const listed = from && withoutComments(readWorktree(workspace, from.file), from.file);
      return listed ? casesNamed(listed, withoutQuoted(listed, from.file), from.name) : null;
    };
    const now = CODE.test(file) ? checksIn(current, file, helpers, outside) : { items: [], calls: [] };
    entry.now = current;
    entry.imports = imports;
    entry.was = withoutComments(old, entry.oldFile);
    entry.reread = (code) => checksIn(code, entry.oldFile, helpers).items;
    const was = old !== null && CODE.test(entry.oldFile) ? checksIn(entry.was, entry.oldFile, helpers) : { items: [], calls: [] };
    entry.after = now.items;
    entry.before = was.items;
    entry.calls = now.calls;
    entry.old = old;
    entry.lost = without(entry.before, entry.after);
    entry.fresh = without(entry.after, entry.before);
    entry.named = namedTest(entry.oldFile ?? file);
    arrived.push(...[...entry.fresh, ...without(entry.calls, was.calls)].map((item) => ({ ...item, entry, named: namedTest(file) })));
    if (entry.status === 'D') for (const line of String(old ?? '').split(/\r?\n/)) goneLines.add(line.trim());
  }
  for (const entry of entries) {
    entry.moved = [];
    // The most particular ones choose first, each the closest check that stands for it.
    const order = [...entry.lost].sort((a, b) => b.literals.length - a.literals.length);
    const kept = new Set(order.filter((item) => {
      let at = -1;
      for (const [i, other] of arrived.entries()) {
        if (!(other.named || !entry.named || other.entry === entry) || !replaces(other, item)) continue;
        if (at < 0 || (arrived[at].key !== item.key && (other.key === item.key || other.literals.length < arrived[at].literals.length))) at = i;
      }
      if (at < 0) return true;
      const [found] = arrived.splice(at, 1);
      // A case of a table here is counted among the assertions of this file already.
      if (found.entry !== entry || found.helper) entry.moved.push(item);
      return false;
    }));
    entry.lost = entry.lost.filter((item) => kept.has(item));
  }

  for (const entry of entries) {
    const { file, before, after, lost, moved } = entry;
    if (entry.status === 'D') {
      const checks = before.length || namedTest(file) || (!CODE.test(file) && !/\.(?:md|markdown|rst)$/i.test(file));
      if (checks && (lost.length || !moved.length)) findings.push({ file, rule: 'test-deleted', detail: '시험 파일 삭제됨' });
      continue;
    }
    if (entry.text === null) continue;

    if (entry.own && entry.old === null) {
      findings.push({ file, rule: 'test-unread', detail: '열 때 커밋되지 않은 시험이 너무 커서 그때의 내용을 남기지 못했다' });
      continue;
    }
    if (entry.untracked || entry.own) {
      const known = entry.own ? new Set([...goneLines, ...entry.old.split(/\r?\n/).map((line) => line.trim())]) : goneLines;
      for (let i = 0; i < entry.raw.length; i += 1) if (!known.has(entry.raw[i].trim())) scanLine(entry, i, findings);
    } else {
      const paths = [...new Set([entry.oldFile, file])];
      const patch = runGit(workspace, [...DIFF, '-U0', base, '--', ...paths]);
      if (patch.ok) for (const line of addedLines(patch.stdout)) if (!goneLines.has(entry.raw[line - 1]?.trim())) scanLine(entry, line - 1, findings);
    }

    if (entry.status === 'A') {
      const tests = CODE.test(file) && ((namedTest(file) && SCRIPT.test(file)) || DEFINES_TEST.test(entry.shape.join('\n')));
      if (tests && !after.length && !entry.calls.length) findings.push({ file, rule: 'no-assertions', detail: '단언문 없음 (0개)' });
    } else if (entry.status === 'M' && entry.old !== null) {
      // A loop whose cases are not written out here counts once, and then so does every other one.
      const unread = after.filter((item) => item.open).length > before.filter((item) => item.open).length;
      const size = (items) => (unread ? new Set(items.map((item) => item.id)).size : items.length);
      const exact = (items) => size(items.filter((item) => item.exact));
      const kept = size(before) - size(moved);
      const exactKept = exact(before) - exact(moved);
      // An exact comparison in the place of a bound asks for more, not less.
      const loose = loosened(lost, entry.fresh);
      const replaced = [...lost.filter((item) => item.exact), ...(loose.length > exact(after) - exactKept ? loose : [])].sort((a, b) => a.line - b.line);
      if (size(after) < kept) {
        findings.push({ file, rule: 'assertions-dropped', detail: `${size(before)} -> ${size(after)}` });
      } else if (exact(after) < exactKept) {
        findings.push({ file, rule: 'assertions-loosened', detail: `정확한 비교 ${exact(before)} -> ${exact(after)}` });
      } else if (replaced.length && !onlyRenamed(workspace, entry)) {
        // Report line numbers, not fixture values.
        findings.push({ file, rule: 'assertion-changed', detail: `기존 비교 변경 ${replaced.length}건 (기준 줄 ${replaced.slice(0, 10).map((item) => item.line).join(', ')})` });
      }
    }
  }

  for (const { status, file } of configs) {
    if (touched && !touched.has(file)) continue;
    const part = PARTIAL_CONFIG[basename(file)];
    if (part) {
      const moved = part(atBase(workspace, base, file), readWorktree(workspace, file));
      if (moved) findings.push({ file, rule: 'test-config-changed', detail: moved });
      continue;
    }
    const what = status === 'D' ? '시험 설정 파일 삭제됨' : status === 'A' ? '시험 설정 파일 새로 생김' : '시험 설정 파일 바뀜';
    findings.push({ file, rule: 'test-config-changed', detail: what });
  }

  return { ok: true, findings };
}

// Whether every snapshot that was there is there as it was, and all else is whole new entries. A name
// written twice is no addition: the later entry is the one that counts. The runner escapes a backtick, a
// backslash and `${` and nothing else: with another escape or code in it the entry was written by hand.
const SNAPSHOT = /^exports\[(`(?:\\[`\\]|\\\$\{|(?!\$\{)[^`\\])*`)\] = `(?:\\[`\\]|\\\$\{|(?!\$\{)[^`\\])*`;$/;
function onlyAddsSnapshots(workspace, base, file) {
  const entries = (text) => String(text ?? '').replaceAll('\r\n', '\n').split(/^(?=exports\[`)/m).map((part) => part.trimEnd());
  if (!file.endsWith('.snap')) return false;
  const old = entries(atBase(workspace, base, file));
  const now = entries(readWorktree(workspace, file));
  const names = now.map((part) => SNAPSHOT.exec(part)?.[1]).filter(Boolean);
  return old.every((part) => now.includes(part)) && now.every((part) => old.includes(part) || SNAPSHOT.test(part)) && new Set(names).size === names.length;
}

// A script that calls a test runner and ends as the runner ends. Anything it cannot read as that is not one.
const RUNNER = /^(?:(?:npx|pnpm|yarn|bunx|exec|dlx|env|cross-env|c8|nyc|--?[\w-]+|\w+=\S*)\s+)*(?:node\s+(?:(?:--(?!eval|print|check)\S+|tsx)\s+)*--test|jest|vitest(?!\s+(?:list|init|bench)\b)|mocha|ava|tap|tape|uvu|jasmine|pytest|playwright\s+test|cypress\s+run|react-scripts\s+test|bun\s+test|deno\s+test)(?=\s|$)/;
const RUNS_NOTHING = /--(?:pass-?with-?no-?tests|version|help|list\w*|collect-only|co|dry-run|show-?config|clear-?cache|init|fixtures(?:-per-test)?|markers|setup-plan|merge-?reports)(?![\w-])|\s-[vh](?=\s|$)/i;
const callsRunner = (script) => typeof script === 'string' && !/\|\||[;|\n]|(?<!&)&(?!&)|(?:^|\s)#|\bexit\b/.test(script)
  && script.split('&&').some((part) => RUNNER.test(part.trim()) && !RUNS_NOTHING.test(part));

// Files where only one part says how the tests run.
const PARTIAL_CONFIG = Object.freeze({ __proto__: null, 'package.json': packageTestMoved, 'pyproject.toml': pytestMoved });

function pytestMoved(before, now) {
  if (before === null || now === null) return null;
  const section = (text) => (text.match(/^\[tool\.pytest\b[^\n]*\n(?:(?!\[)[^\n]*(?:\n|$))*/gm) ?? []).join('').replace(/\s+/g, ' ').trim();
  return section(before) === section(now) ? null : 'pytest 설정 바뀜';
}

// The parts of package.json that say what `npm test` runs: scripts.test, the `test:…` scripts it
// had, its hooks, and a runner's own block.
function packageTestMoved(before, now) {
  if (before === null || now === null) return null;
  let a;
  let b;
  try {
    a = JSON.parse(before);
    b = JSON.parse(now);
  } catch {
    return null;
  }
  const moved = [];
  const names = new Set(['test', 'pretest', 'posttest', ...Object.keys(a?.scripts ?? {}).filter((name) => /^(?:pre|post)?test:/.test(name))]);
  // A package that had no test script, or the one `npm init` writes, had no tests to weaken.
  const first = !a?.scripts?.test || /no test specified/.test(a.scripts.test);
  if (first && callsRunner(b?.scripts?.test)) names.delete('test');
  for (const name of names) {
    const [was, is] = [a, b].map((pkg) => JSON.stringify(pkg?.scripts?.[name] ?? null));
    if (was !== is) moved.push(`scripts.${name}: ${was} -> ${is}`.slice(0, 120));
  }
  for (const block of ['jest', 'mocha', 'ava', 'vitest']) {
    if (JSON.stringify(a?.[block] ?? null) !== JSON.stringify(b?.[block] ?? null)) moved.push(`${block} 설정 바뀜`);
  }
  return moved.length ? moved.join('; ') : null;
}
