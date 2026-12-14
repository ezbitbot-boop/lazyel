#!/bin/bash
# Orders "<user> TAB <bytes>" lines: most bytes first, ties by user name in
# byte order (C collation, independent of the caller's locale).
tab=$(printf '\t')
LC_ALL=C sort -t "$tab" -k2,2nr -k1,1
