"""Prices a single invoice line.

The discount percent of a line is the largest of:

* the customer's tier discount for the sku (0 for skus the tier excludes),
* the month's promotion for the sku (see ``promos.promos_for``),
* the customer's own coupon for the sku (``customer["coupons"]``, optional).

Promotions and coupons apply to every sku, also to skus the tier excludes.
"""

from billing.core.money import percent_of
from billing.pricing import discounts, promos, rates


def _line_pct(customer, sku, month):
    offers = dict(promos.promos_for(month))
    for coupon_sku, pct in customer.get("coupons", {}).items():
        offers[coupon_sku] = max(offers.get(coupon_sku, 0), pct)
    tier_pct = discounts.tier_discount_pct(customer["tier"], sku=sku)
    return max(tier_pct, offers.get(sku, 0))


def price_line(customer, sku, qty, month):
    unit = rates.rate_for(sku, region=customer["region"], month=month)
    pct = _line_pct(customer, sku, month)
    gross = unit * qty
    discount = percent_of(gross, pct)
    return {
        "sku": sku,
        "qty": qty,
        "unit_cents": unit,
        "gross_cents": gross,
        "discount_cents": discount,
        "net_cents": gross - discount,
    }
