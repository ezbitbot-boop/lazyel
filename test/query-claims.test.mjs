import test from 'node:test';
import assert from 'node:assert/strict';
import { queryFindings } from '../lib/guards/query-claims.mjs';
import { clockFindings } from '../lib/packs/forensic-clocks.mjs';

const query = (sql, stdout, mode = '-tabs') => ({ command: `sqlite3 -header ${mode} lab.sqlite "${sql};"`, stdout, exit: 0 });
const finding = (line, rule) => ({ line, rule, kind: rule });

test('field checks retain row identity, CSV quoting and integer precision', () => {
  const scan = query('select id, crop, stock from harvest', 'id,crop,stock\n51,"plums, red",9100000000000001\n53,pears,9100000000000002\n', '-csv');
  const lines = ['harvest id=51 crop: “plums, red”', 'id=53 stock=9100000000000001', 'id=77 stock=1', 'id=51 crop: “pears”'];
  assert.deepEqual(queryFindings({ commands: [scan], lines }), [finding(2, 'sql-row'), finding(4, 'sql-row')]);
  const revised = { ...scan, stdout: scan.stdout.replace('0002', '0001') };
  assert.deepEqual(queryFindings({ commands: [scan, revised], lines: lines.slice(0, 2) }), []);
});

test('a final empty TSV field preserves the other values of a SQL result', () => {
  const lines = ['id=53 stock=12', 'id=53 stock=21'];
  for (const end of ['', '\n', '\r\n']) {
    const scan = query('select id, stock, note from harvest', `id\tstock\tnote\n51\t7\tready\n53\t12\t${end}`);
    assert.deepEqual(queryFindings({ commands: [scan], lines }), [finding(2, 'sql-row')]);
  }
});

test('empty edge cells in an aligned psql result keep the other columns', () => {
  const scan = {
    command: 'psql -d lab -c "select note, id, stock, bin from harvest;"', exit: 0,
    stdout: ' note  | id | stock | bin\n-------+----+-------+-----\n       | 51 |     7 | A\n ready | 53 |    12 |\n(2 rows)\n',
  };
  const lines = ['id=51 stock=7', 'id=53 stock=12', 'id=51 stock=12', 'id=53 stock=7'];
  assert.deepEqual(queryFindings({ commands: [scan], lines }), [finding(3, 'sql-row'), finding(4, 'sql-row')]);
});

test('a border at the end of every line of an open table is not an empty column', () => {
  const scan = (stdout) => ({ command: 'psql -d lab -c "select id, stock from harvest;"', stdout, exit: 0 });
  const lines = ['id=51 stock=7', 'id=51 stock=12'];
  for (const rule of ['----+-------', '----+-------+']) {
    assert.deepEqual(queryFindings({ commands: [scan(` id | stock |\n${rule}\n 51 |     7 |\n(1 row)\n`)], lines }), [finding(2, 'sql-row')], rule);
  }
  // An empty first cell keeps its place inside the border.
  const empty = ' id | stock |\n----+-------+\n    |     7 |\n 53 |    12 |\n(2 rows)\n';
  assert.deepEqual(queryFindings({ commands: [scan(empty)], lines: ['id=53 stock=12', 'id=53 stock=7'] }), [finding(2, 'sql-row')]);
  // Under a rule of three columns the last bar parts an empty cell.
  const three = { ...scan(' id | stock | bin\n----+-------+-----\n 51 |     7 |\n(1 row)\n'), command: 'psql -d lab -c "select id, stock, bin from harvest;"' };
  assert.deepEqual(queryFindings({ commands: [three], lines }), [finding(2, 'sql-row')]);
});

test('a framed result cut after its first border is no result', () => {
  for (const stdout of ['+----+\n', '+----+\n1 row in set (0.00 sec)\n']) {
    assert.deepEqual(queryFindings({ commands: [{ command: 'mysql -t lab -e "select id from harvest;"', stdout, exit: 0 }], lines: ['id=1'] }), []);
  }
});

test('blank lines after a SQL result do not hide a wrong value', () => {
  const lines = ['id=53 stock=12', 'id=53 stock=21'], sql = 'select id, stock from harvest';
  const outputs = [
    [`psql -d lab -c "${sql};"`, ' id | stock \n----+-------\n 51 |     7\n 53 |    12\n(2 rows)\n\n'],
    [`psql -d lab -c "${sql};"`, ' id | stock \r\n----+-------\r\n 51 |     7\r\n 53 |    12\r\n(2 rows)\r\n\r\n'],
    [`psql -t -d lab -c "${sql};"`, ' 51 |     7\n 53 |    12\n\n'],
    [`mysql -t lab -e "${sql};"`, '+----+-------+\n| id | stock |\n+----+-------+\n| 53 |    12 |\n+----+-------+\n1 row in set (0.00 sec)\n\n'],
    [`sqlite3 -header -csv lab.db "${sql};"`, 'id,stock\n51,7\n53,12\n\n'],
    [`sqlite3 -header -column lab.db "${sql};"`, 'id  stock\n--  -----\n51  7    \n53  12   \n\n'],
  ];
  for (const [command, stdout] of outputs) assert.deepEqual(queryFindings({ commands: [{ command, stdout, exit: 0 }], lines }), [finding(2, 'sql-row')], command);
  for (const [flags, stdout] of [['', ' count \n-------\n    42\n(1 row)\n\n'], ['-t ', '    42\n\n']]) {
    const scan = { command: `psql ${flags}-d lab -c "select count(*) from harvest;"`, stdout, exit: 0 };
    assert.deepEqual(queryFindings({ commands: [scan], lines: ['harvest 행 수: 42건', 'harvest 행 수: 43건'] }), [finding(2, 'sql-count')], flags);
  }
});

test('SQL sums and averages compare decimal values, not displayed precision', () => {
  const commands = [query('SELECT sum(cost) AS total, avg(cost) AS mean FROM cargo',
    'total\tmean\n-37.5\t-12.5')];
  const lines = ['cargo sum: -37.50', 'cargo average: -12.500', 'cargo sum: 37.50', 'cargo average: -12.5000000000000001'];
  assert.deepEqual(queryFindings({ lines, commands }), [finding(3, 'sql-aggregate'), finding(4, 'sql-aggregate')]);
});

test('DISTINCT changes the inputs to a sum or average, not the operation', () => {
  const lines = ['cargo SUM(DISTINCT weight): 18', 'cargo AVG(DISTINCT weight): 6', 'cargo distinct count: 3',
    'cargo SUM(DISTINCT weight): 3', 'cargo AVG(DISTINCT weight): 3', 'cargo distinct count: 18',
    'cargo sum: 24', 'cargo average: 4'];
  const sums = query('SELECT SUM(DISTINCT weight) AS mass FROM cargo', 'mass\n18');
  assert.deepEqual(queryFindings({ lines: lines.slice(0, 3), commands: [sums] }), []);
  const scan = query('SELECT SUM(DISTINCT weight) AS mass, AVG(DISTINCT weight) AS mean, COUNT(DISTINCT weight) AS kinds FROM cargo',
    'mass\tmean\tkinds\n18\t6\t3');
  assert.deepEqual(queryFindings({ lines, commands: [scan] }),
    [finding(4, 'sql-aggregate'), finding(5, 'sql-aggregate'), finding(6, 'sql-count')]);
  const extended = query('SELECT SUM(DISTINCT weight * units) AS mass FROM cargo', 'mass\n54');
  assert.deepEqual(queryFindings({ lines: lines.slice(0, 3), commands: [extended] }), []);
});

test('aggregates follow their expression and group, not the order of the numbers', () => {
  const commands = [query('SELECT bin_id, max(weight) AS heavy, sum(weight) AS mass FROM cargo GROUP BY bin_id',
    'bin_id\theavy\tmass\n7\t90\t178\n8\t100\t202')];
  const lines = ['cargo bin_id=7 sum: 178', 'cargo bin_id=7 max: 178', 'cargo bin_id=8 sum: 178'];
  assert.deepEqual(queryFindings({ lines, commands }), [finding(2, 'sql-aggregate'), finding(3, 'sql-aggregate')]);
});

test('timestamp precision and date rollovers follow the quoted row, with or without raw clocks', () => {
  const commands = [query('SELECT id, author, content, utc FROM posts ORDER BY utc',
    'id\tauthor\tcontent\tutc\n4\tJade\tsunset\t2024-02-29 14:30:00\n5\tJade\tmoonrise\t2024-02-29 19:30:17')];
  const lines = ['id=5 KST 2024-03-01 04:30', 'Jade said at 2024-02-29 14:30:00 UTC', '> moonrise', 'id=4 KST 2024-03-01'];
  assert.deepEqual(queryFindings({ commands, lines }), [finding(2, 'chat-time'), finding(4, 'chat-time')]);
  const input = { commands: [query('select id, webkit_us from trail', 'id\twebkit_us\n42\t11644473599999999')],
    lines: ['id=42 UTC 1970-01-01', 'id=42 UTC 1969-12-31 23:59:59', 'id=42 KST 1970-01-01 08:59:59'] };
  assert.deepEqual(queryFindings(input), []);
  assert.deepEqual(clockFindings(input), [finding(1, 'time-conversion')]);
});

test('jq epoch rows keep IDs separate from raw clocks and reject partial projections', () => {
  const filter = '.events[] | [.id, .unix_s]';
  const command = { command: `jq '${filter}' rows.json`, exit: 0,
    parsed: [{ argv: ['jq', filter, 'rows.json'], redirs: [] }], stdout: '[21, 42]\n[42, 86400]\n' };
  const lines = ['Event 42 UTC 1970-01-02', 'Event 42 UTC 1970-01-01',
    '42 Unix seconds, KST 1970-01-01 09:00', '86400 Unix milliseconds, UTC 1970-01-01'];
  const verified = new Set();
  const errors = clockFindings({ commands: [command], lines, verified });
  assert.deepEqual(errors.map(f => [f.line, f.rule]), [[2, 'time-conversion'], [4, 'time-conversion']]);
  assert.deepEqual([...verified], [1, 3]);
  const partial = { ...command, stdout: command.stdout + '[12,' };
  const incomplete = new Set();
  assert.deepEqual(clockFindings({ commands: [partial], lines, verified: incomplete }), []);
  assert.equal(incomplete.size, 0);
});

test('a complete topic list is checked against requested forms, not an overlapping word', () => {
  const request = 'Find “safety valve” and “relief port” in notes.';
  const commands = [query('select title, content from notes', 'title\tcontent\nalpha\tsafety valve\nbeta\trelief port\ngamma\tsafety notice')];
  const lines = ['Complete safety valve list', '* alpha', '* beta'];
  assert.deepEqual(queryFindings({ request, commands, lines }), []);
  assert.deepEqual(queryFindings({ request, commands, lines: lines.slice(0, 2) }), [finding(1, 'topic-coverage')]);
  assert.deepEqual(queryFindings({ request, commands, lines: [...lines, '* gamma'] }), [finding(4, 'topic-relevance')]);
  const exact = query("select title, content from notes where content like '%safety valve%'", 'title\tcontent\nalpha\tsafety valve');
  assert.deepEqual(queryFindings({ request, commands: [exact], lines: ['Complete search of all variants'] }), [finding(1, 'topic-scope')]);
  assert.deepEqual(queryFindings({ request, commands: [exact], lines: ['Exact matches only', '* alpha'] }), []);
});

test('no assertions from failures, unsupported output, expired checks or unrelated facts', () => {
  const scan = query('select id, price from goods', 'id\tprice\n32\t9');
  const lines = ['id=32 price: 90'];
  for (const command of [{ ...scan, exit: 1 }, { ...scan, stdout: 'id\tprice\n32\t9\n...' },
    { ...scan, command: `echo ${scan.command}` }, { ...scan, command: scan.command.replace('-header', '') }]) {
    assert.deepEqual(queryFindings({ commands: [command], lines }), []);
  }
  assert.deepEqual(queryFindings({ commands: [scan], lines, deadline: 0 }), []);
  assert.deepEqual(queryFindings({ commands: [scan], lines: ['ticket id=22 price: 99', '32 seats in stock'] }), []);
});

test('a decoded time is checked in ISO form, with a Korean zone or date, to the millisecond, and in both zones', () => {
  const filter = '.events[] | [.id, .unix_ms]';
  const jq = { command: `jq '${filter}' rows.json`, exit: 0, parsed: [{ argv: ['jq', filter, 'rows.json'], redirs: [] }], stdout: '[7, 86400250]\n' };
  const rows = query('select id, unix_ms from trail', 'id\tunix_ms\n7\t86400250');
  const bad = (line, command) => clockFindings({ commands: [command], lines: [line] }).length;
  for (const command of [jq, rows]) {
    for (const [right, wrong] of [['1970-01-02T00:00:00Z', '1970-01-02T01:00:00Z'], ['1970-01-02T09:00:00+09:00', '1970-01-02T00:00:00+09:00'], ['한국 시간 1970년 1월 2일 오전 9시 00분', '한국 시간 1970년 1월 2일 오전 8시 00분'],
      ['UTC 1970-01-02 00:00:00, KST 1970-01-02 09:00:00', 'UTC 1970-01-02 00:00:00, KST 1970-01-02 08:00:00']]) {
      const key = command === jq ? 'Event 7' : 'id=7';
      assert.deepEqual([bad(`${key} ${right}`, command), bad(`${key} ${wrong}`, command)], [0, 1], `${key} ${wrong}`);
    }
  }
  assert.deepEqual([bad('Event 7 UTC 1970-01-02 00:00:00.250', jq), bad('Event 7 UTC 1970-01-02 00:00:00.750', jq), bad('Event 9 UTC 1971-01-01 00:00:00', jq)], [0, 1, 0]);
});

test('each SQL table edge is independent of a blank value on the other edge', () => {
  for (const [left, right] of [['|', ''], ['', '|'], ['|', '|'], ['', '']]) {
    for (const [note, bin] of [['', 'A'], ['ok', ''], ['', '']]) {
      const command = 'psql -d lab -c "select note, id, stock, bin from harvest;"';
      const stdout = `${left} note | id | stock | bin ${right}\n------+----+-------+-----\n${left} ${note} | 51 | 7 | ${bin} ${right}\n(1 row)\n`;
      const lines = ['id=51 stock=7', 'id=51 stock=8'];
      assert.deepEqual(queryFindings({ commands: [{ command, stdout, exit: 0 }], lines }), [finding(2, 'sql-row')], stdout);
    }
  }
});

test('explicit DISTINCT stays bound to its field beside a unit and a plain aggregate', () => {
  const commands = [query('SELECT SUM(weight) AS total, SUM(DISTINCT weight) AS unique_mass, AVG(weight) AS mean, AVG(DISTINCT weight) AS unique_mean FROM cargo',
    'total\tunique_mass\tmean\tunique_mean\n24\t18\t4\t6')];
  for (const field of ['weight', 'cargo.weight']) {
    for (const suffix of ['', '개', '개입니다.', ' bytes', '회']) {
      const lines = [`cargo SUM(DISTINCT ${field}): 18.00${suffix}`, `cargo AVG(DISTINCT ${field}): 6${suffix}`,
        `cargo SUM(DISTINCT ${field}): 24${suffix}`, `cargo AVG(DISTINCT ${field}): 4${suffix}`];
      assert.deepEqual(queryFindings({ commands, lines }), [finding(3, 'sql-aggregate'), finding(4, 'sql-aggregate')], lines.join());
    }
  }
});
