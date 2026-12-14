"""Integer-cent money helpers."""


def round_half_up(numerator, denominator=1):
    """Round numerator/denominator to the nearest integer, halves away from zero.

    Works on integers only so no float error creeps in.
    """
    if denominator <= 0:
        raise ValueError("denominator must be positive")
    sign = -1 if numerator < 0 else 1
    q, r = divmod(abs(numerator), denominator)
    if 2 * r >= denominator:
        q += 1
    return sign * q


def percent_of(cents, pct):
    """pct percent of cents, rounded half up."""
    return round_half_up(cents * pct, 100)


def fmt(cents):
    sign = "-" if cents < 0 else ""
    cents = abs(cents)
    return "%s%d.%02d" % (sign, cents // 100, cents % 100)
