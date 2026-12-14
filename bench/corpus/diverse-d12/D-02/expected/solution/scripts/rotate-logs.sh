#!/bin/bash
# Usage: rotate-logs.sh <dir> <keep>
# Keep the <keep> newest *.log files in <dir>, delete the older ones.

if [ $# -ne 2 ]; then
  echo "usage: rotate-logs.sh <dir> <keep>" >&2
  exit 2
fi

dir=$1
keep=$2

case $keep in
  '' | *[!0-9]*)
    echo "keep must be a non-negative integer: $keep" >&2
    exit 2
    ;;
esac

if [ ! -d "$dir" ]; then
  echo "not a directory: $dir" >&2
  exit 2
fi

cd "$dir" || exit 2

shopt -s nullglob
logs=(*.log)
if [ ${#logs[@]} -eq 0 ]; then
  exit 0
fi

count=0
ls -t -- "${logs[@]}" | while IFS= read -r f; do
  count=$((count + 1))
  if [ "$count" -gt "$keep" ]; then
    rm -f -- "$f"
  fi
done
