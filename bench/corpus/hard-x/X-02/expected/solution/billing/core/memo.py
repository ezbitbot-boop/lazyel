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

import copy
import functools
import inspect
from collections import OrderedDict


class _Unhashable(Exception):
    pass


def _freeze(value):
    """A hashable stand-in for value that is equal exactly when values are equal."""
    if isinstance(value, dict):
        return ("dict", frozenset((_freeze(k), _freeze(v)) for k, v in value.items()))
    if isinstance(value, list):
        return ("list", tuple(_freeze(v) for v in value))
    if isinstance(value, tuple):
        return ("tuple", tuple(_freeze(v) for v in value))
    if isinstance(value, (set, frozenset)):
        return ("set", frozenset(_freeze(v) for v in value))
    try:
        hash(value)
    except TypeError:
        raise _Unhashable()
    return ("value", value)


def make_key(signature, args, kwargs):
    bound = signature.bind(*args, **kwargs)
    bound.apply_defaults()
    return tuple((name, _freeze(value)) for name, value in bound.arguments.items())


def memoize(maxsize=128):
    def decorate(fn):
        cache = OrderedDict()
        stats = {"hits": 0, "misses": 0}
        signature = inspect.signature(fn)

        @functools.wraps(fn)
        def wrapper(*args, **kwargs):
            try:
                key = make_key(signature, args, kwargs)
            except _Unhashable:
                stats["misses"] += 1
                return fn(*args, **kwargs)
            if key in cache:
                stats["hits"] += 1
                cache.move_to_end(key)
                return copy.deepcopy(cache[key])
            stats["misses"] += 1
            value = fn(*args, **kwargs)
            cache[key] = copy.deepcopy(value)
            if maxsize is not None and len(cache) > maxsize:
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
