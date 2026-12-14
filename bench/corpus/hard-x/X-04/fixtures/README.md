# usage-report

Per-user traffic report for the office gateway logs. Must run with macOS
`/bin/bash` 3.2 and the stock BSD tools (`awk`, `sort`, ...). No other
dependencies.

```
bin/usage-report [-n PAGE_SIZE] [-p PAGE] LOGFILE...
```

## Input

Each log line is `<timestamp><TAB><user><TAB><bytes>`.

- Empty lines and lines starting with `#` are ignored.
- Files exported on Windows end their lines with CRLF; the CR is not part of
  the data (and a line holding only a CR counts as empty).
- `<user>` is the exact text between the two tabs: it is never empty, never
  contains a tab, and may contain spaces (anywhere, including leading or
  trailing ones), backslashes (`CORP\jdoe`), shell glob characters and
  non-ASCII letters. Names are case-sensitive: `ann` and `Ann` are different
  users.
- `<bytes>` is a non-negative integer. Per-user totals stay below 2^53.

## Report

1. Bytes are totalled per user over **all** given files together.
2. Users are ordered by total bytes, largest first. Equal totals are ordered
   by user name in plain byte order (as in the C locale), whatever the
   caller's locale settings are.
3. Users are ranked 1, 2, 3, ... in that order.
4. The ranked list is split into pages of `PAGE_SIZE` users (default 10);
   `PAGE` (default 1) selects which one to print. The number of pages `T` is
   the number of users divided by the page size, rounded up, but at least 1.
5. Output: a header line `Page <PAGE>/<T> (<N> users)`, then one line per user
   on that page: `<rank><TAB><user><TAB><size>`.
6. `<size>`: below 1024 bytes it is `<bytes> B`. Otherwise pick the largest of
   KiB, MiB, GiB, TiB, PiB (powers of 1024) that is not larger than the exact
   byte count, divide, and show one decimal rounded half up: 1280 bytes is
   `1.3 KiB`, 1048575 bytes is `1024.0 KiB`, 1048576 bytes is `1.0 MiB`.

## Errors

- `PAGE_SIZE` or `PAGE` not a positive integer, an unknown option, or no
  LOGFILE: usage message on stderr, exit 2.
- A LOGFILE that does not exist or cannot be read: `usage-report: cannot read
  <file>` on stderr, exit 1.
- `PAGE` greater than `T`: `usage-report: page <PAGE> out of range (1-<T>)` on
  stderr, exit 1.

In every error case nothing is printed on stdout. Paths (log files, the
install directory, `$TMPDIR`) may contain spaces.

## Layout

- `bin/usage-report`: entry point, option parsing.
- `lib/aggregate.awk`: totals per user.
- `lib/rank.sh`: ordering.
- `lib/paginate.sh`: page selection and output (uses `lib/human.awk`).
- `lib/human.awk`: size formatting.

## Erratum (2026-11, OPS-298; overrides the sections above)

The gateways now export overlapping windows and their exporter has bugs, so
the following replaces the matching parts of "Input" and "Report":

- **Duplicates.** A record that is identical to one already read (same
  `<timestamp>` text, same `<user>`, same byte count as a number, so `0100`
  and `100` are the same count) is counted only once. This holds within one
  file and across all given files, including the same file given twice.
- **Malformed lines.** Not every line is valid any more. After dropping the
  CRLF line ending, a line that is not empty and does not start with `#` is
  malformed when it does not have exactly three tab-separated fields, when
  `<timestamp>` or `<user>` is empty, or when `<bytes>` is not made only of
  the digits `0`-`9`. Malformed lines are not counted. When a report is
  printed (exit 0) and at least one malformed line was seen, the last line on
  stderr is `usage-report: skipped <M> malformed line(s)`, where `<M>` counts
  every malformed line in every given file (repeats included). Exit status is
  still 0. The duplicate rule applies only to valid lines.
- **Ranks (replaces rule 3).** Users with equal totals share a rank, and the
  next rank skips accordingly (totals 50, 40, 40, 30 rank as 1, 2, 2, 4). The
  rank depends on the whole list, not on the page being printed.
