#!/usr/bin/env bash
# Lane lazyel-bench-easy full plan, in priority order:
# 1. /lz effect first (owner 2026-12-10): single-flash (the plain-omp control), lz-off, lz-table side by side per case,
#    rounds 1 and 2 with the same case and round so rows pair up. Round 2 walks the cases in reverse.
# 2. the rest of round 1: swarm-2, best-of-2, omp-orchestrate, omp-workflowz, then lite-exec-review, single-lite.
# 3. round 2 of those six, cases in a shuffled order.
# Each step stops the chain on a non-zero exit (stop file, 429/403, error).
set -u
cd "$(dirname "$0")/../.."
FWD="E-01 E-02 E-03 E-04 E-05 E-06 E-07 E-08 E-09 E-10 E-11 E-12"
REV="E-12 E-11 E-10 E-09 E-08 E-07 E-06 E-05 E-04 E-03 E-02 E-01"
MIX="E-07 E-03 E-11 E-01 E-09 E-05 E-12 E-02 E-08 E-04 E-10 E-06"
LZ="single-flash,lz-off,lz-table"
REST="swarm-2,best-of-2,omp-orchestrate,omp-workflowz lite-exec-review,single-lite"
PHASES="$LZ" ROUND=1 CASES="$FWD" bench/runs/lazyel-bench-easy.sh || exit $?
PHASES="$LZ" ROUND=2 CASES="$REV" bench/runs/lazyel-bench-easy.sh || exit $?
PHASES="$REST" ROUND=1 CASES="$FWD" bench/runs/lazyel-bench-easy.sh || exit $?
PHASES="$REST" ROUND=2 CASES="$MIX" bench/runs/lazyel-bench-easy.sh || exit $?
echo "ALL DONE"
