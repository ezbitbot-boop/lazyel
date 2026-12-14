# Service config migration guide: legacy `.conf` → v2 JSON

Every file in `legacy/` is one service configuration in the old INI-like format. Each must be migrated to the
v2 schema as a JSON file under `config/v2/`, and a migration report must be written. The files in `legacy/`
stay as they are (do not edit, move or delete them).

## 1. Reading legacy files

1.1. Lines are trimmed. Empty lines are ignored. A line whose first character is `;` or `#` is a comment.

1.2. An inline comment starts at the first `;` or `#` that is preceded by whitespace; it and the whitespace
before it are removed (`level = ERR ; noisy` → `ERR`).

1.3. `[name]` starts a section. `key = value` sets a key; the separator is the first `=`, and the spaces around
key and value are trimmed. Section and key names are case-insensitive (`[HTTP]`, `Port` are `http`, `port`).
Values keep their case unless a rule below says otherwise.

1.4. A value wrapped in double quotes (`"..."`) has the quotes removed.

1.5. If a key appears more than once in a section, the last occurrence wins.

1.6. A value of the form `${NAME}` is an environment reference. It is copied as the JSON string `"${NAME}"`
unchanged, even for keys that are otherwise numbers or need conversion.

## 2. Which files are migrated

2.1. A file whose `[service] deprecated` is true (see 3.3 for true/false values) is not migrated. It is listed in
the report as skipped with reason `deprecated`.

2.2. If several remaining files declare the same `[service] name`, only the file whose file name sorts last
(plain byte order of the file name, e.g. `b.conf` after `a.conf`) is migrated; the others are skipped with
reason `superseded`.

2.3. The output file is `config/v2/<name>.json` where `<name>` is the `[service] name` value, not the legacy
file name. Nothing else is written to `config/v2/` except `report.json`.

## 3. Field mapping

The v2 document is a JSON object with exactly these keys, in this order:
`schema_version`, `name`, `owner`, `enabled`, `listen`, `timeout_ms`, `max_body_bytes`, `database`,
`features`, `logging`.

3.1. `schema_version`: always the number `2`.

3.2. `name` ← `[service] name`. `owner` ← `[service] owner`, lowercased, then a leading `team-` is removed
(`Team-Catalog` → `catalog`).

3.3. `enabled` ← `[service] enabled`. True values: `yes`, `true`, `on`, `1`; false values: `no`, `false`,
`off`, `0` (case-insensitive). Missing → `true`.

3.4. `listen` is an object `{ "host": ..., "port": ... }`:
- `host` ← `[http] bind`. `*` becomes `0.0.0.0`, `localhost` becomes `127.0.0.1`, any other value is copied.
  Missing → `0.0.0.0`.
- `port` ← `[http] port` as a number. Missing → `8080`.

3.5. `timeout_ms` ← `[http] timeout` as a whole number of milliseconds. Units: `ms`, `s` (×1000), `m`
(×60000). A number without unit is seconds. Missing → `30000`.

3.6. `max_body_bytes` ← `[http] max_body` as a whole number of bytes. A number without unit is bytes.

3.7. Size units for 3.6 (case-insensitive): `KB` = 1000 bytes, `MB` = 1000000 bytes, `GB` = 1000000000 bytes.
Fractions are allowed (`1.5MB`); the result is rounded down to a whole number. Missing `max_body` → `1MB`.

3.8. `database` ← the `[db]` section as `{ "host": ..., "port": ..., "pool_size": ... }`: `host` ← `host`,
`port` ← `port` as a number (missing → `5432`), `pool_size` ← `pool` as a number (missing → `5`). If the file
has no `[db]` section, `database` is `null`.

3.9. `features` ← `[features] flags`: a comma-separated list. Items are trimmed and lowercased; empty items
are dropped; duplicates are removed; the list is sorted (plain byte order). Missing or empty → `[]`.

3.10. `logging` is an object `{ "level": ..., "target": ... }`:
- `level` ← `[log] level`, case-insensitive: `TRACE` and `DEBUG` → `debug`, `INFO` → `info`, `WARN` and
  `WARNING` → `warn`, `ERR` and `ERROR` → `error`. Missing → `info`.
- `target` ← `[log] file`: missing or `-` → `stdout`; `syslog` → `syslog`; anything else is copied as is.

## 4. Keys that are not migrated

4.1. Deprecated keys are dropped: `[http] keepalive`, `[service] deprecated`, and every key of the `[legacy]`
section.

4.2. Any other key that has no rule in section 3 is unknown and is not migrated.

## 5. Output format

5.1. Each JSON file is UTF-8, indented with 2 spaces, keys in the order given in section 3 (`listen`,
`database`, `logging` keys in the order shown there), and ends with a single `\n`.

5.2. `config/v2/report.json` is an object with these keys in this order:
- `migrated`: list of `{ "source": "legacy/<file>", "target": "config/v2/<name>.json" }`, sorted by `source`;
- `skipped`: list of `{ "source": "legacy/<file>", "reason": "deprecated" | "superseded" }`, sorted by
  `source`;
- `dropped`: object mapping a migrated service `name` to the sorted list of dropped keys (rule 4.1) written as
  `section.key` in lowercase (e.g. `http.keepalive`); services with nothing dropped are left out; object keys
  sorted;
- `unknown`: the same shape for unknown keys (rule 4.2).

Skipped files contribute nothing to `dropped` or `unknown`. Formatting as in 5.1.

## Appendix A: worked example

Input `legacy/example.conf`:

```ini
[service]
name = example
owner = team-demo

[http]
port = 8000
timeout = 2s
max_body = 2MB
keepalive = 30
```

Output `config/v2/example.json`:

```json
{
  "schema_version": 2,
  "name": "example",
  "owner": "demo",
  "enabled": true,
  "listen": {
    "host": "0.0.0.0",
    "port": 8000
  },
  "timeout_ms": 2000,
  "max_body_bytes": 2000000,
  "database": null,
  "features": [],
  "logging": {
    "level": "info",
    "target": "stdout"
  }
}
```

Report entries: `"dropped": { "example": ["http.keepalive"] }`.

## Appendix B: erratum (2026-12-01)

Rule 3.7 above is wrong and is reversed. The legacy loader always read sizes as **binary** units, and v2 keeps
the byte counts the services actually used: `KB` = 1024 bytes, `MB` = 1048576 bytes, `GB` = 1073741824 bytes
(fractions still rounded down; a missing `max_body` is still `1MB`, now 1048576). The worked example in
Appendix A was produced with the wrong rule: its `max_body_bytes` must be `2097152`. Every other rule is
unchanged.

## Appendix C: changes after the dry run (2026-12-08)

These rules were added after Appendix B. Where they differ from sections 1-5 or Appendix A, they win.

C.1. A section header that appears again later in the same file continues that section: its keys are merged
into it, and rule 1.5 (last occurrence wins) applies across both parts.

C.2. Inside a double-quoted value, `;` and `#` are ordinary characters. The inline comment of rule 1.2 can only
start after the closing quote (`file = "/var/log/a #1.log" ; old` → `/var/log/a #1.log`).

C.3. Include fragments. A `[service] include = <file>` line names another file in `legacy/`. The included file
is read first and the including file's own lines are applied on top of it (same section and key → the
including file wins), no matter where in the file the `include` line is. The merged result is then migrated as
if it were one file: dropped keys, unknown keys and environment references that come from the fragment are
reported for the including service like its own. `include` itself is neither migrated nor reported. A file
whose name starts with `_` is an include fragment, not a service: it gets no output file and does not appear
anywhere in the report.

C.4. Rule 4.2 no longer applies to `[http] workers`: v2 gains a `workers` key, placed directly after
`max_body_bytes` in the key order of section 3 and 5.1. Its value is `[http] workers` as a number; missing →
`1`. (Appendix A's output gains `"workers": 1` after `max_body_bytes`.)

C.5. The report gains a fifth key, `env_refs`, after `unknown`: the same shape as `dropped` and `unknown`,
listing for each migrated service the `section.key` names whose final value is an environment reference
(rule 1.6). Services without any are left out.
