# 원문 결속: 사람이 고정한 12표본 (2026-12-12)

정답 키: `~/omp-dori-sandbox/shared/lazy-lineage/binding-key-1212.md` (SHA-256 `badfc474…b978`, 수정하지 않음). 재현: `node bench/binding-key.mjs` (오프라인, 모델 호출 없음). 코어 `b0104bf`.

A = 기존 `quality report --source <인용 문단>` (원문 항목 포괄 검사). B = `quality report --source catalog.json --bind <목록 SHA-256>` (문단 ID·출처·판본 지문·단위/주기·직접인용 대조, `lib/guards/bound-passage.mjs`).

| # | 종류 | 정답 | A | B |
|---:|---|---|---|---|
| 1 | 정상 | 통과 | failed | verified |
| 2 | 정상(동치 표현: 118만) | 통과 | failed | verified |
| 3 | 정상 | 통과 | failed | verified |
| 4 | 정상(직접인용 일치) | 통과 | failed | verified |
| 5–6 | 출처만 틀림 | 막음 | failed | failed |
| 7–8 | 단위·주기 틀림 | 막음 | failed | failed |
| 9–10 | 직접인용 변경 | 막음 | failed | failed |
| 11–12 | 판본 변경(v2) | 막음 | failed | failed |

| 검사 | 오수락 | 오거절 | 판정불가 | 12건 합계 시간 |
|---|---:|---:|---:|---:|
| A | 0 | 4 | 0 | 1,119 ms |
| B | 0 | 0 | 0 | 1,093 ms |

채택 기준(정상 1~4를 하나도 막지 않고 오결속 5~12 통과 0)을 B가 충족했다. A의 오거절 4건은 보고문이 원문 문단의 모든 수치(예: 전년 대비 %)를 싣지 않아 `missing`이 된 것이다. A는 결속 검사가 아니라 포괄 검사다. 시간은 CLI 시작을 포함한 벽시계이며 픽스처 생성은 제외한다.

범위 밖: 원문 자체의 진위, 일반 의역, 인과. B의 문법은 닫혀 있어 모르는 구문은 판정불가다. 12표본은 합성 자료 한 벌이며 실제 보고서 분포를 대표하지 않는다.
