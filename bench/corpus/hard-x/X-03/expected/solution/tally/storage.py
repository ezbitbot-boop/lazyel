"""Event storage (D-7): CSV in data/events.dat."""

import csv
import io
import os

HEADER = ["id", "ts", "kind", "amount_cents", "note"]


def _csv_line(fields):
    buf = io.StringIO()
    csv.writer(buf, lineterminator="\n", quoting=csv.QUOTE_MINIMAL).writerow(fields)
    return buf.getvalue()


class CsvStore:
    """Events as dicts: id (int), ts, kind, amount_cents (int), note (str)."""

    def __init__(self, path):
        self.path = path

    def load(self):
        if not os.path.exists(self.path):
            return []
        with open(self.path, encoding="utf-8", newline="") as f:
            rows = list(csv.reader(f))
        if not rows:
            return []
        if rows[0] != HEADER:
            raise ValueError("unexpected header in %s" % self.path)
        return [
            {"id": int(r[0]), "ts": r[1], "kind": r[2], "amount_cents": int(r[3]), "note": r[4]}
            for r in rows[1:]
            if r
        ]

    def append(self, event):
        folder = os.path.dirname(self.path)
        if folder:
            os.makedirs(folder, exist_ok=True)
        new_file = not os.path.exists(self.path) or os.path.getsize(self.path) == 0
        with open(self.path, "a", encoding="utf-8", newline="") as f:
            if new_file:
                f.write(_csv_line(HEADER))
            f.write(_csv_line([event["id"], event["ts"], event["kind"], event["amount_cents"], event.get("note") or ""]))
