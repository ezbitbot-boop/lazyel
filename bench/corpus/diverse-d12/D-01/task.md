`stats.py` defines `median(values)` and `mode(values)` for a list of numbers, but both are buggy. Fix them in place (stdlib only, keep the names and signatures):
- `median` must work on unsorted input, must not modify the caller's list, and for an even number of values must return the mean of the two middle values (e.g. `median([4, 1, 3, 2]) == 2.5`).
- `mode` returns the most frequent value; when several values tie for most frequent, return the smallest of them (e.g. `mode([3, 1, 3, 1, 2]) == 1`).
- Both functions must raise `ValueError` when given an empty list.
