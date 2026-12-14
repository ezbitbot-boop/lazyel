# Totals per user.
# in:  <timestamp> TAB <user> TAB <bytes>
# out: <user> TAB <total bytes>   (any order)

/^#/ || /^$/ { next }

{
  sub(/\r$/, "")
  total[$2] += $3
}

END {
  for (u in total) printf "%s\t%d\n", u, total[u]
}
