---
name: lz-evidence
description: Mark facts with evidence.
disable-model-invocation: true
---

# /lz-evidence

Investigate with reads and read-only commands (`cat`, `grep -n`, `sqlite3 … "SELECT …"`, `shasum`, `exiftool`). Count, add up, filter by period and cross-check with a script that reads the original files from start to end (`python3 - <<'PY'`): a file viewer may show only the first part. Print what the script finds; do not write files from it. Open every photo and scanned page and read what is written on it; tags alone do not show that.

## 1. Answer everything, without markers

Write the whole report first: every question and table of the request, in full. If a file is there to be read, its counts, first and last times and totals are worked out, never left as `확인하지 못했다`.

## 2. Add markers to the finished report

Run `node "<...>/bin/lazyel" evidence` from the workspace root, using the CLI path from SessionStart. It lists evidence IDs (`E1`, `E2.1` …), usable sources and their scope. The hook supplies this conversation to a single CLI call; pass `--conversation <current conversation ID>` only if the CLI cannot list conversations and the ID is known. Do not change the sandbox or guess IDs.

Put one marker at the end of a fact line. Never drop, shorten or split content to fit a marker: a line you cannot prove stays as it is, unmarked. Lazyel recomputes markers from the original at Stop; a mismatch is sent back. A value you typed, computed in a script, or read back from a file you wrote needs no marker and cannot be the source of one.

- value: `- 2번 이체는 120,000원 [fact src=E3 key=id:2 field=amount value=120000]`
- count: `- A-2210에서 나간 이체 3건 [fact op=count src=E3 where="from_acct=A-2210" value=3]`
- absence: `- '선급금'이 나온 줄은 없다 [fact op=absence src=E5 where="line~선급금"]`

- Numbers, dates and names on a marked line must be the marker's value or values of the row it picks. No commas in numbers inside the marker.
- A result narrowed by `WHERE` or a search word supports a count, an absence or "전체" only with that condition repeated in `where=`. `LIMIT`, `head` and cut output never do.
- 동일·원본·조작·편집: say only what the evidence shows. Equal hashes show identical bytes, not an original.
- What you could not check: write `확인하지 못했다`. Speak Korean.

- sum, and `min`·`max`·`avg`·`distinct` alike: `[fact op=sum src=E3 field=amount where="status=paid" value=933000]`
- first, last or nth row in an order: `[fact op=rank src=E3 by=amount order=desc n=2 field=id value=7]`, `op=first` without `n`
- by group, every group listed: `[fact op=group src=E3 by=status value="paid:5,refunded:1"]`, sums with `agg=sum:amount`
- from two marked values, each with an `id=F1`: `[fact op=ratio of=F1,F2 unit=% value=83.3]`, `[fact op=diff of=F1,F2 value=41]`, across files `[fact op=join src=E3,E4 on=member_id value=3]`
- a whole table, on the line under it: `[fact-table src=E3 cols=id,day,amount]`

This is enough for most reports. Only for a form not shown here: `docs/evidence-markers.md`. A `[라젤 셈]` line after a result is Lazyel's own count over that whole file: use its figures, marked from the same read.

## 3. Finish

Go through the request's questions one by one, by number, and add what is missing. Then run `node "<...>/bin/lazyel" evidence lines --summary` the same way. Paste the `근거 확인 — …` summary unchanged as the last lines of your final answer. If the conversation record cannot be read, paste only that status line and leave the report unchanged. If Stop lists computed values, recompute them from the source with a script and fix whichever side is wrong; a right total stays. If Stop lists lines left uncounted, count them with a script over the whole file; leave what the material really lacks. After any fix run the summary again and paste the new one. If Stop asks for markers, add them where supported, rerun the summary, and say `표지 없음, 확인 안 됨` if still without markers.
