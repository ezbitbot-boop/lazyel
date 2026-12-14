import unittest

from billing.batch import run_batch
from billing.invoice import build_invoice

ACME = {"id": "acme", "region": "EU", "tier": "silver"}
KIWI = {"id": "kiwi", "region": "APAC", "tier": "standard"}


class InvoiceTest(unittest.TestCase):
    def test_single_invoice(self):
        inv = build_invoice(ACME, [("WIDGET", 4), ("GADGET", 1)], "2026-02")
        # WIDGET 4 x 12.50 = 50.00 - 5% = 47.50; GADGET 30.00 - 5% = 28.50
        # subtotal 76.00, bundle 5% = 3.80
        self.assertEqual(inv["subtotal_cents"], 7600)
        self.assertEqual(inv["bundle_cents"], 380)
        self.assertEqual(inv["total"], "72.20")

    def test_january_widget_rate(self):
        inv = build_invoice(ACME, [("WIDGET", 2)], "2026-01")
        self.assertEqual(inv["lines"][0]["unit_cents"], 1200)
        self.assertEqual(inv["total"], "22.80")

    def test_batch_invoices_are_independent(self):
        orders = {"acme": [("WIDGET", 1), ("CABLE", 10)], "kiwi": [("WIDGET", 1), ("CABLE", 10)]}
        invoices = run_batch([ACME, KIWI], orders, "2026-03")
        totals = {inv["customer"]: inv["total"] for inv in invoices}
        # acme: 12.50 - 0.63 + 7.50 - 0.38 = 18.99 (5% per line); kiwi: 14.00 + 8.00 = 22.00
        self.assertEqual(totals, {"acme": "18.99", "kiwi": "22.00"})


if __name__ == "__main__":
    unittest.main()
