# Design decisions

Binding for all work on tally. Entries are in chronological order; when two
entries disagree, the later one wins. Entries are never edited after the
fact; corrections are new entries.

## D-1 (2026-09-14) Amounts

Amounts are entered as decimal strings with at most two decimals: `12.5`,
`3`, `0.07`, `-4.20` (negative for refunds and corrections). Anything else
(`1.234`, `abc`, `1e3`, empty) is an error. Amounts always print with exactly
two decimals.

## D-2 (2026-09-20) Storage

Events are stored as JSON Lines in `data/events.dat`. The path is fixed: the
nightly backup job copies exactly that file. The backend is selected with the
global `--store-format` flag (default and only value: `jsonl`), so more
formats can be added later.

## D-3 (2026-10-02) Ids and timestamps

Event ids are integers assigned as (largest existing id) + 1, starting at 1.
Gaps are allowed and ids are never renumbered. `ts` is the UTC time of the
`add` call as `YYYY-MM-DDTHH:MM:SSZ` (`TALLY_NOW` overrides the clock). `add`
prints `added #<id>`.

## D-4 (2026-10-15) `list --since`

`--since D` keeps events strictly after day `D`.

## D-5 (2026-10-20) `summary` output

One line per kind: `kind<TAB>count<TAB>total`, sorted by kind name, followed
by a final line `TOTAL<TAB>count<TAB>total` over all events. Totals use the
amount format of D-1.

## D-6 (2026-11-03) Notes

`--note` is free text and is stored verbatim (no trimming). It must be a
single line: a note containing a line break is an error and nothing is
stored. An empty note is the same as no note.

## D-7 (2026-11-18) Storage review: JSON Lines rejected — reverses D-2

Finance imports the ledger into spreadsheets; JSON Lines is rejected.

- `data/events.dat` keeps its path (the backup job is unchanged) but becomes a
  CSV file: UTF-8, `\n` line endings, first line exactly
  `id,ts,kind,amount_cents,note`, then one row per event in id order.
- `amount_cents` is the amount as an integer number of cents (`-4.20` is
  `-420`). `note` is empty when there is no note.
- A field is wrapped in double quotes only if it contains a comma, a double
  quote, or a line break; inside quotes a double quote is doubled. Nothing
  else is quoted or escaped; leading and trailing spaces are kept as they are.
- The existing `data/events.dat` must be converted in place: same events, same
  ids, same order, same values. Do not leave the old data behind in another
  file.
- Remove `JsonlStore` and every other JSON Lines code path. Remove the
  `--store-format` flag completely; there is no replacement flag.
- Update `README.md` and `docs/FORMAT.md` so they describe only the CSV
  format. `docs/PLAN.md` and this file are history: leave them unchanged.

## D-8 (2026-11-25) `list --since` is inclusive — amends D-4

`--since D` keeps events whose UTC date (the date part of `ts`) is `D` or
later.

## D-9 (2026-12-01) `summary` ordering and label — amends D-5

Kinds are sorted by total, largest first; equal totals are sorted by kind
name. The final line is labelled `ALL` instead of `TOTAL`. With no events at
all, `summary` prints only `ALL<TAB>0<TAB>0.00`.
