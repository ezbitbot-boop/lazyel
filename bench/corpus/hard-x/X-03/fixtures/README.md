# tally

A tiny command-line ledger for a market stall: sales, fees, refunds.

```
python3 -m tally [--store-format jsonl] <command> [args]

  add <kind> <amount>     record an event, e.g. `add sale 12.50`
  list                    print all events
```

Events are stored in `data/events.dat` (relative to the current directory) as
JSON Lines; see `docs/FORMAT.md`. `--store-format` selects the storage backend
(only `jsonl` exists).

`list` prints one event per line: `id<TAB>ts<TAB>kind<TAB>amount`, followed by
`<TAB>note` when the event has a non-empty note. Amounts print with two
decimals.

Errors print `error: <message>` on stderr and exit with status 1.

Set `TALLY_NOW=2026-01-31T12:00:00Z` to pin the clock (used by tests).

Project docs: `docs/PLAN.md` (roadmap), `docs/DECISIONS.md` (binding design
decisions), `docs/FORMAT.md` (storage format).

Run the tests with `python3 -m unittest -v`.
