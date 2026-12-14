#!/bin/bash
# Usage: count_ext.sh <dir>
#
# Count the regular files under <dir> (recursively, hidden files and files in
# hidden directories included) by file extension and print one line per
# extension: "<count> <ext>" (single space, no padding, no leading dot).
#
# - The extension is the text after the last "." in the file's base name.
# - A file whose base name has no "." or whose only "." is the first character
#   (e.g. ".profile") has no extension and is counted as "(none)".
# - Extensions are case-sensitive ("JPG" and "jpg" are different).
# - Sort by count descending, then by extension ascending (plain byte order).
# - File and directory names may contain spaces.
# - Must run under macOS /bin/bash 3.2 with BSD tools.

if [ $# -ne 1 ] || [ ! -d "$1" ]; then
  echo "usage: count_ext.sh <dir>" >&2
  exit 2
fi

find "$1" -type f | LC_ALL=C awk -F/ '
  {
    name = $NF
    dot = 0
    for (i = length(name); i > 1; i--) {
      if (substr(name, i, 1) == ".") { dot = i; break }
    }
    ext = dot ? substr(name, dot + 1) : "(none)"
    count[ext]++
  }
  END { for (e in count) print count[e] " " e }
' | LC_ALL=C sort -t ' ' -k1,1nr -k2
