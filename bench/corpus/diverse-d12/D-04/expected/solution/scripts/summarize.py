"""Summarize a sales CSV by region.

Usage: python3 scripts/summarize.py <in.csv> <out.json>
"""

import csv
import json
import sys


def summarize(path):
    totals = {}
    skipped = 0
    with open(path, newline="", encoding="utf-8") as fh:
        reader = csv.reader(fh)
        header = next(reader, None)
        if header is None:
            return {"regions": [], "skipped": 0}
        idx = {name.strip(): i for i, name in enumerate(header)}
        for row in reader:
            if not row or all(cell.strip() == "" for cell in row):
                skipped += 1
                continue
            try:
                region = row[idx["region"]]
                qty = int(row[idx["qty"]].strip())
                price = float(row[idx["unit_price"]].strip())
            except (ValueError, IndexError):
                skipped += 1
                continue
            entry = totals.setdefault(region, {"revenue": 0.0, "orders": 0})
            entry["revenue"] += qty * price
            entry["orders"] += 1
    regions = [
        {"region": name, "revenue": round(v["revenue"], 2), "orders": v["orders"]}
        for name, v in totals.items()
    ]
    regions.sort(key=lambda r: (-r["revenue"], r["region"]))
    return {"regions": regions, "skipped": skipped}


def main(argv):
    if len(argv) != 3:
        print("usage: summarize.py <in.csv> <out.json>", file=sys.stderr)
        return 2
    result = summarize(argv[1])
    with open(argv[2], "w", encoding="utf-8") as fh:
        json.dump(result, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
