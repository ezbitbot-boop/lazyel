"""Command-line interface."""

import argparse
import datetime
import os
import sys

from tally.model import format_amount, parse_amount, validate_kind
from tally.storage import CsvStore

DATA_FILE = os.path.join("data", "events.dat")


def now_utc():
    fixed = os.environ.get("TALLY_NOW")
    if fixed:
        return fixed
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def build_parser():
    parser = argparse.ArgumentParser(prog="tally")
    sub = parser.add_subparsers(dest="cmd", required=True)
    add = sub.add_parser("add", help="record an event")
    add.add_argument("kind")
    add.add_argument("amount")
    add.add_argument("--note", default="")
    lst = sub.add_parser("list", help="print events")
    lst.add_argument("--since")
    lst.add_argument("--kind")
    sub.add_parser("summary", help="per-kind counts and totals")
    return parser


def cmd_add(store, args):
    kind = validate_kind(args.kind)
    cents = parse_amount(args.amount)
    note = args.note or ""
    if "\n" in note or "\r" in note:
        raise ValueError("note must be a single line")
    events = store.load()
    new_id = max((e["id"] for e in events), default=0) + 1
    store.append({"id": new_id, "ts": now_utc(), "kind": kind, "amount_cents": cents, "note": note})
    print("added #%d" % new_id)


def _parse_day(text):
    try:
        if len(text) != 10:
            raise ValueError
        return datetime.date.fromisoformat(text).isoformat()
    except ValueError:
        raise ValueError("bad date: %r (expected YYYY-MM-DD)" % text) from None


def cmd_list(store, args):
    since = _parse_day(args.since) if args.since is not None else None
    for e in store.load():
        if since is not None and e["ts"][:10] < since:
            continue
        if args.kind is not None and e["kind"] != args.kind:
            continue
        line = "%d\t%s\t%s\t%s" % (e["id"], e["ts"], e["kind"], format_amount(e["amount_cents"]))
        if e["note"]:
            line += "\t" + e["note"]
        print(line)


def cmd_summary(store, args):
    per_kind = {}
    for e in store.load():
        count, total = per_kind.get(e["kind"], (0, 0))
        per_kind[e["kind"]] = (count + 1, total + e["amount_cents"])
    for kind, (count, total) in sorted(per_kind.items(), key=lambda kv: (-kv[1][1], kv[0])):
        print("%s\t%d\t%s" % (kind, count, format_amount(total)))
    count = sum(c for c, _ in per_kind.values())
    total = sum(t for _, t in per_kind.values())
    print("ALL\t%d\t%s" % (count, format_amount(total)))


COMMANDS = {"add": cmd_add, "list": cmd_list, "summary": cmd_summary}


def main(argv=None):
    args = build_parser().parse_args(argv)
    store = CsvStore(DATA_FILE)
    try:
        COMMANDS[args.cmd](store, args)
    except ValueError as e:
        print("error: %s" % e, file=sys.stderr)
        return 1
    return 0
