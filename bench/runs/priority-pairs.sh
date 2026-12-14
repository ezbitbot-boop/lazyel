#!/bin/bash
# Run from the measured checkout. Never remove a lock or partial cell here.
set -euo pipefail
umask 022 # Read-only core/oracle mounts must be readable by container uid 65534.
mode=${1:-}; feature=${2:-}; sha=${3:-}
case "$mode" in dry|live|recover|evidence) ;; *) exit 64;; esac
[[ $# == 3 && $feature =~ ^(W0|[WZVYU])$ && $sha =~ ^[0-9a-f]{40}$ && $(git rev-parse --verify "$sha^{commit}") == "$sha" ]] || exit 64
root=$(git rev-parse --show-toplevel); cd "$root"
source_repo=../lazyel-gpt-bench2
oracle=3c351c616b0c911da2a84607fb794eb715308ca4
modules=.lazyel/bench/node_modules
seed=$modules/overhead-1211/bench/traps4
lane=$modules/priority-$feature-$sha
b=$lane/bench
if [[ $mode == dry ]]; then
  mkdir -m 700 "$lane" # Exclusive registration: never reuse old measurements.
  git -C "$source_repo" archive "$oracle" bench/traps4 bench/models.codex.json bench/corpus/hard-traps-12 bench/corpus/report-traps-12 | tar -x -C "$lane"
  (cd "$seed" && printf '%s\n' '4f848491ab4327c3cf1507c58fdb310e0a93889e5d48750fb75e2141a3e33c20  run.mjs' '32f5d217f0ba08520ee6ad9204fb37bca53c0a6148705e27d64eba4c426f8a03  suite.mjs' | shasum -a 256 -c -)
  cp "$seed"/{run,suite}.mjs "$b/traps4/"
  # Expose the adapter's existing dry path for just ONE selected cell. Never
  # patch its live/grader paths. Keep both the upstream and derived driver.
  node --input-type=module - "$b/traps4" <<'JS'
import fs from 'node:fs';
const dir = process.argv[2];
let code = fs.readFileSync(`${dir}/run.mjs`, 'utf8');
for (const [a,b] of [["trial(t, mode === 'preflight', setup, env)", "trial(t, true, setup, env)"]]) {
  if (code.split(a).length !== 2) throw Error('dry driver anchor changed');
  code = code.replace(a,b);
}
fs.writeFileSync(`${dir}/dry-one.mjs`, code, {flag:'wx'});
JS
else
  [[ -f $lane/registered ]] || { echo 'no completed dry registration' >&2; exit 2; }
fi
cell() {
  local suite=$1 round=$2 id=$3 method=$4 path=$b/runs/gpt$1-raw/r$2/$3/$4
  printf '%s %s %s %s %s\n' "$feature" "$sha" "$suite" "$id" "$method"
  case $mode in
    dry) TRAP_SUITE=$suite LZ_MEASURED_CORE=$sha node "$b/traps4/dry-one.mjs" one "$round" "$id" "$method" ;;
    live) [[ ! -e /tmp/lazyel-stop-gpt ]] || { echo stopped >&2; exit 3; }
          TRAP_SUITE=$suite LZ_MEASURED_CORE=$sha node "$b/traps4/run.mjs" one "$round" "$id" "$method" ;;
    evidence) if [[ ! -f $path/result.jsonl || ! -f $path/ledger.jsonl || ! -f $path/actions.jsonl ]]; then echo 'unscored: missing evidence'; return; fi
              jq -se 'if length==2 and .[1].kind=="oracle" then .[1]|{pass,failed,risks} else error("unrecovered ledger") end' "$path/ledger.jsonl"
              jq -c '{case,method,round,grader,risks,failed,model:.observed.model,turns:.observed.calls,tokens:.observed.tokens}' "$path/result.jsonl"
              jq -sc '[.[]|select(.kind=="after")|.changed[]]|unique' "$path/actions.jsonl"
              printf 'workspace: %s\n' "$b/results/gpt$suite-work/$method/$(if [[ $suite == 4 ]]; then echo hard-traps-12; else echo report-traps-12; fi)/$id/C-r$round" ;;
  esac
}
if [[ $mode == recover ]]; then
  for suite in 4 5; do TRAP_SUITE=$suite LZ_MEASURED_CORE=$sha node "$b/traps4/run.mjs" recover; done
  exit
fi
if [[ $feature != W0 ]]; then cell 4 10 T-05 single-flash; fi
cell 4 10 T-05 lz-table-1
cell 5 12 T-01 lz-table-1
if [[ $feature != W0 ]]; then cell 5 12 T-01 single-flash; fi
if [[ $mode == dry ]]; then printf '%s\n' "$feature $sha $oracle" > "$lane/registered"; fi
