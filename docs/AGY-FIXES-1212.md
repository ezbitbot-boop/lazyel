# 안티 2라운드 검토(AGY-REVIEW-2) P0 재현·수정 기록 · 2026-12-12

- 대상: `~/lazyel-agy-review/AGY-REVIEW-2.md` 1장(1라운드 P0 1~5, 6-a, 6-b)과 2-1장(신규 P0 5건). 작업 중 들어온 실기 차단 3건(agy 대화 ddc70960, f888445d, 9f556251)도 같이 다뤘다.
- 기준: `eba8638`. 브랜치 `saessak/agy-fixes`, 커밋 8개(이 문서 포함). push하지 않았다.
- 방법: 항목마다 실패하는 시험으로 먼저 재현한 뒤 고쳤다. 재현은 됐지만 결함이 아니거나 주인 결정이 걸린 것은 고치지 않고 근거를 적었다.
- 시험: 전체 `node --test` 908건 중 906 통과, 2 건너뜀, 실패 0(공유 잠금 `/tmp/saessak-rapid-suite.lock`, 21.8초). 기준은 873건 중 871 통과였다.
- `lazyel doctor` FAIL 0 / WARN 2(`safety.static` PASS: 코어 소스에 네트워크·반복 타이머 없음). 상시 문맥 1,574 B(상한 2,500 B, 변화 없음). 허용 훅 20 B.
- 호스트(agy) 실기는 돌리지 않았다. 아래 "확인하지 못한 것"에 적었다.

## 1. 요약

| # | 항목 | 재현 | 처리 | 커밋 |
|---|---|---|---|---|
| 실기 A | 폴더를 `@[경로]`로 멘션만 하면 open 뒤 모든 명령 거절(교착) | 됨 | 고침 | `ce681fd` |
| 실기 B | `node -e '…// 주석…'` 거절 | 됨 | 고침 | `38d42c8` |
| 실기 C | 실행 기록을 읽기만 하는 `for` 반복문 거절 | 됨 | 고침 | `acfa494` |
| 실기 D | `/lz-research`가 보고서를 쓰고도 `실패` (원인 4개) | 4개 모두 됨 | 고침 | `dc3809b` |
| 1 | `literalApproval()` 정규식 | 됨 | 고침 | `27fc6b0` |
| 2 | `--final-done` 지문 불일치·이중 승인 | 됨 | 고침 | `27fc6b0` |
| 3 a~d | 판정 뒤에 도는 감사(stubs·structure·effect-claims·artifacts) | 됨 | 고침 | `442eb42` |
| 3 e | 단계 확인 기록 누락이 `확인됨` | 됨 | 안 고침(의도된 동작) | — |
| 4 | PreToolUse `{"decision":"allow"}` 20 B | 됨 | 안 고침(계약상 `allow`가 맞음) | `698d24c`(결정 문서만) |
| 5 | `unread-root` 오탐(HOME·homedir 읽기) | 됨 | 안 고침(주인 재합의 필요) | — |
| 5 | 다중 `/lz` 인용 오탐 | 됨 | 고침 | `27fc6b0` |
| 6-a | `write_file("../outside")` 통과 | 됨 | 고침(묻기) | `27fc6b0` |
| 6-a | 닫힌 `.lazyel/` 변조 통과 | 됨 | 고침 | `27fc6b0` |
| 6-a | 훅의 CLI 명령 7개 누락 | 됨 | 고침(목록 단일화는 안 함) | `27fc6b0` |
| 6-b | `small` + `lz.intent` → 의도 카드 없음, `cli.mjs` 조기 `return 1` | 됨 | 안 고침(의도된 동작) | — |
| 2-1 | `exists.mjs` 미추적 파일 누락, `~~~` 울타리 | 됨 | 고침(범위를 좁혀서) | `698d24c` |
| 2-1 | `redact.mjs` 저장 경로·URL 자격증명 | 됨 | 고침(커밋 전 비밀 검사 K03은 안 함) | `698d24c` |
| 2-1 | `policy-source.mjs` `./` 미탐지·보호 실행 게이트 건너뜀 | 됨 | 고침 | `698d24c` |
| 2-1 | `match.mjs` 앞경계·Windows `\`·영어 어미 | 됨 | 고침(파일 이름 조각은 그대로) | `698d24c` |
| 2-1 | `check-env` 인라인 프리로드 | 됨 | 고침(코드를 싣는 것만 거절) | `698d24c` |
| P1 | `injection.mjs`·`cover.mjs`·`sweeping.mjs` | 안 봄 | 안 함 | — |

## 2. 실기 차단

### A. 멘션만 한 폴더에서 교착 (대화 ddc70960) — `ce681fd`

- 재현: 훅 입력에 `cwd`·`workspacePaths`가 없고 열린 실행이 있을 때, 기록된 세 명령(`cd <폴더> && node src/cli.js overdue && …`, `cd <폴더> && python3 -c '…'`, 다시 `@[…] 진행해라` 뒤의 `cd <폴더> && node src/cli.js overdue --today …`)이 모두 `작업 폴더를 모른다`로 deny.
- 실기 기록에서 본 것: `run_command` 인자는 `CommandLine`·`WaitMsBeforeAsync`·`toolSummary`뿐이다. `Cwd`가 없다. 모델은 매번 `cd <절대 경로> &&`로 시작한다. 그래서 `Cwd`만 보는 규칙으로는 명령마다 승인 창이 뜬다.
- 수정(`lib/hooks.mjs`):
  - 줄이 `cd <실행 폴더나 그 안> &&`로 시작하거나, `Cwd`가 그 폴더이거나, 이번 입력의 `@[경로]`가 그 폴더를 가리키면 작업 공간을 연 것과 같은 관문으로 판정한다.
  - 셋 다 아니면 실행 폴더에서 도는 것으로 놓고 판정한 뒤, 통과할 것만 `ask`로 바꾼다. 삭제 방지·실행 기록·Lazyel 홈·보호 자료의 deny는 그대로 선다.
  - 멘션만 있는 줄은 삭제 방지에 폴더를 주지 않는다. `rm -rf <상대 경로>`는 사람에게 묻는다.
  - 파일 쓰기: 대상의 실제 위치(링크를 따라간 뒤)가 실행 폴더 안이고 보호 이름이 아니면 평소 관문으로 보낸다. 폴더 밖·링크 탈출·보호 이름은 deny를 유지한다. 점으로 시작하는 폴더(`.github/…`)는 이제 통과한다.
  - 같이 고친 것: 홈 경로 판정이 아직 없는 파일을 상위 폴더로 확정한다. 홈으로 가는 링크 아래 새 파일이 홈 보호를 비켜 가던 구멍이다.
- 설치본 핫픽스와의 차이: 핫픽스는 `Cwd`만 본다. 저장소 판은 `cd` 머리와 멘션도 본다. `unknownCwd` 문구는 핫픽스와 같고 끝에 `cd "<그 폴더>" &&` 안내 한 문장을 붙였다.
- 시험: `test/unknown-workspace.test.mjs` 4건(먼저 4건 모두 실패). `test/hooks.test.mjs`의 'agy without cwd' 두 시험은 기대값을 deny에서 ask 또는 "작업 공간을 연 것과 같은 답"으로 바꿨다.

### B. `//` 주석을 루트로 읽음 (대화 f888445d 69단계) — `38d42c8`

- 사유 원문: `읽을 수 없는 명령이 홈, 루트, 보호 폴더를 가리킨다 (unreadable command names a root): //`.
- 원인: `rootNamed()`가 `/` 하나에는 "따옴표로 싸였거나, 옵션 뒤이거나, 줄 끝일 때만 경로"라는 판정을 쓰는데 `//`에는 쓰지 않았다.
- 수정(`lib/guards/destructive.mjs`): 슬래시만으로 된 낱말에 같은 판정을 쓴다. `rmSync('//')`, `--dir //`, 줄 끝의 `//`는 계속 deny.
- 시험: `test/agy-review-guards.test.mjs`.

### C. 실행 기록을 읽는 반복문 거절 (대화 f888445d 17단계) — `acfa494`

- 재현: `for d in .lazyel/runs/*; do cat "$d/brief.md" …; done` → `실행 기록(.lazyel)은 lazyel 명령만 쓴다`.
- 원인: 반복문 머리(`d in .lazyel/runs/*`)를 기록 경로를 넘겨받은 프로그램으로 읽었다.
- 수정(`lib/hooks.mjs` `withoutReadLoops`): 줄의 모든 명령이 읽기이고 파일로 가는 출력이 없을 때만 머리를 뺀다. `rm -rf "$d"`, `> "$d/run.json"`, `node fix.js "$d"`는 계속 deny.
- 시험: `test/agy-review-hooks.test.mjs` 'a loop that only reads the run record…'.

### D. `/lz-research` 실패 (대화 9f556251) — `dc3809b`

| 원인 | 재현 | 수정 |
|---|---|---|
| ① 조사 문서의 식별자 244개를 `코드에서 못 찾음`으로 적고, `lazyel lint`가 바깥 경로 37개로 종료 1 | 조사 실행에서 같은 문서 → `doc-symbols` 되돌림, `lint` 종료 1 | 조사 실행은 보고 때 문서 식별자를 작업 폴더 코드에서 찾지 않는다. 그 실행 안의 `lint`는 없는 이름을 보여 주되 종료 코드에 넣지 않는다. 슬롭·구조는 그대로 실패한다 |
| ② `invoke_subagent` 거절(`기본은 서브에이전트 0개`) | `research-verify` 실행에서 1개 요청 → deny. 같은 실행의 open 출력은 `서브에이전트는 1개까지`였다 | `stage research`를 기록한 뒤에는 감사 서브에이전트 1개를 `lz.workers`와 무관하게 허용한다. 2개, `swarm`, `define_subagent`는 계속 deny |
| ③ `gh api -X GET search/repositories -f q=…` 거절 | 게시 관문 deny | GET을 명시한 `gh api`는 읽기로 본다. 필드만 있고 GET이 없거나, 쓰기 메서드나 `--input`이 있으면 전처럼 게시 |
| ④ `시작 상태에서 돌리지 못했다` | 실기 기록의 둘째 브리프가 `시작 상태 확인: 열 때와 작업 폴더가 달라 돌리지 않았다`. 시험은 같은 조건의 일반 실행이 `skipped`를 내는 것과 대조한다 | 조사 실행에는 시작 상태 확인을 돌리지 않는다 |

- "조사 실행"의 기준(`researchRun`): 방식이 `research-verify`이거나 산출물 분류가 `research`.
- 시험: `test/agy-research.test.mjs` 5건.

## 3. 1장 (1라운드 P0)

### 1. `literalApproval()` — `27fc6b0`

- 재현: 스킬이 가르치는 `open … - <<'LZ_TASK'`, `--done "npm test && node --test"`, `--done="node --test"` 모두 `shownChecks` 없음. 사전 승인된 검사도 heredoc 꼴이면 `ask`.
- 수정: 줄 전체 문자 집합 대신 낱말 단위로 본다. 맨 낱말과, 안에 `$`·백틱·역슬래시·`%`·`^`·`!`가 없는 따옴표 문자열만 허용한다. 따옴표 친 꼬리표의 heredoc 하나를 허용하되 본문이 마지막 줄에서 끝나야 한다.
- 넓히면서 같이 막은 것: 앞에 붙은 대입(`NODE_OPTIONS=… node <cli>`)과 `env`, `node -r./x.js <cli>`, `--expect=`, `--workspace=`. 이 가운데 `env`가 앞에 붙은 줄은 기준에서 사전 승인으로 그냥 통과했다(시험 첫 실행에서 `allow`로 확인).
- 시험: 'P0-1: the skill's own open forms…'(6꼴 + 사전 승인 2꼴), 'P0-1: a line the shell may change…'(15꼴).

### 2. `--final-done` — `27fc6b0`

- 재현: open에서 `--done`만 보이고 지문이 어긋나 첫 `check`에서 다시 묻는다. 한 번 돌린 뒤의 `finish`는 묻지 않는다(검토서의 "check/finish 모두"는 첫 check까지만 맞다).
- 무승인 실행은 재현되지 않았다. 최종 검사는 기준에서도 첫 check 때 사람에게 보였다. 결함은 이중 승인이다.
- 수정: 훅이 `--final-done`을 뽑아 브리프 승인 문구에 `마지막 확인에서만:`으로 보이고, CLI와 같은 순서·꼴로 지문을 만든다. 고정 승인된 `--done` 옆의 승인 안 된 `--final-done`은 open에서 묻는다(기준에서는 묻지 않고 넘어갔다).
- 시험: 'P0-2: …' 2건.

### 3. 판정 뒤에 도는 감사 — `442eb42`

- 재현: 3-a~3-d 모두 `결과: 확인됨`으로 닫혔다(`test/agy-review-outcome.test.mjs`가 먼저 5건 실패).
- 수정: `reportRun`이 감사를 판정 전에 돌린다. 치명 항목이 있으면 한 번 되돌리고(상태 `gate`, CLI 종료 4), 그대로 다시 보고하면 이름을 적고 `판정불가`로 닫는다.

| 감사 | 판정에 들어가는 것 | 전처럼 목록에만 남는 것 |
|---|---|---|
| stubs | `not implemented`류, 빈 `catch {}`, `@ts-ignore`·`@ts-nocheck`·`# type: ignore` | `TODO`·`FIXME`, 린트 예외(`eslint-disable`, `noqa` 등), `@ts-expect-error` |
| structure | 깨진·빈 JSON, 닫히지 않은 코드 울타리 | 표 칸 수, 빈 링크·제목 |
| effect-claims | 확인 기록 없는 커밋·푸시·머지·배포 주장 | — |
| artifacts | 만들었다고 한 파일이 없음, 비었거나 실행 전부터 있던 증거 파일 | 증거 파일이 아닌 빈 파일(`__init__.py`), 지웠다·옮겼다는 줄의 경로 |

- 3-e(단계 확인 기록): 고치지 않았다. `test/run.test.mjs`가 "완료 확인이 통과했으면 단계 확인 기록 누락은 판정을 뒤집지 않는다"를 고정하고 있고, `research-verify`만 예외로 둔 것이 지금 설계다.
- 비-git 작업 폴더의 신규 파일 감사(교정 C3)는 하지 않았다.
- 기존 시험 4개(`stubs`, `structure`, `effect-claims`, `artifacts`)는 보고를 두 번 부르도록 고쳤다.

### 4. PreToolUse `allow` — 코드 변경 없음

- 재현: 열린 실행 없이 `run_command`·`write_file`·`read_file` 모두 `{"decision":"allow"}` 20 B.
- 공식 훅 문서(https://antigravity.google/docs/hooks, 2026-12-12 읽음): `decision`은 필수. `allow`는 "다음 훅이나 기본 정책에 넘긴다". 승인 생략은 별도 값 `auto_approve`.
- 판정: 결함이 아니다. `{}`는 필수 필드가 빠진 답이라 문서가 정한 동작이 없다. 20 B는 `budget.hooks` 상한 안이다.
- 한 일: `docs/decisions/pending/allow-vs-empty.md`에 이 확인을 적고 추천을 A(지금대로)로 바꿨다.

### 5. `unread-root`와 다중 `/lz`

- `unread-root`: `node -e "console.log(process.env.HOME)"`, `os.homedir()`, `expanduser('~')` 모두 deny로 재현된다. 고치지 않았다. `docs/decisions/destructive-guard-allowlist.md`(리뷰 1·2회차 우회 뒤 확정)와 그 시험 3건이 이 동작을 고정하고, 교정 C1이 완화에 주인 재합의를 요구한다. 읽기 전용인지 판정하려면 인라인 코드를 읽어야 하는데, 그 문서가 버린 방식이 바로 그것이다.
- 다중 `/lz`(`27fc6b0`): `비교:\n- /lz A\n- /lz B`에서 `read_file`이 deny. 메시지의 첫 줄이 `/lz` 항목일 때만 묶음으로 본다. 실제 묶음(`19) /lz …\n20) /lz …`)은 계속 deny. 인용 목록에서 `open`을 부르면 전처럼 `force_ask`다.
- 약해진 점: "다음 둘을 해 줘:\n1) /lz A\n2) /lz B"처럼 앞줄이 있는 묶음은 훅이 막지 않는다. 상시 규칙 R5와 `open`의 `force_ask`가 남는다.

### 6-a. 파일 쓰기와 실행 기록 — `27fc6b0`

- 작업 폴더 밖 쓰기: 열린 실행 중 파일 도구의 대상이 작업 공간 루트들과 호스트의 `artifactDirectoryPath` 밖이면 `ask`. deny가 아니라 ask인 것은 사람이 밖에 쓰라고 시킨 일을 막지 않기 위해서다. 셸의 `echo x > ../outside`는 기준과 같이 통과한다(고치지 않았다).
- 닫힌 기록: 파일 도구는 `.lazyel/runs/**`·`.lazyel/open.json`을 실행이 없어도 쓰지 못한다. 셸로 바꾸거나 치우는 줄은 `ask`. `.lazyel/verify.md`는 실행 밖에서 전처럼 쓸 수 있다.
- 이것은 기존 시험의 "실행이 없으면 그 폴더는 그냥 폴더"를 뒤집는다(`test/hooks.test.mjs` 592행 근처 두 줄을 고쳤다). 주인이 보실 변경이다.
- 명령 7개(`refactor`, `distill`, `scenario`, `local-review`, `vaccinate`, `quality`, `transplant`)를 `CLI_COMMANDS`에 넣었다. 목록을 CLI와 한곳에서 만들도록 묶는 일은 하지 않았다.

### 6-b. `lz.intent` — 코드 변경 없음

- `small` + `lz.intent:true`에서 의도 카드가 없는 것은 [자세한 안내](guide.md#lz)의 의도 카드 설명대로다.
- `cli.mjs`의 조기 `return 1`은 `test/cli.test.mjs` 'opt-in intent triages eight incomplete checks without suggesting escalation or extra work'가 고정한 선택형 W의 동작이다(커밋 `f243cb7`).
- 기본 켜기와 실패 분기는 `saessak/astra`(자동 켬)와 `saessak/partial-k1`(K10) 쪽 일이다.

## 4. 2-1장 (신규 P0) — `698d24c`

- `match.mjs`: `keys/` 같은 폴더 조각이 `monkeys/`·`hotkeys/`에 걸리지 않는다. 역슬래시 경로(`C:\repo\secrets\a.txt`)가 걸린다. 파일 이름 조각(`id_rsa`, `.env`, `credentials.json`)의 앞경계는 그대로 뒀다. 좁히면 `backup_id_rsa`가 보호에서 빠진다. 영어 신호는 `modify→modified`, `copy→copied`, `plan→planning`, `commit→committed`를 잡는다.
- `exists.mjs`: 검토서 제안(`ls-files -o`)은 `test/exists.test.mjs`가 고정한 "미추적 파일은 증인이 아니다"(오늘 새벽 커밋 `34931d7`)와 부딪친다. 그래서 실행이 만든 파일(`tree-open.json`에 없던 비문서 파일)만 증인으로 읽는다. 열 때 이미 있던 미추적 파일은 계속 뺀다. `~~~` 울타리를 건너뛴다.
- `policy-source.mjs`: `./policy.md`를 찾는다(`../`, `/`, `~/`는 계속 뺀다). 보호 자료 실행도 정책 원문 이름을 원장에 적는다. 보호 실행은 열 때, 읽기 승인이 필요한 실행은 `answer proceed` 직후에 초안 표시를 본다. 승인 전에는 읽지 않는다.
- `redact.mjs`: URL의 `user:password@`를 가린다. `run.json`의 업무 글, 브리프의 목표·범위·한도·탈출구, `report --json`을 가린다. 완료 확인 명령은 확인 기록 대조 때문에 원문으로 남아야 하므로, 비밀값이 든 명령은 브리프에서 받지 않는다. 커밋·푸시 전 스테이징 비밀 검사(K03)는 하지 않았다.
- `check-env.mjs`: 완료 확인 명령 안의 `NODE_OPTIONS=--require/--import/--loader/-r …`, `LD_PRELOAD`, `DYLD_INSERT_LIBRARIES`, `RUBYOPT`, `PERL5OPT`, `BASH_ENV`, `JAVA_TOOL_OPTIONS`, `PYTHONSTARTUP`을 받지 않는다. `NODE_OPTIONS=--experimental-vm-modules`(Jest ESM), `PYTHONPATH=src pytest`, `ENV=test`는 그대로 된다. 검토서대로 전부 막으면 이 흔한 검사들이 막힌다.
- 시험: `test/agy-review-modules.test.mjs` 10건.

## 5. 주인이 정하실 것

1. `unread-root`: 이름만 가리키는 인라인 코드(HOME·homedir)를 deny에서 ask로 낮출지. 답이 없으면 deny 그대로다.
2. `allow` 대 `{}`: 문서 확인으로 추천이 A가 됐다. 대기 문서를 닫을지.
3. 닫힌 `.lazyel` 보호: 기존 "그냥 폴더" 동작을 뒤집었다. 되돌리려면 `27fc6b0`의 해당 두 곳만 빼면 된다.
4. `@[…] /lz …`: `/lz` 앞에 멘션이 있으면 `/lz`로 친 것으로 보지 않아 open이 `force_ask`로 간다(대화 ddc70960의 `startedBy: user approved the start`). 고치지 않았다.
5. 조사 실행의 완료 확인: `quality research`는 `--source`가 있어야 해서, 원문 파일이 없는 웹 조사에는 맞는 검사가 없다. 9f556251에서 모델이 `lint`로 바꾼 이유다. 고치지 않았다.

## 6. 확인하지 못한 것

- agy 호스트 실기 0회. 모든 확인은 `node --test`와 훅 함수 호출이다. 설치본(`~/.gemini/config/plugins/lazyel`)은 건드리지 않았다.
- 감사 서브에이전트가 작성자와 다른 `conversationId`로 훅에 보이는지 모른다. 같으면 `stage source-audit`가 "작성자가 자신의 출처 감사를 기록할 수 없다"로 거절한다.
- 멘션만 있고 `cd`·`Cwd`가 없는 명령이 실제로 어느 폴더에서 도는지 모른다. 그래서 그 경우 삭제 방지에 폴더를 주지 않았다.
- `{}`를 호스트가 받아 주는지 돌려 보지 않았다.
- `isOwnCli()`가 `node -r./x.js <cli>`를 자기 CLI로 본다는 것은 코드를 읽고 안 것이다. 승인 경로(`literalApproval`)에서는 막았고, 기록 쓰기 면제 쪽은 그대로다. 실행해 확인하지 않았다.
- 첫 전체 실행(다른 레인 부하로 150초)에서 `test/deliverable.test.mjs:48`이 한 번 실패했다. 단독 3회와 뒤의 전체 2회는 통과했다. 훅·보고 변경과 무관한 시험이다.
- P1(`injection.mjs` 미배선, `cover.mjs` 부분문자열, `sweeping.mjs`)은 재현도 수정도 하지 않았다.

## 7. 다른 레인과 겹치는 곳

같은 파일을 고쳤다(바뀐 줄 수): `lib/hooks.mjs` 218, `lib/run.mjs` 113, `lib/cli.mjs` 22, `lib/report.mjs` 11. 병합할 때 손이 갈 곳은 다음이다.

- `hooks.mjs` `CLI_COMMANDS`: 새 줄을 둘째 줄에 넣어 `dropped`·`cataly-sa`가 고친 마지막 줄과 떨어뜨렸다.
- `hooks.mjs` `const items = shown.map(…)`: `cataly-sa`가 바로 아래에 줄을 넣는다. 이쪽은 그 줄 자체를 바꿨다.
- `hooks.mjs` `literalApproval`: `dropped`(plan approve), `cataly-sa`(owner-approve), `astra`(rollback `--to`)가 부른다. 허용 범위가 넓어졌을 뿐 호출부는 그대로 쓸 수 있다.
- `hooks.mjs` `onFileWrite`: `astra`·`dropped`가 중간에 관문을 넣는다. 이쪽은 앞부분(작업 폴더 모름)과 `GATE_FILES` 앞에 넣었다.
- `report.mjs` `computeOutcome`: `closingFaults` 줄을 `cataly-sa`가 고친 `holds.length || …` 줄에서 떨어뜨려 `결과물` 블록 뒤에 넣었다.
- `cli.mjs` `runAndPrintReport`: `partial-k1`이 함수 머리에 `--criteria`를 넣는다. 이쪽은 `unbacked` 블록 뒤에 `gate` 블록을 넣었다.
