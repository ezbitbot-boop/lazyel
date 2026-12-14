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
#
# Example output:
#   3 txt
#   1 (none)
#   1 md

echo "not implemented" >&2
exit 1
