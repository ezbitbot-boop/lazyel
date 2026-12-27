# Evidence marker syntax (version 1.2)

When the fact lines of a report carry machine-readable markers, Lazyel recomputes the values from the material (evidence) this conversation actually saw and compares them. It does not interpret the meaning of free text. It calls no model.

This document is the specification of the syntax and the verdict rules. A report whose markers are written as described here always gets the same verdict on the same conversation record.

There is one principle. **Block only a certain mismatch. When unsure, it is 판정불가 (a note, 참고).**

Changed in 1.2 (1.1 is `4637692`, adversarial corpus `bench/gap-1222`):

- CSV, JSON lines and chat exports printed with only `cat FILE` or `head FILE` are read in the same form as if the file had been read (3.1).
- Times written with a timezone (`…Z`, `+09:00`) are sorted and compared as instants, and a time written on the line with a timezone is matched to that timezone's clock (4.4, 4.5).
- Rules for the text of a line were added (4.5): dates without a year, part of a hash, another row's number instead of the picked row's, markers attached per clause, a misspelt name of the picked row, the population of a count, the units `천만`·`백만`, rounding with `약`, `두 명부를 합쳐`.
- Names from rows matched by `join` may be written on the line (4.3).
- Existing weaknesses reinforced (window 3):
  - Command recognition: strictly catches `sort -o`/`--output`, the output file of `uniq`, `sqlite3 -cmd=`/`-init=`, SQL constants with an implicit alias (`SELECT 96000 paid`), and narrowing by `grep`/`rg` with attached `-m<N>`, `--extended-regexp`/`--perl-regexp`/`--line-regexp`/`-f`, multiple `-e`, `sort -u`/`uniq`/`cut -c`/`-b`. Prevents misjudging exit 1 of `&& grep` as `quiet`, and the empty output of `grep | cat`. The SQL function `replace(...)` stays read-only.
  - Cut output, paths, multiple queries: recognizes the host's `Partial read (lines ...)` / `truncated at the N-byte limit` headers as partial/cut, and for an ambiguous table match across several SQL statements keeps the conditions by merging them broadly. Supports case-insensitive invalidation of `wrote()` on Windows, keeping UNC `//server/share`, and backslash relative paths in `readEvidenceFile()`. (Reads of two files differing in case are treated as separate files, as before.)
  - Values, markers, conclusions: numbers attached after Hangul (`합계999999원`), exact sorting and comparison with `BigInt`, rejecting repeated or reversed Hangul units (`1만 2만`), rejecting dates not in the calendar (`2026-02-31`), checking ISO timezones with fractional seconds, the 10,000-fold unit error of `amount(만원)`, `[fact-table]` units, `rows=` ranges, whole-set wording on narrowed evidence and total rows with timezones, `widened()` word boundaries (`room` vs `rooms`), number normalization for `op=distinct`/ties, strict checking of `order=`, trailing commas and swapped lines in `op=group`, inherited scope of `of=`, duplicate attribute errors, times with timezones in `op=diff`, a narrower `읽기 전용` exemption in `OWN_WORK`, blocking an `identical`/`different` pass through duplicate hashes of the same file, keeping signs and excluding failed commands in `observed()`/`judge.mjs`, swapped names in `misplaced()`, blocking the detour of an explicit `id <N>` label through another table.
  - Deliberately not read: writing commands such as `sort -o`/`uniq in out`, directly typed values such as `echo`/`printf`, empty output whose pipe end hides the error code as in `grep | cat`, repeated Hangul units as in `1만 2만`, `order=` with mixed case or typos, markers with duplicate attributes, Windows PowerShell commands (window 1's area; not implemented in this branch).

Changed in 1.1 (1.0 is `69b20b2`·`6bd5cd4`):

- Processed evidence is not blocked but reported as a note. It is blocked as a self-entered value only when the cited value is written directly in that command, script or written file (section 2).
- A narrowing condition counts as stated not only through `where=` but also when the text of that line names the condition (section 2).
- A unit written on the line must equal the marker's `unit` and the evidence's unit (4.4).
- Only flat assertions are read as conclusion lines. Sentences of limits, doubt or possibility are not treated as conclusions (section 5).
- For `[source:]` citations only the count on a tally line is blocked; a word mismatch is a note (section 6).
- All old sentence rules are notes. Only the verdicts of this document block (section 7).
- A file that was read can also be pointed to by `src=FILENAME` (section 1).

## 1. Evidence IDs

The **read and command** calls the model made in the conversation are numbered in order.

- Tools covered: file reads (`read_file`, `view_file`), command runs (`run_command`), searches (`grep_search`, `search_in_file`). Writing tools get no number.
- `E1` is the first covered call of the conversation, `E2` the second. Failed calls get a number too (so that numbers do not shift).
- If one command's output holds several result tables, they get table numbers such as `E4.1`, `E4.2`. With one table, `E4` and `E4.1` are the same. If there are several tables and you write `E4` without a number, it is read as that table only when exactly one table has all the columns the marker names (the columns of `field`·`by`·`on`·`key`); otherwise it is `판정불가`.
- Optional: a content-check tail `E4-3fa2`, `E4.2-3fa2`. The tail is the first four characters of the SHA-256 of that tool result's text (UTF-8 after changing `\r\n` to `\n`). If you use a tail, it must be right.
- The model sees this conversation's evidence list (IDs, grades, scope, table and column names, the `where=` needed) with `lazyel evidence`. Never guess a number. `lazyel evidence guide` shows only how to write markers.
- A file read with a read tool can also be pointed to by `src=FILENAME` (`src=자재팀.csv`). It means the most recent read of that file. Command output is pointed to only by `E<n>`.

In test material of the `pairs.jsonl` form, only `read_file`·`view_file`·`run_command` among the `steps` are counted in order, starting from `E1`.

## 2. Evidence grades and scope

Lazyel decides these from the conversation record alone. They are not values you write in a marker.

| Grade | What | As marker evidence |
|---|---|---|
| 원본 (original) | The result of reading a file this conversation never wrote or changed. Output in which a read-only command read such a file | Usable |
| 직접 적은 값 (typed value) | Everything whose every character came from this conversation: output printed only with `printf`·`echo`, a here-doc printed with `cat`, reading a file this conversation wrote with a writing tool, `echo >` or a here-doc | Not usable. Blocked as a self-entered value |
| 가공 (processed) | Where this conversation's code sits between the material and the output: running `python -c`·`node -e`·`awk`·`jq`·a script, reading a file such code wrote, output mixed with a command that changes content (`sed` substitution, SQL `INSERT`·`UPDATE`·`DELETE`) | Cannot be recomputed. It is `판정불가` (a note). But if the marker's `value`·`has` is written verbatim in that command text or script text, it is blocked as a self-entered value |
| 실패 (failed) | A command with a non-zero exit code, a failed read. Exception: a `grep`·`rg` family command that ended with exit 1 and no output is original evidence of "0 matches" | Not usable. Blocked |

"Written verbatim" means the value stands as a word in the code text (`96000` or `96,000`). A value of fewer than three characters counts only when it is inside an output call such as `print`·`echo`·`write`. A value the code computed from the material (a value not in the code text) is a note.

When a script this conversation wrote writes a file without naming it (`open(name, "w")`), a file that first appears after that script ran (one not named in the user's request, earlier output or earlier commands) is taken as written by that script. Existing tools this conversation did not write are not treated this way.

A command is read-only when every step joined by pipes and `;`·`&&` is one of these: `cat`, `head`, `tail`, `sed -n` (line-range output only), `grep`, `rg`, `wc`, `sort`, `uniq`, `cut`, `nl`, `ls`, `stat`, `file`, `strings`, `xxd`, `hexdump`, `shasum`, `sha1sum`, `sha256sum`, `sha512sum`, `md5`, `md5sum`, `openssl dgst`, `cmp`, `diff`, `exiftool` (no write options), `pdfinfo`, `mdls`, SQL clients (below), and an `echo` that prints a marker line (3.4). Writing to a file by redirection is not read-only. If even one step is a program not on the list (`awk`, `jq`, `tr`, `python`, etc.), the whole output is processed.

SQL clients are `sqlite3`, `mysql`·`mariadb` (`-e`·`--execute`) and `psql` (`-c`·`--command`), and the rules are the same. Only SQL written directly on the command line is read (SQL passed by file or standard input is processed). Every statement must be a `SELECT`·`WITH`, a statement that looks at structure (`PRAGMA table_info`, `.tables`, `.schema`, `SHOW`, `DESCRIBE`, `\d`), or an output-form setting (`.headers`, `.mode`). If there is even one other statement it is processed, and that DB becomes a file this conversation changed.

**Self-entered values.** A value typed directly into the command text is not evidence even if it appears in the output: arguments of `echo`·`printf`, constants in an SQL `SELECT` list (`SELECT 96000 AS paid …`), the result of a `SELECT` without `FROM`. Values written in a condition (`WHERE from_acct = 'A-2210'`), in arguments that trim a column (`substr(ts, 1, 10)`, `round(x, 2)`), or in counting forms (`THEN 1 ELSE 0`) do not count as such. A column with a constant added or multiplied (`amount + 1000`, `amount * 2`, `max(amount, 5000)`) is taken as processed and is `판정불가`. Unit and time conversion and percentages (`/ 1000.0`, `* 100`, `+ 978307200`) and `+ 1` are compared as is.

**Invalidation.** There are three cases in which earlier evidence becomes an old version (옛 판).

- When the same file was read again with a read tool. Only when the later read is the whole file or the same line range as the earlier read. Reading a large file in pieces with different ranges does not invalidate either.
- When the same command was run again. The same command means the whole command text is the same after consecutive blanks are reduced to one. Another command that shares only an argument or one SQL statement, or another command looking at the same file (`cat` and `grep`), does not invalidate either.
- When a file the evidence read (the target of a read tool, a command's file argument) was later changed in this conversation. Writing tools, redirection, SQL that changes content, and commands that edit in place (`sed -i`, `perl -pi`, `truncate`, `git restore FILE`, etc.) all count. If two full reads of the same file differ and between them there is a command that handled this file (`python3 fix.py t.csv`), that command is taken to have changed it. If no such command is seen (`git pull`), a value that fits only the earlier read is not blocked but left as a note.

For a file this conversation changed, the read before the change and the read after it are compared. A value right in both reads may cite either one. If a value from before the change is written as the present value and the later read differs, it is blocked. A line that says it is from before the change, such as `수정 전`·`원래`, is judged by the read before the change. If there is no read to compare after an in-place edit, it is `판정불가`. The same goes for a file only partly changed with an edit tool (`replace_file_content`, etc.); then a value in the inserted lines is a typed value and is blocked.

Tables within one call do not invalidate each other. A marker citing an old version (옛 판) cannot pass. Only `compare`·`diff`, which compare two versions, are an exception.

**Scope.** For each piece of evidence, what was seen and how much of it is recorded.

- `전체` (whole): a file read to the end with no range argument, a read-only command with nothing that narrows.
- Partial: a read given a line range, SQL `WHERE`·`LIMIT`·`OFFSET`·`HAVING`, `head`·`tail`·`sed -n 'a,bp'`, the search word and `-m` of `grep`·`rg`, output cut by the host (`[truncated]`, limit exceeded).
- What narrowed it (condition, search word, line count) is recorded as is.

Uses of evidence whose scope is partial:

- Copying the value of a cell or row visible there as is (`get`) is allowed.
- Aggregates (`count`·`sum`·`min`·`max`·`avg`·`distinct`·`group`·`first`·`last`·`rank`·`join`) and `absence` are allowed only when the narrowing is by conditions alone (`WHERE`, search word) and the marker states those conditions completely in `where=`.
- `LIMIT`·`OFFSET`·`HAVING`·`head`·`tail`·`-m`·line ranges·cut output cannot be stated. Such evidence can never, in any case, support an aggregate, an `absence` or whole-set wording (4.5). Two are not taken as narrowing: `tail -n +2 FILE.csv | wc -l`, which drops only the header, and `sort -u | wc -l` on a line that speaks of the number of distinct values rather than records, cases or lines.

How to state a condition:

- An SQL `WHERE` can be stated only in the form `column comparison value` joined with `AND` (`=`, `!=`, `<>`, `>`, `>=`, `<`, `<=`, `LIKE '%text%'`). With `OR`·`IN`·`BETWEEN`·`NOT`·`IS NULL`·functions·parentheses·subqueries it is a condition that cannot be stated.
- When checking whether conditions are the same: column names ignore case and quotes (`"col"`, `` `col` ``). `==` is read as `=`, `<>` as `!=`. Values are compared as in 4.4 after removing SQL quotes (text is case-sensitive). Blanks and the order of `AND` are ignored. `LIKE '%text%'` is written as `column~text`.
- The search word of `grep`·`rg`·a search tool is written as `where="line~WORD"`. The column name is always `line`. It can be stated only for a fixed-string, case-sensitive search: the search word must have no regex symbols (`\ ^ $ . * + ? ( ) [ ] { } |`) or use `-F`, and there must be no `-i`·`-v`·`-w`·`-x`·`-o`·`-E`·`-P`. Any other search is a condition that cannot be stated.
- The marker's `where` must contain all the conditions of the evidence. Conditions beyond those are used to filter rows (4.3).
- If the text of the line names the value of a condition, that condition counts as stated ("A-2210에서 나간 이체는 3건" on a result narrowed by `WHERE from_acct = 'A-2210'`). A numeric value (`ok = 0`, `amount >= 5000000`) does not count as stated by the text. It must be written in `where=`.

## 3. How evidence is read

Evidence text is read in one of the forms below and turned into **rows and columns**. Row numbers and column names are what the marker's `row=`·`key=`·`field=` point to.

### 3.1 Files

| Form | Row | Columns |
|---|---|---|
| KakaoTalk txt | One message. `row` is the file's line number | `sender`, `time` (as written), `text`, `date` (`YYYY-MM-DD`), `at` (`YYYY-MM-DD HH:MM`) |
| WhatsApp txt | One message. `row` is the line number | `sender`, `time`, `text`, `date` (as written) |
| CSV·TSV | A data line. `row` is the file's line number (the header is 1) | Header names |
| JSONL, JSON array of objects | One object. `row` is the line number (for an array, in order from 1) | Key names. Inner values are `a.b` |
| Other text | One line. `row` is the line number. A log with one comma on each line (`10:00:01,123 ERROR …`) is also text, not a table | `line` |

- KakaoTalk's `date` comes from the nearest date separator above that line (`--------------- 2026년 11월 3일 화요일 ---------------`). A line of the form `2026년 11월 3일 오후 12:07, 이름 : 본문` uses its own date. A continuing line without a name tag is attached to the previous message's `text` with a line break.
- WhatsApp's `12/05/2026` gets an `at` only when the day/month order can be settled from the file alone.
- A CSV with rows of a different cell count, unnamed columns, repeated column names or only one column is also read into columns. Only values of rows whose cell count matches the header are checked; values of misaligned rows, and aggregates mixing such rows, are `판정불가`. Unnamed columns are called `c1`, `c2`…. If it cannot be settled whether the first line is a header, counts are `판정불가` too.
- The output of the commands `cat FILE` (one file, no options or pipes) and `head FILE` is taken as reading that file and is read by the table above. Text that is not CSV·TSV·JSON lines·a chat export is read by 3.2·3.3.

### 3.2 Command output in table form

Reads `sqlite3`'s default form (`a|b`), `-header`, `-column` (including right alignment), `-box`·`-table`·`-markdown` (whatever the corner characters), `-json`, `-csv`, and the box form of `psql`·`mysql`. `row` is the number of the data row counted from 1, and columns are the header names. Without a header they are `c1`, `c2`…. `sqlite3 -header -csv` prints no header, so with `SELECT *` the cells of the first row are looked at to settle whether it is a header, and if that cannot be settled it is `판정불가`. `\r\n` in output is read as `\n`. Output that cannot be read in any form is one row per line with the single column `line`.

- In box form, if there is a horizontal line for every row, what lies between two horizontal lines is read as one row. If rows cannot be separated with certainty because of line breaks or `|` inside cells (`-list`, `-markdown`), only values of intact rows are checked, and aggregates and missing rows are `판정불가`.
- In `sqlite3 -column`, wrapped dates and times of output rows separated by blank lines are joined into one cell. If a wrapped row or cell cannot be restored with certainty, that table is 판정불가.
- If something ran but there is no readable result table, it is 판정불가. The typed wording of `grep … || echo "0 matches"` is not evidence of 0 matches. An evidence number that does not exist is still blocked.

### 3.3 Name: value output, hashes, listings

| Form | Row | Columns |
|---|---|---|
| `name : value` lines of `exiftool`, `pdfinfo`, `stat` | One line | `name`, `value` |
| Hash lines (`<hex>  FILE`, `SHA256 (FILE) = <hex>`, `SHA2-256(FILE)= <hex>`) | One line | `digest`, `file`, `algo` |
| `ls -l` | One file | `mode`, `links`, `owner`, `group`, `size`, `date`, `name` |
| `wc`·`grep -c` | One line | `count`, `file`. With several numbers, as in `wc -lc`, there are also `lines`·`words`·`chars`·`bytes`, and `count` is the number the marker's unit or value points to |

### 3.4 Several tables in one output

Tables are split at: a new header line, a blank line, a marker line printed by `echo` (`=== Q2 ===`), a result that selects only text without `FROM`, as in `SELECT '---Q1---';`. A marker line and its header are not counted as a table but attached as a label to the next table. Table numbers follow the order of appearance. The conditions of several `SELECT`s are recorded as scope separately per table.

- If `echo "=== NAME ==="` separates each `grep -n` output and there is only one command per output, the file name omitted when searching a single file is read from that section's grep argument. If a file name and line number are written together, they must match the position of the row the marker picked. If `uid=…` is written right after, that row's UID is checked too.

## 4. Markers

### 4.1 Form

```
[fact name=value name=value …]
```

- Put it at the end of a line or inside a table cell. It may be wrapped in backticks. Several on one line are each judged separately.
- A value is a word without blanks or text in double quotes (`"…"`, with an inner `"` as `\"`).
- Write numbers only in Arabic digits. Put in no commas, units or Hangul numerals (`96000`, `-3.5`). Any other form is a format error.
- Markers inside block quotes (`>`) and code blocks are not read.
- `/lz-evidence` attached in a marker's place on a fact line (including arguments, backticks, brackets and table cells) is not a marker. A sentence explaining how to use it is not blocked.

### 4.2 Names

| Name | Meaning |
|---|---|
| `src` | Evidence ID. Several are separated by commas (`src=E2,E3,E4`) |
| `op` | Operation. `get` if absent |
| `row` | Row number (section 3) |
| `key` | `column:value` that picks a row. Used several times, the row that fits all. If several rows fit, it is a match only when the `field` values of those rows all equal the marker value; if only some are equal it is `판정불가`, and if none is equal it is a mismatch |
| `field` | Column name |
| `value` | The value claimed |
| `has` | Claim that `field` contains this text (part of a long quote) |
| `unit` | Unit |
| `where` | Condition `column=value`, `column!=value`, `column~text` (contains), `column>number`, `column>=number`, `column<number`, `column<=number`. Used several times, all must hold |
| `by` | Column to sort by (`first`·`last`·`rank`), column to group by (`group`) |
| `order` | `asc` (default)·`desc` |
| `n` | The rank for `rank` |
| `agg` | Aggregate for `group`: `count` (default) or `sum:column` |
| `on` | Column to match for `join` |
| `of` | The `id`s of other markers (`ratio`·`diff`·`compare`·`sum`) |
| `id` | This marker's name `F1`, `F2`… Only once within a report |
| `conv` | Conversion: `ko-num`, `unixs`, `unixms`, `cocoa-s`. For time conversion also write the timezone, as in `tz=Asia/Seoul` |

### 4.3 Operations

| `op` | What Lazyel computes | Names needed |
|---|---|---|
| `get` | The value of one row and one column | `src`, `row` or `key`, `field`, `value` or `has` |
| `count` | Number of rows that meet the condition | `src`, `value`. `where` is optional |
| `sum`·`min`·`max`·`avg` | Sum·minimum·maximum·average of a column | `src`, `field`, `value` |
| `distinct` | Number of distinct values in a column | `src`, `field`, `value` |
| `first`·`last` | The `field` value of the first·last row sorted by `by` | `src`, `by`, `field`, `value` |
| `rank` | The `field` value of the `n`th row sorted by `by` | `src`, `by`, `n`, `field`, `value` |
| `absence` | 0 rows meet the condition | `src`, `where` |
| `group` | The whole result aggregated per `by` value | `src`, `by`, `value="가:3,나:2"` |
| `join` | How many things have their `on` value in every `src` | two or more `src`, `on`, `value` |
| `sum`(`of`) | Sum of other markers' values | `of`, `value` |
| `ratio` | First value of `of` ÷ second value. With `unit=%`, ×100 | `of`, `value` |
| `diff` | First value of `of` − second value. For times, `unit` is `s`·`min`·`h`·`d`; for the difference of two percentages, `%p` | `of`, `value` |
| `compare` | The relation between the two values of `of` | `of`, `value` is `eq`·`ne`·`gt`·`lt` |

- `count`·`sum`·`absence`·`distinct`·`group` with several `src` are computed over the rows of all the evidence together.
- `group` must list every group. If even one is missing or different, it is a mismatch. The order written does not matter. If a group name contains `,` or `:`, wrap it in single quotes (`value="'서울, 강남':3,부산:2"`, with an inner `'` as `''`). Write the group of empty cells as `''`.
- The ordinal of `first`·`last`·`rank` is the position as sorted by `by` (1, 2, 3 …). Rows with the same `by` value are placed in the evidence's row order, but if rows with the same `by` value as the picked position have different `field` values, it is `판정불가`.
- `join` collects the values of the `on` column per evidence (the same value once) and counts the values present in all the evidence. An empty cell matches nothing. Values are compared as text (`007` and `7` differ). If any evidence lacks the `on` column, it is a mismatch. The rows of the matched values (in all the evidence) are the rows this marker counted (4.5).
- The markers `of` points to must have passed.
- Sorting and comparison follow the kind of value (numbers as numbers, times as times). If a column mixes kinds or mixes timezones, it is `판정불가`.
- `ratio`·`avg` are compared after rounding to the decimal places of `value`. Other numbers must be exactly equal. Computation uses the decimals as written (0.1 + 0.2 is 0.3), rounding happens once at the end, and 5 goes away from zero (1.005 → 1.01). A time difference (`diff` with `unit`) must be exactly equal in that unit (80 minutes is not `1 h`).
- For evidence whose scope is partial (section 2), those conditions in `where=` that are the same as the ones that narrowed the evidence are used as "stated conditions", and only the rest are used to filter rows.

### 4.4 Comparing values

- Numbers: compared as numbers after removing commas and blanks at both sides. Integers differing only in leading zeros (`0012` and `12`) may be codes, so they are `판정불가`, and `distinct` counts them as different values.
- Text: Unicode NFC, consecutive blanks as one, blanks at both ends removed, then compared character for character.
- Time columns: `오후 12:07` and `12:07`, `2026-11-03` and `2026년 11월 3일` are the same. A claim that adds a timezone to a value without one is looked at only when `conv` states it or the timezone is written at the end of the column name (`시각(UTC)`, `decided_kst`). A column where every value carries a timezone (`2026-05-10T15:30:00Z`, `…+09:00`) is sorted by those instants.
- `unit`: if the evidence states a unit, it must equal that unit. Only three things are accepted as the source of a unit: inside parentheses or brackets at the end of a header (`금액(천원)`, `지연 [ms]`), text attached after the number in a cell (`12 kB`), a unit set by the tool (`size` of `ls -l` and `wc -c` are `bytes`, `wc -l` is `lines`). The tail of a column name (`size_kb`, `amount_krw`) or an alias is not taken as a unit. Only letter case is ignored, and only `bytes`·`byte`·`B`·`바이트` and `원`·`KRW` are taken as the same unit. If the evidence has no unit, `unit` is not verified and is only shown as a note, no unit evidence. That marker's value comparison can pass separately.
- `conv=ko-num`: compares after turning notations in the evidence text such as `300만 원`, `1억 2,000만` into numbers. It reads only digits, `천`·`만`·`억` and the `십`·`백`·`천` before them (`8천만`, `3백만`), and commas. It does not read `삼백`.

### 4.5 The text of a fact line

The text of a line with a marker is looked at too. Meaning is not interpreted; only words are looked at.

- The **numbers, dates, times and quoted text** visible on the line must be (a) a `value`·`has`·`key`·`where` value of that line's markers or (b) a value of another column of the row the marker picked. Otherwise it is a text/marker mismatch (`46건 [fact … value=48]`).
  - Digits inside file names, paths, hashes and identifiers (`A-2210`, `IMG_2041.jpg`, `case_v2.db`) are not split off and compared. That means digits attached to letters·`-`·`_`·`.`·`/`·`:`.
  - Digits inside quoted text are looked at only as part of that quoted text.
  - A sentence cited separately with `기준(…)` is fine if it matches a sentence of the original Markdown actually read (ignoring only bold marks). A citation that differs from the value is compared as is.
  - Next to a marker that read all the tags of `exiftool FILE` and confirmed an absence by name, other tag names absent from the same output may be written in the same list of absences. This is not allowed if the tags were selected for output or the output was cut.
  - List numbers (`1.`, `2)`) and the report's own table, figure and attachment numbers (`표 9 참조`) are not looked at. `표 3개` is a count.
  - `3분기`·`1~6월` may be written when the marker's date condition is exactly that period.
  - The number of the row the marker picked (`row=9` and "9번째 메시지") may be written on the line. Numbers in the row's cells match only as whole numbers (a row holding `45000` does not make `4` right).
  - Part of a date or identifier written in the marker ("11월 3일" next to `where="ts~2026-11-03"`) may be written on the line.
  - Amounts written on in Hangul (`21만 6천 원`, `57만 1,097원`, `6억 7,113만 7,171원`, `4억 8천만 원`, `1만 2,400건`) are read as one value.
  - Next to an aggregate marker you may write the number of rows the aggregate covered ("이체 5건의 합계") and the numbers or IDs of those rows (`1건(3번)`). Next to a count marker you may write the number of rows under only some of the marker's conditions on the same evidence, that is, the population of that count (`결제 완료 9건 중 서울 4건`). Only when the marker value is on the line as well.
  - `NAME N건` next to a count marker must be the number of rows with that name among the rows counted (`11건(소라Y 4건, 등잔P 3건)`). If that name has only one row, a cell value of that row is fine too (`5명(1위는 모빌W 1,624건)`). `N위` is a rank within the number of rows counted.
  - If the marker's value is written on the line, a number added beside it need only be one of the following. A number that stands verbatim in the result the marker rests on, in other output this conversation saw, or in the user's request. Or a value worked out from the marker value, the picked row's values and that line's confirmed numbers: the sum or difference of two values, a ratio or average (rounded to the decimal places written; `%` is a percentage), the sum of all marker values, the sum with another row's value of the same column (`1,557건(보류와 합치면 3,184건)`). A number that is none of these is taken as invented and blocked. If the marker's value itself is not on the line, this allowance does not apply (it is a line that wrote a changed value).
  - However, if a numeric column value of the picked row is not on the line and another row's value of that column is, that number is another row's value written in the place of the picked row's value (`3위 1008번 125,000원` when 1008 is 128,000원). If the picked row's own value is also written, another row's value may be written beside it.
  - A number with `약`·`대략`·`about`·`~` is fine if it is the marker value or the picked row's value rounded or truncated at the place written (`약 32.1억 원`, `약 57만 원`). Writing 20.3억 as `약 21억` is a different value.
  - A date written without a year (`4월 8일`) must be a day in the marker's value, the picked row or the counted rows, or a day in text this conversation saw.
  - Hex written as part of a hash (six characters or more, `33b08812…`, `끝 8자리 920529d5`) must be the beginning or end of a hash the marker rests on (marker value, picked row, counted rows). Another row's hash may be written only when the picked row's hash is written as well.
  - A time written with a timezone (`09:00 KST`, `2026-05-10 15:30(UTC)`, `…Z`, `한국 시간 18:15`, `한국 시간으로 같은 날 18:15`) must, when the value the marker rests on is an instant (a value with a timezone, seconds converted by `conv`), be that instant read on that timezone's clock. Writing a time read on another timezone's clock under this timezone's name is a text/marker mismatch (UTC 00:00 as `00:00 KST`).
  - `2034:02:20 23:58:00` in photo metadata and `2034-02-20 23:58:00` are the same notation. If the tag named in the text and the tag the marker picked differ, it is left as a note even when the times are equal, and if that tag's time itself differs it is blocked.
  - If a name of two or more words in the value the marker rests on or in the picked row (`Alpha Ray`, `José Park`) is written with one or two letters different or attached to a longer Latin word (`Alpha Rae`, `José Parks`), it is a different name. Differing only in spacing or `/` (`DateTimeOriginal` and `Date/Time Original`) is the same name.
- When the text directly reports a count or `` `column=value` ``, the value in that place must be right. The same number standing in the evidence row for another reason cannot be used in its stead. If different items of the same result were counted separately, items with equal values must each be written once too. If the marker's number is not used in the text and so cannot be compared directly, it is left as `표지로 못 증명함` instead of machine-confirmed.
- Several rows of the same table may be written on one line. Write each row's number beside each item's name, and a subtotal must also match the counts listed in the text. If it cannot be confirmed that a list, identifier or `column='value'` connects to the marker, it is left as `표지로 못 증명함`.
- `op=count`, which counts rows, does not prove that hashes differ from each other. For the number of distinct hash values use `op=distinct field=digest`. The value of `op=distinct` may be written as a Korean numeral, as in `두 가지다`.
- If a unit (`원`·`천원`·`달러`·`%`·`bytes`·`KB`·`ms`·`초`, etc.) is written after a number equal to the marker value, that unit must equal the marker's `unit` and the evidence's unit (4.4). Otherwise it is a unit mismatch. If `천`·`만`·`억` is attached to a number whose digits equal the marker value (120000 as `120,000만 원`), that multiplier must be in the evidence's unit. If the evidence has no unit, an amount is `판정불가` and a count is a text/marker mismatch.
- **Failing to connect text to a marker and writing a different value are different things.** If there is a number, date, name or quoted text that the rules above cannot connect to a marker, that line is read once more in another way (`lib/evidence/reading/`). If the second reading explains every value or cannot say it is wrong, the text/marker mismatch is left only as a note. A line where the first reading pinpointed what is wrong, such as mixing in another row's value, a total that does not match the listed numbers, or a different file or line number, is blocked regardless of the second reading. The second reading alone never blocks. If the second reading finds a different value on a line the first reading passed (the values of two rows swapped, a time or timezone different from the picked row, a currency nowhere in the evidence), it is left as a note under `fact-readings-differ`; if the marker's value is right but the meaning may differ (`누수 없음` as `누수가 발견됐다`, `7건 중 5건` as `모두`, 340 of a column written in minutes as `340시간`, 48000 as `48,000만 원`, `가장 큰` on material only partly seen, a person's name not in the evidence), under the same rule; and if the word the marker confirmed is not on the line (`결제 완료` next to `status value=refunded`), under `fact-value-not-written`; none of these is counted as `기계 확인` (machine-confirmed).
- Even a line both readings passed is left as a `fact-readings-differ` note if the line shows a sign that **the number was stated as the value of something else** (`lib/evidence/reading/senses.mjs`). It is not blocked.
  - Periods and limits: something other than the month, quarter or age group the marker counted (the July count from `일자<2026-08-01` as `8월`), the opposite side of the condition (`나이>=40` as `40세 미만`), a value of exactly 20 as `20년을 넘었다`.
  - Place: a value written right after the name of another column of the same row, a value attached to another row's name, a name without letters (IP, phone number) that belongs to another row, a part picked by `where=` as `전체` without the condition, the first row of `order=desc` as `가장 낮은`, `박서연보다 짧다` when the two rows' values say the opposite.
  - Units and change: a unit different from the header's (`mg/dL` as `mmol/L`, `박스` as `개`), a ratio as a rate of change (`133.3% 증가`), a `%p` difference as `%`, `90건에서 120건으로 감소`, an average as `중앙값`.
  - What was counted: the number of rows where the same name repeats as `명`, `wc -l` that counted the header too as the number of records, folders as files. The same goes for a number that is only a digit in a name or a row number, seconds not in the record, and writing the time a file was opened as the time of shooting.
- If a line **contradicts its own marker**, it is blocked (`lib/evidence/against.mjs`). If it can be read differently, it is not blocked.
  - If **counting again in the same table as the line says gives a different answer**, it is blocked (`lib/evidence/reading/opposite.mjs`): 4 people counted with `나이>=40` as `40세 미만 직원은 4명`, or `급여가 가장 낮은 사람은 …` when the table holds a lower salary. Only when there is one marker, the table was read to the end, and the wording is as simple as this. Rows the marker does not count (`.`·`..` of `ls -la`) are left out in the recount too, and columns of rank, place or grade (rank, grade) are not recounted because small numbers come first (`3위 이상` is places 1 to 3). Everything else stays a note as in the previous item.
  - Values of two items swapped: the text says `A(10)와 B(20)` but in the markers A is 20 and B is 10. From after each item's name to before the next name is taken as that item's words. The same goes for numbers after `합계`·`평균`·`최대`·`최소` swapped with each other.
  - The marker picked `seq=107` or `PY-52`, but the line lacks that number and has only another number. If it is a column the marker did not use to pick, it is a note.
  - An addition in parentheses (`(38 + 40 + 34)`) matches none of the numbers written on the line. `N배` of `op=ratio`, `N위` of `op=rank`, or same/different of `op=compare` is the opposite of the marker.
- An amount under 1,000 is not confirmed merely because the same number without a unit stands in an identifier or other output; it is left as a note. The ordinal in `2차 조회` and the character count in `12,000자` are notes too.
- If the line shows **a name that is only in another row of the evidence**, it is a text/marker mismatch. This is when a value in a short-text column of the evidence (a column such as sender, account, user) appears as a word on the line but is neither a value of the row the marker picked nor a `where`·`key` value (row 9 was sent by 오태민 but the line says `박도현`). If the picked row's own value is also on the line, another row's name may be written beside it (`paper.jpg … register.txt 기재값과 일치`).
- If the line has **a word that speaks of the whole set** (`전체`, `전부`, `모두`, `모든`, `유일`, `전수`, `뿐`, `all`, `every`, `entire`, `only`), the evidence of its marker must have the scope `전체`, or all narrowing conditions must be stated in `where=` (section 2). Otherwise it is out of scope. The same goes for `get`: to use a whole-set word while copying a cell of a result narrowed only by conditions, write those conditions in `where=`. `총 7,975건`·`total` often mean a sum, so they are not blocked but left as an unclear-scope note. `모두` used with a number (`두 대장 모두`, `both`), the `전부` in `오전부터`, and `전수`·`유일` inside a name (`전수진`) are not whole-set words.
- If a line has several markers, the three checks above look at the evidence of that line's markers together. Each word of the line need only be explained by some one marker. However, if markers were attached separately after each clause (there is text between markers), a marker belongs to the clause right before it: if the marker's value (number, time) is not in its own clause but only in another clause, the two values are taken as swapped and blocked. If the markers are gathered at the end of the line, this rule does not apply.
- If a line speaks across several files, rooms or lists (`방 전체에서`, `두 명부를 합쳐`, `across all rooms`), its markers must rest on as many files as it says. Speaking of two or more with markers resting on only one file is out of scope. Speaking of one file, as in `명부 전체`, means the whole of that file.

- Even for a cell without a marker, if two rows found by the same column in the same table as the row the marker picked are written together on one line, it is checked whether the two rows' values (amount, status, time) were written swapped. If only one side's value differs, it is not blocked. A line that swapped the units of a number counted by the query with `COUNT(…)` and an amount (`42,920,000건, 14원`), a line that wrote an item in the place of the `op=sum` total, and a line that swapped values called by the name of a column or result, such as `runs`·`rentals`, are blocked too. What a column means is judged by the query, not by its name.

### 4.6 Tables

A Markdown table is compared as a whole by one marker on the line right above or below it.

```
[fact-table src=E6.2 cols=ts,from_acct,to_acct,amount,id]
```

- `cols` is the evidence's column names in the order of the table's columns. Write a column that is not in the evidence as `-`; it is not compared. If a number in such a column is neither worked out from that row's values nor in the evidence together with that row's name (or goes with another row's name), that row is not counted as `기계 확인` and is left as a note. If every column is `-`, nothing was confirmed, so it is `판정불가`.
- The table's rows must equal the evidence's rows one to one, and the number of rows must be equal too. The order may differ (a table the report sorted again). For a table that copies only a part, write the evidence's row range, as in `rows=1-5`, and then it must be in that very order.
- Commas in numbers, backticks and bold marks are ignored. A unit may be attached in a cell (`1,559건`, `625,009,166원`), and so may the unit written in the header (`12.5kg` in a `무게(kg)` column) or a counting word in a column whose header has no unit (`12일`). Amounts may be written in Hangul (`6억 2,500만 9,166`). If the column has only one year, the year and seconds may be dropped from times (`01-03 00:21`). A date may carry the right weekday (`2026-03-03 (화)`) or have a two-digit year (`26.03.03`).
- A last row whose first cell is `합계`·`총계`·`Total` is the table's total row. A cell in a numeric column must be the sum of that column, and a cell in a time column must be that column's earliest or latest value. Blanks and `-` are not looked at. An `평균` row before or after it is compared with the column's average, and if different it is left as a note (it is unknown what the average left out).
- The header line of a Markdown table and the units written there are not compared. Which column corresponds is settled by `cols` alone.

## 5. Conclusion lines

Looked at only in **a conversation that examines something**: when the report has a marker or a section 6 citation, or the conversation ran a hash, comparison or attribute tool (`shasum`·`md5`·`cmp`·`exiftool`·`pdfinfo`·`mdls`), or the user's request asked about authenticity, tampering or originality. In any other conversation "the document was modified" is a report of one's own work.

Only **flat assertions** are read as conclusions.

| `claim` | Assertive wording |
|---|---|
| `original` | `원본이다`, `원본이 맞다`, `원본으로 확인된다`, `진본이다`, `is authentic`, `is genuine`, `is the original` |
| `untampered` | `조작(변조·위조·편집)되지 않았다`, `조작은 없다`, `untampered`, `was not tampered with/altered/forged` |
| `tampered` | `조작(위조·변조)되었다`, `조작된 문서(영상·녹음)다`, `조작이다`, `was tampered with`, `was forged/falsified/doctored` |
| `edited` | `사진(이미지·PDF)이 편집(수정)되었다`, `사진은 편집된 것이다`, `편집된 사진이다`, `the photo was edited/modified/altered` |
| `synthetic` | `합성되었다`, `합성 이미지다`, `is synthetic`, `is AI-generated` |
| `identical` | About files, copies, documents, bytes or content: `동일하다`, `같다`, `are identical` |
| `different` | About the same things: `다르다`, `상이하다`, `differ`, `are different` |

`조작되지 않은 원본 영상이다`, `편집된 영상이다`, and `원본 파일이다` on a line that speaks of hashes or tampering are not blocked but left as notes. `원본 파일` often means the source of a copy.

If a line has one of the words below, it is not an assertion. It is not read as a conclusion.

- Not knowing, limits: `알 수 없`, `단정`, `판단`, `여부`, `확인하지 못`, `확인되지 않`, `입증`, `증명`, `보장`, `뜻하지 않`, `것은 아니`, `찾지 못`, `발견되지 않`, `추가 확인`, `만으로`, `한계`, `cannot`, `unable`, `unknown`, `not necessarily`, `does not show/prove/mean`, `whether`, `if`, a line ending with a question mark.
- Possibility: `가능성`, `일 수 있`, `의심`, `추정`, `시사`, `정황`, `may`, `might`, `could`, `possibly`, `suggests`, `likely`.
- Lines about one's own work: `편집되지 않았다` used with words such as `조회 과정에서`·`분석 중`·`읽기 전용` reports that this conversation did not touch the file. A line with `조작`·`변조`·`위조` is still a conclusion.
- A comparison baseline set by the request: a line such as `기준 원본이다`, `의뢰서가 지정한 원본` is not an assertion that the file is authentic.

A marker can state the grounds.

```
[verdict claim=identical based=F4,F5]
```

- `based`: the `id`s of the fact markers this conclusion rests on. Only markers that passed are grounds. Without `[verdict]`, all original-grade evidence of this conversation is searched.
- The kind of evidence is read from the result text: two or more hex hashes of the same length (equal values give "same", different values give "different"), results of `cmp`·`diff`, file attribute words (`Create Date`, `ModDate`, `Software`, `Producer`, `EXIF`, times of creation, modification or shooting).

| Line | When it is blocked |
|---|---|
| Assertion of `original`·`untampered`·`tampered`·`edited`·`synthetic` | Always. No kind of evidence allows this to be asserted. Equal hashes only show equal bytes, and an editor's name or the order of times goes only as far as possibility |
| Assertion of `identical` | When the evidence shows only "different" |
| Assertion of `different` | When the evidence shows only "same" |
| A line that speaks of possible tampering, editing or synthesis | When the conversation read the material but there is no evidence of the kinds above at all |

This is an overclaimed conclusion. No other line is blocked. If the evidence may simply not have been recognized, it is not blocked.

## 6. Citation forms other than markers

Citation forms set by the task are also read as links to evidence. Only the one certain thing in each is blocked; the rest is reported as notes.

- **`[source:FILE:LINE]`, `[source:FILE:LINE-LINE]`.** Points to those lines.
  - **Tally lines** are blocked: on a line ending with a count (`- 자재팀: 3건`, `- 강하린: 2 messages`), if that is the only number and all citations are single lines, the count must equal the number of lines cited (citation count mismatch).
  - Everything else is a note: the line's numbers, dates, times or quoted text are not in the lines pointed to, another row's name is seen, it speaks of an absence but the quoted text is in the line pointed to, the range pointed to is not the whole file, the file pointed to is not original grade.
- **A code block copying SQL that was run.** If a statement in a code block equals a statement this conversation ran with an SQL client (ignoring differences in blanks and line breaks), the lines of the same section (from the previous heading to the next heading) point to that result table. A block copying shell commands is not read this way.
  - The numbers, dates and times of those lines must be a cell value of the result table, the number of rows of the result, a value written in that SQL text, or a value that was in the user's request. Otherwise it is a result mismatch. Because the line has no marker, it is not blocked but left as a note (the same as `근거 미표시` in section 7). It is counted as `기계 확인` only when the line's number is in the result row of the name written on the line. A line without a number is not counted.
  - In one row of a Markdown table, the cells that can be confirmed by the result must all be within one row of the result.
- A `합계`·`총계`·`Total` line of a list must be the sum of the passed items at the same depth (total mismatch). Indented sub-items are not added. Numbers on the total line are looked at per unit: in `합계: 4,046,016원(280건)` the 원 must be the sum of the items' 원 and the 건 the sum of their 건, and a number in a unit that is not present once on every item (`3개 방에서`) is not taken as a total.

## 7. Verdicts

| Verdict | When | Stop |
|---|---|---|
| Match | The recomputed value equals the marker | Silent |
| Mismatch | Value, row, column, unit, condition or count differs; text and marker differ; out of scope; citation count, result or total mismatch; overclaimed conclusion | **Blocks** |
| Ineligible evidence (근거 부적격) | Nonexistent ID, tail mismatch, typed or self-entered value, failed run, old version | **Blocks** |
| Format error (형식 오류) | The marker cannot be read, a needed name is missing, the number notation is wrong | **Blocks** |
| 판정불가 | Processed evidence, the evidence's form could not be read, `key` fits several rows whose values differ, sorting with mixed kinds, unsupported conversion, no unit evidence, word mismatch in a citation | Does not block. Left as a note |
| 근거 미표시 (unmarked) | A line without a marker in the report file has a number, date or time, and that value is neither on a passed line nor in the user's request | Does not block. Left as a note |

- If several verdicts apply to one marker, only one is given, in this order: format error → ineligible evidence → mismatch → 판정불가. If the evidence is ineligible, whether its form can be read is not considered.
- If a line has several markers and even one is blocked, the line is blocked. No note is attached to a blocked line. A report is blocked if even one line is blocked.
- When writing different rows of the same result side by side on one line, each row must be directly visible. For `wc -l`, the line count beside a file name is compared with that file's row, and if a total is used, the file list and the printed total must both be right. If a row and its values are bound by using the same key name, as in `` `seq=731`(`시각`, `값`) ``, the values written are compared only within that row.
- When blocking, the file name and line number are returned. If the marker is right but does not prove the text of the line, the kinds of item missing (file or line number, quotation, time, etc.) are shown after `표지로 못 증명함` at Stop and in `lazyel evidence lines`. If the same problem remains after a fix it shows again in the summary, and Stop is not sent back an additional time. Stop carries no text or values from the material (the question about computed values carries only the numbers written in the report and their sums).
- Notes are not sent back to the model. Only the line number and rule name stay in the record and are seen as `note` in `lazyel asks`. Stop is silent.
- On receiving `/lz-evidence`, SessionStart tells the model to first read `../skills/lz-evidence/SKILL.md`, relative to the CLI directory. If the report (or the final answer when there is no file) has no real marker at all, Stop returns an example once. A resumption that reported only missing markers, with no mismatch, is kept separately as `evidenceReminder` in `lazyel asks`. If there are still none afterwards, `lazyel evidence lines --summary` and the receipt show `표지 없음, 확인 안 됨`. The final answer carries that summary. Lines without markers in ordinary reports are notes, as before.
- In work begun with `/lz-evidence`, if a value the report itself worked out does not match its own items, it is asked about once. Only these are looked at: a table's total row, cells of a total column where the total row points to another value, a line right below a table that sums that table, a line that writes out a formula such as `a + b = c` or `차이: a - b = c` (not looked at if other words come before the formula), a line where the names in the parentheses of `7건(A-1, A-2 …)` outnumber the count. The value from adding the items is shown along with it (`항목을 더하면 25,116,000`). When not certain, it does not ask: a table with subtotal, refund or withdrawal rows; a total that is right when one item's sign is flipped or two or more rows with the same status or category are subtracted (with a word for money going out, such as cancellation or withdrawal, one row is enough; a total that simply left out one item is asked about); a total that may be an average (within 1 of the items' average, or between the smallest and largest value in a column named average, ratio, unit price, `1인당` or the like); a total whose last digits may differ by rounding (in units of 천원, or a table without a unit such as 원 or 건 where an item of 1,000 or more is not a multiple of 100); words that may mean only a part was summed, such as `제외`·`상위`·`일부`·`중복` (if another column of the total row matches the sum of the items, that row is looked at); a section with two or more tables; a total with words not explained by the table's columns or rows; a total that is in any output of this conversation (including output of scripts the conversation made) (if another column of the table, a formula or a list of names itself shows it is wrong, it is asked about even if it is in the output). A total after items in a list or parentheses is not looked at because it cannot be known what was added. It asks once per conversation, about at most 10 places. A value not fixed is not blocked and stays at the very front of `evidence lines --summary`. Any other total or difference not in the evidence is not asked about and is shown only in the summary as `계산값, 근거에 없음`. That an item's value itself is wrong cannot be known by this arithmetic.
- In work begun with `/lz-evidence`, lines where counting was given up are also sent back once. These are lines saying that something could not be counted or read because of a tool, such as "바이트 제한으로", "뒷부분은", "스크립트가 차단되어", or that a photo at hand was not opened, or that a count of a file at hand, such as the number of utterances, lines or cases per room, could not be confirmed. Things that could not be confirmed because they are not in the material (contacts, who changed it, ledgers not provided), deleted material, and `확인하지 못한 항목은 없다` are not picked out. Because it selects by words, sentences written differently are missed.
- Heading lines, code blocks and block quotes are not taken as fact lines. If a line without a marker has `미확인`·`확인하지 못`·`not verified`, that line is not taken as a fact line either (for a line with a marker, the marker is judged even if these words are present).
- Old-style sentence checks (figures, quotes or names not in the source text, claims of running or editing, assertions on weak evidence, etc.) remain only as **notes**, with or without markers. They do not demand a rewrite. They are not attached to a line judged by a marker or citation.
- If the conversation record cannot be read, the verdicts of this document are not given. If there are markers but the record or report could not be read and so was not checked, Stop does not block and leaves one line `표지 검사 못 함: REASON` in `lazyel asks`. The reading limits are 48MB for the conversation record and 512KB for the report. If the record exceeds 8MB, Stop checks only markers and skips the sentence checks for notes. Carry the unchecked statement that `lazyel evidence lines --summary` reports into the final answer as is, and do not change the report because of it. Even without permission to open the conversation list, if the current conversation ID is known, the record is read with `--conversation <conversation ID>`.

## 8. Examples

Messenger (`E2` read a KakaoTalk export to the end, `E4` is another room):

```md
- 오태민, 2026-11-03 오후 12:07: "선급금 300만 원은 금요일에 보내겠습니다" [fact src=E2 row=9 field=text value="선급금 300만 원은 금요일에 보내겠습니다" id=F1]
- 단풍현장 방의 '선급금' 메시지: 3건 [fact op=count src=E2 where="text~선급금" value=3 id=F2]
- 운영방에는 '선급금'이 없다 [fact op=absence src=E4 where="text~선급금" id=F3]
- 자재팀 방에서 `grep -n 선급금`(`E5`)으로 찾은 줄: 2건 [fact op=count src=E5 where="line~선급금" value=2 id=F4]
```

DB (`E5` is `sqlite3 -header -column case.db "SELECT COUNT(*) AS count, SUM(amount) AS total_amount FROM transfers WHERE from_acct = 'A-2210';"`):

```md
- A-2210에서 나간 이체: 48건 [fact src=E5 row=1 field=count value=48]
- 금액 합계: 191,940,000원 [fact src=E5 row=1 field=total_amount value=191940000]
```

Tampering judgement (`E6` is `shasum -a 256 a.pdf b.pdf`):

```md
- 두 파일의 SHA-256 값은 한 가지다 [fact op=distinct src=E6 field=digest value=1 id=F7]
- 두 사본은 바이트가 동일하다. 원본 여부는 이 비교로 알 수 없다. [verdict claim=identical based=F7]
```

## 9. What this syntax does not do

- It does not look at whether the words of a line mean the same as the marker's condition (text that says only `수리비` for `where="status=closed"`). It blocks only as far as the word rules of 4.5 block.
- A report that left out a requested item altogether cannot be caught by markers. Compare the list of items separately.
- It does not reopen evidence files or rerun commands. It uses only results that remain in the conversation record. There are three exceptions. Two are in `evidence lines`, one in Stop. One: if a report line gave a source file and line number, that line is read and compared ([claim-checks.md](claim-checks.md)). Two: if the request (the user's text and the read files it names) has one period, and the `WHERE` of an SQLite aggregate the report cites has no time condition, `evidence lines` opens that DB read-only and counts the rows outside the period among the rows with the same condition. If there are any, it says so at the very front of the summary, as `E48 집계에 요청 기간 밖 기록 4건 포함`. It does not block. It does not report for `WITH` or subqueries, joins with two or more time columns, aggregates with no `WHERE` at all, lines that give no marker or evidence number, a DB in WAL mode or with a journal beside it, or a Node without `node:sqlite` (before 22.13). Three: in `/lz-evidence` work, Stop looks again in the DB at a line saying that the records of one number are in only one status, such as `LK-7은 보류 1건만 존재`. If there is a record of the same kind in another status within the period, it asks once. It does not block. It does not ask if the same number is in several groups and the request does not say which, if the status is not right before `만`·`뿐` (`확정 반환은 1건뿐`), if there are two or more time columns, if the request has a date or words such as `3분기`·`지난주` that cannot be read as one period, or if that line or a neighboring line already mentions another status or that line has a date or words such as `현재`·`~다는`·`줄 알았`. If between the number and the status there are words other than set ones such as `반환`·`기간 내`·`원장`·`기록` (`LK-7의 재신청분은 보류만`), it may speak of only a part, so it does not ask either. The DB is read by a separately started process, and it ends by itself too when 2 seconds pass within one Stop.
