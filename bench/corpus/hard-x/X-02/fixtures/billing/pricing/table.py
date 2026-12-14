"""Stand-in for the remote pricing service.

Every call to load_rate() / load_tier() / load_promos() counts as one (slow) remote lookup.
"""

LOOKUPS = 0


class UnknownRate(KeyError):
    pass


# (sku, region, month) -> unit price in cents. month None = regional default.
_RATES = {
    ("WIDGET", "EU", "2026-01"): 1200,
    ("WIDGET", "EU", None): 1250,
    ("WIDGET", "APAC", None): 1400,
    ("WIDGET", "US", None): 1100,
    ("GADGET", "EU", None): 3000,
    ("GADGET", "APAC", None): 3300,
    ("GADGET", "US", "2026-02"): 2700,
    ("GADGET", "US", None): 2900,
    ("KIT-A", "EU", None): 499,
    ("KIT-A", "APAC", None): 555,
    ("KIT-A", "US", None): 450,
    ("CABLE", "EU", None): 75,
    ("CABLE", "APAC", None): 80,
    ("CABLE", "US", None): 65,
}

# tier -> (percent, skus the tier discount does not apply to)
_TIERS = {
    "standard": (0, ()),
    "silver": (5, ()),
    "gold": (12, ("KIT-A", "CABLE")),
}

# month -> {sku: promo percent}. Months without an entry have no promotions.
_PROMOS = {
    "2026-06": {"GADGET": 10},
    "2026-07": {"CABLE": 20},
    "2026-08": {"WIDGET": 15, "KIT-A": 10},
}


def load_rate(sku, region, month):
    global LOOKUPS
    LOOKUPS += 1
    for key in ((sku, region, month), (sku, region, None)):
        if key in _RATES:
            return _RATES[key]
    raise UnknownRate("no rate for %s in %s" % (sku, region))


def load_tier(tier):
    global LOOKUPS
    LOOKUPS += 1
    if tier not in _TIERS:
        raise KeyError("unknown tier %s" % tier)
    return _TIERS[tier]


def load_promos(month):
    global LOOKUPS
    LOOKUPS += 1
    return dict(_PROMOS.get(month, {}))


def reset_lookups():
    global LOOKUPS
    LOOKUPS = 0
