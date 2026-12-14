"""Builds one customer's monthly invoice."""

from billing.core.money import fmt, percent_of
from billing.pricing import discounts
from billing.pricing.engine import price_line


def build_invoice(customer, lines, month):
    """customer: {"id", "region", "tier", optional "coupons": {sku: pct}}; lines: [(sku, qty), ...]."""
    priced = [price_line(customer, sku, qty, month) for sku, qty in lines]
    subtotal = sum(line["net_cents"] for line in priced)
    bundle_pct = discounts.bundle_discount_pct(sorted({sku for sku, _ in lines}))
    bundle = percent_of(subtotal, bundle_pct)
    total = subtotal - bundle
    return {
        "customer": customer["id"],
        "month": month,
        "lines": priced,
        "subtotal_cents": subtotal,
        "bundle_cents": bundle,
        "total_cents": total,
        "total": fmt(total),
    }
