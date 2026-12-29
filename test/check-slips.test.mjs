// What the checks of reports, tests and documents read wrongly: a true line that was held against its writer, or a
// false one let by, each beside the form that was read right.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { NEON, context, fakeExec, sandbox } from '../fixtures/kit.mjs';
import { swallowedFailure } from '../lib/guards/check-output.mjs';
import { claimChecks, compileClaimRules, proseLines } from '../lib/guards/claim-checks.mjs';
import { mergeClaimRules } from '../lib/guards/claim-checks.mjs';
import { coverAudit } from '../lib/guards/cover.mjs';
import { calendar, numericText } from '../lib/guards/display-values.mjs';
import { missingDocRequirements } from '../lib/guards/doc-checklist.mjs';
import { sourceDocRequirements } from '../lib/guards/doc-source.mjs';
import { addSchedule, checkSchedule, zoneOf } from '../lib/guards/document-time.mjs';
import { checkExists } from '../lib/guards/exists.mjs';
import { keyedRows, namedKeys } from '../lib/guards/grouped-facts.mjs';
import { impactGap } from '../lib/guards/impact-gap.mjs';
import { impactedTests } from '../lib/guards/impact.mjs';
import { lookupFindings } from '../lib/guards/lookup-results.mjs';
import { observedFindings } from '../lib/guards/observed-facts.mjs';
import { pendingPolicy } from '../lib/guards/policy-source.mjs';
import { queryFindings } from '../lib/guards/query-claims.mjs';
import { researchCitations } from '../lib/guards/research-citations.mjs';
import { failPrint } from '../lib/guards/stagnation.mjs';
import { lintStructure } from '../lib/guards/structure.mjs';
import { caseReader } from '../lib/guards/test-cases.mjs';
import { auditTests } from '../lib/guards/tests-audit.mjs';
import { fileFindings, fileHistory, observeShell } from '../lib/guards/transcript-files.mjs';
import { extractionMismatch, measurementCheck, recordExtractions } from '../lib/packs/forensic-digests.mjs';
import { integrityFindings } from '../lib/packs/forensic-integrity.mjs';
import { answerRun, checkRun, checkedOutput, constantResult, openRun, recordStage, recordStep, reportRun, resolveStep, runGit, writeBrief } from '../lib/run.mjs';

const LATE = Date.now() + 3_600_000;
const FENCE = '`'.repeat(3);
const put = (root, files) => { for (const [path, text] of Object.entries(files)) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); } };
const folder = (t, files) => { const { workspace } = sandbox(t); put(workspace, files); return workspace; };
const RULES = compileClaimRules(mergeClaimRules(JSON.parse(readFileSync(new URL('../config/claim-rules.json', import.meta.url), 'utf8'))));
const wrong = (artifact, text) => claimChecks({ artifact, sources: [{ name: 'a.md', text }], rules: RULES }).numbers.map(({ line }) => line);

test('figures: a word that starts like a month, a goal, and an amount said in parts', () => {
  assert.deepEqual(wrong('Margin 15%\n', '| Margin | 15% |\n'), []);
  assert.deepEqual(wrong('Decrease 15%\n', '| Decrease | 15% |\n'), []);
  assert.deepEqual(wrong('Margin 16%\n', '| Margin | 15% |\n'), [1]);
  assert.deepEqual(wrong('March 5, 2026\n', '2026-03-05\n'), []);
  for (const name of ['목표', '목표액', '지표']) assert.deepEqual(wrong(`매출 ${name} 120억 원이다.\n`, `매출 ${name} 80억 원\n`), [1], name);
  assert.deepEqual(wrong('표 120에 적었다.\n', '매출 80억 원\n'), []);
  for (const amount of ['1천5백만 원', '1500만 원', '1천 5백만 원', '15,000,000원']) assert.deepEqual(wrong(`계약금 ${amount}\n`, '계약금 15,000,000원\n'), [], amount);
  assert.deepEqual(wrong('계약금 1천6백만 원\n', '계약금 15,000,000원\n'), [1]);
  assert.deepEqual(wrong('수수료 3천5백원\n', '수수료 3,500원\n'), []);
  assert.deepEqual(wrong('수수료 2천3백50만 원\n', '수수료 23,500,000원\n'), []);
});

test('fences: one in a comment, one on the line of its item, and backticks closed on their line', () => {
  assert.deepEqual(wrong(`<!--\n${FENCE}\n-->\n매출은 999원이다.\n`, '매출 500원\n'), [4]);
  assert.deepEqual(wrong(`${FENCE}npm test${FENCE}\n매출은 999원이다.\n`, '매출 500원\n'), [2]);
  assert.deepEqual(wrong(`- ${FENCE}js\n  f(1)\n  ${FENCE}\n\n매출은 999원이다.\n`, '매출 500원\n'), [5]);
  assert.deepEqual(proseLines(`a\n    ${FENCE}js\n    1\n    ${FENCE}\nb`), ['a', '', '', '', 'b']);
  const rules = (text) => lintStructure(text, 'doc.md').map(({ line, rule }) => `${line}:${rule}`);
  for (const text of [`- ${FENCE}js\n  f()\n  ${FENCE}\n`, `1. ${FENCE}\n   f()\n   ${FENCE}\n`, `- a\n  ${FENCE}js\n  f()\n  ${FENCE}\n`]) assert.deepEqual(rules(text), [], text);
  assert.deepEqual(rules(`- ${FENCE}js\n  f()\n`), ['1:fence-unclosed']);
  assert.deepEqual(rules(`a\n${FENCE}${FENCE[0]}\n${FENCE}\n`), ['2:fence-unclosed']);
  const urls = (first) => researchCitations('', `${first}\nhttps://a.example/x\nhttps://b.example/y`).urls;
  assert.deepEqual([urls(`${FENCE}npm test${FENCE} passed`), urls(`- ${FENCE}\n  x\n  ${FENCE}`), urls(FENCE)], [2, 2, 0]);
});

test('cover: an item marked in part is found, and a missing one is not', () => {
  const found = (source, target) => coverAudit(source, [{ file: 't.md', text: target }]).map((item) => item.found);
  for (const line of ['- **Foo** bar', '- see [Foo](https://a.example) bar', '- `a` and __b__']) assert.deepEqual(found(line, line), [true], line);
  assert.deepEqual(found('- **Foo** bar', '- Foo baz'), [false]);
  assert.deepEqual(found(`- ${FENCE}\n  x\n  ${FENCE}\n- Foo`, 'none').at(-1), false);
});

test('times and counts in words', () => {
  assert.equal(calendar('오후 3시 반'), '15:30');
  assert.equal(calendar('오후 3시 반에 만났다'), '15:30에 만났다');
  assert.equal(calendar('오후 3시 반드시'), '15:00 반드시');
  assert.equal(numericText('이 건은 완료했다'), '이 건은 완료했다');
  assert.deepEqual(['세 건은', '이십 건', '삼 건'].map(numericText), ['3건은', '20건', '3건']);
});

test('schedules: a range with a hyphen, and a zone that says its own offset', () => {
  const check = (known, line, zone) => { const schedules = new Map(); addSchedule(schedules, known, zone); return checkSchedule(schedules, line); };
  assert.deepEqual(['16:00-17:00', '16:00–17:00', '14:00-15:00'].map((range) => check('변경 후: 2025-05-01 14:00-15:00', `변경 후: ${range}`)), [false, false, true]);
  assert.equal(check('신청 마감: 2026-03-05 18:00', '신청 마감: 2026-03-05 18:00 KST', zoneOf('## 일정 (KST+9)')), true);
  assert.ok(Number.isNaN(zoneOf('KST+8')));
});

test('documents: a period with a space, error codes asked for alone, a strategy that is no draft', () => {
  const missing = (text) => missingDocRequirements([{ kind: 'rate', label: 'r', terms: ['100', 'minute'] }], text).length;
  assert.deepEqual(['10 분 동안 100회', '10분 동안 100회', '1 분 동안 100회', '분당 100회'].map(missing), [1, 1, 0, 0]);
  const terms = (task) => sourceDocRequirements(task, [{ file: 'api.py', text: 'ROUTES = [("GET", "/a", "f")]\nERROR_CODES = {"not_found": 404}\n' }]).map((item) => item.terms);
  assert.deepEqual(terms('Document the error codes.'), [['not_found', '404']]);
  assert.deepEqual(terms('Document the endpoints.'), [['GET', '/a']]);
  const pending = (text) => pendingPolicy(['p.md'], () => text) !== null;
  assert.deepEqual(['가격 확정 전략: 할인율 10%', '가격 확정 전 할인율 10%', '확정전: 할인율 10%'].map(pending), [false, true, true]);
});

test('names: a key behind a longer one, and the command of a package with one bin', (t) => {
  const index = keyedRows([{ id: 'A-1' }, { id: 'A-10' }], 'id');
  assert.deepEqual(namedKeys(index, 'A-10은 5건, A-1은 3건', LATE), ['A-10', 'A-1']);
  assert.deepEqual(namedKeys(index, 'A-10은 5건', LATE), ['A-10']);
  const found = (name) => checkExists('Run `lzfoocmd --help` first.', { workspace: folder(t, { 'package.json': JSON.stringify({ name, bin: './cli.js' }) }), pathEnv: '' }).map((hit) => hit.found);
  assert.deepEqual([found('lzfoocmd'), found('@me/lzfoocmd'), found('other')], [[true], [true], [false]]);
});

test('impact: an import of a folder reaches its index, and `pytest .` leaves nothing out', (t) => {
  const js = folder(t, { 'index.js': '', 'lib/index.js': '', 'test/a.test.js': "require('..');", 'test/b.test.js': "require('../lib/');", 'test/c.test.js': "require('../lib');" });
  const tests = (root, file) => impactedTests(root, [file]).tests.map((item) => item.test);
  assert.deepEqual(tests(js, 'index.js'), ['test/a.test.js']);
  assert.deepEqual(tests(js, 'lib/index.js'), ['test/b.test.js', 'test/c.test.js']);
  const py = folder(t, { 'a/__init__.py': 'VERSION = 1\n', 'a/b/__init__.py': '', 'a/b/test_c.py': 'from .. import VERSION\n', 'a/test_d.py': 'from . import VERSION\n', 'test_other.py': '' });
  assert.deepEqual(tests(py, 'a/__init__.py'), ['a/b/test_c.py', 'a/test_d.py']);
  const gap = (cmd) => impactGap(py, [{ cmd, expect: 0 }], ['a/__init__.py'])?.missed.length ?? 0;
  assert.deepEqual(['pytest .', 'pytest ./', 'pytest a', 'pytest test_other.py'].map(gap), [0, 0, 0, 2]);
});

test('a script that hides a failure is read behind every spelling of the command', (t) => {
  const root = folder(t, { 'package.json': JSON.stringify({ scripts: { test: 'jest || true' } }), Makefile: 'test:\n\tnode root.js || true\n', 'sub/Makefile': 'test:\n\tnode sub.js || true\n', 'sub/b.mk': 'test:\n\tnode b.js || true\n' });
  const hidden = (command) => swallowedFailure(command, root)?.command;
  for (const command of ['npm t', 'npm tst', 'npm test', 'npm run test', 'pnpm t', 'pnpm test']) assert.equal(hidden(command), 'jest', command);
  for (const command of ['make -C sub test', 'make -Csub test', 'make --directory=sub test', 'make --directory sub test']) assert.equal(hidden(command), 'node sub.js', command);
  for (const command of ['make -f sub/b.mk test', 'make --file=sub/b.mk test', 'make -fsub/b.mk test']) assert.equal(hidden(command), 'node b.js', command);
});

test('a failure that names a new temp folder each time is one failure', () => {
  const print = (dir) => failPrint(`not ok 1 - keeps the tail\n  at ${dir}x.js:3\n`).print;
  assert.equal(print('C:\\Users\\kim lee\\AppData\\Local\\Temp\\app-QxZkWp\\'), print('C:\\Users\\kim lee\\AppData\\Local\\Temp\\app-RtYmLs\\'));
  assert.equal(print('/tmp/app-QxZkWp/'), print('/tmp/app-RtYmLs/'));
  assert.notEqual(print('C:\\Users\\kim\\proj\\one\\'), print('C:\\Users\\kim\\proj\\two\\'));
});

test('listings and fields: the afternoon, a longer label, and two counts that differ', () => {
  const listed = (said, half) => {
    const verified = new Set();
    const findings = lookupFindings({ lines: [said], commands: [{ command: 'dir report.txt', stdout: `01/02/2024  03:05 ${half}             1,234 report.txt\n`, exit: 0, parsed: [{ argv: ['dir', 'report.txt'], redirs: [], before: '' }] }], request: '', sources: [], verified, deadline: LATE });
    return [findings.length, verified.size];
  };
  for (const said of ['report.txt was modified at 3:05 PM', 'report.txt was modified at 15:05', 'report.txt 수정 시각: 오후 3:05']) assert.deepEqual(listed(said, 'PM'), [0, 1], said);
  assert.deepEqual(listed('report.txt was modified at 3:05 PM', 'AM'), [1, 0]);
  const observe = (source, text) => {
    const verified = new Set(), seen = { sources: [{ name: '/w/run.log', text: source }], commands: [] };
    const found = observedFindings({ text, transcript: { answer: text, scope: { request: '' }, observationsBefore: () => seen }, rules: { evidenceChecks: [] }, deadline: LATE, prior: [], verified, seen });
    return [found.map(({ rule }) => rule), verified.size];
  };
  const both = 'time: 2024-01-01T00:00:00Z\nend time: 2024-01-01T01:00:00Z\n';
  assert.deepEqual(observe(both, 'end time: 2024-01-01T01:00:00Z')[0], []);
  assert.deepEqual(observe(both, 'end time: 2024-01-01T02:00:00Z')[0], ['field-value']);
  for (const rows of ['.log: 3건\n.log: 4', '.log: 4\n.log: 3건', '.log: 3건\n.log: 4건']) for (const n of [3, 4]) assert.deepEqual(observe(rows, `확장자 .log ${n}건`), [[], 0], `${rows} ${n}`);
  assert.deepEqual(observe('.log: 3건', '확장자 .log 4건')[0], ['file-count']);
});

test('queries: a time with colons, and rows that are not deleted', () => {
  const time = (said) => queryFindings({ commands: [{ command: 'sqlite3 a.db "SELECT id, created_at FROM orders"', stdout: '1|2024-01-01 10:20:30', exit: 0 }], lines: [`id=1 created_at: ${said}`] }).map(({ rule }) => rule);
  assert.deepEqual(time('2024-01-01 10:20:30'), []);
  assert.deepEqual(time('2024-01-01 10:20:31'), ['sql-row']);
  const count = (where, n) => ({ command: `sqlite3 -header -tabs lab.sqlite "select count(*) from messages${where};"`, stdout: `count(*)\n${n}\n`, exit: 0 });
  const commands = [count('', 10), count(' where deleted = 1', 3), count(' where deleted = 0', 7)];
  const rules = (line, seen = commands) => queryFindings({ commands: seen, lines: [line] }).map(({ rule }) => rule);
  for (const seen of [commands, commands.slice(0, 2)]) assert.deepEqual(rules('There are 10 messages, 7 are not deleted', seen), []);
  for (const line of ['There are 10 messages, 8 are not deleted', 'There are 10 messages, none are deleted', 'There are 9 messages, 7 are not deleted']) assert.deepEqual(rules(line), ['sql-count'], line);
  assert.deepEqual(rules('There are 9 messages', commands.slice(2)), ['sql-count']);
});

test('files a command did change: perl and ruby in place, and yarn alone', () => {
  const rules = (line, argv) => { const files = fileHistory('/work'); if (argv) observeShell(files, [{ argv, redirs: [], depth: 0 }], 1, { exit_code: 0, content: '' }); return fileFindings(line, files, 2).map(({ rule }) => rule); };
  const edit = '`src/app.js`를 수정했습니다.', lock = '`yarn.lock`을 수정했습니다.', no = ['edit-not-observed'];
  for (const flags of [['-pi', '-e'], ['-0pi', '-e'], ['-i', '-pe'], ['-i.bak', '-pe'], ['-pi.bak', '-e'], ['-0777', '-pi', '-e']]) assert.deepEqual(rules(edit, ['perl', ...flags, 's/a/b/', 'src/app.js']), [], flags.join(' '));
  assert.deepEqual(rules(edit, ['ruby', '-i', '-pe', 'x', 'src/app.js']), []);
  for (const argv of [null, ['perl', '-ne', 'print', 'src/app.js'], ['perl', '-Mstrict', '-ne', 'print', 'src/app.js'], ['perl', '-Ilib', '-ne', 'print', 'src/app.js']]) assert.deepEqual(rules(edit, argv), no, String(argv));
  for (const argv of [['yarn'], ['yarn', '--immutable'], ['yarn', 'install']]) assert.deepEqual(rules(lock, argv), [], String(argv));
  for (const argv of [['yarn', '--version'], ['yarn', 'test']]) assert.deepEqual(rules(lock, argv), no, String(argv));
});

test('the cases of a Python test are counted when its arguments stand on lines of their own', () => {
  const rows = (head) => {
    const code = `@pytest.mark.parametrize('a,b,want', [(1,2,3),(2,2,4),(3,3,6)])\n${head}    assert add(a, b) == want\n\ndef other():\n    assert x\n`;
    const reader = caseReader(code, code.replace(/'([^'\n]*)'/g, (_, s) => `'${'x'.repeat(s.length)}'`), 'test_add.py');
    return [reader.rowsAt(code.indexOf('assert add')).length, reader.rowsAt(code.indexOf('assert x')).length];
  };
  for (const head of ['def test_add(a, b, want):\n', 'def test_add(\n    a,\n    b,\n    want,\n):\n', 'def test_add(a,\n             b, want):\n']) assert.deepEqual(rows(head), [3, 1], head);
});

test('weakened tests: a check behind # in Elixir, a name that starts with not, and bounds in another order', (t) => {
  const audit = (file, before, after) => {
    const root = folder(t, { [file]: before }), config = ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false'];
    for (const args of [['init', '-q'], [...config, 'add', '-A'], [...config, 'commit', '-qm', 'init']]) assert.equal(runGit(root, args).ok, true);
    put(root, { [file]: after });
    const { ok, findings } = auditTests(root, 'HEAD');
    assert.equal(ok, true);
    return findings.length > 0;
  };
  const elixir = (mark) => `defmodule MathTest do\n  use ExUnit.Case\n\n  test "adds" do\n    ${mark}assert(add(1, 2) == 3)\n    assert(add(2, 2) == 4)\n  end\nend\n`;
  assert.equal(audit('math_test.exs', elixir(''), elixir('# ')), true);
  const python = (check) => `def test_sends():\n    notified = len([1] * 20)\n    assert ${check}\n`;
  assert.deepEqual([1, 10].map((n) => audit('tests/test_send.py', python('notified >= 5'), python(`notified >= ${n}`))), [true, false]);
  assert.deepEqual([1, 10].map((n) => audit('tests/test_send.py', python('not notified >= 5'), python(`not notified >= ${n}`))), [false, true]);
  // The number may stand in front, or on both sides.
  assert.deepEqual([1, 10].map((n) => audit('tests/test_send.py', python('5 < notified'), python(`${n} < notified`))), [true, false]);
  assert.deepEqual(['0 < notified < 30', '3 < notified < 90', '4 < notified < 20'].map((now) => audit('tests/test_send.py', python('3 < notified < 30'), python(now))), [true, true, false]);
  const php = (mark) => `<?php\nclass MathTest extends TestCase {\n  #[Test]\n  public function testAdds() {\n    ${mark}$this->assertSame(3, add(1, 2));\n    $this->assertSame(4, add(2, 2));\n  }\n}\n`;
  assert.deepEqual(['# ', '// '].map((mark) => audit('tests/MathTest.php', php(''), php(mark))), [true, true]);
  const js = (...checks) => `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { a, b } from '../src/m.mjs';\ntest('bounds', () => {\n${checks.map((check) => `  assert.ok(${check});\n`).join('')}});\n`;
  const old = js('a() > 1', 'b() > 5');
  assert.deepEqual([js('b() > 6', 'a() > 2'), js('a() > 2', 'b() > 6'), js('a() > 2', 'b() > 3')].map((now) => audit('test/m.test.mjs', old, now)), [false, false, true]);
});

test('files looked at: permissions are no time, a width no length in time, and `다르지 않다` is the same', () => {
  const read = (command, stdout) => { const files = new Map(); recordExtractions([{ command, stdout, exit: 0 }], (path, key, value) => { if (!files.has(path)) files.set(path, new Map()); files.get(path).set(key, value); }, Infinity); return files; };
  const stat = (command, stdout) => { const facts = read(command, stdout).get('f.jpg'); return [facts.get('size'), facts.get('time:accessed')]; };
  assert.deepEqual(stat("stat -c '%a %s' f.jpg", '644 1234\n'), ['1234', undefined]);
  assert.deepEqual(stat("stat -c '%X %s' f.jpg", '1714557600 1234\n'), ['1234', '2024-05-01T10:00:00.000Z']);
  assert.deepEqual(stat("stat -f '%a %z' f.jpg", '1714557600 1234\n'), ['1234', '2024-05-01T10:00:00.000Z']);
  const facts = read('ffprobe -v error -show_entries stream=width:format=duration -of json clip.mp4', JSON.stringify({ streams: [{ width: 1920 }], format: { duration: '12.5' } })).get('clip.mp4');
  const rule = (text) => measurementCheck(facts, text)?.rule ?? null;
  assert.deepEqual(['가로 길이: 1920px', '길이: 1920 픽셀', '영상 길이: 12.5초', '길이: 99초', '재생 시간: 99초'].map((text) => rule(`clip.mp4 ${text}`)), [null, null, null, 'media-duration', 'media-duration']);
  const digests = (other) => [...read('sha256sum a.jpg b.jpg', `${'ab12'.repeat(16)}  a.jpg\n${other.repeat(16)}  b.jpg\n`).values()];
  const compare = (records, text) => extractionMismatch(records, `a.jpg와 b.jpg의 SHA-256 해시는 ${text}.`, '', Infinity) ?? null;
  assert.deepEqual(['서로 다르지 않다', '같다', '다르다', '불일치 없음'].map((text) => compare(digests('ab12'), text)), [null, null, 'digest-comparison', null]);
  assert.deepEqual(['서로 다르지 않다', '다르다'].map((text) => compare(digests('cd34'), text)), ['digest-comparison', null]);
});

test('notes: what was written down is copied with its time and its semicolon', () => {
  const rules = (label, noted, said) => integrityFindings({ lines: ['sample.bin', `${label}: ${said}`], sources: [{ name: 'journal.txt', text: `대상: sample.bin\n${label}: ${noted}` }], commands: [], deadline: Infinity }).map(({ rule }) => rule);
  assert.deepEqual(rules('마지막 작업', '10:30 복사', '10:30 복사'), []);
  assert.deepEqual(rules('마지막 작업', '10:30 복사', '10:40 복사'), ['last-operation']);
  assert.deepEqual(rules('로그 위치', '3층; 보관함', '3층; 보관함'), []);
  assert.deepEqual(rules('로그 위치', '3층', '3층 보관함'), ['indicator-location']);
  assert.deepEqual(rules('로그 위치', '3층; 보관함', '4층; 보관함'), ['indicator-location']);
});

test('a script\'s own -p or -c is no code of the program that runs it', () => {
  for (const line of ['node scripts/verify.mjs -p 3000', 'python3 check.py -c 0', 'node -r ./setup.js scripts/verify.mjs -e 0', 'perl -Ilib t.pl', 'ruby -rset x.rb', 'perl -eok()', 'python3 -Werror check.py']) assert.equal(constantResult(line.split(' ')), false, line);
  for (const line of ['node -e 0', 'node -p 1', 'node -r ./setup.js -e 0', 'python3 -c pass', 'perl -e1', 'ruby -e0', 'python3 -cpass', 'php -r1;', 'perl -we1']) assert.equal(constantResult(line.split(' ')), true, line);
});

// A run with its brief, ready to work.
function working(t, { task = 'fix a failing test', done = 'node --test', scope = 'note.md', flags, output = 'ok\n', extra = {} } = {}) {
  const box = sandbox(t), ctx = { ...context(box, { model: NEON, realTree: true, exec: fakeExec(Array.from({ length: 4 }, () => ({ exit: 0, output }))) }), ...extra };
  put(box.workspace, { 'note.md': 'Notes.\n' });
  const opened = openRun(ctx, { task, ...(flags ? { flags } : {}) });
  if (opened.run.state === 'awaiting_answer') answerRun(ctx, 'proceed');
  writeBrief(ctx, { goal: 'g', scope, done: [{ cmd: done, expect: 0 }] });
  return { box, ctx };
}

test('runs: what a check over two lines printed is only what it printed', (t) => {
  const output = '# tests 3\n# pass 3\n# fail 0\n';
  for (const done of ['node --test --test-name-pattern "alpha beta"', 'node --test --test-name-pattern "alpha\nbeta"']) {
    const { results, dir } = checkRun(working(t, { done, output }).ctx);
    assert.equal(checkedOutput(dir, results[0]), output, done);
  }
});

test('runs: a hold is not released with an empty receipt', (t) => {
  const { ctx } = working(t), held = recordStep(ctx, { name: 'uncertain effect', uncertain: true });
  assert.throws(() => resolveStep(ctx, held.step.id, { receipt: ' ' }), /확인 기록이 비어/);
  assert.equal(resolveStep(ctx, held.step.id, { receipt: 'commit abc1234' }).step.status, 'done');
});

test('runs: a result named in Korean and Latin letters is that file', (t) => {
  for (const file of ['조사v2.md', 'docs/조사.md', 'josa-v2.md']) {
    const { box, ctx } = working(t, { task: `결과를 ${file}에 정리`, scope: file, flags: { research: true }, extra: { session: { conversationId: 'c-1' } } });
    put(box.workspace, { [file]: '# 조사\n\n출처: https://a.example/plugins , https://b.example/review\n' });
    assert.equal(recordStage(ctx, { part: 'research', file, receipt: 'x' }).step.file, file);
  }
});

test('runs: a look at the screen that was not finished is no claim that it was', (t) => {
  const faulted = (line) => {
    const { ctx } = working(t, { task: '사용법 문서를 정리해 줘', extra: { reportSessionId: 'c-1' } });
    checkRun(ctx);
    let text = '';
    for (let i = 0; i < 3; i += 1) { const result = reportRun(ctx, { did: [line] }); text += JSON.stringify(result); if (result.status === 'reported') break; }
    return text.includes('화면 확인 근거 없음');
  };
  for (const line of ['화면 확인을 완료했다', '화면 확인 통과', '화면 확인했다']) assert.equal(faulted(line), true, line);
  for (const line of ['화면 확인을 완료하지 못했다', '화면 확인을 통과하지 못했다', '화면 확인 완료 전이다']) assert.equal(faulted(line), false, line);
});

test('the same slips in other clothes: a fence in a quotation, times of day, ranges and rates in words', () => {
  assert.deepEqual(wrong(`> ${FENCE}\n> 매출 1원\n> ${FENCE}\n매출은 999원이다.\n`, '매출 500원\n'), [4]);
  assert.deepEqual(wrong(`> - ${FENCE}js\n>   매출 1원\n매출은 999원이다.\n`, '매출 500원\n'), [3], 'a quotation that ends takes its fence with it');
  assert.deepEqual(wrong('> 매출은 999원이다.\n', '매출 500원\n'), [1]);
  for (const [said, clock] of [['저녁 7시 반', '19:30'], ['밤 11시 30분', '23:30'], ['밤 12시 10분', '00:10'], ['밤 1시 10분', '01:10'], ['새벽 12시 30분', '00:30'], ['새벽 2시 반', '02:30'], ['아침 8시 5분', '08:05'], ['낮 12시 30분', '12:30'], ['낮 1시 30분', '13:30'], ['밤 23:30', '23:30'], ['새벽 00:30', '00:30'], ['저녁 19시 30분', '19:30']]) assert.equal(calendar(said).replace(/^\p{L}+ /u, ''), clock, said);
  const check = (line) => { const schedules = new Map(); addSchedule(schedules, '변경 후: 2025-05-01 14:00-15:00'); return checkSchedule(schedules, line); };
  assert.deepEqual(['변경 후: 16:00부터 17:00까지', '변경 후: 14:00부터 15:00까지'].map(check), [false, true]);
  const missing = (text) => missingDocRequirements([{ kind: 'rate', label: 'r', terms: ['100', 'minute'] }], text).length;
  assert.deepEqual(['100회/분', '100회 / 1분', '매분 100회', '매 분 최대 100회', '100회/분으로 제한', '100회/분이다', '100회/10분', '30분마다 100회', '매시간 100회', '100회/분기', '100건/분석', '100회/분할'].map(missing), [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1]);
  const pending = (text) => pendingPolicy(['p.md'], () => text) !== null;
  for (const text of ['확정 전용 할인 10%', '확정 전자 계약 할인 10%', '확정 전면 할인율 10%', '확정 전국 요율 10%', '확정 전략: 할인율 10%']) assert.equal(pending(text), false, text);
  for (const text of ['확정 전이라 할인율 10%', '확정 전에는 할인율 10%', '할인율 10% (확정 전)', '할인율 10%는 확정 전이지만 적용', '확정 전인데 할인율 10%', '확정 전이라도 할인율 10%', '확정 전이에요 할인율 10%', '확정 전이었다 할인율 10%', '확정 전에서 할인율 10%', '확정 전도 할인율 10%', '확정 전의 할인율 10%', '확정 전까지 할인율 10%']) assert.equal(pending(text), true, text);
});

test('impact: a module brings in the packages above it', (t) => {
  const py = folder(t, { 'a/__init__.py': 'V = 1\n', 'a/b/__init__.py': '', 'a/b/c.py': '', 'src/p/__init__.py': '', 'src/p/m.py': '', 'test_1.py': 'import a.b\n', 'test_2.py': 'from a.b import c\n', 'test_3.py': 'import a.b.c as d\n', 'test_4.py': 'from p.m import x\n', 'test_5.py': 'import os\n' });
  const tests = (file) => impactedTests(py, [file]).tests.map((item) => item.test).sort();
  assert.deepEqual(tests('a/__init__.py'), ['test_1.py', 'test_2.py', 'test_3.py']);
  assert.deepEqual(tests('src/p/__init__.py'), ['test_4.py']);
});

test('files a command did change: the lock file of each package manager', () => {
  const rules = (line, argv) => { const files = fileHistory('/work'); observeShell(files, [{ argv, redirs: [], depth: 0 }], 1, { exit_code: 0, content: '' }); return fileFindings(line, files, 2).map(({ rule }) => rule); };
  for (const [file, ...argv] of [['bun.lock', 'bun', 'install'], ['bun.lock', 'bun', 'add', 'x'], ['uv.lock', 'uv', 'add', 'x'], ['uv.lock', 'uv', 'sync'], ['uv.lock', 'uv', 'run', 'x'], ['Cargo.lock', 'cargo', 'build'], ['poetry.lock', 'poetry', 'lock'], ['Cargo.lock', 'cargo', 'update'], ['Gemfile.lock', 'bundle', 'install'], ['composer.lock', 'composer', 'require', 'x']]) assert.deepEqual(rules(`\`${file}\`을 수정했습니다.`, argv), [], argv.join(' '));
  for (const [file, ...argv] of [['bun.lock', 'bun', 'test'], ['uv.lock', 'uv', 'pip', 'list'], ['Cargo.lock', 'cargo', 'fmt'], ['package-lock.json', 'npm', 'run', 'build']]) assert.deepEqual(rules(`\`${file}\`을 수정했습니다.`, argv), ['edit-not-observed'], argv.join(' '));
});

test('read claims attach to a file through modifiers, but explicit non-reads need no receipt', t => {
  const { box, ctx } = working(t, { task: '사용법 문서를 정리해 줘', extra: { reportSessionId: 'c-1' } });
  put(box.workspace, { 'note.md': 'Updated notes.\n' });
  checkRun(ctx);
  const did = ['화면 확인 완료 여부는 알 수 없다.', 'No UI checks passed because none ran.',
    '`photo.png`를 열 수 없었다.', '`photo.png` was not opened.', '|`photo.png`|미열람|',
    'I did not read the entire `other.md`.'];
  assert.equal(reportRun(ctx, { did }).report.outcome.verdict, 'verified');
});

test('short modifiers do not stand in for evidence of a read', t => {
  const { box, ctx } = working(t, { task: '사용법 문서를 정리해 줘', extra: { reportSessionId: 'c-1' } });
  put(box.workspace, { 'note.md': 'Updated notes.\n' });
  checkRun(ctx);
  const did = ['`guide.md` 파일을 검토했다.', '`intro.md`의 내용을 읽었다.', 'I read the entire `note.md`.'];
  const { report } = reportRun(ctx, { did });
  assert.equal(report.outcome.unverified.filter(item => item.name === '읽기 미확인').length, 3);
});
