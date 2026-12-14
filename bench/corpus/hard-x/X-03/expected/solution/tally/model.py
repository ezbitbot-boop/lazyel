"""Event values: kinds and amounts."""

import re

_KIND = re.compile(r"^[a-z][a-z0-9_-]{0,19}$")
_AMOUNT = re.compile(r"^(-?)(\d+)(?:\.(\d{1,2}))?$")


def validate_kind(kind):
    if not _KIND.match(kind):
        raise ValueError("bad kind: %r" % kind)
    return kind


def parse_amount(text):
    """A user-entered amount (D-1) as integer cents."""
    m = _AMOUNT.match(text)
    if not m:
        raise ValueError("bad amount: %r" % text)
    sign, whole, frac = m.group(1), m.group(2), (m.group(3) or "").ljust(2, "0")
    cents = int(whole) * 100 + int(frac)
    return -cents if sign else cents


def format_amount(cents):
    """Integer cents as a two-decimal string (D-1)."""
    sign = "-" if cents < 0 else ""
    cents = abs(cents)
    return "%s%d.%02d" % (sign, cents // 100, cents % 100)
