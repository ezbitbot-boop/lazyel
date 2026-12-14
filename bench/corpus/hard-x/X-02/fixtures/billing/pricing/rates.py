"""Unit rate lookups (memoized: the table is a slow remote service)."""

from billing.core.memo import memoize
from billing.pricing import table


@memoize(maxsize=256)
def rate_for(sku, region, month=None):
    """Unit price in cents of sku in region for month ("YYYY-MM" or None)."""
    return table.load_rate(sku, region, month)
