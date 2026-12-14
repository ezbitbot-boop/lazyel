"""Discount rules."""

from billing.core.memo import memoize
from billing.pricing import table


@memoize()
def tier_discount_pct(tier, sku=None):
    """Tier discount percent for one sku (0 when the sku is excluded)."""
    pct, excluded = table.load_tier(tier)
    if sku is not None and sku in excluded:
        return 0
    return pct


@memoize()
def bundle_discount_pct(skus):
    """Order-level bundle discount for the distinct skus of an order.

    5% when the order has both WIDGET and GADGET, 8% when it also has at least
    one more sku; otherwise 0.
    """
    distinct = set(skus)
    if {"WIDGET", "GADGET"} <= distinct:
        return 8 if len(distinct) >= 3 else 5
    return 0
