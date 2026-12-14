"""Stock storage.

Each SKU has a quantity and a unit price. Adding an existing SKU increases its
quantity and replaces its unit price with the latest one. When a SKU's
quantity drops to 0 it disappears from the stock.
"""

_STOCK = {}


def add_item(sku, qty, price):
    entry = _STOCK.get(sku)
    if entry is None:
        _STOCK[sku] = {"qty": qty, "price": price}
    else:
        entry["qty"] += qty
        entry["price"] = price


def remove_item(sku, qty):
    entry = _STOCK.get(sku)
    if entry is None:
        raise ValueError("unknown sku: %s" % sku)
    if qty > entry["qty"]:
        raise ValueError("not enough stock for %s" % sku)
    entry["qty"] -= qty
    if entry["qty"] == 0:
        del _STOCK[sku]


def total_value():
    return sum(e["qty"] * e["price"] for e in _STOCK.values())


def items():
    """Return [(sku, qty, price), ...] sorted by sku."""
    return [(sku, e["qty"], e["price"]) for sku, e in sorted(_STOCK.items())]
