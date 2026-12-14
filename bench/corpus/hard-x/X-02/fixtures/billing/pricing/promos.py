"""Monthly promotions (memoized: the table is a slow remote service)."""

from billing.core.memo import memoize
from billing.pricing import table


@memoize()
def promos_for(month):
    """{sku: percent} of the promotions running in month ("YYYY-MM" or None)."""
    return table.load_promos(month)
