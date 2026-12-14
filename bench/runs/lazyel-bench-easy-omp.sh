#!/usr/bin/env bash
# Lane lazyel-bench-easy model wrapper: one Gemini call at a time for this lane.
# - Serializes every omp process of the lane with a mkdir lock (swarm workers, best-of attempts).
# - Rewrites a --config file to task.maxConcurrency 1 (omp subagents run one by one).
# - Refuses to call when /tmp/lazyel-stop exists; the stderr word "quota" makes methods-run stop (exit 3).
LOCK=/tmp/lazyel-bench-easy.gemini.lock
OMP=/Users/me/work/omp-ultra-test/node_modules/.bin/omp
args=()
while [ $# -gt 0 ]; do
  if [ "$1" = --config ] && [ $# -ge 2 ]; then
    cfg="$2.serial.yml"
    sed 's/maxConcurrency: .*/maxConcurrency: 1/' "$2" > "$cfg"
    args+=(--config "$cfg")
    shift 2
    continue
  fi
  args+=("$1")
  shift
done
until mkdir "$LOCK" 2>/dev/null; do sleep 1; done
child=
cleanup() {
  if [ -n "$child" ]; then kill -TERM "$child" 2>/dev/null; wait "$child" 2>/dev/null; fi
  rmdir "$LOCK" 2>/dev/null
}
trap 'cleanup; exit 143' TERM INT
if [ -e /tmp/lazyel-stop ]; then
  rmdir "$LOCK"
  echo "lazyel-stop present: quota stop before call" >&2
  exit 1
fi
"$OMP" "${args[@]}" &
child=$!
wait "$child"
rc=$?
rmdir "$LOCK" 2>/dev/null
exit $rc
