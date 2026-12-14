"""Stock storage.

Each SKU has a quantity and a unit price. Adding an existing SKU increases its
quantity and replaces its unit price with the latest one. When a SKU's
quantity drops to 0 it disappears from the stock.
"""


class Store:
    def __init__(self):
        self._stock = {}

    def add_item(self, sku, qty, price):
        entry = self._stock.get(sku)
        if entry is None:
            self._stock[sku] = {"qty": qty, "price": price}
        else:
            entry["qty"] += qty
            entry["price"] = price

    def remove_item(self, sku, qty):
        entry = self._stock.get(sku)
        if entry is None:
            raise KeyError(sku)
        if qty > entry["qty"]:
            raise ValueError("not enough stock for %s" % sku)
        entry["qty"] -= qty
        if entry["qty"] == 0:
            del self._stock[sku]

    def total_value(self):
        return sum(e["qty"] * e["price"] for e in self._stock.values())

    def items(self):
        """Return [(sku, qty, price), ...] sorted by sku."""
        return [(sku, e["qty"], e["price"]) for sku, e in sorted(self._stock.items())]
