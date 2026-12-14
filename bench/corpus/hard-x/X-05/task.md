`data/orders.csv` is a raw order export from several shops. Write a converter for it that follows `SPEC.md` exactly — every one of its 30 rules matters, including the check order of the reason codes, both rounding modes, the line-number rule and the output byte format.

- Put the converter at `tools/convert.py` (Python 3, standard library only). Usage: `python3 tools/convert.py <input.csv> <outdir>`.
- Run it once on the shipped data so that `out/clean.csv`, `out/rejects.csv` and `out/summary.json` exist in the project.
- The converter will also be run on other export files that follow the same SPEC but have different contents (other column order, other edge cases), so do not special-case the rows of `data/orders.csv`.
