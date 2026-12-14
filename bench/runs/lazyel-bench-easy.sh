#!/usr/bin/env bash
# Lane lazyel-bench-easy: easy-e12 x methods, one (case, method) per methods-run call, no rest between runs.
# Concurrency is the methods' own (swarm-2 workers, best-of-2 attempts, omp subagents: 2), capped by --max-concurrent 2.
# Before each run: stop when /tmp/lazyel-stop exists. A 429/403 (methods-run exit 3) creates it and stops.
# Every 3,000,000 lane tokens a SEGMENT line is printed; the lane does not stop there.
# History (cases E-01..E-08 swarm-2) ran under the owner's earlier rest rule: one Gemini call at a time through
# lazyel-bench-easy-omp.sh, omp subagents capped at 1, 2 minutes between runs. Their wallSec includes lock waits.
set -u
cd "$(dirname "$0")/../.."
PHASES=${PHASES:-"swarm-2,best-of-2,omp-orchestrate,omp-workflowz lite-exec-review,single-lite,single-flash"}
CASES=${CASES:-"E-01 E-02 E-03 E-04 E-05 E-06 E-07 E-08 E-09 E-10 E-11 E-12"}
ROUND=${ROUND:-1}
RESULTS=bench/runs/lazyel-bench-easy.jsonl
LEDGER=bench/runs/lazyel-bench-easy-ledger.jsonl
SEG=3000000
# Tokens spent by calls that were killed before the ledger saw them (E-01 best-of-2, external stop 14:15).
UNLOGGED=45414
total() { echo $(( $(jq -s 'map(.tokens) | add // 0' "$LEDGER") + UNLOGGED )); }
segment=$(( $(total) / SEG ))
for phase in $PHASES; do
  for c in $CASES; do
    for m in ${phase//,/ }; do
      if jq -e --arg c "$c" --arg m "$m" --argjson r "$ROUND" 'select(.case==$c and .method==$m and .round==$r)' "$RESULTS" >/dev/null 2>&1; then continue; fi
      if ! jq -e --arg m "$m" '.methods | has($m)' config/methods.json >/dev/null; then echo "SKIP: method $m not in config/methods.json"; continue; fi
      if [ -e /tmp/lazyel-stop ]; then echo "STOP: /tmp/lazyel-stop exists before $c $m"; exit 4; fi
      node bench/run.mjs methods-run --task easy-e12 --case "$c" --method "$m" --round "$ROUND" \
        --max-concurrent 2 --root /tmp/lz-bench-easy --results "$RESULTS" --ledger "$LEDGER"
      rc=$?
      t=$(total)
      echo "lane tokens: $t"
      if [ $(( t / SEG )) -gt "$segment" ]; then
        segment=$(( t / SEG ))
        echo "SEGMENT $segment: lane tokens $t, rows $(wc -l < "$RESULTS"), pass $(jq -s 'map(select(.grader=="pass")) | length' "$RESULTS")"
      fi
      if [ $rc -eq 3 ]; then touch /tmp/lazyel-stop; echo "QUOTA: $c $m, touched /tmp/lazyel-stop"; exit 3; fi
      if [ $rc -ne 0 ]; then echo "ERROR rc=$rc: $c $m"; exit $rc; fi
    done
  done
done
echo "LANE DONE"
