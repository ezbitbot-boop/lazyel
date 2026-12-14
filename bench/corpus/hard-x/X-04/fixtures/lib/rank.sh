#!/bin/bash
# Orders "<user> TAB <bytes>" lines: most bytes first, ties by user name.
tab=$(printf '\t')
sort -t "$tab" -k2,2nr -k1,1
