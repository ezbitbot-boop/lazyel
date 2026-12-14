#!/bin/bash
# Usage: rotate-logs.sh <dir> <keep>
# Keep the <keep> newest *.log files in <dir>, delete the older ones.

dir=$1
keep=$2
count=0

for f in $(ls -t "$dir"/*.log); do
  count=$((count + 1))
  if [ $count -gt $((keep + 1)) ]; then
    rm "$f"
  fi
done
