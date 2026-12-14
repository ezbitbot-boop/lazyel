# Order export converter: specification

The converter reads one raw order export (CSV) and writes three files into an output directory:
`clean.csv`, `rejects.csv` and `summary.json`. Every rule below is mandatory. Rule numbers are referenced
by the reason codes.

## A. Reading the input

1. The input is UTF-8. It may start with a byte order mark (U+FEFF); ignore it. Line endings may be
   `\n` or `\r\n`, possibly mixed within one file.
2. Fields are separated by commas and follow RFC 4180 quoting: a field may be wrapped in double quotes,
   a quoted field may contain commas, line breaks and doubled double quotes (`""` stands for one `"`).
3. The first record is the header. Header names are matched case-insensitively after trimming
   surrounding whitespace. The columns may appear in any order. The required columns are:
   `order_id, customer, order_ts, tz, amount, currency, weight, weight_unit, qty, sku, status, channel`.
   Any other column is ignored.
4. Every field value is trimmed of surrounding whitespace (spaces, tabs, `\r`, `\n`) before any other
   processing. A field that is empty after trimming is *missing*.
5. A record whose fields are all missing (this includes a completely empty line) is a *blank record*. Blank
   records are skipped: they are neither clean nor rejected, they are only counted (rule 26).
6. Line numbers are physical line numbers of the input file, starting at 1 for the first line (the header).
   The line number of a record is the line on which the record **starts**. A quoted field containing line
   breaks makes the record span several physical lines; blank lines also count as lines.

## B. Validation and normalisation (in check order)

Each non-blank record is checked against rules 7 to 19 in this order. The **first** failing check decides
the reason code; the record then goes to `rejects.csv` and is not checked further.

7. `BAD_SHAPE`: the record does not have exactly as many fields as the header.
8. `MISSING_FIELD`: any of `order_id`, `customer`, `order_ts`, `amount`, `qty`, `sku` is missing.
9. `BAD_ID`: `order_id`, uppercased, does not match two letters A-Z, a hyphen, six digits (`AB-123456`).
   The output value is the uppercased form.
10. `BAD_DATE`: `order_ts` is not in one of these forms (digits exactly as shown, `T` literal):
    - `YYYY-MM-DD HH:MM` and `YYYY-MM-DD HH:MM:SS`
    - `YYYY/MM/DD HH:MM` and `YYYY/MM/DD HH:MM:SS`
    - `DD.MM.YYYY HH:MM`
    - `YYYY-MM-DDTHH:MM:SS`, optionally followed by an offset: `Z`, `+HH:MM`, `-HH:MM`, `+HHMM` or `-HHMM`

    or it names a date/time that does not exist (for example 31 April, 29 February in a non-leap year,
    hour 24, minute 60, second 60).
11. `BAD_TZ`: applies only when `order_ts` carries no offset. Then the `tz` column gives the offset:
    - missing: UTC;
    - `UTC`, or `UTC` directly followed by a sign and `H`, `HH` or `HH:MM` (e.g. `UTC+9`, `UTC-05:30`,
      `UTC+10`); hours 0-14, minutes 0-59;
    - one of these names: `UTC` +00:00, `KST` +09:00, `JST` +09:00, `CET` +01:00, `CEST` +02:00,
      `EST` -05:00, `EDT` -04:00, `PST` -08:00, `PDT` -07:00.

    Matching is case-insensitive. Anything else is `BAD_TZ`. When `order_ts` carries an offset, `tz` is
    ignored entirely, even if it is invalid.
12. `BAD_AMOUNT`: `amount` must be: an optional `-`, then an optional currency symbol (`$` USD, `€` EUR,
    `£` GBP, `₩` KRW, `¥` JPY), then a non-negative number. The number is either plain digits or digits
    grouped by commas in groups of exactly three after the first group of 1-3 digits (`1,234,567`),
    optionally followed by `.` and one or more digits. Anything else is `BAD_AMOUNT`.
13. `NEGATIVE_AMOUNT`: the amount had a leading `-` (even `-0`).
14. `BAD_CURRENCY`: the currency is the `currency` column uppercased, or, if that column is missing, the
    currency of the amount's symbol. If both are missing, or the code is not one of `EUR USD GBP KRW JPY`,
    it is `BAD_CURRENCY`.
15. `CURRENCY_MISMATCH`: the `currency` column and the amount's symbol are both present and name
    different currencies.
16. `BAD_QTY`: `qty` must be one or more digits only (leading zeros allowed) with a value of at least 1.
    The output value has no leading zeros.
17. `BAD_SKU`: uppercase `sku` and delete every space and hyphen; the result must be three letters A-Z
    followed by four digits. The output form is `AAA-9999` (hyphen after the letters).
18. `BAD_WEIGHT` / `BAD_UNIT`: if `weight` is missing, the weight is empty and `weight_unit` is ignored.
    Otherwise `weight` must be digits optionally followed by one decimal separator (`.` or `,`) and one or
    more digits, with a value greater than 0, else `BAD_WEIGHT`. Then `weight_unit`, lowercased, must be one
    of `kg`, `g`, `lb`, `oz`, else `BAD_UNIT` (a missing unit is `BAD_UNIT`).
19. `BAD_STATUS`: `status` is lowercased and mapped: `paid`, `settled` → `PAID`; `refunded`, `refund` →
    `REFUNDED`; `pending` or missing → `PENDING`; `cancelled`, `canceled` → `CANCELLED`. Anything else is
    `BAD_STATUS`.

Normalisation of the remaining fields (never a reject):

20. `customer`: every run of whitespace characters inside the value (spaces, tabs, line breaks) becomes a
    single space. Letter case is kept.
21. `channel`: lowercased; missing → `web`; `web`, `app`, `store` stay; anything else → `other`.

## C. Computed values

22. `ordered_at_utc`: the timestamp converted to UTC, written `YYYY-MM-DDTHH:MM:SSZ` (seconds `00` when the
    input had none). The conversion may cross a day, month or year boundary.
23. `amount_eur`: the amount (number without symbol and grouping commas) multiplied by the rate of its
    currency: `EUR 1`, `USD 0.92`, `GBP 1.17`, `KRW 0.00068`, `JPY 0.0061`. The product is computed in
    exact decimal arithmetic (no binary floating point) and rounded to 2 decimal places with
    **round-half-to-even**. Always written with exactly two decimals (`12.00`).
24. `weight_g`: the weight converted to grams with `kg` 1000, `g` 1, `lb` 453.59237, `oz` 28.349523125
    (a `,` decimal separator means `.`), computed exactly and rounded to a whole number with
    **round-half-up** (0.5 goes away from zero). Written as an integer, or empty when the weight is missing.

## D. Duplicates

25. After validation, valid records with the same (`order_id`, `sku`) pair (normalised values) are
    duplicates. Keep only the one with the latest `ordered_at_utc`; if several share that latest instant,
    keep the one that appears latest in the input. Every other one goes to `rejects.csv` with reason
    `DUPLICATE`. Rejected records never take part in duplicate detection.

## E. Output

26. `summary.json` is an object with exactly these keys in this order:
    - `rows_read`: number of non-blank data records (clean + rejected);
    - `clean`: number of records in `clean.csv`;
    - `rejected`: number of records in `rejects.csv`;
    - `skipped_blank`: number of blank records;
    - `by_reason`: object mapping each reason code that occurred to its count, keys in ascending
      alphabetical order, codes with count 0 left out (an empty object when nothing was rejected);
    - `total_eur_paid`: sum of `amount_eur` over clean records with status `PAID`, as a string with
      exactly two decimals;
    - `total_weight_g`: sum of `weight_g` over clean records (empty counts as 0), as an integer.

    Written as JSON indented with 2 spaces, non-ASCII characters written as-is, followed by one `\n`.
27. `clean.csv` has the header
    `order_id,sku,ordered_at_utc,customer,qty,amount_eur,currency,weight_g,status,channel`
    and one row per clean record, sorted by `ordered_at_utc`, then `order_id`, then `sku` (ascending,
    plain character order). `currency` is the resolved three-letter code.
28. `rejects.csv` has the header `line,reason,order_id_raw` and one row per rejected record sorted by
    `line` ascending. `order_id_raw` is the record's `order_id` value after trimming only (no case change);
    empty if the record has no such field.
29. Both CSV files: UTF-8 without byte order mark, fields separated by `,`, a field is wrapped in double
    quotes only if it contains a comma, a double quote, `\r` or `\n` (inner `"` doubled), every line ends
    with `\n` (never `\r\n`), including the last one. The header line is always written, even when there
    are no rows.
30. The output directory is created if it does not exist; existing files in it are overwritten. The
    converter exits with status 0 whenever it could read the input, however many records were rejected.
