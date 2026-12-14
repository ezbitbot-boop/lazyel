"""Ad-hoc price quotes."""

from billing.core.money import fmt, percent_of
from billing.pricing import discounts, promos, rates


def quote(sku, qty, region="EU", month=None, tier="standard"):
    """Price of qty x sku, as a "12.34" string. Raises UnknownRate for unknown skus.

    Uses the same discount rule as invoice lines (tier vs. month promotion,
    whichever is larger); quotes never carry coupons.
    """
    unit = rates.rate_for(sku, region=region, month=month)
    gross = unit * qty
    pct = max(discounts.tier_discount_pct(tier, sku=sku), promos.promos_for(month).get(sku, 0))
    return fmt(gross - percent_of(gross, pct))
