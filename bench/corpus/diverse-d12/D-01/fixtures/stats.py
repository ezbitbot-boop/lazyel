"""Small statistics helpers."""


def median(values):
    """Return the median of a list of numbers."""
    n = len(values)
    return values[n // 2]


def mode(values):
    """Return the most frequent value; ties go to the smallest value."""
    counts = {}
    for v in values:
        counts[v] = counts.get(v, 0) + 1
    best = None
    for v, c in counts.items():
        if best is None or c > counts[best]:
            best = v
    return best
