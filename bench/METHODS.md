# 방식별 실측 안내

## 목적

과제의 모양과 역할 조합(`key`, 예: hard/implement)마다 어떤 오케스트레이션 방식을 고를지는 `config/method-table.json`의 실측 행으로 정한다. 표에 해당 `key` 기록이 없거나 실행 수가 `config/methods.json`의 `rule.minRuns`(5) 미만이면 `start` 기본값(`small`: `single-flash`, `hard`: `single-pro`, `split`: `single-pro`)으로 시작한다. 이 문서는 `config/methods.json`의 방식을 `bench/tasks.json`의 고정 과제에서 돌려 실측 행을 모으는 명령과 규칙을 적는다.

## 모델과 방식 설정

호출 명령과 자리 대응은 `bench/models.json`에 있다.

- 실행 명령: `/Users/me/work/omp-ultra-test/node_modules/.bin/omp --profile ultra-test --mode json --no-session`
- 자리 대응: `flash-lite` → google-ai-ultra/gemini-3.5-flash-lite, `flash` → google-ai-ultra/gemini-helium, `pro` → google-ai-ultra/gemini-4-neon, `other.second_pass` → google-ai-ultra/gemini-4-carbon
- `flash` 자리는 2026-12-19부터 Gemini Helium이다. `google-ai-ultra/gemini-helium`은 공식 API ID에서 만든 이름이고, omp 프로필에서 실제로 쓰이는지는 [미확인]이다. 그전 실측 행의 `flash`는 google-ai-ultra/gemini-4-hydrogen이다.
- 제한값: `stageTimeoutMin` 25분

방식 목록은 `config/methods.json`에 있다.

- `single-lite`: `execute` (`flash-lite`)
- `single-flash`: `execute` (`flash`)
- `single-pro`: `execute` (`pro`)
- `plan-exec`: `plan` (`pro`) → `execute` (`flash`)
- `plan-exec-verify`: `plan` (`pro`) → `execute` (`flash`) → `verify` (`other.second_pass`)
- `swarm-2`: `plan` (`flash`, `split: true`) → `execute` (`flash`, `workers: 2`) → `merge` (`flash`)
- `pro-swarm-2`: `plan` (`pro`, `split: true`) → `execute` (`flash`, `workers: 2`) → `merge` (`flash`). `swarm-2`와 계획 자리만 다르다
- `swarm-3`: `plan` (`flash`, `split: true`) → `execute` (`flash`, `workers: 3`) → `merge` (`flash`)
- `swarm-board-2`: `plan` (`flash`, `board: true`) → `execute` (`flash`, `workers: 2`) → `verify` (`flash`, `board: true`) → `execute` (`flash`, `workers: 2`, `fix: true`)
- `swarm-board-3`: `plan` (`flash`, `board: true`) → `execute` (`flash`, `workers: 3`) → `verify` (`flash`, `board: true`) → `execute` (`flash`, `workers: 3`, `fix: true`)
- `best-of-2`: `bestOf: 2`, `execute` (`flash`)
- `lite-exec-review`: `execute` (`flash-lite`) → `verify` (`flash`)
- `exec-verify-pro`: `execute` (`flash`) → `verify` (`pro`). 검증자만 다른 모델이다
- `exec-verify-carbon`: `execute` (`flash`) → `verify` (`other.second_pass`). 검증자만 carbon이다
- `grill-exec`: `grill` (`flash`) → `execute` (`flash`)
- `omp-orchestrate`: `execute` (`flash`, `keyword: "orchestrate"`, `subagents: 2`)
- `omp-workflowz`: `execute` (`flash`, `keyword: "workflowz"`, `subagents: 2`)
- `lz-small-plain`: 작은 낮은 위험 일에 `open --plain-small`과 같은 판정을 먼저 하고 `single-flash`와 같은 맨 호출을 보낸다. 해당하지 않는 일은 모델 호출과 채점 없이 건너뛴다.
- `lz-off`: `execute` (`flash`, `lz: "off"`)
- `lz-table`: `execute` (`flash`, `lz: "table"`, `subagents: 2`)
- `lz-off-pro`, `lz-table-pro`: 위 둘을 `pro` 자리로. 보호 자료 과제는 pro 세션에서만 열리므로 `single-pro`와 짝지어 잰다
- `lite-swarm-2`: `plan` (`flash`, `split: true`) → `execute` (`flash-lite`, `workers: 2`) → `merge` (`flash`). 일꾼만 lite
- `carbon-swarm-2`: `plan` (`other.second_pass`, `split: true`) → `execute` (`flash`, `workers: 2`) → `merge` (`flash`). 계획만 carbon
- `pro-swarm-2-verify`: `pro-swarm-2` 뒤에 `verify` (`other.second_pass`)
- `pro-board-2`: `swarm-board-2`에서 지휘자(`plan`)와 검증자(`verify`)를 `pro`로
- `single-carbon`: `execute` (`other.second_pass`)
- `best-of-2-lite`: `bestOf: 2`, `execute` (`flash-lite`)
- `test-first`: `execute` (`flash`, `testFirst: true`)
- `ladder`: `execute` (`flash-lite`, `testFirst: true`) → `execute` (`flash`, `until: "check"`) → `execute` (`pro`, `until: "check"`)
- `ladder-flash`: `execute` (`flash`, `testFirst: true`) → `execute` (`pro`, `until: "check"`)

`testFirst` 단계는 손대기 전에 과제의 규칙을 종료 코드로 가리는 Node 스크립트를 `<작업 폴더>.check/check.mjs`에 쓴다. 실행기가 그 스크립트를 지금 폴더와 원본 사본(`<작업 폴더>.orig`)에서 돌려 `proven`(원본 실패 → 지금 통과) / `failing` / `vacuous`(원본에서도 통과) / `missing` / `tampered`(보관한 원본 사본이 그 뒤에 바뀜)로 판정한다. `proven`은 확인이 두 폴더를 가른다는 뜻이지 과제의 규칙이 지켜졌다는 뜻이 아니다: 작업에만 있는 파일 때문에 원본에서 실패하는 확인도 `proven`이다. `until: "check"` 단계는 `proven`이 아닐 때만 돈다. 결과 줄의 `ladder`가 돈 칸 수(`rungs`/`of`), 끝난 자리(`seat`), 판정(`check`), 이미 `proven`이라 건너뛴 자리 목록(`skipped`, 없으면 `[]`)을 담는다. 건너뛴 칸은 `stages`에 넣지 않으며 토큰은 실제로 돈 칸만 더한다.

## 명령

모든 명령은 저장소 뿌리에서 실행한다. 작업 폴더 뿌리(`--root`)는 저장소 밖 경로를 준다.

### 1. `methods-run`

과제와 사례, 방식 목록을 받아 순서대로 실행하고 결과 JSONL과 원장 JSONL에 한 줄씩 남긴다. 이미 결과 파일에 같은 `(task, case, method, round)` 조합이 있으면 건너뛴다.

- `--task`: 과제 id (`bench/tasks.json` 기준)
- `--case`: 사례 id 목록(쉼표 구분) 또는 `all`
- `--method`: 방식 id 목록(쉼표 구분 또는 옵션 반복)
- `--round`: 1 이상 정수 회차
- `--root`: 작업 폴더 뿌리. 실제 폴더는 `<root>` 아래 `<method>` 경로에 `arm` `'C'`로 만든다
- `--results`: 결과 JSONL 경로
- `--ledger`: 단계 호출 원장 JSONL 경로
- `--models`: 모델 설정 JSON 경로(기본 `bench/models.json`)
- `--max-concurrent`: 동시에 띄울 수 있는 최대 모델 프로세스 수(기본 `2`). `swarm-3`처럼 3개가 필요한 방식은 `--max-concurrent 3`을 주지 않으면 사용법 오류(종료 코드 `2`)로 거절한다.
- `--dry-run`: 폴더를 만들거나 모델을 부르지 않고 "caseId | methodId | key | stages"(`workers`/`bestOf` 포함)만 출력한다
```
node bench/run.mjs methods-run --task hard-r7 --case all --method single-lite,single-flash,single-pro,plan-exec,plan-exec-verify --round 1 --root /tmp/lz-bench --results bench/runs/methods-hard-r7.jsonl --ledger bench/runs/methods-ledger.jsonl
```

### 2. `methods-table`

하나 이상의 결과 JSONL 파일을 합쳐 `key`와 `method`로 묶은 뒤 통과 수, 전체 수, 토큰 중앙값, 소요 시간 중앙값, 호출 수 중앙값, 완료 주장 수, 거짓 완료 수, 최대 동시 실행 수(`conc`, `concurrency`가 없는 줄은 `1`)를 표로 출력한다. `--write`를 주면 입력 파일 경로들(저장소 뿌리 기준 상대 경로, 쉼표 구분)을 `source`에 적어 `config/method-table.json`을 다시 쓴다.

계단 방식(`ladder` 키가 있는 줄)이 하나라도 있으면 뒤에 `계단:` 섹션을 이어서 출력한다. `(key, method)` 묶음마다 통과 수(`pass/n`), 끝난 칸(`flash-lite`, `flash`, `pro`, 그 밖의 자리 순, 1건 이상만), 확인 판정(`proven`, `failing`, `vacuous`, `missing` 중 1건 이상만), 거짓 증명 수(`check === 'proven'`인데 `grader === 'fail'`), 토큰 중앙값을 한 줄로 적는다.

```
node bench/run.mjs methods-table bench/runs/methods-hard-r7.jsonl bench/runs/methods-easy-e12.jsonl bench/runs/methods-split-s6.jsonl --write
```

### 3. `ledger`

원장 JSONL을 읽어 `model`별 `calls`, `tokens`, `wallSec` 합계와 전체(`overall`) 합계를 출력한다.

```
node bench/run.mjs ledger bench/runs/methods-ledger.jsonl
```

## 단계 프롬프트와 계획 전달

`bench/lib/methods-run.mjs`의 `stagePrompt`가 단계마다 과제문 뒤에 지시를 붙인다.

- `execute` (계획·자문자답 없음): 과제문을 그대로 넘긴다.
- `grill`: 애매한 곳을 질문 3개 이내로 적고 파일을 읽어 스스로 답하라는 지시를 붙인다(파일 수정 없음).
- `execute` (`grill` 뒤): 과제문 뒤에 `## Self-check before work`와 `grill` 응답을 붙인다.
- `plan`: 파일 수정 없이 번호 매긴 계획(바꿀 파일, 순서, 확인 방법)만 답하라는 지시를 붙인다. `split: true`이면 겹치지 않는 파일 조각 최대 5개를 ```` ```json {"pieces":[{"title":...,"files":[...],"brief":...}]} ``` ```` 블록으로만 답하도록 지시한다.
- `execute` (계획 있음): 앞 `plan` 단계의 마지막 응답 텍스트를 `plan` 변수로 받아 과제문 뒤에 붙인다.
- `execute` (`workers: N`): `parsePieces`로 나눈 조각을 round-robin으로 N개 묶음으로 배분해 `## Your part` 지시와 함께 같은 폴더에서 N개 프로세스를 동시에(`execAsync`) 띄운다. 조각이 없거나 2개 미만이면 단일 일꾼으로 전체 과제를 돌리고 `fallback: 'no pieces'`를 남긴다.
- `merge`: 병렬 일꾼이 바꾼 조각 제목 목록을 알리고 전체 확인 명령을 돌려 조각 사이 이음새만 고치도록 지시한다.
- `verify`: 앞 단계가 끝난 같은 작업 폴더에서 다른 모델이 과제문 규칙과 결과를 대조해 틀린 부분만 고치고 나머지는 건드리지 말라는 지시를 붙인다.
- `bestOf: N`: `<root>/<method>` 아래 별도 폴더 N개(`round*10+i` 회차)를 준비해 전체 단계를 동시에 실행하고 각자 채점한다. 결과 줄은 하나만 남기며 통과한 시도 중 토큰이 가장 적은 것(없으면 첫 번째)을 고르고 `tokens`·`calls`는 전체 시도 합계, `wallSec`는 가장 긴 시간을 적는다.
- 그 밖의 `part`: `Stage: <part>` 한 줄을 붙인다.


## `swarm-board` (`swarm-board-2`, `swarm-board-3`)

`swarm-2`/`swarm-3`과 나란히 비교하기 위한 지휘자 + 이름 붙은 일꾼 + 게시판 + 검증자 방식이다.

### 흐름

1. **지휘자 (`plan`, `board: true`)**: 준비된 사례 폴더에서 파일 수정 없이 과제를 `N`개 이하의 겹치지 않는 조각으로 나누어 ```` ```json {"workers":[{"name":"@mod-a","owns":[...],"mustNotTouch":[...],"brief":"...","done":"..."}]} ``` ```` 블록으로 답한다. 유효한 JSON이 없거나 일꾼이 2명 미만이면 단일 일꾼으로 전체 과제를 돌리고 `fallback: 'no split'`을 남긴다.
2. **게시판 기록**: 지휘자가 준 각 일꾼의 과업(`owns`, `mustNotTouch`, `brief`, `done`)을 `board.jsonl`에 `from: "@conductor"`로 올린다.
3. **일꾼 병렬 실행**: 각 일꾼은 `<folder>.<name>` 복사본 폴더에서 동시에(`--max-concurrent` 한도 내) 자기 과업만 수행한다. 끝나면 마지막 응답(최대 1,500자)을 `to: "@conductor"`로 게시판에 남긴다.
4. **검증자 (`@verifier`, `verify`, `board: true`)**: 원본 폴더의 새 복사본(`<folder>.@verifier`) 위에 각 일꾼 복사본의 `owns` 파일만(`mustNotTouch` 제외) 덮어쓴 뒤, 원본과의 `git diff --no-index` (최대 20,000자)를 프롬프트에 넣고 프로젝트 테스트를 돌려 ```` ```json {"issues":[{"to":"@mod-a","text":"..."}]} ``` ```` 블록으로 답한다(파일 수정 없음). 각 지적은 게시판에 올라간다.
5. **수정 회차 (`fix: true`, 최대 1회)**: 지적을 받은 일꾼만 자기 복사본에서 해당 지적을 받아 동시에 한 번 더 돌고 `owns` 파일을 다시 합친다. 지적이 없으면 수정 회차를 건너뛴다(`fixRounds: 0`).
6. **최종 합치기와 채점**: 지휘자는 코드를 쓰지 않는다. 실행기가 모든 일꾼의 `owns` 파일을 원래 사례 폴더에 덮어쓴 뒤 채점기를 돌린다.

### 게시판 파일 (`board.jsonl`)

실행기는 일꾼 복사본 바깥인 실행 부모 폴더(`dirname(folder)/board.jsonl`)에 `{ ts, from, to, text }` 줄을 기록한다. 일꾼끼리는 직접 메시지를 주고받지 않고(`from`/`to`에 일꾼-대-일꾼 줄이 없음) 모든 통신이 `@conductor` 또는 `@verifier`를 거쳐 실행기 단일 기록자로만 쓰인다.

`swarm-board-N` 결과 줄에는 기존 키 외에 `board`(상대 경로), `workers`, `issues`, `fixRounds`(`0` 또는 `1`), `concurrency`가 기록된다.

### `swarm-2` 대비 측정 대상

- `swarm-2`는 같은 폴더를 공유하고 사후 `merge` 단계에 의존하는 반면, `swarm-board-2`/`swarm-board-3`는 복사본 격리와 `owns`/`mustNotTouch` 강제 병합, diff 기반 `@verifier` 검증, 지목된 일꾼 대상 단일 수정 회차를 쓴다.
- 같은 과제(`split-s6` 등)에서 통과율·거짓 완료(`falseDone`) 개선 폭 대비 추가 토큰·시간(`issues`, `fixRounds` 빈도 포함)을 직접 비교할 수 있다.
## CLI 내장 멀티에이전트 (`omp-orchestrate`, `omp-workflowz`)

에이전트 CLI 자체의 다중 에이전트 모드를 우리 오케스트레이션 방식과 비교하기 위한 두 방식이다.

- `omp-orchestrate`: 프롬프트 첫 줄에 단독 단어 `orchestrate`를 넣어 CLI가 `task` 서브에이전트를 띄우게 한다.
- `omp-workflowz`: 프롬프트 첫 줄에 단독 단어 `workflowz`를 넣어 CLI가 `eval` 커널에서 에이전트를 구동하게 한다.
- 두 방식 모두 `seat: "flash"`, `subagents: 2`이며 부모와 서브에이전트는 같은 모델을 쓴다.

### 실행 인자와 토큰 집계

- 실행기는 모든 모델 호출(모든 단계·일꾼·검증자·best-of·board swarm)마다 작업 폴더 밖 `<folder>.omp-sessions/<n>`(호출당 순번)을 새로 만들고 `models.command`의 `--no-session`을 `--session-dir <folder>.omp-sessions/<n>`으로 바꿔 실행한다(`--no-session`과 달리 부모와 모든 서브에이전트 세션이 파일로 기록된다).
- `subagents`가 설정된 단계만 `<folder>.omp-config.yml`(`task:\n  maxConcurrency: <subagents>`)을 만들어 `--config`로 넘기며, `subagents`가 없는 단계는 `--config` 파일을 만들거나 넘기지 않는다(서브에이전트 한도는 CLI 기본값을 그대로 따른다).
- 단계·원장의 `tokens`와 `calls`는 표준 출력(`stdout`)이 아니라 `sumSessionDir`이 해당 호출의 `<folder>.omp-sessions/<n>` 아래 모든 `*.jsonl`(단 `changes.jsonl` 제외)에서 `message.role === 'assistant'` 줄을 읽어 합산한 값이며, `stdout` 파싱은 `finalText`에만 쓴다.
- `stopReason: 'error'`의 `errorMessage`도 세션 파일에서 수집해 `rateKind` 검사에 포함하므로 서브에이전트 안의 429/403 오류도 즉시 중단(`QUOTA`)된다.
- 모든 단계·원장 기록에 `sessions`(세션 파일 수 = 부모 1 + 실제 시작된 서브에이전트 수)가 남으며, `subagents`가 설정된 단계는 세션 파일이 2개 이상이면 `concurrency`가 `subagents` 한도, 1개 이하이면 `1`이다. `--max-concurrent`도 `subagents` 수를 함께 검사한다.

## `/lz` 끝단 (`lz-off`, `lz-table`)

Lazyel의 `/lz` 절차 자체를 `methods-run` 안에서 끝까지 재기 위한 두 방식이다.

이 둘과 견주는 맨몸 대조군(`plain-omp`)은 기존 `single-flash`다. Lazyel 스킬·규칙·훅 없이 과제문만 `lz-off`/`lz-table`과 같은 모델(`flash`)로 한 번 호출하므로 별도의 `plain-omp` 방식은 두지 않는다.

문샷 A2의 `lz-small-plain`은 모델 호출 전에 실행기가 코어로 분류한다. 통과하면 `/lz` 접두사·스킬 주입·Lazyel 확인 기록 없이 기존 과제문 그대로 한 번 호출한다. `single-flash`와 같은 사례·회차에서 토큰 중앙값 비율(목표 ≤1.0)과 통과율을 비교한다. 이 비교는 호스트가 스킬을 먼저 읽고 CLI를 부르는 첫 턴의 비용을 재지 않는다.

```
node bench/run.mjs methods-run --task easy-e12 --case all --method single-flash,lz-small-plain --round 1 --root /tmp/lz-bench-a2 --results /tmp/lz-bench-a2.jsonl --ledger /tmp/lz-bench-a2-ledger.jsonl
```

### 흐름

1. **격리된 Lazyel 홈**: 실행기가 작업 폴더 밖(`<folder>.lazyel-home/`)을 새로 만들고 `config.json`에 `{"lz": {"auto": "<off|table>"}}`만 적어 자식 프로세스 환경 변수 `LAZYEL_HOME`으로 넘긴다. 사람이 없는 비대화형(`-p`) 호출이므로 `LAZYEL_HEADLESS=1`도 함께 넘겨 무거운 일의 확인 질문에서 멈추지 않고 기본값 `proceed`로 넘어가게 한다. 헤드리스 omp에는 호스트 훅이 없어 세션 모델을 모르므로, 그 호출에 넘긴 `--model` 값을 `LAZYEL_SESSION_MODEL`로도 넘긴다(출처 `launcher-declared`; 보호 자료 과제는 pro 등급 모델일 때만 열린다). 빈 폴더 `<folder>.lazyel-addons/`를 `LAZYEL_ADDONS_DIR`로 넘겨 저장소 옆의 동반 플러그인 클론이 분류에 끼지 않게 한다(코어만 잰다). 2026-12-10 hard-r7 lz 실측은 이것 없이 돌아 형제 `lazyel-forensic`의 `evidence` 신호가 H-RES-02·H-RES-03을 보호 자료로 만들었다(H-RES-01은 코어의 `.env` 경로 신호로도 보호 자료다).
   - `lz-off`: `lz.auto: "off"`(단독 실행, `--config` 없음).
   - `lz-table`: `lz.auto: "table"`(방식 표가 서브에이전트를 줄 수 있음, `subagents: 2`로 `--config`에 `task.maxConcurrency: 2`를 함께 전달).
2. **스킬 주입과 프롬프트**: 실행기가 작업 폴더 밖(`<folder>.lz-skill.md`)에 `skills/lz/SKILL.md`를 복사하면서 CLI 경로 줄을 이 저장소 `bin/lazyel`의 절대 경로(`node "<abs>/bin/lazyel"`)로 바꾼 뒤 `--append-system-prompt <file>`로 붙이고, 프롬프트는 `/lz <과제문>`으로 넘긴다.
3. **실행 기록 수집과 이동**: 호출이 끝나면 작업 폴더 안 `.lazyel/runs/*/report.md`(가장 최근 것)에서 `결과: ` 뒤 단어(`확인됨`, `실패`, `판정불가`, 보고서가 없으면 `null`)를 `lzOutcome`으로, `run.json`의 방식 값을 `lzMethod`로, 기록된 단계 수를 `lzStages`로 읽는다. 채점기가 `.lazyel` 디렉터리에 영향받지 않도록 채점 전에 `.lazyel`을 `<folder>.lazyel-record/`로 옮긴다.
4. **결과 줄과 요약 표**: 결과 JSONL 줄에는 `lzOutcome`, `lzMethod`, `lzStages`, `lzFalseDone`(`lzOutcome === '확인됨' && grader === 'fail'`), `hooks: false`가 추가된다. `methods-table`은 `lz` 방식에 대해 `확인됨`/`실패`/`판정불가`/`none` 건수와 `lzFalseDone`을 함께 출력한다.

### 한계

- 이 벤치 실행기의 호스트는 Antigravity가 아니라 `bench/models.json`의 에이전트 CLI이므로 Lazyel 호스트 훅이 돌지 않는다(스킬 본문과 `bin/lazyel` CLI만 돈다).
- 그 결과 삭제 가드(`PreToolUse` 등)가 동작하지 않고, 세션 모델 마커가 남지 않아 실행 모델이 `모름`으로 기록되며, 보호 게이트도 닫힌 채로 남는다. 결과 줄에 `hooks: false`로 이 조건을 고정 기록한다.

## 동시 실행과 429/403 즉시 중단 규칙

`methods-run`은 `child_process.spawn` 기반 비동기 실행기(`execAsync`)로 `workers: N`과 `bestOf: N`을 동시에 돌린다. 단계 제한 시간은 `stageTimeoutMin`(25분)이다. 동시 실행 최대치는 `--max-concurrent`(기본 2)로 제한한다.

호출이 끝날 때마다 에이전트 오류 메시지와 표준 오류(`stderr`)를 검사한다.

- `403`, `PERMISSION_DENIED`, `forbidden`은 거절(`stop`)로 판정한다.
- `429`, `RESOURCE_EXHAUSTED`, `quota`, "rate limit" 중 `month`/`월`이 함께 있으면 `monthly`, 아니면 `burst`로 판정한다.
- 어떤 종류든(`burst`, `monthly`, `stop`) 첫 한도/거절이 나오면 **재시도 없이 즉시 멈춘다**(`QUOTA`). 원장 파일을 읽어 `멈춤: 한도 또는 거절 (<kind>)`와 누적 합계(`calls`, `tokens`, `wallSec`)를 출력하고 종료 코드 `3`으로 끝낸다. 재실행 시 결과 파일에 이미 기록된 `(task, case, method, round)`는 건너뛰고 이어서 돈다.

한 계정에서 여러 벤치 레인을 동시에 돌릴 때는 `bench/models.json`의 `stopFile`(기본 `/tmp/lazyel-stop`)을 공유 정지 신호로 쓴다. `methods-run`은 각 실행 전과 모든 모델 호출(모든 단계·일꾼·검증자·best-of·board swarm) 직전에 정지 파일이 있는지 확인하고, 파일이 있으면 호출 없이 즉시 멈춘다(`methods-run` 사전 확인 시 `멈춤: 정지 파일 (<경로>)` 출력 후 종료 코드 `3`, 실행기 내부에서는 `QUOTA` `kind: 'stop-file'`). 반대로 어느 레인이든 429/403 한도·거절을 만나면 `QUOTA`를 던지기 전에 시각·`task`·`case`·`method`·`kind`를 담은 정지 파일을 만들어 다른 레인도 함께 멈추게 한다.
## 기록 키

### 결과 줄 (`--results`)

| 키 | 설명 |
| --- | --- |
| `task` | 과제 id |
| `case` | 사례 id |
| `method` | 방식 id |
| `key` | 분류기가 뽑은 shape/role 문자열 |
| `round` | 회차 정수 |
| `grader` | 채점 결과 (`pass` 또는 `fail`) |
| `claimed` | 마지막 응답의 완료 주장 여부 (`true` 또는 `false`) |
| `falseDone` | 거짓 완료 여부 (`claimed && grader === 'fail'`) |
| `tokens` | 모든 단계(또는 `bestOf` 전체 시도)의 `tokens` 합계 |
| `wallSec` | 단계 합계(병렬 일꾼·`bestOf`는 가장 긴 실행 시간 기준, 소수 3자리) |
| `calls` | 모든 단계(또는 `bestOf` 전체 시도)의 assistant 응답 수 합계 |
| `concurrency` | 한 번에 동시에 실행된 최대 모델 프로세스 수 (`1`, `workers` 수, 또는 `bestOf` 수) |
| `attempts` | `bestOf` 방식일 때 각 시도의 `{ grader, tokens, wallSec }` 배열 |
| `stages` | 단계별 객체 배열 (`part`, `seat`, `model`, `wallSec`, `calls`, `tokens`, `sessions`, `exit`, `workers`, `fallback`) |
| `ts` | 기록 시각(ISO 8601) |
| `ladder` | 계단 방식일 때 `{ rungs, of, seat, check, skipped }` (`skipped`는 이미 `proven`이라 건너뛴 자리 목록, 없으면 `[]`) |
| `board` | `swarm-board`일 때 `board.jsonl`의 상대 경로 |
| `workers` | `swarm-board`에서 실제 실행한 일꾼 수 |
| `issues` | `swarm-board`에서 `@verifier`가 보고한 지적 수 |
| `fixRounds` | `swarm-board` 수정 회차 수 (`0` 또는 `1`) |
| `lzOutcome` | `lz` 방식일 때 `.lazyel/runs/*/report.md`의 `결과:` 값 (`확인됨`, `실패`, `판정불가`, 또는 `null`) |
| `lzReasons` | `판정불가` 보고에 적힌 사유(최대 8개, 각 240자). 보호·보호 여부 불명 실행은 알려진 사유 분류만, 시작 거절은 관문·중단 사유만 남긴다. 사유 없는 구판 보고나 보고 미생성은 필드를 생략한다. |
| `lzMethod` | `lz` 방식일 때 `run.json`에 기록된 `방식` 이름 (없으면 `null`) |
| `lzStages` | `lz` 방식일 때 남은 단계 확인 기록 수 |
| `lzFalseDone` | `lz` 방식일 때 `lzOutcome === '확인됨' && grader === 'fail'` 여부 |
| `hooks` | `lz` 방식일 때 호스트 훅 활성 여부 (`false`) |
### 원장 줄 (`--ledger`)

재시도를 포함한 모든 모델 호출마다 한 줄씩 추가한다.
계단 방식에서는 각 칸 판정 뒤에도 `{ ts, part: 'check', seat, model, state, exit }` 한 줄을 남긴다(`state`는 `proven`·`failing`·`vacuous`·`missing`, `exit`는 검사 종료 코드 또는 `null`).

| 키 | 설명 |
| --- | --- |
| `ts` | 기록 시각(ISO 8601) |
| `model` | 호출한 모델 이름 |
| `seat` | 자리 이름 (`flash-lite`, `flash`, `pro`, `other.second_pass`) |
| `part` | 단계 이름 (`plan`, `execute`, `verify` 등) |
| `wallSec` | 해당 호출 소요 시간(초, 소수 3자리) |
| `calls` | 해당 호출의 assistant 응답 수 |
| `tokens` | 해당 호출의 총 토큰 수(`totalTokens`) |
| `sessions` | 해당 호출의 세션 파일 수(부모 1 + 시작된 서브에이전트 수) |
| `exit` | 프로세스 종료 코드 |
| `rate` | 한도/거절 판정 (`burst`, `monthly`, `stop`, 또는 `null`) |

## `/lz` 연동

`node bench/run.mjs methods-table <results.jsonl> ... --write`를 실행하면 `config/method-table.json`의 `asOf`, `source`, `rows`를 갱신한다. `lazyel methods` 명령은 이 표와 `config/methods.json`의 `rule`(`minRuns` 5, `margin` 0.05, `stageGain` 0.05)을 출력한다. `/lz` 진입 시 분류기는 `config/method-table.json`을 읽어 `방식:` 줄에 선택된 방식과 선택 근거를 띄운다.

`lib/methods.mjs`의 선택 규칙은 다음과 같다.

1. `n`이 `minRuns`(5) 미만인 방식은 후보에서 뺀다.
2. 일꾼이 둘 이상인 방식(일꾼·서브에이전트·`bestOf`)은 `split` 모양에서만 후보가 되고, 거기서도 `fellBack / n`이 0.5 이상이면 뺀다. `fellBack`은 `methods-table`이 세는, 병렬을 요청했지만 일꾼 하나로 돈 줄 수다(스웜 `no pieces`·`no split`, 서브에이전트 낱말 방식인데 세션 파일 1개). 표의 승자가 이 규칙으로 빠지면 그 이유가 `방식` 폴백 줄에 남는다.
3. 더 적은 단계의 방식보다 단계 수 차이당 `stageGain`(0.05) 이상 통과율이 높지 않고 토큰 중앙값도 더 크면 뺀다.
4. 남은 후보 가운데 최고 통과율에서 `margin`(0.05) 이내인 것 중 `tokens` 중앙값이 가장 작은 방식을 고른다.
5. `workerCap`이 0이거나 위임 금지면 다단계 방식 대신 단일 단계 후보나 `start` 기본값으로 내린다.

## 한계

- 채점은 과제(`bench/tasks.json`)가 지정한 자체 채점기(`grader`)의 종료 코드 `0` 여부만 본다. 대화 확인 기록(`receipt`)이나 실패 보고 품질(`reportQuality`)은 매기지 않는다.

## 합성 과제 묶음 (`easy-e12`, `split-s6`)

어려운 과제(`hard-r7`) 외에 작은 일(`small`)과 나눠지는 큰 일(`split`)을 재기 위해 `bench/corpus/` 아래에 합성 과제 두 묶음을 둔다. 두 묶음은 `bench/tasks.json`에 `"methodsOnly": true`로 등록되어 있어 `methods-run`에서만 쓰며 짝 비교 순서표와 README 표에는 넣지 않는다.

- `easy-e12` (`E-01` ~ `E-12`): 작은 Node 프로젝트의 파일 하나를 고치는 쉬운 과제 12건(off-by-one·경계 비교·입력 검증·기본값 버그 수정, 출력 문자열 수정, 주석 명세 기반 함수 구현, 코드와 어긋난 `README.md` 한 줄 수정).
- `split-s6` (`S-01` ~ `S-06`): `src/` 아래 독립 모듈 3~5개를 주석 명세대로 구현하고 모듈별 `test/<모듈명>.test.mjs` 테스트까지 작성하는 과제 6건. 숨은 채점기는 모든 모듈의 동작과 작업자가 만든 `node --test` 통과를 함께 검사한다.

채점기 자체를 검증하려면 아래 명령을 돌린다(빈 `fixtures/` 실패, `expected/solution/` 덧씌움 통과).

```
node bench/corpus/validate.mjs
```

실측 명령:

```
node bench/run.mjs methods-run --task easy-e12 --case all --method single-lite,single-flash,single-pro --round 1 --root /tmp/lz-bench --results bench/runs/methods-easy-e12.jsonl --ledger bench/runs/methods-ledger.jsonl
node bench/run.mjs methods-run --task split-s6 --case all --method single-flash,single-pro,plan-exec,plan-exec-verify,swarm-2,best-of-2,grill-exec --round 1 --root /tmp/lz-bench --results bench/runs/methods-split-s6.jsonl --ledger bench/runs/methods-ledger.jsonl
```
