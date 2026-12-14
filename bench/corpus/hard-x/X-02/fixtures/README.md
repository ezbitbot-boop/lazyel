# billing

Monthly invoicing for a small parts reseller.

- `billing/invoice.py` builds one customer's invoice for a month.
- `billing/batch.py` runs the month-end batch over many customers.
- `billing/quotes.py` prices ad-hoc quotes.
- `billing/pricing/` holds the pricing engine, the rate lookups and discounts.
- `billing/core/` holds shared helpers (money rounding, memoization).

The rate table (`billing/pricing/table.py`) stands in for a slow remote
pricing service, so rate, discount and promotion lookups are memoized: each distinct
lookup must reach the table at most once per process.

Amounts are integer cents. Run the tests with `python3 -m unittest -v`.

Line discounts: the larger of the tier discount, the month's promotion and the
customer's coupon for that sku (`billing/pricing/engine.py`). Promotions are
read from the table once per month per process, like rates.
