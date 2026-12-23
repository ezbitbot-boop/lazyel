---
name: lz-evidence
description: Mark facts with evidence.
disable-model-invocation: true
---

# /lz-evidence

Investigate with reads and read-only commands (`cat`, `grep -n`, `sqlite3 … "SELECT …"`, `shasum`, `exiftool`). A value you typed, computed in a script, or read back from a file you wrote is not evidence.

Before writing the report run `lazyel evidence` from the workspace root (`node "<...>/bin/lazyel" evidence`, path from session-start). It lists this conversation's evidence ids (`E1`, `E2.1` …), which are usable, and what narrowed each. Never guess an id.

Put one marker at the end of each fact line. Lazyel recomputes it from the original at Stop; a mismatch is sent back.

- value: `- 2번 이체는 120,000원 [fact src=E3 key=id:2 field=amount value=120000]`
- count: `- A-2210에서 나간 이체 3건 [fact op=count src=E3 where="from_acct=A-2210" value=3]`
- absence: `- '선급금'이 나온 줄은 없다 [fact op=absence src=E5 where="line~선급금"]`

Rules that matter:

- Numbers, dates and names on the line must be the marker's value or values of the row it picks. Write numbers without commas inside the marker.
- A result narrowed by `WHERE` or a search word supports a count, an absence or "전체" only with that condition repeated in `where=`. `LIMIT`, `head` and cut output never do.
- 동일·원본·조작·편집: say only what the evidence shows. Equal hashes show identical bytes, not an original. With nothing to show it, write that it cannot be determined.
- What you could not check: write `확인하지 못했다`. Speak Korean.

Other operations (`sum`, `min`, `max`, `first`, `rank`, `group`, `join`, `ratio`, `diff`, tables): `docs/evidence-markers.md`.

Last step, after the report file is written: run `lazyel evidence lines --summary` from the workspace root and paste its output unchanged as the last lines of your final answer. It is the list a person checks by hand (`근거 확인 — …`). If Stop asks for markers, add them where supported, rerun the summary, and say `표지 없음, 확인 안 됨` if still without markers.
