# stockroom

A tiny inventory tracker. Items live in a key-value store (in memory or in a
JSON file); hooks (see `src/plugins/hooks/`) record an audit trail.

```
node bin/inv.mjs [--store <spec>] <command> [args]

  add <SKU> <name> <qty> <price>     add a new item (price like 2.50)
  get <SKU>                          show one item
  list                               show all items, sorted by SKU
  adjust <SKU> <delta>               change stock by an integer delta
  remove <SKU>                       delete an item
  report summary                     totals over all items
  report low-stock [--threshold N]   items with qty below N (default 5)
  report audit [--limit N]           last N audit entries (default 10)
```

Store spec: `memory:` or `file:<path>`. Default: `$INV_STORE`, else
`file:./inventory.json`.

Hooks: `$INV_HOOKS` lists the enabled hooks in run order (default `audit`);
available: `audit` (audit trail), `reorder` (reorder alerts), `trace`
(in-memory debug trace).

## Library

`src/index.mjs` re-exports the public API. All store and inventory functions
are asynchronous and take a Node-style callback `(err, value)` as their last
argument.

## Tests

`npm test` (runs `node --test test/*.test.mjs`).
