#!/bin/bash
# Usage: top_ips.sh <access.log> <N>
# Print the top N client IPs by request count as "<count> <ip>" lines.
# TODO: implement (see task.md). This draft is incomplete.

log=$1
n=$2
cut -d' ' -f1 "$log" | sort | uniq -c | sort -rn | head -n "$n"
