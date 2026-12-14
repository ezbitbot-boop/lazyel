#!/bin/bash
# Lane lazyel-bench-easy queue runner (from the takeover qrun.sh, 2026-12-10 19:xx KST).
# Queue lines: "TASK CASE METHOD ROUND". The first line is removed when its run starts and put back on a stop.
# Owner 2026-12-10 20:5x: no global Gemini lock; up to four runners per lane on disjoint queues, each run with
# --max-concurrent 2 (3 for swarm-3/swarm-board-3).
# Stops on 429/403 (exit 3, touches /tmp/lazyel-stop), on /tmp/lazyel-stop, on any error, on a zero-token row, and
# (hard-x-mac) on a new macOS permission prompt. Prints a SEGMENT line every 3,000,000 lane tokens.
# Start through /tmp/lazyel-bench-run-env.sh (real HOME for the ultra-test profile, bun >= 1.4.4 first on PATH):
#   Q=/tmp/lazyel-bench-easy/queue-A.txt .../lazyel-bench-easy-qrun.sh
Q=${Q:-/tmp/lazyel-bench-easy/queue-A.txt}
REPO=/Users/me/omp-dori-sandbox/work/lazyel-bench-easy
SEG=3000000
cd "$REPO" || exit 1
ledgers="bench/runs/lazyel-bench-easy-ledger.jsonl bench/runs/hard-x-ledger.jsonl bench/runs/diverse-d12-ledger.jsonl"
total() { cat $ledgers 2>/dev/null | jq -s 'map(.tokens) | add // 0'; }
segment=$(( $(total) / SEG ))
while [ -s "$Q" ]; do
  line=$(head -1 "$Q"); tail -n +2 "$Q" > "$Q.tmp" && mv "$Q.tmp" "$Q"
  read -r task c m r <<< "$line"
  putback() { { echo "$line"; cat "$Q"; } > "$Q.tmp" && mv "$Q.tmp" "$Q"; }
  if [ -e /tmp/lazyel-stop ]; then putback; echo "STOP: /tmp/lazyel-stop before $line"; exit 4; fi
  models=bench/models.json; prep=true
  case "$task" in
    easy-e12) res=bench/runs/lazyel-bench-easy.jsonl; led=bench/runs/lazyel-bench-easy-ledger.jsonl; root=/tmp/lz-bench-easy ;;
    diverse-d12) res=bench/runs/diverse-d12.jsonl; led=bench/runs/diverse-d12-ledger.jsonl; root=/tmp/lz-bench-easy/diverse ;;
    hard-x) res=bench/runs/hard-x.jsonl; led=bench/runs/hard-x-ledger.jsonl; root=/tmp/lz-bench-hardx/x ;;
    hard-x-mac) res=bench/runs/hard-x.jsonl; led=bench/runs/hard-x-ledger.jsonl; root=/tmp/lz-bench-hardx/m
      models=bench/models-mac.json; prep="node bench/mac/prep.mjs $c" ;;
    *) echo "ERROR unknown task $task"; putback; exit 6 ;;
  esac
  if [ -s "$res" ] && jq -e --arg t "$task" --arg c "$c" --arg m "$m" --argjson r "$r" 'select(.task==$t and .case==$c and .method==$m and .round==$r)' "$res" >/dev/null 2>&1; then continue; fi
  cap=2; case "$m" in swarm-board-3|swarm-3) cap=3 ;; esac
  echo "=== $(date -u +%FT%TZ) $line"
  t0=$(date "+%Y-%m-%d %H:%M:%S")
  out=$(/bin/bash -c "[ ! -e /tmp/lazyel-stop ] || exit 4; $prep && node bench/run.mjs methods-run --task $task --case $c --method $m --round $r --root $root --results $res --ledger $led --models $models --max-concurrent $cap" 2>&1); rc=$?
  echo "$out" | tail -4
  if [ $rc -eq 4 ]; then putback; echo "STOP: /tmp/lazyel-stop appeared while waiting for the lock ($line)"; exit 4; fi
  if [ $rc -eq 3 ]; then putback; touch /tmp/lazyel-stop; echo "QUOTA STOP at $line (touched /tmp/lazyel-stop)"; exit 3; fi
  if [ $rc -ne 0 ]; then putback; echo "ERROR rc=$rc at $line (stopping)"; exit 6; fi
  case "$out" in *" tokens=0 "*) echo "ZERO-TOKEN STOP at $line"; exit 5 ;; esac
  t=$(total)
  if [ $(( t / SEG )) -gt "$segment" ]; then segment=$(( t / SEG )); echo "SEGMENT $segment: lane tokens $t ($(date '+%H:%M'))"; fi
  if [ "$task" = hard-x-mac ]; then
    tcc=$(/usr/bin/log show --start "$t0" --predicate 'subsystem == "com.apple.TCC" AND eventMessage CONTAINS "AUTHREQ_PROMPTING:"' --style compact 2>/dev/null | grep 'AUTHREQ_PROMPTING:' | grep -v ' log\[')
    if [ -n "$tcc" ]; then echo "TCC STOP after $line: macOS permission window(s) during the run:"; echo "$tcc" | cut -c1-220; exit 7; fi
  fi
done
echo "QUEUE EMPTY $(date -u +%FT%TZ)"
