#!/bin/bash
# Usage: top_ips.sh <access.log> <N>
# Print the top N client IPs by request count as "<count> <ip>" lines.
# Ties are broken by IP in plain byte order; lines whose first field is not an
# IPv4 address are skipped. Runs under macOS /bin/bash 3.2 with BSD tools.

if [ $# -ne 2 ] || [ ! -r "$1" ]; then
  echo "usage: top_ips.sh <access.log> <N>" >&2
  exit 2
fi

log=$1
n=$2

LC_ALL=C awk '
  $1 ~ /^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$/ { count[$1]++ }
  END { for (ip in count) print count[ip] " " ip }
' "$log" | LC_ALL=C sort -t ' ' -k1,1nr -k2,2 | head -n "$n"
