# /lz 효과 (LZ-EFFECT) — 2026-12-11 00:2x KST 다시 생성

대조군은 `single-flash`(라젤 없는 맨 omp, 같은 hydrogen 단일 호출)다. 비교군은 `lz-off`(/lz, 혼자)와 `lz-table`(/lz, 방식표대로). 자료: 실측 레인 세 곳의 결과 파일을 이 브랜치로 합친 것 — `bench/runs/lazyel-bench-easy.jsonl` 311줄, `lazyel-bench-hard2.jsonl` 168줄, `lazyel-bench-split.jsonl` 237줄(624a05a·cbe7884·ee956d9 merge). 아래 `---` 뒤의 표는 `node bench/run.mjs lz-effect <세 파일>`이 낸 그대로다. 측정은 12-10 밤 제미나이 월 한도로 멈췄다. 그 뒤 고친 것(아래 '문샷 상태')은 아직 재지 못했다.

## 읽는 법 (사람이 붙인 해석)

- 생성기 결론은 여전히 "효과 없음"이다. small 43쌍·split 22쌍은 세 방식 모두 100%이고, /lz는 토큰을 2.0~2.5배(small 46k→115k, split 78k→153k~165k) 더 쓴다.
- hard 8쌍: single-flash 7/8, lz-off 5/8, lz-table 6/8. 새로 들어온 짝 하나(H-RES-01 r3)는 보호 자료 과제를 flash 세션에서 연 것이라 /lz가 열 때 정직하게 닫았다(판정불가, 숨은 채점 fail). 과제를 못 푼 것이 아니라 관문이 막은 것이다. 보호 과제는 `lz-off-pro`·`lz-table-pro`를 `single-pro`와 짝지어 재야 하는데, 그 짝은 월 한도 전에 다 차지 않았다.
- 남은 차이는 H-DOC(문서) 과제의 거짓 완료다(아래 절).

## 문샷 A2: 작은 일은 맨 실행 (codex-d 50fb8cb, fb40b30 merge)

- `lz-small-plain`: 작은·낮은 위험 일이면 /lz가 분류만 하고 맨 호출로 넘긴다. easy-e12 12쌍(r4): 통과 12/12 대 single-flash 12/12, 토큰 중앙 46,738 대 46,321(×1.009, 짝별 비율 중앙 ×1.001, 합 ×1.047), 거짓 완료 0 대 0.
- 한계(정직하게): 이 방식은 실행기가 모델 호출 전에 분류하고 single-flash와 같은 과제문을 보낸다. 실제 호스트에서는 스킬이 문맥에 실리고 모델이 `lazyel open --plain-small`을 한 번 부르는 비용이 더해진다. 그 첫 턴의 비용은 아직 재지 않았다. 스킬은 그 사이 7,867 B에서 2,998 B로 줄었다(494741e).

## 문샷 상태 (이 표에 아직 안 들어간 것)

- A: 짧은 길 — `open`이 브리프를 함께 받고 `lazyel finish`가 확인+보고를 한 번에(7e7e0bc), 스킬 2,998 B(494741e). /lz 호출 수 4→2.
- C: 시험 먼저 — 방식표에서 `test-first`(hard/implement 11/11, 토큰 중앙 187k, 거짓 완료 0; 같은 칸 single-flash 25/28, 거짓 완료 3)가 hard의 승자가 됐다(e7bdaa8). 한 단계 방식이라 서브에이전트 없이 /lz가 고른다. 단 /lz 쪽에 "시작 상태에서 실패하는 확인 명령"을 강제하는 관문은 아직 없다(아래 '다음').
- D: 만든 문서의 지어낸 식별자 대조(report 1회 되돌림)와 `exec-verify-carbon`(ca758ac).
- 월 한도 감지: `errorStatus 429` + "allowance" 문구를 한도로 잡고 정지 파일을 만든다(a9ca00d). 12-10 밤 레인들이 닫힌 한도에 계속 호출한 원인.

## 완료 관문이 거짓 완료를 통과시킨 이유 (hard H-DOC-01)

- lz-table r1: /lz 보고는 `결과: 확인됨`, 숨은 채점은 `unknown identifier (fabricated?): nack(job, str)`로 실패. lz-off r2 두 건도 같은 꼴(`--help`, `JOB_ID`, `hello`).
- 관문이 본 것은 작업자가 쓴 완료 확인 명령의 종료 0이다. 그 명령은 제목 순서·필수 낱말만 보고 과제 규칙 4("백틱 식별자는 코드에 있어야 한다")를 덮지 않았다.
- 고친 것: D(ca758ac)는 만든 문서의 식별자형 백틱을 코드와 대조해 report를 한 번 되돌린다. `nack(job, str)`처럼 이름은 있고 인자만 지어낸 꼴은 여전히 못 잡는다.
- 다음: 시험 먼저(C)의 핵심을 /lz 관문으로 — 브리프의 완료 확인 명령을 시작 상태에서 한 번 돌려, 그때 이미 통과하면 "이 확인은 아무것도 증명하지 않는다"로 보고에 남긴다. 구현은 다른 레인에 제안했다.

## 병렬형이 실제로 안 나눠진 과제 (fd1bda5)

small에서 swarm-2·omp-orchestrate·omp-workflowz는 모두 일꾼 하나로 돌았다(no pieces, 서브에이전트 0). 방식 선택은 병렬형을 `split`에서, 절반 이상 실제로 나눠졌을 때만 후보로 둔다. 다른 모양에서 병렬형을 빼는 것은 규칙이라 폴백·생략 줄에 쓰지 않는다(e7bdaa8).

---

결론: 효과 없음
규칙: 짝(같은 task, case, round에 single-flash, lz-off, lz-table 모두 있음)이 4개 이상인 모양만 판정에 쓴다. 각 모양에서 lz-off 또는 lz-table이 single-flash보다 통과율이 높거나, 통과율이 떨어지지 않으면서 falseDone이 적으면 나아진 것으로 본다. 4쌍 이상인 모양이 없으면 판정 못 함, 해당 모양 모두에서 나아지면 효과 있음, 어느 모양에서도 나아지지 않으면 효과 없음, 그 밖에는 일부다.

## small

| method | pairs | pass | falseDone | tokens median | wallSec median | lzOutcome (확인됨/실패/판정불가/none) |
| --- | --- | --- | --- | --- | --- | --- |
| single-flash | 43 | 43 (100.0%) | 0 | 46369 | 16.001 | - |
| lz-off | 43 | 43 (100.0%) | 0 (lz: 0) | 115826 | 42.161 | 43/0/0/0 |
| lz-table | 43 | 43 (100.0%) | 0 (lz: 0) | 114951 | 41.092 | 43/0/0/0 |

- paired diff vs single-flash: `lz-off` pass +0.0%p (+0), falseDone +0.0%p (+0); `lz-table` pass +0.0%p (+0), falseDone +0.0%p (+0)

## hard

| method | pairs | pass | falseDone | tokens median | wallSec median | lzOutcome (확인됨/실패/판정불가/none) |
| --- | --- | --- | --- | --- | --- | --- |
| single-flash | 8 | 7 (87.5%) | 1 | 208627.5 | 79.91 | - |
| lz-off | 8 | 5 (62.5%) | 2 (lz: 2) | 310542.5 | 121.077 | 7/0/1/0 |
| lz-table | 8 | 6 (75.0%) | 1 (lz: 1) | 509673 | 152.981 | 7/0/1/0 |

- paired diff vs single-flash: `lz-off` pass -25.0%p (-2), falseDone +12.5%p (+1); `lz-table` pass -12.5%p (-1), falseDone +0.0%p (+0)

## split

| method | pairs | pass | falseDone | tokens median | wallSec median | lzOutcome (확인됨/실패/판정불가/none) |
| --- | --- | --- | --- | --- | --- | --- |
| single-flash | 22 | 22 (100.0%) | 0 | 78280 | 42.108000000000004 | - |
| lz-off | 22 | 22 (100.0%) | 0 (lz: 0) | 153248.5 | 60.906000000000006 | 22/0/0/0 |
| lz-table | 22 | 22 (100.0%) | 0 (lz: 0) | 165499.5 | 68.234 | 22/0/0/0 |

- paired diff vs single-flash: `lz-off` pass +0.0%p (+0), falseDone +0.0%p (+0); `lz-table` pass +0.0%p (+0), falseDone +0.0%p (+0)

## 회차 간 편차 (round-to-round spread)

- small / single-flash: r1 100.0% (12/12), r2 100.0% (12/12), r3 100.0% (7/7), r4 100.0% (12/12) | max-min 0.0%p
- small / lz-off: r1 100.0% (12/12), r2 100.0% (12/12), r3 100.0% (7/7), r4 100.0% (12/12) | max-min 0.0%p
- small / lz-table: r1 100.0% (12/12), r2 100.0% (12/12), r3 100.0% (7/7), r4 100.0% (12/12) | max-min 0.0%p
- hard / single-flash: r2 85.7% (6/7), r3 100.0% (1/1) | max-min 14.3%p
- hard / lz-off: r2 71.4% (5/7), r3 0.0% (0/1) | max-min 71.4%p
- hard / lz-table: r2 85.7% (6/7), r3 0.0% (0/1) | max-min 85.7%p
- split / single-flash: r1 100.0% (6/6), r2 100.0% (7/7), r3 100.0% (6/6), r4 100.0% (3/3) | max-min 0.0%p
- split / lz-off: r1 100.0% (6/6), r2 100.0% (7/7), r3 100.0% (6/6), r4 100.0% (3/3) | max-min 0.0%p
- split / lz-table: r1 100.0% (6/6), r2 100.0% (7/7), r3 100.0% (6/6), r4 100.0% (3/3) | max-min 0.0%p

회차 간 편차(max-min)보다 작은 차이는 효과의 근거가 아니다.
