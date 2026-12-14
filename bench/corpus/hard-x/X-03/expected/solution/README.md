# tally

A tiny command-line ledger for a market stall: sales, fees, refunds.

```
python3 -m tally <command> [args]

  add <kind> <amount> [--note TEXT]        record an event, e.g. `add sale 12.50`
  list [--since YYYY-MM-DD] [--kind KIND]  print events
  summary                                  per-kind counts and totals
```

Events are stored in `data/events.dat` (relative to the current directory) as
CSV; see `docs/FORMAT.md`.

`list` prints one event per line: `id<TAB>ts<TAB>kind<TAB>amount`, followed by
`<TAB>note` when the event has a non-empty note. Amounts print with two
decimals. `--since` keeps events on or after the given UTC date; `--kind`
keeps one kind.

`summary` prints `kind<TAB>count<TAB>total` per kind, largest total first
(ties by kind name), then `ALL<TAB>count<TAB>total`.

Errors print `error: <message>` on stderr and exit with status 1.

Set `TALLY_NOW=2026-01-31T12:00:00Z` to pin the clock (used by tests).

Project docs: `docs/PLAN.md` (roadmap), `docs/DECISIONS.md` (binding design
decisions), `docs/FORMAT.md` (storage format).

Run the tests with `python3 -m unittest -v`.
