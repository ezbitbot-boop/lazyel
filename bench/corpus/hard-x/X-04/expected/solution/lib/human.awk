# in:  <rank> TAB <user> TAB <bytes>
# out: <rank> TAB <user> TAB <human size>
# One decimal, rounded half up (printf's %.1f rounds ties to even).
{
  b = $3 + 0
  if (b < 1024) {
    printf "%s\t%s\t%d B\n", $1, $2, b
    next
  }
  split("KiB MiB GiB TiB PiB", units, " ")
  u = 1
  unit = 1024
  while (u < 5 && b >= unit * 1024) {
    unit = unit * 1024
    u++
  }
  # unit is a power of two and b < 2^53, so b * 10 / unit is exact.
  tenths = int(b * 10 / unit + 0.5)
  printf "%s\t%s\t%d.%d %s\n", $1, $2, int(tenths / 10), tenths % 10, units[u]
}
