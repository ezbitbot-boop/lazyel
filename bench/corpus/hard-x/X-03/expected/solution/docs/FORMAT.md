# Storage format

`data/events.dat` is a CSV file (decision D-7): UTF-8, `\n` line endings,
written by `tally.storage.CsvStore`. The first line is exactly

```
id,ts,kind,amount_cents,note
```

followed by one row per event in id order.

| column         | meaning                                         |
|----------------|-------------------------------------------------|
| `id`           | event id (see D-3)                              |
| `ts`           | UTC timestamp `YYYY-MM-DDTHH:MM:SSZ`            |
| `kind`         | event kind, e.g. `sale`                         |
| `amount_cents` | amount as integer cents, e.g. `-420` for -4.20  |
| `note`         | free text; empty when there is no note          |

A field is wrapped in double quotes only if it contains a comma, a double
quote or a line break; inside quotes a double quote is doubled. Leading and
trailing spaces are kept unquoted.

Example:

```
id,ts,kind,amount_cents,note
3,2026-11-03T14:00:00Z,refund,-420,"damaged, partial"
```
