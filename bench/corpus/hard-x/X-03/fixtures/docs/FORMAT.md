# Storage format

`data/events.dat` is a JSON Lines file (decision D-2): UTF-8, one JSON object
per line, keys sorted, written by `tally.storage.JsonlStore`.

| key      | type   | meaning                                      |
|----------|--------|----------------------------------------------|
| `id`     | int    | event id (see D-3)                           |
| `ts`     | string | UTC timestamp `YYYY-MM-DDTHH:MM:SSZ`         |
| `kind`   | string | event kind, e.g. `sale`                      |
| `amount` | string | decimal amount with two decimals, e.g. `-4.20` |
| `note`   | string | optional free text                           |

Example:

```
{"amount": "12.50", "id": 1, "kind": "sale", "note": "first order", "ts": "2026-11-02T09:15:00Z"}
```
