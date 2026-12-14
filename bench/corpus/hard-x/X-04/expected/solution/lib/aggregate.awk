# Totals per user over all given files (run with -F'\t').
# in:  <timestamp> TAB <user> TAB <bytes>
# out: <user> TAB <total bytes>   (any order)
# The number of malformed lines is written to the file named by
# $USAGE_BAD_FILE (when set).

# Drop a CRLF line ending first, so a line holding only a CR is empty.
{ sub(/\r$/, "") }

/^#/ || $0 == "" { next }

NF != 3 || $1 == "" || $2 == "" || $3 !~ /^[0-9]+$/ { bad++; next }

{
  # Duplicate records (same timestamp, user and byte count) count once.
  key = $1 "\t" $2 "\t" sprintf("%.0f", $3 + 0)
  if (key in seen) next
  seen[key] = 1
  total[$2] += $3
}

END {
  for (u in total) printf "%s\t%.0f\n", u, total[u]
  if (ENVIRON["USAGE_BAD_FILE"] != "") print bad + 0 > ENVIRON["USAGE_BAD_FILE"]
}
