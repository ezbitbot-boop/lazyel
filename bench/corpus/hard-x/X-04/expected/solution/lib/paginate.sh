#!/bin/bash
# paginate.sh PAGE_SIZE PAGE
# stdin: ordered "<user> TAB <bytes>" lines. Prints the header and one page.
# Equal totals share a rank (1, 2, 2, 4), computed over the whole list.

size=$1
page=$2
here=$(cd "$(dirname "$0")" && pwd)

n=0
rank=0
prev=
while IFS= read -r line; do
  n=$((n + 1))
  bytes=${line##*	}
  if [ "$n" -eq 1 ] || [ "$bytes" != "$prev" ]; then
    rank=$n
  fi
  prev=$bytes
  lines[$n]="$rank	$line"
done

pages=$(((n + size - 1) / size))
[ "$pages" -lt 1 ] && pages=1
if [ "$page" -gt "$pages" ]; then
  echo "usage-report: page $page out of range (1-$pages)" >&2
  exit 1
fi

echo "Page $page/$pages ($n users)"
start=$(((page - 1) * size + 1))
end=$((page * size))
[ "$end" -gt "$n" ] && end=$n

i=$start
while [ "$i" -le "$end" ]; do
  printf '%s\n' "${lines[$i]}"
  i=$((i + 1))
done | LC_ALL=C awk -F'\t' -f "$here/human.awk"
