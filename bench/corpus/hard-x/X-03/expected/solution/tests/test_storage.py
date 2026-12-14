import os
import tempfile
import unittest

from tally.storage import CsvStore


class CsvStoreTest(unittest.TestCase):
    def test_round_trip(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "sub", "events.dat")
            store = CsvStore(path)
            self.assertEqual(store.load(), [])
            store.append({"id": 1, "ts": "2026-01-01T00:00:00Z", "kind": "sale", "amount_cents": 100, "note": ""})
            store.append({"id": 2, "ts": "2026-01-01T00:00:01Z", "kind": "fee", "amount_cents": -10, "note": 'a, "b"'})
            self.assertEqual([e["id"] for e in store.load()], [1, 2])
            self.assertEqual(store.load()[1]["note"], 'a, "b"')
            with open(path, encoding="utf-8", newline="") as f:
                self.assertEqual(
                    f.read(),
                    'id,ts,kind,amount_cents,note\n'
                    '1,2026-01-01T00:00:00Z,sale,100,\n'
                    '2,2026-01-01T00:00:01Z,fee,-10,"a, ""b"""\n',
                )


if __name__ == "__main__":
    unittest.main()
