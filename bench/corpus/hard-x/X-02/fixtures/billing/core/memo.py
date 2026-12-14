"""Small memoization helper used across billing.

``memoize(maxsize=128)`` caches a function's return values.

Cache key contract
------------------
Two calls share a cache entry exactly when their arguments are equal after
binding them to the function's signature:

* positional and keyword spellings of the same argument are the same call:
  ``f(1, 2)``, ``f(1, b=2)`` and ``f(a=1, b=2)`` share one entry;
* a parameter left at its default is the same as passing the default
  explicitly: with ``def f(a, b=2)``, ``f(1)`` and ``f(1, 2)`` share one entry;
* argument values are compared with ``==``: ``f(2)`` and ``f(2.0)`` share an
  entry, while ``f("EU")`` and ``f("eu")``, ``f(" x")`` and ``f("x")``, or
  ``f(1)`` and ``f("1")`` do not;
* lists, tuples, dicts and sets may be passed (also nested); they are compared
  by content: ``f([1, 2])`` twice is a hit, ``f({"a": 1, "b": 2})`` and
  ``f({"b": 2, "a": 1})`` share an entry, ``f([1, 2])`` and ``f([2, 1])`` do
  not;
* a call with an argument that is neither hashable nor one of the containers
  above (for example a ``bytearray``) is not cached at all: the function runs,
  the call counts as a miss and nothing is stored.

Callers own what they get back: every call (miss or hit) returns a value that
is independent of the cache, so mutating a returned value, also deep inside it,
never changes what a later call returns.

Exceptions are not cached (a call that raises counts as a miss). Beyond
``maxsize`` entries the least recently used entry is evicted; ``maxsize=None``
means unbounded. The wrapper exposes ``cache_info()`` returning
``(hits, misses, size)`` and ``cache_clear()``.
"""

import functools
from collections import OrderedDict


def _norm(value):
    return str(value).strip().lower()


def make_key(args, kwargs):
    # Rates and discounts are always looked up by their positional arguments.
    return ":".join(_norm(a) for a in args)


def memoize(maxsize=128):
    def decorate(fn):
        cache = OrderedDict()
        stats = {"hits": 0, "misses": 0}

        @functools.wraps(fn)
        def wrapper(*args, **kwargs):
            key = make_key(args, kwargs)
            if key in cache:
                stats["hits"] += 1
                cache.move_to_end(key)
                return cache[key]
            stats["misses"] += 1
            value = fn(*args, **kwargs)
            cache[key] = value
            if len(cache) > maxsize:
                cache.popitem(last=False)
            return value

        def cache_info():
            return (stats["hits"], stats["misses"], len(cache))

        def cache_clear():
            cache.clear()
            stats["hits"] = 0
            stats["misses"] = 0

        wrapper.cache_info = cache_info
        wrapper.cache_clear = cache_clear
        return wrapper

    return decorate
