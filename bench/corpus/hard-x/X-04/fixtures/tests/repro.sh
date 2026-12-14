#!/bin/bash
# Repro for ticket OPS-311: "page 2 of the usage report repeats users from
# page 1, and the order jumps around between machines".
#
# Reported from a laptop with the shell settings below; the build box does not
# show it. The page window arithmetic in lib/paginate.sh looks suspicious
# (off-by-one when computing start/end?).
cd "$(dirname "$0")/.." || exit 1
unset LC_ALL LC_COLLATE LC_CTYPE
export LANG=en_US.UTF-8

expected_p1=$(printf 'Page 1/2 (6 users)\n1\tmina\t1.0 MiB\n2\tZoe\t7.8 KiB\n2\talice\t7.8 KiB')
expected_p2=$(printf 'Page 2/2 (6 users)\n2\terin\t7.8 KiB\n5\tdave\t4.9 KiB\n6\tBob\t2.1 KiB')

status=0
got=$(bin/usage-report -n 3 -p 1 tests/data/jan.log tests/data/feb.log)
if [ "$got" != "$expected_p1" ]; then
  echo "FAIL page 1"; echo "--- expected"; echo "$expected_p1"; echo "--- got"; echo "$got"; status=1
fi
got=$(bin/usage-report -n 3 -p 2 tests/data/jan.log tests/data/feb.log)
if [ "$got" != "$expected_p2" ]; then
  echo "FAIL page 2"; echo "--- expected"; echo "$expected_p2"; echo "--- got"; echo "$got"; status=1
fi
[ $status -eq 0 ] && echo OK
exit $status
