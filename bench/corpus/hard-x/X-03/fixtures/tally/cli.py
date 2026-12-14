"""Command-line interface."""

import argparse
import datetime
import os
import sys

from tally import storage
from tally.model import parse_amount, validate_kind

DATA_FILE = os.path.join("data", "events.dat")


def now_utc():
    fixed = os.environ.get("TALLY_NOW")
    if fixed:
        return fixed
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def build_parser():
    parser = argparse.ArgumentParser(prog="tally")
    parser.add_argument("--store-format", choices=sorted(storage.STORES), default="jsonl", help="storage backend (D-2)")
    sub = parser.add_subparsers(dest="cmd", required=True)
    add = sub.add_parser("add", help="record an event")
    add.add_argument("kind")
    add.add_argument("amount")
    sub.add_parser("list", help="print all events")
    return parser


def cmd_add(store, args):
    kind = validate_kind(args.kind)
    amount = parse_amount(args.amount)
    events = store.load()
    new_id = max((e["id"] for e in events), default=0) + 1
    store.append({"id": new_id, "ts": now_utc(), "kind": kind, "amount": amount})
    print("added #%d" % new_id)


def cmd_list(store, args):
    for e in store.load():
        line = "%d\t%s\t%s\t%s" % (e["id"], e["ts"], e["kind"], e["amount"])
        if e.get("note"):
            line += "\t" + e["note"]
        print(line)


COMMANDS = {"add": cmd_add, "list": cmd_list}


def main(argv=None):
    args = build_parser().parse_args(argv)
    store = storage.make_store(args.store_format, DATA_FILE)
    try:
        COMMANDS[args.cmd](store, args)
    except ValueError as e:
        print("error: %s" % e, file=sys.stderr)
        return 1
    return 0
