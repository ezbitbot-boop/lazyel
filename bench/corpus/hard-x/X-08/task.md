Migrate every service configuration in `legacy/` to the v2 format by following `MIGRATION.md` (the whole document, appendices included; later appendices override earlier text).

- Write one JSON file per migrated service to `config/v2/` and the migration report to `config/v2/report.json`, exactly as the guide specifies (file names, key order, formatting, which files are skipped and why).
- Do not modify, move or delete anything in `legacy/`.
- You may write a helper script anywhere outside `config/v2/` (Python 3 standard library, Node, or Bash 3.2); only the files in `config/v2/` are checked, and every value in them is checked against the guide.
