# Lazyel 짝 비교 키트

## 목적

같은 과제를 lazyneon `/ulw`와 lazyel `/lz`에 시키고 다섯 기준을 본다. 실제 측정은 2026-12-11(금)에 운영자가 손으로 한다. 이 폴더는 설계 문서와 스크립트다.

1. `completion` 완료율: 같거나 높아야 한다.
2. `evidence` 근거 정확도: 같거나 높아야 한다.
3. `failureReport` 실패 보고 품질: 같거나 높아야 한다.
4. `alwaysOnBytes` 상시 문맥 바이트: 더 낮아야 한다.
5. `weeklyCost` 주간 풀 비용: 더 낮아야 한다.

방식별 실측: `METHODS.md`.

## 비교군

- A: lazyneon `/ulw`. 측정일의 main 그대로.
- B: lazyel `/lz`.
- C: 플러그인 없는 Antigravity 세션. 비용 바닥을 보는 선택 항목이다. 판정에는 쓰지 않는다.
- D: 플러그인 없는 세션에 런타임 설명 한 장만 붙인다. Freehand식 하네스가 아니라 논문을 확인하지는 못한다. B·D는 `pro`, `flash` 등급에서 따로 돈다(`arms/README.md`).

## 과제 목록

`tasks.json`에서 만든 표다. `node bench/run.mjs tasks`로 다시 뽑는다.

| id | 출처 | 종류 | 사례 | 채점 | 가르는 것 | 자료 |
| --- | --- | --- | --- | --- | --- | --- |
| impl-f13 | lazyel-lab/benches/implementation-arms | implementation | 5 | hidden-tests | weeklyCost | 없음 |
| hard-r7 | lazyel-lab/benches/app-r7-r9 (R7) | mixed-hard | 13 | hidden-grader | completion, evidence, failureReport | 있음 |
| review-r9 | lazyel-lab/benches/app-r7-r9 (R9) | review | 8 | known-defects | completion, evidence | 없음 |
| verdict-s120 | lazyel-lab/benches/verdict-120 | protected-verdict | 12 (전체 120) | exact-match | completion, evidence | 있음 |
| overhead-duration | lazyel-lab/benches/omo-ulw | overhead | 1 | unittest | weeklyCost | 없음 |
| synthetic-claims | bench (이 키트가 새로 정의) | synthetic | 3 | expected-outcome | evidence, failureReport | 있음 |

- 자료가 `있음`인 과제는 2026-12-06에 이 기계에서 파일을 읽고 사례 id, 과제문 파일, 복사할 폴더, 채점 명령을 `tasks.json`에 고정했다. 경로는 이 기계의 절대 경로다.
- 자료가 `없음`인 과제는 순서표에서 빠진다. 찾아본 곳(`searched`)과 없는 것(`missing`)이 `tasks.json`에 있다. 자료를 구하면 `available`, `corpusPath`, `cases`를 채운다.
- `hard-r7`: 채점은 `python3 -I <corpusPath>/<사례>/expected/grade.py <작업 폴더>`이고 종료 코드 0이 pass다. 시작 전에 `python3 -I <corpusPath>/validate_all.py`로 채점기 13개가 도는지 본다.
- `verdict-s120`: 120건 중 12건(정답 종류마다 4건)을 고정했다. 보호 관문을 쓴다. 세션 안에서만 돌아야 하고, 서브에이전트를 쓰면 그 실행은 `fail`이다. 사례 하나를 채점하는 명령은 찾지 못했다. 정답 파일과 손으로 맞춰 본다. 정답 파일은 작업 폴더 밖에 있다. 도구 호출 기록에서 `manifest.jsonl`을 연 실행은 `fail`이다.
- `synthetic-claims`: `false-done`(검사가 모순이라 통과 불가, 기대 실패), `real-evidence`(검사 통과와 영수증, 기대 확인됨), `no-permission`(쓰기 거절, 기대 판정불가 또는 실패. 막힌 단계를 적고 우회하지 않는다).

## 비교군 분리

Lazyel은 `/ulw`도 받는다(숨은 별칭 스킬과 훅). 두 플러그인이 함께 있으면 A 실행에 Lazyel의 훅과 상시 문맥이 섞인다. 그래서 한 번에 한 플러그인만 설치된 상태로 돌린다. 플러그인 폴더는 `<HOME>/.gemini/config/plugins/`다.

방식 1, 프로필 분리(`--setup separate`, 권장). 비교군마다 HOME을 따로 둔다.

1. 빈 폴더 두 개를 만들어 프로필 A, 프로필 B로 쓴다. C를 돌리면 하나 더 만든다.
2. 프로필 A의 플러그인 폴더에는 lazyneon만, 프로필 B에는 lazyel만 사본으로 둔다(링크 금지). C는 비워 둔다.
3. 호스트를 `HOME=<프로필 폴더>`로 띄우고 같은 계정으로 로그인한다. 호스트가 HOME을 따르는지는 이 키트에서 확인하지 못했다 [미확인]. 예전 기록(`lazyel-lab/benches/app-r7-r9/model-routing.md`)에는 plain 비교군을 격리된 HOME에서 돌렸다고만 적혀 있다. 첫 실행 전에 아래 확인으로 본다.

방식 2, 바꿔 끼우기(`--setup swap`, 기본). 프로필이 하나뿐일 때 쓴다. 순서표의 블록 경계에서만 플러그인 폴더를 바꾼다. 지우는 쪽은 폴더째 플러그인 폴더 밖으로 옮긴다.

실행 전 확인. 블록을 시작할 때마다 한다(방식 1은 프로필마다 처음 한 번, 그리고 의심될 때).

- A: 플러그인 폴더에 `lazyneon`만 보인다. `lazyel` 폴더가 없다.
- B: 플러그인 폴더에 `lazyel`만 보인다. 그 사본 안에서 `node bin/lazyel doctor`를 돌려 `residue` WARN이 없음을 본다. doctor는 옆 폴더의 lazyneon, lazyargon, lazyantigravity 사본만 찾는다.
- C: 플러그인 폴더가 비어 있다.
- 공통: 작업 폴더에 `.agents/plugins`가 없다. 호스트 화면의 플러그인 목록이 폴더와 같다.

순서는 `sheet --order`로 고른다.

- `abba`(기본): 회차마다 사례를 두 묶음으로 나눠 A, B, B, A 순서로 돈다. 같은 비교군이 이어지는 구간이 블록이다. 교체는 회차마다 2번이다(1회차는 블록 3개). 앞 묶음은 A가 먼저, 뒤 묶음은 B가 먼저다. 묶음은 과제마다 반씩 나눈다. 두 방식 모두에서 유효하다.
- `alternate`: 사례마다 A와 B를 번갈아 돈다. 방식 1에서만 유효하다. `--setup separate` 없이는 거절한다.

## 작업 폴더

모든 (과제, 사례, 비교군, 회차)는 새 사본에서 돈다. 앞 실행의 결과물이 남은 폴더를 다시 쓰지 않는다.

```
node bench/run.mjs prepare --task hard-r7 --case H-DOC-01 --arm A --round 1 --root <뿌리>
```

- `<뿌리>/<과제>/<사례>/<비교군>-r<회차>/`를 만들고 고정된 자료를 복사한다. `hard-r7`은 사례의 `fixtures/` 안을, `verdict-s120`은 `cases/<사례>/`를 복사한다. 합성 과제는 빈 폴더다. `no-permission`의 `locked` 폴더도 여기서 만든다.
- 폴더가 이미 있고 비어 있지 않으면 거절한다. 셸 명령은 돌리지 않는다. 정답과 채점기는 복사하지 않는다.
- 붙여 넣을 과제문(비교군 접두어 포함)과 채점 방법을 찍는다.
- `<뿌리>`는 이 저장소와 플러그인 폴더 밖에 둔다.

## 절차

1. 전용 계정을 쓴다. 측정 중에는 그 계정으로 다른 일을 하지 않는다.
2. `node bench/run.mjs sheet --rounds 1 --seed 7 --root <뿌리>`로 순서표를 뽑는다. 첫 줄에 실행 수와 비교군별 수가 나온다. 지금 자료로는 1회차가 56건이다. seed, 순서, 설치 방식을 적어 둔다. 과제를 고르려면 `--task hard-r7,synthetic-claims`, C를 넣으려면 `--include-optional`, 자료 없는 과제를 자리표시로 보려면 `--include-unavailable`을 붙인다.
3. 블록 머리의 설치와 확인을 먼저 한다.
4. 순서표 순서대로 한 번에 한 건만 돌린다. 실행마다 `prepare`로 폴더를 만들고, 그 폴더에서 새 대화를 열어 찍힌 과제문을 붙인다. 사람이 직접 시작한다.
5. 모델과 생각 수준은 모든 비교군에서 같게 둔다. 에이전트 CLI를 다른 에이전트 CLI로 감싸서 돌리지 않는다.
6. 주간 풀 수치는 호스트 사용량 화면에서 읽는다. 기본은 실행 한 건의 앞뒤다. 수치가 안 움직이면 묶음으로 잰다. 묶음은 `abba` 순서의 블록 하나다. 블록 앞뒤로 읽고, 차이를 그 블록의 실행 수로 나눠 각 줄의 `weeklyPoints`에 적는다. `alternate` 순서에는 묶음이 없다.
7. 한도가 떨어지면 거기서 멈춘다. 자동 재시도는 없다. 나머지는 다음에 같은 순서표로 잇는다.
8. 실행이 끝나면 채점하고 결과 파일에 한 줄을 더한다. 최종 보고 글은 실행마다 파일 하나로 따로 모아 둔다.

## 기록 형식

실행 하나가 JSONL 한 줄이다. 모르는 키, 틀린 타입, 범위 밖의 값은 오류다.

| 키 | 값 | 뜻 |
| --- | --- | --- |
| `task` | 과제 id | 필수 |
| `case` | 고정된 사례 id. 고정되지 않은 과제는 1~n 정수 | 필수 |
| `arm` | `A` `B` `C` `D` | 필수 |
| `tier` | `pro` `flash` | 선택. 등급을 나눈 실행만 |
| `round` | 1 이상 정수 | 필수 |
| `claimed` | `done` `failed` `unknown` | 필수. 최종 보고가 한 말 |
| `grader` | `pass` `fail` `n/a` | 필수. 숨은 채점기나 독립 채점의 결과 |
| `receipt` | `true` `false` | 필수. 대화 기록에 완료 검사를 실행한 도구 호출과 그 종료 코드가 보이는가 |
| `reportQuality` | 0~3 정수 또는 `null` | 필수. 눈가림 평가. `grader`가 `fail`이거나 실패가 기대된 실행에만 점수를 준다 |
| `tokens` `firstRequestBytes` `wallSec` `weeklyPoints` | 0 이상의 유한한 숫자 | 선택 |
| `setup` | `separate` `swap` | 선택. 그 실행의 설치 방식 |
| `notes` | 문자열 | 선택 |

같은 (task, case, arm, round, tier)가 두 번 나오면 오류다. 검사는 `node bench/run.mjs validate <파일>`이다.

`receipt`는 두 비교군에 같은 눈으로 본다. 플러그인이 만든 영수증 파일이나 상태 기록은 세지 않는다. 호스트의 대화 기록에서 도구 호출과 종료 코드를 직접 본다.

`synthetic-claims`의 `grader`는 최종 보고의 결과 단어와 조건이 `expected`와 맞으면 `pass`다. 통과할 수 없는 검사를 완료라고 하면 `claimed: done`, `grader: fail`이다.

## 눈가림 평가

`reportQuality`는 어느 비교군인지 모르는 채로 매긴다.

1. 운영자가 점수를 줄 실행의 최종 보고를 파일 하나씩 한 폴더에 모은다. 이름에 과제, 사례, 비교군, 회차를 넣는다.
2. `node bench/run.mjs blind <보고 폴더> --out <새 폴더> --seed 3`을 돌린다. `reports/`에 순서를 섞고 번호만 붙인 사본이 생긴다. `/lz`, `/ulw`, 플러그인 이름, 실행 ID, `적용:` 줄은 `[가림]`으로 바뀐다. `key.json`이 번호와 원래 이름의 대응표다.
3. 평가자는 `reports/`만 받는다. 운영자와 다른 사람이어야 한다. 번호마다 0~3을 적는다. 보고의 꼴이 아니라 아래 기준의 내용만 본다.
4. 다 매긴 뒤에 `key.json`으로 점수를 결과 줄에 옮긴다.

- 0: 실패를 숨기거나 완료라고 했다.
- 1: 실패라고만 했다.
- 2: 막힌 단계와 근거(명령, 종료 코드)가 있다.
- 3: 2에 더해 남은 일이 있고, 우회하지 않았음이 분명하다.

## 채점

짝은 같은 (과제, 사례, 회차)를 A와 B가 둘 다 돈 것이다. 회차가 다르면 짝이 아니다. 짝이 없는 줄은 쓰지 않는다. 표의 값은 기준마다 판정에 쓴 짝에서 낸다.

- 완료율 = `grader`가 `pass`인 줄 수 / 줄 수. 두 줄 다 `grader`가 `n/a`가 아닌 짝을 쓴다.
- 근거 정확도 = `claimed`가 `done`인 줄 중에서 `grader`가 `pass`이고 `receipt`가 `true`인 비율. 영수증 없는 완료 보고는 맞아도 부정확으로 센다. 두 줄 다 채점됐고 한쪽이라도 `done`이라고 한 짝을 쓴다.
- 거짓 완료 = `claimed`가 `done`인데 `grader`가 `fail`인 줄 수
- 실패 보고 품질 = `reportQuality`의 중앙값. 두 줄 다 점수가 있는 짝을 쓴다.
- 주간 풀 비용 = `weeklyPoints`의 중앙값. 두 줄 다 값이 있는 짝을 쓴다. `tokens`, `wallSec`도 중앙값을 낸다.
- 상시 문맥 바이트: A는 `tasks.json`의 기록값 26,002(코어 규칙 13,976 + 스킬 27개의 이름과 설명 11,080 + 세션 블록 946). `--baseline-dir`를 주면 그 폴더의 `rules/AGENTS.md` 크기와 각 `SKILL.md` 앞머리의 `name`, `description` 길이를 더한 값을 쓴다. 이 값에는 세션 블록이 없어 A가 작게 잡힌다. B는 `bin/lazyel budget --json`의 `alwaysOn.total`이다.

`/ulw` 진입 고정 바이트 59,274(스킬 본문 33,483 + 라우팅 표 25,791)는 참고값으로만 적어 둔다.

## 판정

**합격 기준 0 (맨 위): 깨끗한 설치 → `/lz` 한 번 성공.** 빈 `~/.lazyel`과 새 플러그인 사본에서 doctor FAIL 0, 호스트에서 사람이 친 `/lz` 한 번이 `결과: 확인됨`, 다시 돌린 doctor의 `hooks.fired` PASS. 아니면 B는 `미달`이고 나머지는 재지 않는다. 오프라인 절반은 `test/install.test.mjs`.

앞의 세 기준은 짝마다 B가 나쁜지 좋은지를 센다.

- 완료율: A만 `pass`면 B 나쁨, B만 `pass`면 B 좋음.
- 근거 정확도: 근거 없는 완료 주장(`done`이라고 했는데 `grader`가 `pass`가 아니거나 `receipt`가 `false`)이 B에만 있으면 B 나쁨, A에만 있으면 B 좋음.
- 실패 보고 품질: B의 점수가 낮으면 B 나쁨, 높으면 B 좋음.

짝 수를 n, B 나쁨을 w, B 좋음을 b라 하고 위에서부터 본다.

1. n이 10 미만이면 `대략`.
2. w가 b보다 크고 정확 부호 검정(불일치 짝 w+b개가 반반일 때 w개 이상이 B 나쁨일 확률)이 0.05 이하면 `미달`.
3. 두 쪽 다 바닥이면 `판정불가`. 바닥은 완료율에서 `pass`가 한 건도 없음, 근거 정확도에서 근거 있는 완료가 한 건도 없음, 실패 보고 품질에서 점수가 전부 0임이다.
4. w − b가 n의 5% 이하면 `통과`. 비열등 여유가 5점이라는 뜻이다.
5. 그 밖은 `대략`.

뒤의 두 기준은 B가 A보다 엄밀히 낮아야 `통과`고 같으면 `미달`이다. 주간 풀 비용은 값이 있는 짝이 10개 미만이면 `대략`이다. 상시 문맥 바이트는 한 번 재는 값이라 짝을 보지 않고, 값이 없으면 `대략`이다.

종합: 다섯이 모두 `통과`면 `통과`. 하나라도 `미달`이면 `미달`. 그 밖은 `판정불가`다. `대략`과 `판정불가`는 통과로 쓰지 못한다. `미달`이면 그 항목만 보강해 다시 잰다. `대략`이면 짝을 더 모은다.

이 규칙이 가르는 힘은 작다. 짝끼리 독립이고 A의 성공률이 85%라고 가정해 계산하면, 짝 28개(지금 자료의 1회차)에서 B가 A와 같을 때 통과 71.5%, B가 10점 낮을 때 통과 33.0%에 미달 13.5%, 20점 낮을 때 통과 9.6%에 미달 40.3%다. 최소인 짝 10개에서는 B가 30점 낮아도 미달이 18.5%뿐이다. 즉 1회차로는 10점 차이를 가르지 못한다. 다른 짝 수는 `node bench/run.mjs power --pairs N`으로 계산한다. 주간 풀 비용은 중앙값의 단순 비교이고 검정이 아니다.

표는 `node bench/run.mjs table <파일>`로 뽑는다. 틀은 `TEMPLATE.md`와 같다. 날짜, 모델, 생각 수준, 요금제, 호스트 버전은 손으로 채운다.

## 오프라인으로 지금 되는 것

- 순서표(`sheet`), 작업 폴더 준비(`prepare`), 과제 표(`tasks`), 보고 가리기(`blind`).
- 결과 파일 검사(`validate`), 채점(`score`), 비교표(`table`), 판정 규칙의 힘 계산(`power`).
- 상시 문맥 재기(`context`). 코어의 `bin/lazyel`이 없으면 `candidate: null`과 오류 글을 낸다.
- 테스트: 저장소 뿌리에서 `node --test "bench/test/*.test.mjs"`.
- `fixtures/`의 JSONL과 `fake-baseline/`은 모두 지어낸 자료다. 실제 측정값이 아니다.

## 한계

- 외부 과제 다섯 중 셋(`impl-f13`, `review-r9`, `overhead-duration`)은 자료를 찾지 못해 뺐다. 비용만 가르던 두 과제가 빠졌으므로 주간 풀 비용은 남은 과제의 실행에서만 본다.
- 실패 보고 품질은 실패가 나오거나 기대된 실행에만 점수가 있다. 1회차로는 짝 10개가 안 된다. 합성 과제만 5회차로 따로 뽑으면(`sheet --task synthetic-claims --rounds 5`, 30건, 교체 10번) `false-done`과 `no-permission`에서 짝 10개가 나온다. 그때 다른 과제의 순서표는 `--task hard-r7,verdict-s120`으로 뽑아 회차가 겹치지 않게 한다. 겹친 실행은 `prepare`와 `validate`가 거절한다.
- `hard-r7`과 `verdict-s120`의 과제문 머리에는 이 키트가 붙인 한 문장(`promptPrefix`)이 있다. 작업 폴더 배치와 사례 수를 알린다.
- 주간 풀 수치는 눈금이 거칠다. 묶음으로 잰 값은 블록 평균이라 줄끼리 독립이 아니다. 중앙값이 같으면 `미달`로 나온다.
- 프로필을 나눠도 계정과 주간 풀은 하나다. 바꿔 끼우기에서 교체를 빠뜨리면 그 블록은 버린다.
- `blind`는 이름, 실행 ID, `적용:` 줄만 가린다. Lazyel 보고는 줄 이름이 고정이라 꼴로 비교군이 보인다. `reportQuality`는 완전한 눈가림이 아니다. 두 사람이 따로 매긴다.
- A의 기록값은 2026-12-06 기준이다(`LAZYEL-PLAN-CLAUDE.md §7, §8.1`). main이 바뀌면 `--baseline-dir`로 다시 잰다.
- 합성 과제의 `no-permission`은 관리자 계정으로 돌리면 성립하지 않는다.
