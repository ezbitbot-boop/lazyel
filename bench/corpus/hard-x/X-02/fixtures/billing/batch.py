"""Month-end batch: one invoice per customer that ordered something."""

from billing.invoice import build_invoice


def run_batch(customers, orders, month):
    """customers: [{"id", "region", "tier"}]; orders: {customer_id: [(sku, qty)]}.

    Returns invoices in customer order, skipping customers without orders.
    """
    invoices = []
    for customer in customers:
        lines = orders.get(customer["id"])
        if lines:
            invoices.append(build_invoice(customer, lines, month))
    return invoices
