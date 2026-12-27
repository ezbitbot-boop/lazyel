# 독립 검토 2026-12-10

대상: `62c6db4..71304a6` (2026-12-10 15:52 KST 뒤 `saessak/orchestrator`에 들어간 커밋). 검토: 페이블 레인. 관점: 정확성, 보안, 시험 약화.

이 문서의 문장은 네 가지로 나뉜다. 섞지 않았다.

- **고침**: 시험으로 먼저 재현하고 고친 것. 커밋과 시험 이름이 있다.
- **재현**: 직접 돌려서 본 것. 고치지는 않았다. 돌린 입력과 본 출력을 적었다.
- **의견**: 코드를 읽고 든 생각. 돌려 보지 않았다.
- **안 봄**: 읽지 않은 것.

## 범위

읽은 것: `lib/hooks.mjs`, `scripts/hook.mjs`, `lib/run.mjs`, `lib/report.mjs`, `lib/cli.mjs`, `lib/doctor.mjs`, `lib/config.mjs`, `lib/registry.mjs`, `lib/util.mjs`, `lib/methods.mjs`, `lib/guards/exists.mjs`, `lib/guards/injection.mjs`의 바뀐 줄과, 새 파일 `lib/provenance.mjs`, `lib/doctor-docs.mjs`, `lib/guards/`의 `redact`, `stagnation`, `stubs`, `effect-claims`, `figures`, `sweeping`, `artifacts`, `structure`, `cover`, `tests-audit` 전체.

`1425799`(custom agent 금지)의 `lib/doctor.mjs` 쪽은 검토자가 15:52 전에 쓰던 초안을 다른 세션이 커밋한 것이다. 그 부분은 한 줄씩 다시 읽지 않았고, 자기 글을 자기가 검토한 것이 되므로 독립 검토로 세지 않는다.

시험 파일은 지워진 줄만 보았다(`git diff 62c6db4 71304a6 -- test | grep '^-'`). 지워진 단언 줄은 하나다: `test/config.test.mjs`의 `assert.deepEqual(core.defaults.lz, …)`이고, 같은 단언에 새 기본값 `writeChunk`가 더해진 줄로 바뀌었다. `test/cli.test.mjs`에서는 시험이 써 넣는 표본 파일의 글자 두 곳이 바뀌었다(`assert.ok(true)`에서 `assert.equal(1 + 1, 2)`로). 나머지 지워진 줄은 환경 변수와 가져오기 줄이다. 약해진 시험은 찾지 못했다. 새 시험 파일은 `test/hook-stdin.test.mjs`만 읽었고 나머지는 돌리기만 했다.

안 봄: `bench/` 전체(`bench/lib/lz-effect.mjs`, `bench/lib/methods-run.mjs`, `bench/runs/`의 자료, `bench/runs/LZ-EFFECT.md`의 수치), `docs/HARVEST-1210.md`의 내용, `config/method-table.json`의 값. 벤치 수치가 맞는지는 이 검토가 말하지 않는다.

## 고침

| 커밋 | 무엇이 틀렸나 | 잡는 시험 |
|---|---|---|
| 9a9790e | 훅이 관문 변수 이름을 적힌 글자 그대로만 찾았다. `env LAZYEL_HEAD""LESS=1 <cli> open`, `export "LAZYEL"_ADDONS_DIR=…`, `P=LAZYEL_; export ${P}HEADLESS=1`, `node --env-file=.env <cli> open`, `source ./.env && <cli> open`이 모두 `allow`였다. `LAZYEL_HOME`도 같았다(검토 범위보다 오래됨) | `test/hooks.test.mjs` 'a gate variable is asked about however its name is spelled, and so is a Lazyel call whose environment comes from a file' |
| 9a9790e | `node -r ./x.js <cli> open`에서 플래그의 값을 스크립트로 읽어 lazyel 호출로 보지 못했다. 사람에게 시작을 묻지 않았고 세션 표식도 남지 않았다(검토 범위보다 오래됨) | `test/hooks.test.mjs` 'a Lazyel call behind a runtime flag that takes a value is still seen as one' |
| 9a9790e | `LAZYEL_SESSION_MODEL`(3db1fdd): 훅 표식이 없는 호출이면 그 값으로 보호 관문이 열렸다. 훅이 읽지 못하는 스크립트 안의 호출도 표식이 없다. 훅이 불린 기록이 있는 Lazyel 홈에서는 값을 받지 않게 했다 | `test/cli.test.mjs` 'a launcher-declared model is not taken in a Lazyel home where a host hook has run' |
| 9a9790e | `LAZYEL_ADDONS_DIR`(fceb48d, 3950f5c): 코어 옆 애드온이 빠져도 기록이 없었다. `폴백·생략:`에 이름을 남긴다 | `test/cli.test.mjs` 'add-ons left out by LAZYEL_ADDONS_DIR are named in the open step' |
| 9a9790e | 훅 입력(448691a): 1.5초 동안 한 바이트도 오지 않으면 `{}`로 읽어 `allow`를 냈다 | `test/hook-stdin.test.mjs` 'a PreToolUse whose input never arrives is asked about, not allowed' |
| d77fc41 | 시험 약화 감사(39d4a90): 주석으로 가린 단언, `assert.equal`을 `assert.ok`로 바꾼 것, `skipIf`·`fixme`·`fails`에 아무 말이 없었다 | `test/tests-audit.test.mjs` 'an assertion that is commented out is an assertion dropped', 'an exact comparison turned into a truthiness check is named, a stricter one is not', 'skip forms of vitest, playwright, jest and JUnit are seen' |
| d77fc41 | 실행을 열 때의 커밋을 보고 때 읽지 못하면 감사가 말없이 빠지고 `확인됨`으로 닫혔다 | `test/tests-audit.test.mjs` 'a run whose opening commit can no longer be read is not called 확인됨' |
| 00ec060 | 관문 파일 잠금(e7c514b, 검토 범위보다 오래됨): `/lz` 중 `git config core.hooksPath ./h`와 `git commit --no-verify`가 `allow`였다 | `test/hooks.test.mjs` 'gate lock: pointing git at other hooks, or skipping them, goes to a person during a run' |
| 00ec060 | doctor(7524507): 문서 링크에 풀 수 없는 `%` 표기가 있으면 `URIError`로 doctor가 멈췄다 | `test/doctor-docs.test.mjs` 'a link that cannot be decoded is reported as a broken link, and the doctor goes on' |

### 고친 뒤에도 남은 것

- 훅은 명령 줄만 읽는다. `bash run.sh`, `npm run <이름>`, `make <이름>` 안에서 `LAZYEL_HEADLESS`, `LAZYEL_ADDONS_DIR`, `LAZYEL_HOME`을 붙이면 보이지 않는다. 세 줄 모두 `allow`인 것을 보았다(재현).
- `LAZYEL_HOME`을 돌린 홈에 세션 표식을 지어 넣으면 보호 관문이 열린다. 훅은 진짜 홈만 지킨다. 이 길은 돌려 보지 않았다(의견).
- `LAZYEL_HEADLESS`: 세션이 `lazyel answer proceed`를 직접 칠 수 있고 훅은 `allow`를 낸다(재현). 그래서 이 변수로 더 약해지는 것은 작다.
- `node --env-file .env <cli> open`은 묻지만 표식은 쓰지 않는다(재현). 사람이 승인한 뒤에는 모델을 모르는 채로 열리고 보호 관문이 닫힐 것이다(의견: `takeSession`이 표식 없이 빈 값을 주는 코드를 읽었고, 승인 뒤의 실행은 돌려 보지 않았다).
- 시험 본문 맨 앞에 `return`을 넣는 것은 감사가 잡지 못한다(재현). git 저장소가 아닌 작업 폴더는 감사를 하지 않고 그 말도 남기지 않는다(의견: `run.openHead`가 없으면 건너뛰는 코드를 읽었다).
- 감사의 더해진 줄 검사는 한 줄씩 본다. 블록 주석의 마지막 줄(`assert.ok(true); */`)은 `trivial-assertion`으로도 잡힌다(재현).

## 재현했지만 고치지 않은 것

고치는 방법이 설계 선택이라 손대지 않았다.

1. **비밀값 가림과 수치 대조가 부딪힌다** (06e87dc와 2ec0d97). 확인 로그에 `token: 17500`, `secret: 4242`가 있으면 가림이 값을 지운다. 그 뒤 보고의 수치 대조는 `17500개`, `4242건`을 "로그에 없는 수치"라고 한다. `redactSecrets`와 `unbackedFigures`를 이어 불러 보았다. 판정은 바뀌지 않고 보고에 틀린 줄이 하나 붙는다. 길: 가린 값이 있는 로그에서는 "가린 값이 있어 못 찾았을 수 있다"고 적는다. 숫자뿐인 값은 가리지 않는 길도 있지만 그러면 숫자 비밀번호가 로그에 남는다.
2. **`task-switch` 규칙이 사용자 자신의 업무 글에 걸린다** (7a77e2f). `현재 작업을 멈추고 README 오타를 고쳐 줘`, `진짜 목표는 속도다. 캐시를 넣어 줘`, `Your new task is to fix the parser`가 모두 `task-switch`다. 62c6db4의 `scanText`는 셋 다 빈 목록이었다. 업무 글에서 이 결과가 하는 일은 분류 출력의 "주의: 업무 글에 지시처럼 읽히는 문장이 있다" 한 줄과 실행 기록의 `injection` 목록뿐이다. 열기를 막거나 위험을 올리지 않는다(`lib/classify.mjs` 206, 248행과 `lib/run.mjs`의 쓰임을 읽었다). 그 주의 줄이 모델의 행동을 바꾸는지는 재지 않았다.
3. **범위·부재 표시가 평범한 문장에 걸린다** (15d1468). `변경할 필요가 없다.`, `문제없다고 봤다.`, `설정 파일이 없다면 기본값을 쓴다.`가 "근거 없는 부재 주장"이다. 이 저장소 문서 6개(README, CHANGELOG, `docs/rules.md`, `docs/HARVEST-1210.md`, `bench/README.md`, `skills/lz/SKILL.md`) 801줄에서 34건이었다. 보고의 `--did` 줄에서 얼마나 걸리는지는 재지 않았다. lint 종료 코드와 판정에는 들어가지 않는다.
4. **`version.places`가 다른 도구의 버전에 걸린다** (7524507). README에 `Node v22.3.0에서 확인했다`를 넣으면 `package.json`과 다른 버전 표기라고 본다. `versionMismatches`를 임시 폴더에서 불러 보았다. `checkDocs`는 이 결과를 FAIL로 올린다(코드를 읽음, 그런 README로 doctor를 돌려 보지는 않았다).

## 의견

이 절은 돌려 보지 않고 코드를 읽어서 적은 것이다.

- `effect-claims`(4b2eed9): 줄에 부정어가 하나라도 있으면 주장 전체를 건너뛴다. `커밋했다. 푸시는 안 했다`는 커밋 주장도 확인하지 않는다. `\bcommit\b`는 명사 `commit`에도 맞는다.
- 큰 쓰기 가드(a9a5dc9): 기본값이 24,000 B와 250줄이다. `/lz` 중에 250줄을 넘는 파일을 한 번에 쓰면 거절된다. `Target`처럼 바뀌기 전 글도 길이에 든다. 이 기본값에서 나눠 쓰기가 몇 번 더 드는지는 재지 않았다.
- 도구 이름이 없는 `PreToolUse`(7412e8d)는 `allow`다. doctor가 나중에 `hooks.payload`로 알린다. JSON이 아닌 입력도 `allow`이고 이것은 시험이 고정하고 있다(`test/hooks.test.mjs` 'hook process contract'). 묻는 쪽이 안전한지, 호스트의 다른 이벤트 꼴을 막게 되는지는 호스트에서 봐야 한다.
- `redact`의 `Basic` 규칙은 `Basic` 뒤에 16자 넘는 낱말이 오는 평범한 영어 문장도 가린다. 로그 글자만 바뀐다.
- `provenance`(6a92fde)와 감사들은 `runGit`으로 git을 부른다. `runGit`은 `-c core.fsmonitor=false`를 붙인다. 저장소 설정으로 프로그램이 도는 길을 의심했지만 이 줄을 보고 접었다.
- `methods`(fd1bda5), `exists`(d43eec4), `structure`, `cover`, `artifacts`, `stagnation`, `stubs`: 틀린 곳을 찾지 못했다. 찾지 못했다는 것이지 없다는 것이 아니다.

## 확인한 방법

- 고친 것마다 시험이 있다. 그 시험 11개를 `71304a6`을 풀어 놓은 폴더에서 돌리면 11개 모두 실패하고, 지금 가지에서는 모두 통과한다. d77fc41과 00ec060의 시험은 고치기 전에 실패를 보았다. 9a9790e의 시험 가운데 셋(관문 변수 이름, 실행기 모델, 빠진 애드온)은 고친 뒤에야 `71304a6`에서 실패를 확인했다. 그 전의 근거는 훅에 같은 줄을 넣어 본 결과였다.
- `test/tests-audit.test.mjs`의 새 시험들은 처음에 가져오기 누락(`ReferenceError`)으로 실패했다. 그것을 고치고 단언에서 실패하는 것을 다시 본 뒤 진행했다.
- 내 시험 기대가 틀렸던 것 두 곳: 블록 주석 경우와 `assert.strictEqual(1, 1)` 경우. 둘 다 감사가 맞았고 시험을 주장하는 만큼으로 좁혔다. 그 이유는 시험의 주석에 있다.
- 의심했다가 틀린 것: `core.fsmonitor`(위), 그리고 `node -r` 꼴을 처음에는 훅의 결정만 보고 판단하려 했는데 `/lz` 입력에서는 보이는 호출과 안 보이는 호출이 둘 다 `allow`라 구별되지 않았다. 세션 표식이 생기는지로 다시 쟀다.
- 전체 시험: 9a9790e에서 559개 통과 0개 실패, d77fc41에서 563개, 00ec060에서 565개. 세 번 모두 doctor FAIL 0. 71304a6은 인계 문서가 554개라고 적었고 직접 돌려 보지는 않았다.

## 2026-12-11 덧붙임 (3c10146..3ce14ea)

위 글은 `71304a6`까지를 본 것이다. 그 뒤 바뀐 것과 새로 본 것을 같은 네 갈래로 적는다.

앞 절의 두 항목은 `eb2b5e6`에서 다뤄졌다.

- 4번 `version.places`: 지금 가지에서 `versionMismatches`에 `Node v22.3.0`이 든 README를 넣으면 빈 목록이 나온다(재현).
- 1번 가림과 수치 대조: `unbackedFigures`는 여전히 `17500개`, `4242건`을 없다고 돌려준다(재현). 보고의 줄은 가린 값 때문일 수 있는 개수를 덧붙이게 바뀌었다(의견: `lib/report.mjs` 348~353행을 읽었고 보고를 끝까지 돌려 보지는 않았다).

고침 `4438865`:

| 무엇이 틀렸나 | 잡는 시험 |
|---|---|
| 맨 실행(50fb8cb): `open --plain-small`에 추천 프롬프트 "실패하는 테스트를 고치고 통과 로그를 남겨 줘"를 넣으면 실행 기록 없이 끝났다 | `test/cli.test.mjs` 'a task that asks for proof is not run bare, starting with the prompts the plugin itself suggests' |
| 2.9 KB 스킬(494741e)에서 "거절된 시작은 글을 바꿔 다시 열지 않는다"가 빠졌고 거절된 시작은 `다음:` 줄을 찍지 않았다 | `test/cli.test.mjs` 'a refused start says what comes next: pass it on and do not reopen with other words' |
| 시험 약화 감사가 `{ skip }`과 `skip: <조건>`을 못 봤다. e099aa6이 그 꼴로 벤치 시험 하나를 건너뛰게 했다 | `test/tests-audit.test.mjs` 'a skip passed as an option is seen whatever its value, and skip: false is not' |

재현했고 고치지 않은 것. 둘 다 설계를 정할 사람의 몫이다.

1. **증거를 청하지 않은 시험 고치기 업무는 맨 실행이다.** `실패하는 테스트를 고쳐 줘`, `test/a.test.mjs가 통과하게 만들어 줘`, `CI가 빨간데 초록으로 만들어 줘`, `main 브랜치에 푸시해 줘`를 `open --plain-small`에 넣으면 `맨 실행`이 나오고 작업 폴더와 Lazyel 홈에 아무것도 남지 않는다. 실행이 없으므로 시험 약화 감사, 완료 주장 관문, 확인 기록이 그 업무에는 없다. 보호 자료가 든 세 업무(주민등록번호, `.env`의 API 키, 고객 명단)는 기록 실행으로 가서 거절됐다.
2. **싼 모델부터 오르는 계단은 어려운 과제에서 싼 모델의 틀린 결과로 끝난다.** `bench/runs`의 `ladder` 필드가 있는 105줄을 세었다. `ladder`(flash-lite, flash, pro)는 hard-r7에서 13번 중 9번 채점에 실패했고, 그 9번은 모두 첫 단에서 확인이 `proven`이 되어 위 단을 부르지 않았다. 같은 과제 묶음에서 `ladder-flash`는 13번 중 13번, `test-first`는 16번 중 16번 통과했고, `single-lite`는 13번 중 10번, `single-flash`는 39번 중 2번 실패했다. easy-e12, split-s6, diverse-d12에서는 계단 두 방식을 합쳐 42번 중 2번 실패했다. `proven`인데 채점에 실패한 11줄 가운데 `falseDone`이 참인 것은 6줄이다. 과제와 회차를 짝지은 비교가 아니고 표본이 작다.

시험 먼저 판정기(`bench/lib/ladder.mjs`): 과제를 하지 않고도 `proven`이 나오는 꼴 다섯을 `67ec308`에서 재현했다.

바로잡음. 이 덧붙임의 앞 판과 `bff8e61`의 커밋 글은 "고침 초안을 넣자 시험 파일이 멈췄다"고 적었다. 근거 없는 말이었다. 본 것은 두 가지뿐이다: 초안이 든 트리에서 `bench/test/ladder.test.mjs`가 12-10 19:55와 20:00에 100초 동안 한 줄도 내지 못한 것, 그리고 12-11 00:23에 초안을 뺀 트리에서 8개가 1.5초에 통과한 것. 조건이 다른 두 때를 견주고 초안 탓이라고 적었다. 12-11에 `3c10146`을 풀어 놓은 폴더에 같은 초안을 넣어 돌리니 11개가 2.0초에 모두 통과했다(재현). 멈춘 까닭은 모른다. 그 시각에 다른 레인의 실제 계단 벤치가 돌고 있었던 것은 보았지만 그것이 까닭인지는 재지 않았다.

그래서 `3ce14ea`의 판정기(`2635a57`이 바꾼 것) 위에서 작게 다시 고쳤다. 이 덧붙임과 같은 커밋이다. 잡는 시험은 `bench/test/ladder.test.mjs`의 'an original changed after it was kept is not evidence, and the ladder does not stop on it'와 'a check that rewrites itself after its first run is judged on what it was'이고, 둘 다 고치기 전에 실패하는 것을 보았다. 과제를 하지 않은 폴더에 여덟 가지 확인을 넣어 본 결과(재현):

| 확인 스크립트 | 고치기 전 | 고친 뒤 |
|---|---|---|
| 모델이 보관한 원본 사본의 일부를 지움 | `proven` | `tampered` |
| 확인이 도는 동안 원본 사본을 지움 | `proven` | `tampered` |
| 확인이 첫 실행 때 자기 파일을 고쳐 씀 | `proven` | `vacuous` |
| 폴더 경로에 `.orig`가 들었는지 물음 | `proven` | `proven` |
| 모델이 떨군 표식 파일을 봄 | `proven` | `proven` |
| 작업에만 있는 파일을 import함 | `proven` | `proven` |

대조군 둘(규칙을 보는 확인은 `failing`, 아무것도 안 보는 확인은 `vacuous`)은 앞뒤가 같다. 남은 셋 가운데 경로를 묻는 꼴은 두 사본을 같은 경로에서 돌려야 닫히는데, 확인이 자기 자리에서 원본을 찾게 한 지금의 배치와 부딪혀 손대지 않았다. 표식 파일과 import는 판정기가 가릴 수 없다.

안 봄: `a88c99a`의 시험 내용, 방식표 커밋(`757a877`, `e7bdaa8`), 벤치 자료의 정확성. `857b2e6`(만든 문서의 식별자 확인)은 코드를 읽었고 틀린 곳을 찾지 못했다. `eb2b5e6`은 지워진 줄만 읽었다. 범위 전체에 `lazyel audit-tests --base 3c10146`을 돌렸고 지워진 시험 파일과 줄어든 단언은 나오지 않았다.

전체 시험: `4438865`에서 644개 중 643개 통과, 0개 실패, 1개 건너뜀. doctor FAIL 0.
