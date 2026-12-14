#!/bin/bash
# paginate.sh PAGE_SIZE PAGE
# stdin: ranked "<user> TAB <bytes>" lines. Prints the header and one page.

size=$1
page=$2
here=$(cd "$(dirname "$0")" && pwd)

n=0
while read line; do
  n=$((n + 1))
  lines[$n]=$line
done

pages=$((n / size + 1))
if [ "$page" -gt "$pages" ]; then
  echo "usage-report: page $page out of range (1-$pages)" >&2
  exit 1
fi

echo "Page $page/$pages ($n users)"
start=$(((page - 1) * size + 1))
end=$((page * size))
[ $end -gt $n ] && end=$n

i=$start
while [ $i -le $end ]; do
  echo "$i	${lines[$i]}"
  i=$((i + 1))
done | awk -F'\t' -f "$here/human.awk"
