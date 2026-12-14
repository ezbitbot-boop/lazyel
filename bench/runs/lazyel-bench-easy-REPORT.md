# 쉬운 과제(easy-e12) × 병렬형·계단 방식 실측

레인 lazyel-bench-easy, 2026-12-10. 아래 주 표는 round 1·2의 216줄(9방식 × 12사례 × 2바퀴)이고, 그때 원장 합계는 21,788,908 토큰이다. 그 뒤 round 3(문샷 B·C·A1)과 round 4(문샷 A2)를 더해 `bench/runs/lazyel-bench-easy.jsonl`은 311줄이 되었다. 모델은 google-ai-ultra의 lite=gemini-3.5-flash-lite, flash=gemini-4-hydrogen, pro=gemini-4-neon이다. 채점은 숨은 채점기(`bench/corpus/easy-e12/*/expected/grade.mjs`)의 종료 코드다. round 1·2 동안 제미나이 429·403은 0건이었다.

질문: 쉬운 일에 비싼 방식을 쓰면 낭비인가. **답: 낭비다.** 9방식 모두 통과율이 같다(실패는 API 오류 1건뿐). 따라서 차이는 비용뿐이고, single-flash가 가장 싸고 빠르다.

## 방식별

| 방식 | 통과 | 거짓완료 | 토큰 중앙값 | single-flash 대비 | 시간 중앙값(s) | 호출 중앙값 | 실제로 병렬로 돈 줄 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| single-flash | 24/24 | 0 | 46k | ×1.00 | 15.5 | 4 | - |
| omp-workflowz | 24/24 | 0 | 55k | ×1.17 | 17.1 | 4 | 0/24 |
| single-lite | 23/24 | 0 | 85k | ×1.84 | 17.1 | 7 | - |
| omp-orchestrate | 24/24 | 0 | 92k | ×1.98 | 47.8 | 7 | 0/24 |
| best-of-2 | 24/24 | 0 | 94k | ×2.02 | 20.1 | 8 | 24/24 (두 시도 모두 통과 24/24) |
| swarm-2 | 24/24 | 0 | 122k | ×2.64 | 44.0 | 10.5 | 0/24 |
| lz-off | 24/24 | 0 | 123k | ×2.65 | 42.2 | 7 | - |
| lz-table | 24/24 | 0 | 130k | ×2.80 | 41.4 | 8 | 0/24 |
| lite-exec-review (lite 실행 + hydrogen 검토) | 24/24 | 0 | 131k | ×2.83 | 33.2 | 11 | - |

- 병렬형은 쉬운 단일 파일 과제에서 한 번도 나뉘어 돌지 않았다. swarm-2는 24/24가 `no pieces` 폴백이다(계획 → 일꾼 1명 → merge). omp-orchestrate·omp-workflowz·lz-table은 24/24에서 세션이 1개였고, 서브에이전트가 0이었다. 늘어난 토큰은 전부 계획·merge 단계와 키워드 프롬프트에서 나온 덧비용이다.
- best-of-2는 늘 두 번 돈다. 24건 모두 두 시도가 다 통과했으므로 두 번째 시도는 매번 버린 셈이다.
- lite는 토큰 단가는 싸지만 토큰 수가 flash의 1.8배다(호출 7 대 4, 파일을 더 많이 읽음). 토큰 수만 보면 쉬운 일에서도 flash보다 싸지 않다. 단가 차이는 이 표에 없다.
- lite-exec-review는 lite 실행만으로 이미 통과한 24건에 hydrogen 검토를 한 번 더 붙인다. 그래서 가장 비싸다.

## 계단: lite → 실패 시 hydrogen

lib에는 조건부 승급 방식이 없다. 그래서 같은 사례·같은 바퀴의 single-lite와 single-flash 실측을 이어 붙여 계산했다. 승급하면 hydrogen이 새 폴더에서 처음부터 돈다고 가정한다.

| 승급 신호 | 통과 | 거짓완료 | 토큰 중앙값 | single-flash 대비 | 시간 중앙값(s) | 승급 |
| --- | --- | --- | --- | --- | --- | --- |
| 현실 신호: lite 최종 답에 완료 주장(`findClaims`)이 없으면 승급 | 24/24 | 0 | 113k | ×2.43 | 20.4 | 9건 |
| 상한: 숨은 채점이 실패면 승급(현실에선 못 씀) | 24/24 | 0 | 85k | ×1.84 | 17.1 | 1건 (E-12 r1) |

- 상한 신호에서도 계단은 single-flash보다 1.84배 비싸다. 쉬운 일에서는 lite 한 번이 flash 한 번보다 토큰이 많기 때문이다.
- 현실 신호는 승급이 너무 잦다. lite는 24건 중 23건을 통과했는데도 9건에서 승급했다. 원인은 lite가 "I have updated …"처럼 claims 목록에 없는 말로 끝내는 것이다. 완료 주장 단어로 승급을 정하면 쉬운 일에서 헛승급이 많다.
- 유일한 실패(E-12 single-lite r1)는 모델이 틀린 것이 아니다. 두 번째 호출에서 Gemini API가 `400 invalid_request: Requests ending with a model turn are not supported`를 냈다(11k 토큰, 2.9초). 계단은 이 건을 hydrogen으로 넘겨 통과시켰다.

### 실제 계단 실측 (문샷 B·C, 67ec308, round 3)

뒤에 orchestrator에 실제 계단 방식이 들어왔다(`ladder`: lite가 먼저 시험 스크립트를 쓰고 일함 → 시험이 `proven`이 아니면 flash → pro). 같은 round 3 사례에서 single-flash와 나란히 쟀다. 메모리 위기 중 25분 시간초과로 끝난 4줄은 `lazyel-bench-easy-void.jsonl`로 뺐다. 22:08에 다른 레인의 Gemini 월 한도(429)로 전체가 멈춰서 사례 7~9개까지만 있다.

| 방식 | 통과 | 토큰 중앙값 | single-flash 대비 | 시간 중앙값(s) | 끝난 칸 |
| --- | --- | --- | --- | --- | --- |
| single-flash | 9/9 | 46k | ×1.00 | 19.2 | - |
| test-first (C) | 8/8 | 77k | ×1.66 | 33.6 | flash 8 |
| ladder-flash | 8/8 | 78k | ×1.68 | 81.7 | flash 8 (pro 승급 0) |
| lz-off (A1) | 7/7 | 101k | ×2.18 | 62.1 | - |
| lz-table (A1) | 7/7 | 102k | ×2.20 | 49.3 | - |
| ladder (B) | 8/8 | 295k | ×6.37 | 82.4 | lite 3, flash 4, pro 1 |

- 실제 계단은 계산한 계단보다 훨씬 비싸다. lite에서 끝난 3건도 159k~173k다(lite가 시험 스크립트를 쓰고 파일을 많이 읽음). 8건 중 5건은 lite의 시험이 `proven`이 못 되어 flash나 pro로 올라갔고, 모든 칸의 토큰을 더한다.
- 시험 먼저(test-first)는 통과율이 같고 토큰이 ×1.66이다. 쉬운 일에서는 시험 스크립트 비용만 더해진다.

### 문샷 A2 (50fb8cb, round 4): 쉬운 일은 분류만 하고 맨 실행

| 방식 | 통과 | 토큰 중앙값 | single-flash 대비 |
| --- | --- | --- | --- |
| single-flash | 12/12 | 46,431 | ×1.00 |
| lz-small-plain (A2) | 12/12 | 46,771 | ×1.007 |
| lz-off | 12/12 | 109,341 | ×2.35 |
| lz-table | 12/12 | 110,602 | ×2.38 |

- A2는 12건 모두 맨 실행으로 분류해 덧비용이 사실상 0이다(사례별 −18%~+25%는 모델 변동). 호스트가 스킬을 읽고 CLI를 부르는 첫 턴 비용은 이 비교에 없다.
- lz-off·lz-table은 A2 코드 위에서도 /lz 스킬 전체를 타서 ×2.35~2.38 그대로다.

## 바퀴 간 편차

9방식 모두 두 바퀴 다 12/12다(single-lite r1만 11/12, API 오류). 토큰 중앙값의 바퀴 간 차이는 ±10% 안이다(lz-off 132k→120k, omp-orchestrate 93k→85k). 위 표의 차이(×1.17~×2.83)는 이 편차보다 크다.

## 측정 조건과 주의

- 1바퀴 E-01~E-08 swarm-2 줄은 주인의 쉬어가기 규칙(14:2x~15:2x)으로 돌았다. 이 레인의 모든 제미나이 호출을 잠금 하나로 줄 세웠고(`lazyel-bench-easy-omp.sh`), omp 서브에이전트는 1로 제한했으며, 실행 사이에 2분을 쉬었다. 이 줄들의 best-of-2·swarm-2 `wallSec`에는 잠금 대기가 들어 있다. 토큰 수는 영향이 없다.
- 14:15 외부 pkill로 E-01 best-of-2가 끊겼다. 기록 전 호출의 45,414 토큰은 레인 누적에만 더했고, 그 실행은 다시 돌렸다.
- lz-off·lz-table 48줄은 모두 `lzOutcome` `확인됨`이고, 작업 폴더의 `run.json` 51개(한 폴더에 실행이 둘 이상인 경우 포함)는 모두 state `closed`다. 확인 대기로 멈춘 무효 줄은 없다.
- 표는 `node bench/runs/lazyel-bench-easy-report.mjs`가 결과 JSONL에서 다시 뽑는다.

## 결론

쉬운 단일 파일 과제에는 single-flash 한 번이 맞다. 병렬형(swarm-2, omp-orchestrate, omp-workflowz, lz-table)은 나눌 것이 없어 혼자 돌면서 계획·merge·키워드 비용만 더한다(×1.2~×2.8). best-of-2와 lite+검토는 이미 통과한 일을 한 번 더 한다. lite부터 시작하는 계단은 계산상 승급 신호가 완벽해도 ×1.84이고, 실제 계단 방식(`ladder`)은 ×6.37이다. /lz 덧비용은 문샷 A2(쉬운 일은 맨 실행)로 ×1.007까지 내려갔다.
