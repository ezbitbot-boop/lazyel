"""Small statistics helpers."""


def median(values):
    """Return the median of a list of numbers."""
    if len(values) == 0:
        raise ValueError("median() of empty data")
    ordered = sorted(values)
    n = len(ordered)
    mid = n // 2
    if n % 2 == 1:
        return ordered[mid]
    return (ordered[mid - 1] + ordered[mid]) / 2


def mode(values):
    """Return the most frequent value; ties go to the smallest value."""
    if len(values) == 0:
        raise ValueError("mode() of empty data")
    counts = {}
    for v in values:
        counts[v] = counts.get(v, 0) + 1
    top = max(counts.values())
    return min(v for v, c in counts.items() if c == top)
