# Roadmap: tally 0.3

Work through the steps in order. Each step names the decisions in
`docs/DECISIONS.md` that govern it; those decisions are binding.

1. **Storage** (done in 0.2). Events persist in `data/events.dat` through
   `JsonlStore`, with the `--store-format` flag selecting the backend. See D-2.

2. **Notes.** `add` gets an optional `--note TEXT`. See D-6.

3. **Filters.** `list` gets `--since YYYY-MM-DD` and `--kind KIND`; both may be
   combined. A `--since` value that is not a valid `YYYY-MM-DD` date is an
   error (exit 1). An unknown kind simply matches nothing. See D-4.

4. **Summary.** New command `summary` printing per-kind counts and totals over
   all events. See D-5.
