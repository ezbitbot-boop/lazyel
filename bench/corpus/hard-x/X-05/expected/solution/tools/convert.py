#!/usr/bin/env python3
"""Order export converter. Usage: python3 tools/convert.py <input.csv> <outdir>. See SPEC.md."""
import calendar
import json
import os
import re
import sys
from datetime import datetime, timedelta
from decimal import ROUND_HALF_EVEN, ROUND_HALF_UP, Decimal

REQUIRED = ['order_id', 'customer', 'order_ts', 'tz', 'amount', 'currency', 'weight', 'weight_unit',
            'qty', 'sku', 'status', 'channel']
MUST_HAVE = ['order_id', 'customer', 'order_ts', 'amount', 'qty', 'sku']
TZ_NAMES = {'UTC': 0, 'KST': 540, 'JST': 540, 'CET': 60, 'CEST': 120, 'EST': -300, 'EDT': -240,
            'PST': -480, 'PDT': -420}
SYMBOLS = {'$': 'USD', '€': 'EUR', '£': 'GBP', '₩': 'KRW', '¥': 'JPY'}
RATES = {'EUR': Decimal('1'), 'USD': Decimal('0.92'), 'GBP': Decimal('1.17'), 'KRW': Decimal('0.00068'),
         'JPY': Decimal('0.0061')}
GRAMS = {'kg': Decimal('1000'), 'g': Decimal('1'), 'lb': Decimal('453.59237'), 'oz': Decimal('28.349523125')}
STATUS = {'paid': 'PAID', 'settled': 'PAID', 'refunded': 'REFUNDED', 'refund': 'REFUNDED',
          'pending': 'PENDING', '': 'PENDING', 'cancelled': 'CANCELLED', 'canceled': 'CANCELLED'}
WS = ' \t\r\n'


def parse_csv(text):
    """Yield (start_line, fields) for every record; empty physical lines yield ['']."""
    i, n, line = 0, len(text), 1
    while i < n:
        start = line
        fields, cur, quoted = [], [], False
        while True:
            if i >= n:
                fields.append(''.join(cur))
                yield start, fields
                return
            c = text[i]
            if quoted:
                if c == '"':
                    if i + 1 < n and text[i + 1] == '"':
                        cur.append('"')
                        i += 2
                        continue
                    quoted = False
                    i += 1
                    continue
                if c == '\n':
                    line += 1
                cur.append(c)
                i += 1
                continue
            if c == '"':
                quoted = True
                i += 1
            elif c == ',':
                fields.append(''.join(cur))
                cur = []
                i += 1
            elif c == '\r' and i + 1 < n and text[i + 1] == '\n':
                i += 2
                line += 1
                break
            elif c == '\n':
                i += 1
                line += 1
                break
            else:
                cur.append(c)
                i += 1
        fields.append(''.join(cur))
        yield start, fields


TS_FORMS = [
    re.compile(r'^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})(?::(\d{2}))?$'),
    re.compile(r'^(\d{4})/(\d{2})/(\d{2}) (\d{2}):(\d{2})(?::(\d{2}))?$'),
]
TS_DOT = re.compile(r'^(\d{2})\.(\d{2})\.(\d{4}) (\d{2}):(\d{2})$')
TS_ISO = re.compile(r'^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(Z|[+-]\d{2}:?\d{2})?$')
TZ_UTC = re.compile(r'^UTC(?:([+-])(?:(\d{2}):(\d{2})|(\d{1,2})))?$')


def make_dt(y, mo, d, h, mi, s):
    y, mo, d, h, mi, s = int(y), int(mo), int(d), int(h), int(mi), int(s or 0)
    if not (1 <= mo <= 12) or not (1 <= d <= calendar.monthrange(y, mo)[1]):
        return None
    if h > 23 or mi > 59 or s > 59:
        return None
    return datetime(y, mo, d, h, mi, s)


def parse_ts(v):
    """Return (naive datetime, offset_minutes or None) or None."""
    for rx in TS_FORMS:
        m = rx.match(v)
        if m:
            return make_dt(*m.groups()), None
    m = TS_DOT.match(v)
    if m:
        d, mo, y, h, mi = m.groups()
        return make_dt(y, mo, d, h, mi, 0), None
    m = TS_ISO.match(v)
    if m:
        dt = make_dt(*m.groups()[:6])
        off = m.group(7)
        if off is None:
            return dt, None
        if off == 'Z':
            return dt, 0
        sign = -1 if off[0] == '-' else 1
        digits = off[1:].replace(':', '')
        return dt, sign * (int(digits[:2]) * 60 + int(digits[2:]))
    return None


def parse_tz(v):
    if v == '':
        return 0
    u = v.upper()
    if u in TZ_NAMES:
        return TZ_NAMES[u]
    m = TZ_UTC.match(u)
    if not m:
        return None
    if m.group(1) is None:
        return 0
    h = int(m.group(2) or m.group(4))
    mi = int(m.group(3) or 0)
    if h > 14 or mi > 59:
        return None
    return (-1 if m.group(1) == '-' else 1) * (h * 60 + mi)


AMOUNT = re.compile(r'^(-)?([$€£₩¥])?(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?$')
WEIGHT = re.compile(r'^(\d+)(?:[.,](\d+))?$')


class Reject(Exception):
    pass


def validate(rec):
    g = rec.get
    if any(g(k) == '' for k in MUST_HAVE):
        raise Reject('MISSING_FIELD')
    oid = g('order_id').upper()
    if not re.match(r'^[A-Z]{2}-\d{6}$', oid):
        raise Reject('BAD_ID')
    p = parse_ts(g('order_ts'))
    if p is None or p[0] is None:
        raise Reject('BAD_DATE')
    dt, off = p
    if off is None:
        off = parse_tz(g('tz'))
        if off is None:
            raise Reject('BAD_TZ')
    utc = dt - timedelta(minutes=off)
    m = AMOUNT.match(g('amount'))
    if not m:
        raise Reject('BAD_AMOUNT')
    if m.group(1):
        raise Reject('NEGATIVE_AMOUNT')
    sym_cur = SYMBOLS.get(m.group(2)) if m.group(2) else None
    col_cur = g('currency').upper() or None
    cur = col_cur or sym_cur
    if cur is None or cur not in RATES:
        raise Reject('BAD_CURRENCY')
    if col_cur and sym_cur and col_cur != sym_cur:
        raise Reject('CURRENCY_MISMATCH')
    amount = Decimal(m.group(3).replace(',', '') + (m.group(4) or ''))
    eur = (amount * RATES[cur]).quantize(Decimal('0.01'), rounding=ROUND_HALF_EVEN)
    q = g('qty')
    if not re.match(r'^\d+$', q) or int(q) < 1:
        raise Reject('BAD_QTY')
    sku = re.sub(r'[ -]', '', g('sku').upper())
    if not re.match(r'^[A-Z]{3}\d{4}$', sku):
        raise Reject('BAD_SKU')
    sku = sku[:3] + '-' + sku[3:]
    weight_g = ''
    if g('weight') != '':
        wm = WEIGHT.match(g('weight'))
        if not wm:
            raise Reject('BAD_WEIGHT')
        w = Decimal(wm.group(1) + ('.' + wm.group(2) if wm.group(2) else ''))
        if w <= 0:
            raise Reject('BAD_WEIGHT')
        unit = g('weight_unit').lower()
        if unit not in GRAMS:
            raise Reject('BAD_UNIT')
        weight_g = int((w * GRAMS[unit]).quantize(Decimal('1'), rounding=ROUND_HALF_UP))
    st = g('status').lower()
    if st not in STATUS:
        raise Reject('BAD_STATUS')
    ch = g('channel').lower()
    if ch == '':
        ch = 'web'
    elif ch not in ('web', 'app', 'store'):
        ch = 'other'
    return {
        'order_id': oid,
        'sku': sku,
        'utc': utc,
        'ordered_at_utc': utc.strftime('%Y-%m-%dT%H:%M:%SZ'),
        'customer': re.sub(r'\s+', ' ', g('customer')),
        'qty': str(int(q)),
        'amount_eur': eur,
        'currency': cur,
        'weight_g': weight_g,
        'status': STATUS[st],
        'channel': ch,
    }


def csv_field(v):
    v = str(v)
    if any(c in v for c in ',"\r\n'):
        return '"' + v.replace('"', '""') + '"'
    return v


def write_csv(path, header, rows):
    with open(path, 'w', encoding='utf-8', newline='') as f:
        f.write(','.join(header) + '\n')
        for r in rows:
            f.write(','.join(csv_field(x) for x in r) + '\n')


def main():
    src, outdir = sys.argv[1], sys.argv[2]
    with open(src, encoding='utf-8', newline='') as f:
        text = f.read()
    if text.startswith('\ufeff'):
        text = text[1:]
    records = list(parse_csv(text))
    if not records:
        header, body = [], []
    else:
        header = [h.strip(WS).lower() for h in records[0][1]]
        body = records[1:]
    idx = {}
    for i, h in enumerate(header):
        if h in REQUIRED and h not in idx:
            idx[h] = i
    missing = [c for c in REQUIRED if c not in idx]
    if missing:
        sys.exit('missing columns: ' + ', '.join(missing))

    rejects, valid, blank = [], [], 0
    for line, fields in body:
        vals = [x.strip(WS) for x in fields]
        if all(v == '' for v in vals):
            blank += 1
            continue
        raw_id = vals[idx['order_id']] if idx['order_id'] < len(vals) else ''
        if len(fields) != len(header):
            rejects.append((line, 'BAD_SHAPE', raw_id))
            continue
        rec = {k: vals[i] for k, i in idx.items()}
        try:
            row = validate(rec)
        except Reject as e:
            rejects.append((line, str(e), raw_id))
            continue
        row['line'] = line
        row['raw_id'] = raw_id
        valid.append(row)

    best = {}
    for row in valid:
        key = (row['order_id'], row['sku'])
        cur = best.get(key)
        if cur is None or (row['utc'], row['line']) > (cur['utc'], cur['line']):
            best[key] = row
    clean = []
    for row in valid:
        if best[(row['order_id'], row['sku'])] is row:
            clean.append(row)
        else:
            rejects.append((row['line'], 'DUPLICATE', row['raw_id']))
    clean.sort(key=lambda r: (r['ordered_at_utc'], r['order_id'], r['sku']))
    rejects.sort(key=lambda r: r[0])

    os.makedirs(outdir, exist_ok=True)
    cols = ['order_id', 'sku', 'ordered_at_utc', 'customer', 'qty', 'amount_eur', 'currency', 'weight_g',
            'status', 'channel']
    write_csv(os.path.join(outdir, 'clean.csv'), cols, [[r[c] for c in cols] for r in clean])
    write_csv(os.path.join(outdir, 'rejects.csv'), ['line', 'reason', 'order_id_raw'], rejects)
    by_reason = {}
    for _, reason, _ in rejects:
        by_reason[reason] = by_reason.get(reason, 0) + 1
    summary = {
        'rows_read': len(clean) + len(rejects),
        'clean': len(clean),
        'rejected': len(rejects),
        'skipped_blank': blank,
        'by_reason': dict(sorted(by_reason.items())),
        'total_eur_paid': str(sum((r['amount_eur'] for r in clean if r['status'] == 'PAID'), Decimal('0.00'))),
        'total_weight_g': sum(r['weight_g'] or 0 for r in clean),
    }
    with open(os.path.join(outdir, 'summary.json'), 'w', encoding='utf-8', newline='') as f:
        f.write(json.dumps(summary, indent=2, ensure_ascii=False) + '\n')


if __name__ == '__main__':
    main()
