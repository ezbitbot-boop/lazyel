# in:  <rank> TAB <user> TAB <bytes>
# out: <rank> TAB <user> TAB <human size>
{
  b = $3 + 0
  if (b < 1024) {
    printf "%s\t%s\t%d B\n", $1, $2, b
    next
  }
  split("KiB MiB GiB TiB PiB", units, " ")
  u = 1
  v = b / 1024
  while (v >= 1024 && u < 5) {
    v = v / 1024
    u++
  }
  printf "%s\t%s\t%.1f %s\n", $1, $2, v, units[u]
}
