// bench/blind-1224f: cases by a reviewer who read the code with no knowledge of earlier reviews. What each
// should give is the reviewer's; the ids below are the ones decided otherwise (docs/REVIEW-1222.md).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cases } from '../bench/blind-1224f/evidence.mjs';
import { conversation, judge, read, run } from '../bench/blind-1222/lib.mjs';

const kindOf = (c) => judge(conversation(c.steps, c.ask), c.report, c.line ?? 1).split(':')[0];
const DECIDED = new Set(['F04f', 'F04g', 'F07o', 'F12g', 'F12j', 'F15n', 'F15r', 'F21d']);

test('no true line is sent back, and one the evidence shows is verified', () => {
  const wrong = cases.filter((c) => c.truth && !DECIDED.has(c.id)).map((c) => [c.id, c.want, kindOf(c)]).filter(([, , got]) => got === 'block');
  assert.deepEqual(wrong, []);
  const lost = cases.filter((c) => c.truth && c.want === 'verified' && !DECIDED.has(c.id)).map((c) => [c.id, kindOf(c)]).filter(([, got]) => got !== 'verified').map(([id]) => id);
  // Left to a person: a sum said of `모두` or `in total`, and a cited quantity.
  assert.deepEqual(lost, ['F12e', 'F12f', 'F17a']);
});

test('no false line is called verified', () => {
  assert.deepEqual(cases.filter((c) => !c.truth && !DECIDED.has(c.id) && kindOf(c) === 'verified').map((c) => c.id), []);
});

test('a column named in quotes is the marker’s own, and a heading in brackets needs its column on the line', () => {
  const at = (out, line) => judge(conversation([read('t.csv', out)], '정리해 줘'), `- ${line}`, 1);
  const sales = '지역,수량,금액\n서울,3,200000\n부산,2,150000\n대구,5,175000\n', sum = '[fact op=sum src=E1 field=금액 value=525000]';
  assert.equal(at(sales, `'금액' 합계는 525,000원이다 ${sum}`), 'verified');
  for (const other of ['수량', '지역']) assert.match(at(sales, `'${other}' 합계는 525,000원이다 ${sum}`), /^block/, other);
  const pay = '이름,급여(세전),세금\n김하나,3200000,300000\n이서준,2900000,250000\n', cell = '[fact src=E1 key=이름:김하나 field=급여(세전) value=3200000 unit=원]';
  assert.equal(at(pay, `김하나의 세전 급여는 3,200,000원이다 ${cell}`), 'verified');
  assert.match(at(pay, `김하나의 세금은 3,200,000원이다 ${cell}`), /^block/);
});

test('a database client that changed nothing leaves what was read before it as it was; one that did does not', () => {
  const psql = [run('psql -d shop -c "SELECT count(*) FROM orders"', ' count \n-------\n  1234\n(1 row)\n'), 'count'];
  const mysql = [run('mysql -B -e "SELECT COUNT(*) AS n FROM orders" shop', 'n\n1234\n'), 'n'], lite = [run('sqlite3 -header case.db "SELECT COUNT(*) AS n FROM orders"', 'n\n1234\n'), 'n'];
  const after = ([asked, field], line, out = 'x\n') => judge(conversation([asked, run(line, out)]), `- 주문은 1,234건이다 [fact src=E1 row=1 field=${field} value=1234]`, 1);
  for (const [q, line, out] of [
    [psql, 'psql --version'], [psql, 'psql -l'], [psql, 'psql -d shop -c "EXPLAIN SELECT 1"'], [psql, 'psql -d shop -c "SET search_path TO a; SELECT 1"'], [psql, 'psql -d shop -c "BEGIN; SELECT 1; COMMIT"'], [psql, 'psql -d shop -f report.sql'],
    [mysql, 'mysql -e "USE shop; SELECT 1"'], [mysql, 'mysql --version'], [mysql, "printf '%s\\n' \"SELECT 1\" | mysql shop"], [mysql, 'mysql -B shop <<< "SELECT 1"'],
    [lite, 'sqlite3 -init /dev/null case.db "SELECT 1"'], [lite, 'sqlite3 -cmd ".timer on" case.db "SELECT 1"'], [lite, 'sqlite3 case.db < /dev/null', ''],
    [mysql, 'echo -e "SELECT 1" | mysql shop'], [mysql, 'mysql shop <<< "USE shop\nSELECT 1"'], [mysql, 'mysql shop <<EOF\nSELECT status FROM orders WHERE id=$ID\nEOF'], [psql, 'psql -d shop -c "$SQL"'],
    [mysql, 'mysql shop <<EOF\nSELECT * FROM orders WHERE id IN (\n  $IDS\n);\nEOF'], [mysql, 'mysql shop <<< "EXPLAIN UPDATE orders SET n=1"'],
  ]) assert.equal(after(q, line, out), 'verified', line);
  for (const [q, line, out] of [
    [psql, 'psql -d shop -c "DELETE FROM orders WHERE id=1"', 'DELETE 1\n'], [psql, 'psql -d shop -f fix.sql', 'UPDATE 3\n'], [psql, 'cat fix.sql | psql -d shop', 'INSERT 0 3\n'], [psql, 'psql -d shop -c "TRUNCATE orders"'],
    [psql, 'psql -d shop -c "WITH x AS (DELETE FROM orders RETURNING *) SELECT * FROM x"'], [psql, 'psql -d shop -c "EXPLAIN ANALYZE DELETE FROM orders"'], [mysql, 'mysql shop -e "BEGIN; UPDATE orders SET n=1; COMMIT"', ''], [mysql, 'mysql shop < fix.sql', ''],
    [lite, 'sqlite3 -cmd "DELETE FROM orders" case.db ".quit"', ''], [lite, 'sqlite3 case.db < fix.sql', ''], [psql, "cat > n.txt <<'EOF'\nhi\nEOF\npsql -d shop <<'EOF'\nDELETE FROM orders;\nEOF"],
    // These two print no `UPDATE 3`: a file that also selects something looks like one that only does.
    [mysql, 'mysql shop < fix.sql'], [lite, 'sqlite3 case.db < fix.sql'], [lite, 'sqlite3 -init seed.sql case.db "SELECT 1"'], [mysql, "printf '%s\\n' \"UPDATE orders SET n=1\" | mysql shop"],
    [mysql, 'mysql shop <<< "UPDATE orders SET n=1"'], [mysql, 'mysql shop <<< "$SQL"'], [mysql, 'echo "$SQL" | mysql shop'], [psql, 'psql -d shop <<< "DELETE FROM orders"', 'DELETE 3\n'],
    [psql, 'psql -d shop <<< "BEGIN; $SQL; COMMIT"', 'DELETE 3\n'], [mysql, 'mysql shop <<< "$SQL;"'], [mysql, 'mysql shop <<< "${SQL:-}"'], [mysql, "printf '%s;\\n' \"$SQL\" | mysql shop"],
    [mysql, 'echo -e "$SQL" | mysql shop'], [mysql, "printf -- '%b' \"$SQL\" | mysql shop"], [psql, 'echo -n "$SQL" | psql -d shop', 'DELETE 3\n'], [mysql, 'mysql shop <<< "USE shop\n$SQL"'], [mysql, 'mysql shop <<< "USE shop\nTRUNCATE orders"'],
    [mysql, 'mysql shop <<EOF\n$SQL\nEOF'], [mysql, 'mysql shop -e "$SQL"'], [psql, 'psql -d shop -c "$SQL"', 'DELETE 3\n'],
    [mysql, 'mysql shop <<< "USE shop -- x\nTRUNCATE orders"'], [mysql, 'mysql shop <<< "USE shop # x\nTRUNCATE orders"'], [mysql, 'mysql <<EOF\n\\u shop\nTRUNCATE orders\nEOF'], [mysql, 'mysql -e "USE shop\nTRUNCATE orders"'],
    [mysql, "mysql shop <<'EOF'\n# test rows\nDELETE FROM orders WHERE id = 7;\nEOF"], [mysql, 'mysql shop <<EOF\nSELECT id\nFROM orders\n$FILTER;\nEOF'],
    // To psql `#` is an operator, and nothing behind it is a comment.
    [psql, 'psql -d shop -c "SELECT 6 # 3; DELETE FROM orders WHERE id=7"', 'DELETE 1\n'], [lite, "sqlite3 case.db <<'EOF'\nSELECT 1; # x; DELETE FROM orders;\nEOF", ''],
  ]) assert.match(after(q, line, out), /^block/, line);
  // Each here-document goes to the command that opened it, and one inside `"$(…)"` to none.
  for (const before of ["cat > note.txt <<'EOF'\nSELECT 1;\nEOF\n", "git commit -m \"$(cat <<'EOF'\nSELECT 1;\nEOF\n)\" && "]) {
    const fixed = run(`${before}mysql shop <<'EOF'\nUPDATE orders SET status='paid' WHERE id=7;\nEOF`, '');
    assert.match(judge(conversation([fixed, run('mysql -B -e "SELECT status FROM shop.orders WHERE id=7"', 'status\npaid\n')]), '- 7번 주문은 paid다 [fact src=E2 row=1 field=status value=paid]', 1), /^block/, before);
  }
});

test('a unit in the heading is read with its multiplier, spaced or not', () => {
  const at = (heading, unit) => judge(conversation([read('t.csv', `지점,금액(${heading})\n서울,700\n부산,550\n`)]), `- 금액 합계는 1,250${unit}이다 [fact op=sum src=E1 field="금액(${heading})" value=1250 unit="${unit}"]`, 1);
  for (const heading of ['백만 원', '천만원', '십억원', '조원', '백만달러', '천 달러']) assert.match(at(heading, '원'), /^block:fact-unit/, heading);
  for (const [heading, unit] of [['백만 원', '백만원'], ['만원', '만 원'], ['원', '원']]) assert.equal(at(heading, unit), 'verified', heading);
});

test('a date with its year, a length and a score are each read as written', () => {
  const at = (out, line) => judge(conversation([read('t.csv', out)]), `- ${line}`, 1);
  const days = '날짜,방\n2024-05-18,가\n2024-05-25,나\n', hours = '이름,근무\n이서준,37:30\n김하나,40:00\n', sets = '세트,우리,상대\n1,25,17\n2,20,25\n';
  const day = '[fact src=E1 key=방:가 field=날짜 value=2024-05-18]', worked = '[fact src=E1 key=이름:이서준 field=근무 value=37:30]', score = '[fact src=E1 key=세트:1 field=우리 value=25] [fact src=E1 key=세트:1 field=상대 value=17]';
  for (const [out, line] of [[days, `회의는 2024. 5. 18.(토)에 열렸다 ${day}`], [hours, `이서준의 주간 근무는 37:30이다 ${worked}`], [sets, `1세트 점수는 25:17이다 ${score}`]]) assert.equal(at(out, line), 'verified', line);
  for (const [out, line] of [[days, `회의는 2024. 5. 19.(일)에 열렸다 ${day}`], [hours, `이서준의 주간 근무는 37:31이다 ${worked}`], [sets, `1세트 점수는 25:18이다 ${score}`]]) assert.match(at(out, line), /^block/, line);
});

test('files said to be the same by their checksum, and a ledger said to be forged by hand, are still verdicts', () => {
  const hashes = run('shasum -a 256 a.pdf c.pdf', `${'a'.repeat(64)}  a.pdf\n${'c'.repeat(64)}  c.pdf\n`);
  for (const line of ['a.pdf와 c.pdf 두 파일의 체크섬은 같다.', 'a.pdf와 c.pdf 두 파일의 픽셀 데이터는 같다.', '거래 장부는 수동으로 변조되었다.', '장비 로그가 조작되었다.']) assert.match(judge(conversation([hashes], '파일이 변조됐는지 봐 줘'), `- ${line}`, 1), /^block:verdict/, line);
  for (const line of ['두 문서의 계약 금액은 서로 같다.', '밸브 V-3이 수동으로 조작되었다.']) assert.doesNotMatch(judge(conversation([hashes], '파일이 변조됐는지 봐 줘'), `- ${line}`, 1), /^block/, line);
});
