"""Text report of the current stock."""

from inventory import store


def render():
    """Return the report as one string (lines joined by "\\n", no trailing newline).

    One line per SKU in sku order: "<sku> x<qty> @ <price> = <value>",
    then a final line "TOTAL <total>". Money values use 2 decimals.
    """
    lines = []
    for sku, qty, price in store.items():
        lines.append("%s x%d @ %.2f = %.2f" % (sku, qty, price, qty * price))
    lines.append("TOTAL %.2f" % store.total_value())
    return "\n".join(lines)
