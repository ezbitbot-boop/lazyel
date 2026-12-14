"""Usage: python3 -m inventory.cli <commands-file>

Commands file, one command per line (blank lines and lines starting with "#"
are ignored):
    add <sku> <qty> <price>
    remove <sku> <qty>
After running all commands, print the report.
"""

import sys

from inventory import report
from inventory.store import Store


def run(path):
    store = Store()
    with open(path, encoding="utf-8") as fh:
        for raw in fh:
            line = raw.strip()
            if not line or line.startswith("#"):
                continue
            parts = line.split()
            if parts[0] == "add":
                store.add_item(parts[1], int(parts[2]), float(parts[3]))
            elif parts[0] == "remove":
                store.remove_item(parts[1], int(parts[2]))
            else:
                raise SystemExit("unknown command: %s" % parts[0])
    print(report.render(store))


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    if len(argv) != 1:
        raise SystemExit("usage: python3 -m inventory.cli <commands-file>")
    run(argv[0])


if __name__ == "__main__":
    main()
