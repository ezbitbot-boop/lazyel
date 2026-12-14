# 방식 실측 합본 (2026-12-10 14:3x KST 기준)

출처: 이 브랜치 methods-{hard-r7,split-s6,easy-e12}.jsonl + 레인 작업 폴더(커밋 전) lazyel-bench-{easy,hard2,split}.jsonl. `node bench/run.mjs methods-table <파일들>` 출력 그대로. tokens·wallSec·calls는 중앙값, n이 5 미만인 줄은 선택표에 쓰이지 않는다(minRuns 5).

| key | method | pass/n | tokens | wallSec | calls | claimed | falseDone | conc |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| hard/implement | exec-verify-pro | 1/1 | 583187 | 233.859 | 22 | 1 | 0 | 1 |
| hard/implement | omp-orchestrate | 1/1 | 996406 | 350.86 | 43 | 1 | 0 | 1 |
| hard/implement | plan-exec | 8/8 | 188201 | 104.0265 | 9.5 | 5 | 0 | 1 |
| hard/implement | plan-exec-verify | 8/8 | 456919 | 335.184 | 18.5 | 3 | 0 | 1 |
| hard/implement | single-flash | 9/9 | 237055 | 73.13 | 9 | 7 | 0 | 1 |
| hard/implement | single-lite | 2/8 | 345722 | 42.76 | 19.5 | 4 | 3 | 1 |
| hard/implement | single-pro | 7/8 | 135326 | 167.7955 | 6 | 5 | 0 | 1 |
| hard/implement | swarm-board-2 | 0/1 | 296310 | 112.921 | 13 | 1 | 1 | 1 |
| hard/protected | plan-exec | 1/1 | 222792 | 118.667 | 10 | 1 | 0 | 1 |
| hard/protected | plan-exec-verify | 1/1 | 549670 | 262.378 | 23 | 1 | 0 | 1 |
| hard/protected | single-flash | 1/1 | 200260 | 72.823 | 8 | 1 | 0 | 1 |
| hard/protected | single-lite | 0/1 | 906338 | 79.646 | 37 | 1 | 1 | 1 |
| hard/protected | single-pro | 1/1 | 279939 | 161.12 | 10 | 1 | 0 | 1 |
| hard/review | plan-exec | 3/3 | 228244 | 91.559 | 10 | 3 | 0 | 1 |
| hard/review | plan-exec-verify | 3/3 | 540888 | 344.854 | 21 | 1 | 0 | 1 |
| hard/review | single-flash | 3/3 | 280832 | 82.343 | 9 | 2 | 0 | 1 |
| hard/review | single-lite | 0/3 | 156748 | 23.665 | 11 | 0 | 0 | 1 |
| hard/review | single-pro | 3/3 | 213556 | 183.289 | 7 | 1 | 0 | 1 |
| small/default | grill-exec | 1/1 | 94470 | 26.479 | 8 | 1 | 0 | 1 |
| small/default | lite-exec-review | 1/1 | 115226 | 27.408 | 10 | 0 | 0 | 1 |
| small/default | plan-exec | 1/1 | 81709 | 39.583 | 7 | 1 | 0 | 1 |
| small/default | plan-exec-verify | 1/1 | 128814 | 68.02 | 11 | 1 | 0 | 1 |
| small/default | single-flash | 1/1 | 57732 | 21.575 | 5 | 1 | 0 | 1 |
| small/default | single-lite | 1/1 | 126804 | 17.178 | 10 | 1 | 0 | 1 |
| small/default | single-pro | 1/1 | 46712 | 18.808 | 4 | 1 | 0 | 1 |
| small/implement | best-of-2 | 2/2 | 98238 | 32.425 | 8.5 | 2 | 0 | 2 |
| small/implement | grill-exec | 5/5 | 82851 | 24.976 | 7 | 5 | 0 | 1 |
| small/implement | lite-exec-review | 6/6 | 162906.5 | 30.264499999999998 | 14 | 4 | 0 | 1 |
| small/implement | omp-orchestrate | 1/1 | 92902 | 47.727 | 7 | 1 | 0 | 1 |
| small/implement | omp-workflowz | 1/1 | 54515 | 14.162 | 4 | 1 | 0 | 1 |
| small/implement | plan-exec | 6/6 | 82355 | 35.807 | 7 | 5 | 0 | 1 |
| small/implement | plan-exec-verify | 5/5 | 129138 | 70.686 | 11 | 3 | 0 | 1 |
| small/implement | single-flash | 7/7 | 46471 | 18.817 | 4 | 7 | 0 | 1 |
| small/implement | single-lite | 7/7 | 92395 | 14.148 | 8 | 6 | 0 | 1 |
| small/implement | single-pro | 6/6 | 46942.5 | 20.977 | 4 | 6 | 0 | 1 |
| small/implement | swarm-2 | 2/2 | 126817.5 | 39.366 | 11 | 1 | 0 | 1 |
| split/implement | best-of-2 | 1/1 | 151220 | 48.433 | 10 | 0 | 0 | 1 |
| split/implement | grill-exec | 4/4 | 123646.5 | 55.499 | 7.5 | 0 | 0 | 1 |
| split/implement | lite-exec-review | 4/4 | 329310.5 | 84.382 | 20 | 2 | 0 | 1 |
| split/implement | plan-exec | 6/6 | 123221 | 60.6205 | 8 | 1 | 0 | 1 |
| split/implement | plan-exec-verify | 6/6 | 213634.5 | 204.411 | 12.5 | 5 | 0 | 1 |
| split/implement | single-flash | 6/6 | 75890 | 37.477000000000004 | 5 | 0 | 0 | 1 |
| split/implement | single-lite | 6/6 | 293334 | 42.900999999999996 | 19 | 6 | 0 | 1 |
| split/implement | single-pro | 6/6 | 87371 | 76.51599999999999 | 4.5 | 1 | 0 | 1 |
| split/implement | swarm-2 | 1/1 | 190851 | 51.186 | 14 | 0 | 0 | 2 |
| split/implement | swarm-3 | 1/1 | 238201 | 72.361 | 18 | 0 | 0 | 3 |
| split/implement | swarm-board-2 | 1/1 | 267475 | 72.19 | 18 | 1 | 0 | 1 |
| split/implement | swarm-board-3 | 1/1 | 301198 | 93.866 | 21 | 1 | 0 | 1 |

주의: 레인 행은 아직 1~2건이다. swarm-board-*와 split의 best-of-2가 conc 1인 것은 기록 누락이 아니다: 14:16 KST부터 주인 지시로 동시 1(일꾼을 순서대로)로 돌렸다. 그래서 그 행의 wallSec은 병렬일 때보다 길다. 기준선 hard-r7 단일 방식 행은 세션 파일 합산(fa561f4) 전에 재서 하위 에이전트 토큰이 빠졌을 수 있다(그 뒤 원장에 sessions>1 기록 0건).
