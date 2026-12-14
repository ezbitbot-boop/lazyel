Refactor the `stockroom` project (Node ESM, no dependencies) from Node-style callbacks to Promises / `async`–`await`. Read `README.md` and the code first.

Requirements:
- Every function or method in `src/`, `bin/` and `test/` that currently takes a trailing `(err, value)` callback must instead take the same arguments without the callback and return a Promise. The Promise resolves to the value that used to be passed to the callback (or `undefined` when the callback got no value) and rejects with the same error the callback used to receive (same class, `code` and `message`). This applies everywhere, not only to the obvious places: store objects and their methods, store opening, inventory and report functions, the hook system and every hook handler (all hook modules, not only the ones enabled by default), the CLI's `main` (resolves to the exit code), and the test helpers.
- Errors must be reported by rejecting the returned Promise, never by throwing synchronously.
- Functions that never took a callback stay synchronous and keep their signatures. This includes synchronous hook handlers: the hook system must keep supporting them.
- Everything else must behave exactly as before: same results and error codes, same CLI output and exit codes, same ordering, same file format, same audit trail, the same hook order and semantics, and the same sequencing (work that used to run one step after another must still do so).
- Remove the callback helpers `eachSeries` and `mapSeries` (and every re-export of them); keep `chunk` and keep it reachable from `src/index.mjs`. When you are done, no `cb` parameter and no err-first `(err, …) =>` handler may remain anywhere in `src/`, `bin/` or `test/`.
- Backward compatibility: for one release, also ship `src/legacy.mjs` exporting callback-style wrappers (built with `util.callbackify`) of every public async function, and document it in the README.
- Convert the shipped tests to the Promise API, keep every test, and make `npm test` pass. Update the "Library" section of `README.md` to describe the new API.

Addendum (concurrency, ops ticket OPS-77). With Promises, callers now run operations concurrently, for example `Promise.all([addItem(s, a), addItem(s, b), adjust(s, 'X-1', 2)])` on different SKUs. Two guarantees must hold for every store kind after the refactor, whatever the interleaving:
- Audit trail: every change still gets exactly one audit entry; the sequence numbers of a store are 1..N with no gaps and no duplicates, and `meta:audit-seq` is N.
- File store: never more than one write to the store file in flight at a time, and once all returned Promises have settled the file holds exactly the store's final contents (same format as before). A `set`/`del` still resolves only after its change is in the file.
Concurrent operations on the same SKU need no extra guarantees.

Decision log, 2026-12-02 (overrides the requirements above where they conflict): the review rejected the compatibility layer. Do not ship `src/legacy.mjs`; no `callbackify` may appear anywhere in `src/`, `bin/`, `test/` or `README.md`, and `README.md` must not mention callbacks at all.
