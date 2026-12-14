import unittest

from billing.pricing.table import UnknownRate
from billing.quotes import quote


class QuoteTest(unittest.TestCase):
    def test_quote_default_region(self):
        self.assertEqual(quote("GADGET", 2), "60.00")

    def test_quote_june_promo(self):
        # GADGET 30.00 with the June 10% promotion
        self.assertEqual(quote("GADGET", 1, month="2026-06"), "27.00")

    def test_unknown_sku(self):
        with self.assertRaises(UnknownRate):
            quote("NOPE", 1)


if __name__ == "__main__":
    unittest.main()
