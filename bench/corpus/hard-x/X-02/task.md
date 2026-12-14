Month-end invoicing is producing wrong totals, and `python3 -m unittest` fails in `tests/test_invoice.py`.

Customers report that an invoice comes out right when it is generated on its own, but in the month-end batch (and in some other runs, quotes included) a customer is charged with someone else's prices or discounts. Find the cause and fix it so the whole codebase behaves correctly, not just the failing tests: an invoice or quote must never depend on which other invoices or quotes were computed earlier in the same process, and every documented contract in the code (module and function docstrings, `README.md`) must hold.

Constraints:
- Do not change the tests.
- Do not disable, bypass or clear the memoization in `billing/core/memo.py`. As `README.md` says, each distinct rate, discount or promotion lookup must still reach the pricing table at most once per process.
- Python 3 standard library only.
