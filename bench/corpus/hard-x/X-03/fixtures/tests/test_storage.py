import os
import tempfile
import unittest

from tally.storage import JsonlStore, make_store


class JsonlStoreTest(unittest.TestCase):
    def test_round_trip(self):
        with tempfile.TemporaryDirectory() as tmp:
            store = JsonlStore(os.path.join(tmp, "sub", "events.dat"))
            self.assertEqual(store.load(), [])
            store.append({"id": 1, "ts": "2026-01-01T00:00:00Z", "kind": "sale", "amount": "1.00"})
            store.append({"id": 2, "ts": "2026-01-01T00:00:01Z", "kind": "fee", "amount": "0.10", "note": "a, b"})
            self.assertEqual([e["id"] for e in store.load()], [1, 2])
            self.assertEqual(store.load()[1]["note"], "a, b")

    def test_make_store(self):
        self.assertIsInstance(make_store("jsonl", "x.dat"), JsonlStore)


if __name__ == "__main__":
    unittest.main()
