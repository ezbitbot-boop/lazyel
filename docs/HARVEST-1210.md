# 옛 레이지 코어에서 거둘 것 (2026-12-10)

주인 지시(디스코드 1580474086650281995): 모든 레이지 시리즈에서 라젤 꼴로 만들 것이 있으면 만든다. 이 문서는 옛 코어 네 개의 기능을 라젤 코어(`saessak/harvest`, 기준 1bfff52)와 맞대어 본 표다.

- 읽은 곳(읽기만): `lazyel-plan/ref/LAZYANTIGRAVITY`(v0.9.0, 98e0a25), `ref/lazyagentic`(601ef48), `ref/lazyargon`(v1.1.0, 41eb133), `ref/lazyneon`(v0.4.4 + Unreleased, 5c0514e).
- 근거 문서: `lazyel-lab/decisions/`의 `coverage-audit.md`, `markdown-structure-guard.md`, `lookup-guard-number-laundering.md`, `stop-claim-guard.md`, `lazyagentic-rule-eval.md`.
- 옮기는 방식: 생각만 가져오고 코드와 문장은 새로 쓴다. lazyagentic은 all-rights-reserved다.
- 넣는 조건: 모델 호출 0, 네트워크 0, 의존 패키지 0, 상시 문맥 0 B. `/lz` 스킬 본문이 7,978 B(상한 8,000 B)라 스킬 글도 늘리지 않는다. 새 장치는 훅, `check`·`report`가 스스로 돌리는 검사, `doctor` 항목, 걸릴 때만 나오는 CLI 한 줄로 둔다.
- 조사 한계: 옛 코어의 스킬 본문, MCP 서버 속, `dist/`는 읽지 않았다. 옛 코어의 시험은 제목과 일부 본문만 읽었고 돌리지 않았다.

## 넣는 것 (이 순서로 하나씩)

| ID | 기능 | 어디서 왔나 | 라젤에서의 꼴 | 상시 비용 |
|---|---|---|---|---|
| H01 | 훅 입력 읽기 상한 | lazyargon·lazyneon `readStdin`, lazyagentic 8 MiB 상한 | `scripts/hook.mjs`가 JSON이 다 오면 바로 읽기를 끝내고, 1.5초나 8 MiB를 넘기면 PreToolUse는 `ask`로 끝낸다. 지금은 호스트가 파이프를 닫을 때까지 기다린다 | 0 B |
| H02 | 훅 입력 꼴 기록 | LAZYANTIGRAVITY 페이로드 정규화 | 도구 이름을 읽지 못한 PreToolUse 입력의 키 이름을 Lazyel 홈에 적고 `doctor`의 `hooks.payload`가 WARN으로 보인다. 지금은 그런 입력을 말없이 통과시킨다. 별칭은 지어내지 않는다 | 0 B |
| H03 | 수치 출처 검사 | lazyargon·lazyneon Stop 자가 점검의 수치 추적, lazyagentic 규칙 11.6 | `report`가 `--did` 줄의 "숫자+단위"를 그 실행의 확인 로그에서 찾고 `기계 확인:` 줄에 `수치 N개 중 M개 로그에 없음`을 붙인다 | 0 B |
| H04 | 범위·부재 주장 표시 | lazyagentic 규칙 12.5·11.6, lazyargon 자가 점검의 all/every·absence | `--did` 줄의 "전부·모두·100%"나 "없다·not found"에 숫자나 역따옴표 근거가 없으면 `기계 확인:`에 표시한다. `lazyel lint`도 같은 규칙을 쓴다 | 0 B |
| H05 | 커밋·푸시 주장 대조 | lazyagentic `claim_verifier` | `--did`가 커밋을 말하는데 `HEAD`가 열 때와 같거나, 푸시를 말하는데 `step` 확인 기록이 없으면 그 줄에 `[확인 기록 없음]`을 붙인다 | 0 B |
| H06 | 산출물 되짚기 | LAZYANTIGRAVITY Stop 가드의 fact-retracing, evidence-verifier | `--did` 줄의 경로가 0바이트이거나, 만들었다는 증거 파일(log·json·txt·md)이 실행을 열기 전 것이면 `기계 확인:`에 표시한다 | 0 B |
| H07 | 글 구조 린트 | LAZYANTIGRAVITY·lazyargon·lazyneon `markdown_structure_guard`, `json_schema_guard` | `lazyel lint`와 `report`(실행 중 바뀐 `.md`·`.json`)가 빈 링크 글자, 닫히지 않은 코드 울타리, 표 칸 수 불일치, 빈 머리 항목, 깨진 JSON을 찾는다 | 0 B |
| H08 | 전수 대조 | LAZYANTIGRAVITY `coverage_audit` | `lazyel cover --source <원본> --target <결과>...`: 원본의 표 행·목록 항목마다 결과에 들어갔는지 본다. 원본 없이는 돌지 않는다. 항목별 확인 기록을 남긴다 | 0 B |
| H09 | 같은 실패 멈춤, 실패 묶음 | LAZYANTIGRAVITY stagnation guard·active-learning, lazyargon repair-tracker | `check`가 실패 출력의 지문(숫자 가림)을 남기고 같은 지문이 3번째면 알린다. 트리가 A·B·A·B로 오가도 알린다. `lazyel failures`가 지난 실행의 실패를 지문으로 묶어 2번 넘은 것을 보인다 | 0 B |
| H10 | 스텁·억제 줄 감사 | lazyagentic 규칙 12.7, LAZYANTIGRAVITY dual-consensus | `report`가 열 때의 `HEAD` 대비 새 줄에서 `TODO`·not implemented·빈 본문과 새 `eslint-disable`·`@ts-ignore`류를 찾아 `확인하지 못한 것:`에 남긴다 | 0 B |
| H11 | 주입 스캔 보강 | lazyneon `injection_scan` 0.4.0·0.4.4 | `lazyel scan`이 NFKC로 다듬고 폭 없는 글자를 뺀 뒤 본다. base64 덩어리를 풀어 다시 본다. 대화 프로토콜 토큰과 일 바꾸기 문구를 더하고 줄 번호를 보인다 | 0 B |
| H12 | 비밀값 가림 | LAZYANTIGRAVITY sensitive-data-scrubber, lazyneon `noteData` | 확인 로그·`steps.jsonl`·보고에 쓰기 전에 토큰·JWT·Bearer·`password=` 값을 `[가림]`으로 바꾸고 몇 개였는지 남긴다 | 0 B |
| H13 | 큰 쓰기 가드 | lazyargon·lazyneon `write_chunk_guard` (antigravity-cli #1255) | `/lz` 실행 중 파일 도구 한 번에 24,000 B나 250줄을 넘는 쓰기를 거절하고 나눠 쓰라고 한다. 값은 설정에 둔다 | 0 B |
| H14 | doctor 문서 점검 | lazyargon·lazyneon doctor, lazyagentic `test_integrity`, LAZYANTIGRAVITY `check-skill-links` | `docs.links`(상대 링크가 가리키는 파일), `skills.refs`(스킬·규칙이 적은 경로), `skills.description`(따옴표 없는 `description:` 속 콜론), `version.places`(README·CHANGELOG의 버전) | 0 B |
| H15 | 재개 보기 | LAZYANTIGRAVITY session-goal-anchor, lazyargon 범위 잠금·핀, lazyneon handoff | `lazyel status`가 열린 실행의 브리프, 마지막 확인 결과, 그 뒤 작업 폴더가 바뀌었는지를 보인다. 압축이나 새 대화 뒤에 이 한 번으로 이어 간다 | 0 B |
| H16 | 출처 표식 | lazyneon `provenance` | `open`이 코어 버전·커밋·더러움을 `run.json`에 적고 `doctor`가 `core.provenance`로 보인다. 플러그인 폴더가 자기 저장소의 맨 위일 때만 | 0 B |
| H17 | 설정 파일 BOM | lazyneon `settings.mjs` | 메모장이 붙인 BOM이 있는 `config.json`을 읽는다. 지금은 깨진 설정으로 본다 | 0 B |
| H18 | 완료 확인 환경 묶기 | lazyagentic 규칙 08.8 (런타임 환경변수) | `open`이 런타임 끼워넣기 변수(`NODE_OPTIONS`, `LD_PRELOAD`, `PYTHONSTARTUP` 등 15개)의 이름과 짧은 해시를 남긴다. 그 뒤에 생기거나 바뀐 변수 아래에서 돈 완료 확인은 통과해도 실행을 판정불가로 둔다. 값은 남기지 않는다 (2026-12-11) | 0 B |
| H19 | 영향받는 시험 | lazyargon `codegraph tests --changed` | `lazyel impact [<파일>...] [--base <ref>]`: 바뀐 파일에서 import를 거꾸로 따라가 닿는 시험 파일을 길과 함께 보인다(JS·TS·Python, 정규식). 완료 확인을 좁혀 자주 돌리는 데 쓴다 (2026-12-11) | 0 B |

### 구현 (2026-12-10, lz-core가 이어받아 커밋, push 없음)

H01 448691a, H02 7412e8d, H03 2ec0d97, H04 15d1468, H05 4b2eed9, H06 14a6c16, H07 7de9b86, H08 6d7eb71, H09 d314832, H10 adaa037, H11 7a77e2f, H12 06e87dc, H13 a9a5dc9, H14 7524507, H15 41c02f8, H16 6a92fde, H17 b0e82a1. 항목마다 시험 파일 하나(`test/<이름>.test.mjs`)가 있고 상시 문맥은 늘지 않았다. 아래 "보류"는 아직이다.

### LAZYANTIGRAVITY 명령마다 라젤 경로 (06:50Z 주인 지시 "레이지안티그래비티가 하던 일 모두")

잴 수 있는 일은 lz-moonshot이 `work/lazyel-diagram-lz/moonshot/LAT-PARITY.md`에서 과제와 숨은 채점으로 잰다(L-ID). 이 표는 라젤 쪽 경로만 적는다. 상태: 있음 / 일부 / 없음. 판정은 그 표가 내고, "못함"이 나오면 여기서 구현한다.

| LAT 명령 | 하는 일 | 라젤 경로 | 상태 | 동등성 과제 (2026-12-11 00:20 KST까지 잰 것) |
|---|---|---|---|---|
| `/ulw` | 증거 기반 구현→시험→고침 | `/lz` (옛 이름 `/ulw`는 숨은 별칭 스킬) | 있음 | L01 함 |
| `/ulw-loop` | 목표 여럿, 체크포인트, 한도 뒤 재개 | 실행 하나에 브리프 하나. 한도는 `hold quota`→`resolve`, 재개는 `status`(H15) | 일부: 목표 여럿을 한 실행에서 잇는 장치가 없다 (주인 결정 대기: `docs/decisions/pending/multi-goal-run.md`) | L02 함 |
| `/ulw-plan` | 먼저 둘러보고 계획, 승인 전에는 손대지 않음 | `--kind plan`(역할 plan, pro 등급) | 일부: 계획 승인을 기다리는 단계가 없다 (주인 결정 대기: `docs/decisions/pending/plan-approval-stage.md`) | L03 함 |
| `/init-deep` | 폴더별 `AGENTS.md` 생성 | `/lz` 일반 과제 | 전용 절차 없이 된다 | L04 함 |
| `/debugging` | 가설 기반 디버깅 | `/lz` + 같은 실패 멈춤(H09) | 전용 절차 없이 된다 | L05 함 |
| `/review-work` | 적용된 diff 검토 | `--kind review`(관문 역할, 위임 금지, 독립 확인) | 있음 | L06 함 |
| `/visual-qa` | 화면 비교·고침 | `/lz` 일반 과제. 화면을 찍는 도구는 작업 폴더에 있는 것을 쓴다 | 전용 절차 없이 된다 | L07 함 |
| `/report-bug` | 고치지 않고 재현·기록 | `/lz` 일반 과제 | 전용 절차 없이 된다 | L08 함 |
| start-work-continuation | Stop 훅이 계획의 남은 체크박스를 보고 이어 하게 함 | Stop 훅이 열린 실행을 한 번 알리면서 확인 기록 없는 방식 단계와 통과 못 한 완료 확인 수를 짚는다(`남은 것:`) | 있음 (2026-12-11). 현재 알림은 교정과 합쳐 대화당 최대 한 번이고 LAT처럼 되풀이해 붙잡지 않는다 | 과제로 못 잼 |
| session-tree | 가설마다 숨은 git 스냅샷·되돌리기 | `lazyel snapshot`을 만들어 브랜치 `saessak/harvest-snapshot`(ddaf3d3)에 따로 두었다. 본선에는 없다 | 주인 결정 대기 (`docs/decisions/pending/session-tree-snapshot.md`): 그 구현은 사용자 저장소 안 ref(B안)의 수동판이고, 고른 안에 맞춰 고친다 | 과제로 못 잼 |

### LAT 번들 MCP 8개가 갈 곳

코어는 MCP 서버를 싣지 않는다. 일 자체는 `/lz` 일반 과제로 재고(L-ID), 서버가 꼭 있어야 하는 일만 동반 플러그인이 맡는다. "지금 있는 곳"은 2026-12-10 `saessak/lazyel-port` 브랜치의 `mcp_config.json`과 `skills/`에서 본 것이다.

| LAT MCP | 하던 일 | 라젤에서 | 지금 있는 곳 | 동등성 과제 |
|---|---|---|---|---|
| `ast_grep` | 구조 검색·치환 | 코어에 두지 않는다. 일은 `/lz` 일반 과제 | 동반 플러그인 없음 | L12 함 |
| `git_bash` | 가둔 git 실행 | 호스트의 셸 + 코어의 삭제 방지·기록 보호 훅 | 코어 (`lib/guards/destructive.mjs`) | L13 함 |
| `lsp` | 컴파일러 진단 | 완료 확인 명령으로 컴파일러를 돌린다 (`--done "npx tsc --noEmit"`) | 동반 플러그인 없음 | L11 함, L25 함 |
| `media` | ffprobe·프레임·OCR·받아쓰기·유튜브 | `/lz` 일반 과제가 작업 기기의 도구를 쓴다 | lazyel-workspace `media-analysis`, lazyel-forensic `forensic-video` | L17 함, L18 함 |
| `research` | 웹 읽기·검색 | 코어는 네트워크를 쓰지 않는다. 조사 도구는 밖에서 준다 | lazyel-radar(`radar.search`), lazyel-others(`playwright`, `web-evidence-capture`) | L21 함 |
| `workspace` | 기억 검색·게시판·세션 트리 | 기억은 작업 폴더의 파일, 재개는 `lazyel status`(H15), 되풀이 실패는 `lazyel failures`(H09) | 코어 (세션 트리는 위 표) | L10a 함, L10b 함 |
| `korean_law_offline` | 한국 법령 조회 | 코어에 두지 않는다 | lazyel-forensic(`korean_law`), lazyel-others(`legal-case-search`) | L22 함 |
| `ast_index` | 호출 그래프 색인 | 코어에 두지 않는다. 일은 `/lz` 일반 과제 | 동반 플러그인 없음 | L27 함 |

동반 플러그인이 없는 셋(`ast_grep`, `lsp`, `ast_index`)의 일은 서버 없이 `/lz` 일반 과제로 통과했다(L11·L12·L25·L27). 개발 도구 동반 플러그인을 새로 둘 까닭은 지금 자료에 없다.

과제 28건의 끝 판정(2026-12-11 00:20 KST, 방식 `lz-off`, 회차 1): 26건 함, L19 못함(아래 길잡이로 구현, 재측정 전), L23 실패. L23은 기능이 없어서가 아니다. 숨은 채점 64개 중 63개를 통과했고, 틀린 하나는 `parseLine('  3   oz   sea  salt ')`의 이름을 `"sea salt"`로 기대하는 줄인데, 과제의 명세(`specs/C-manifest.md`)는 단위 뒤의 글을 "trimmed"라고만 적는다. `/lz` 결과 `"sea  salt"`는 명세대로다. 채점기나 명세를 고치는 일은 lz-moonshot 몫이다.

공유 스킬 15개(ast-grep, git-master, refactor, frontend, media-analysis 등)는 L11~L27로 쟀다. 일반 `/lz`로 통과한 것은 그대로 둔다. "못함"이고 원인이 "기능 없음"인 것만 아래에 길잡이로 옮긴다. 무거운 MCP가 있어야 하는 일은 동반 플러그인(lz-addons) 쪽에 둔다.

### LAT-PARITY에서 넘어온 것 (못함 → 길잡이)

길잡이는 일 종류 하나의 절차 파일(`playbooks/<이름>.md`, 1,500 B 이하)이다. 업무 글에 그 일의 신호 낱말(`config/playbooks.json`)이 있을 때만 `open`이 한 번 보인다. 상시 0 B이고 `/lz` 스킬 본문도 늘지 않는다. 기계로 볼 수 있는 규칙은 CLI 검사기로 두어 브리프의 `--done`에 쓴다.

| L-ID | LAT 일 | 못한 까닭 (LAT-PARITY) | 라젤에 넣은 것 | 확인 |
|---|---|---|---|---|
| L19 | `image-prompt` 스킬 | 프롬프트 내용은 맞았지만 LAT의 규칙(끝 `AR`, HEX 3~5, 영어 부정문 금지, 장면·카메라·조명·재질 절)을 몰라 LAT 검사기 오류 6개 | 길잡이 `image-prompt` + `lazyel prompt-lint` + 브리프 관문(검사 명령이 `--done`에 없으면 `brief`가 받지 않는다) | 이 검사기를 통과한 시험용 프롬프트가 LAT `check_prompt.mjs`와 L19 채점기를 통과했다. 무작위로 고친 400개 중 라젤이 받은 45개를 LAT도 모두 받았다. `/lz`로 L19를 다시 돌리는 것은 lz-moonshot 몫이다 |

2026-12-11 05:04 KST의 GPT 재측정(`runs/lat-parity-gpt.jsonl`, 채점 실패·`/lz` 확인됨)은 이 길잡이를 재지 못했다. 그 실행이 쓴 코어 사본(`/tmp/lz-moonshot/lazyel`)은 3db1fdd(12-10 17:56)라 `playbooks/`와 `config/playbooks.json`이 없고, 실행 기록의 `open` 줄에도 `길잡이:`가 없다. 같은 과제문과 그 실행이 쓴 `PROMPT.txt`를 지금 코어에 넣어 보면 `open`이 길잡이를 보이고, 그 실행의 완료 확인(`python3 -c …`)은 `brief`가 받지 않으며, `prompt-lint`는 오류 4건으로 종료 1이다(끝 `AR` 없음, 영어 부정문, HEX 0개, 라벨 줄 없음). 지금 코어로 사본을 다시 떠서 재야 판정이 나온다.

옮기지 않은 것(L19): 한 문단 화보 꼴(LAT Format B)과 그 전용 고정 문구, 카테고리별 참고서(C1~C12, 포스터·판촉 패턴), jsonl 레코드와 크기 표 검사. 라젤 검사기는 라벨 줄 꼴 하나만 받는다.

## 코어별 표

상태: 있음 / 일부 / 없음. 판정: 넣음(ID) / 안 넣음 / 보류 / 다른 레인.

### LAZYANTIGRAVITY

| 기능 | 라젤 상태 | 판정 | 이유 |
|---|---|---|---|
| Stop 완료 주장 가드 (`stop_claim_guard`) | 있음: `lib/guards/claims.mjs`와 확인 기록 | 안 넣음 | 마지막 답을 읽으려면 대화 기록을 파싱해야 한다. 옛 증거 정규식은 `.md` 경로 하나로도 통과한다 |
| 주장한 산출물 되짚기 (없음·0바이트·지난 파일) | 일부: 존재만 본다 | 넣음 H06 | |
| 마크다운 구조 가드 | 없음 | 넣음 H07 | PostToolUse 훅은 두지 않고 `lint`와 `report`에서 본다 |
| 전수 대조 (`coverage_audit`, 원본 필수) | 없음 | 넣음 H08 | 2026-08-30 "21/21 전수 일치" 순환 감사 |
| JSON 가드 | 없음 | 넣음 H07 | 파싱과 빈 파일만. 필드 이름으로 값을 짐작하는 규칙은 잘못 잡는다 |
| AWT 가드 (도구 호출마다 안내 주입) | 없음 | 안 넣음 | 호출마다 약 230 B가 실린다 |
| 훅 러너 실패 정책 | 있음: `scripts/hook.mjs`는 늘 종료 0, 가드가 못 뜨면 `ask` | 안 넣음 | |
| 훅 페이로드 정규화 (별칭 30여 개) | 없음 | 넣음 H02 (줄여서) | 실기에서 본 적 없는 별칭을 지어내지 않고, 모르는 꼴을 기록해 보인다 |
| 엄격 증거 계약 (verified면 빈틈 0) | 일부 | 안 넣음 | 라젤은 확인됨과 `확인하지 못한 것:`을 함께 적는 설계다 |
| 증거 검증기 (빈 확인 기록·낡은 확인 기록) | 대부분 있음 | H06에 넣음 | |
| 게이트 잠금 표식 | 있음: `held`, `report` 되돌림 | 안 넣음 | |
| 3관문 (기계·의미·합의) | 일부 | 안 넣음 | 합의 관문은 모델을 부른다 |
| 정체 감지 (같은 오류 3번, A/B 왕복) | 일부: 같은 명령·같은 트리만 | 넣음 H09 | |
| 워크스루 유령 검사 (적은 명령과 실행 기록 대조) | 일부: 존재 확인 | 안 넣음 | 훅은 종료 코드를 보지 못해, 일하며 돌린 명령에는 확인 기록이 없다 |
| 원장 해시 사슬 | 있음 | 안 넣음 | |
| 비밀값 가림 | 없음 | 넣음 H12 | |
| Stop 이어 하기와 한도 문구 감지 | 일부: `hold quota`는 손으로 | 보류 | Stop 입력에 마지막 답이 오는지 [미확인] |
| 옛 doctor (훅 대상, 30 KB 스킬, MCP 분류) | 대부분 있음 | 안 넣음 | |
| 문서 관문 (상대 링크, 핀) | 일부 | 넣음 H14 | 링크만. 벤더 파일이 없어 핀은 뺀다 |
| 경로 가두기 (`confine-path`) | 일부: 등록부의 realpath | 안 넣음 | 옛 코어에서도 부르는 곳을 찾지 못했다 |
| 세션 트리 스냅샷 (숨은 ref) | 없음 | 보류 | 사용자 저장소에 숨은 ref를 만든다. 주인 결정 |
| worktree swarm | 없음 | 다른 레인 | lazyel-orch2 몫 |
| 도구 정책 거절 5종 | 있음: `lib/guards/destructive.mjs` | 안 넣음 | |
| diff 린트 (새 억제 줄) | 없음 | 넣음 H10 | 억제 줄만 |
| flaky 20회 반복 | 없음 | 안 넣음 | 쿼터와 시간 |
| self-audit 롤백 | 없음 | 안 넣음 | `reset --hard`를 돌린다 |
| quick-lane 분류, adaptive reasoning | 있음: `lib/classify.mjs` | 안 넣음 | |
| 프롬프트 디스패처 주입 | 없음 | 안 넣음 | 프롬프트마다 수백 B |
| SAFE·CoVe 평가 | 없음 | 안 넣음 | 낱말 겹침은 검증이 못 된다 |
| 실패 묶기 (active-learning) | 일부: `docs/decisions/`는 손으로 | 넣음 H09 | |
| active memory | 없음 | 안 넣음 | 상시로 실리고 커진다 |
| comment-checker, LSP 훅, rules 엔진 | 없음 | 안 넣음 | npm 의존과 주입 |
| 목표 닻 (압축 뒤 다시 보이기) | 일부: 세션 블록 한 줄 | 넣음 H15 | |
| 업데이트 확인, 텔레메트리, 데몬, 모델 프로필 | 없음 | 안 넣음 | 네트워크와 데몬은 코드에 두지 않는다 |
| async blocking 검사 | 없음 | 안 넣음 | 한 언어 전용 |
| 번들 MCP 8종 | 없음 | 안 넣음 | 코어는 MCP를 싣지 않는다 |

### lazyagentic

| 기능 | 라젤 상태 | 판정 | 이유 |
|---|---|---|---|
| 상황별 규칙 라우팅 (상시 진입 0.7 KB + 8 KB) | 다른 꼴로 있음: 규칙 5줄 | 안 넣음 | 상시 문맥이 커진다 |
| intent-guard PreToolUse (삭제, 셸로 파일 쓰기) | 삭제 있음 / 셸 쓰기 없음 | 안 넣음 | 옛 시험이 `sed -i`와 `Out-File`을 모두 묻게 한다 |
| intent-guard Stop (칭찬 서두, 후속 제안, 범위 낱말) | 없음 | 범위만 H04 | Stop 훅은 `/lz` 밖 대화에 끼어든다 |
| 훅 실패 정책, 입력 8 MiB 상한 | 일부 | H01에 넣음 | |
| `claim_verifier` (주장 6종과 실행 대조) | 일부: 주장이 있는지만 본다 | 넣음 H05 | 커밋·푸시만. 시험·빌드·린트는 명령으로 종류를 가르기 어렵다 |
| 한국어 문체 MCP 린터와 코퍼스 | 다른 레인 | 다른 레인 | lazyel-fable 몫 |
| 무결성 스위트 (용량, 링크, 제목) | 일부 | 넣음 H14 | 링크 |
| 버전 자리 동기 검사 | 일부: JSON 두 개만 | 넣음 H14 | |
| 벤더 계약 핀, CRLF 진단 | 없음 | 안 넣음 | 벤더 파일이 없다 |
| 신뢰 등급 어휘 | 일부: 결과 낱말 셋 | 안 넣음 | |
| 증거 사건 스키마 | 없음 | 안 넣음 | 애드온 몫 |
| 규칙 11.6 숫자 세탁 금지 | 없음 | 넣음 H03 | |
| 규칙 11.6 실패한 조회는 "없음"이 아니다, 12.5 완전성 낱말 | 없음 | 넣음 H04 | |
| 규칙 12.7 스텁 납품 금지 | 없음 | 넣음 H10 | |
| 규칙 08.8 `.env`·런타임 환경변수 | 없음 | 넣음 H18 (줄여서) | 옛 저장소에 사고 기록과 시험은 없다. 훅이 한 줄에서 찾는 대신, 확인이 돈 환경을 실행을 연 때와 견준다. `.env` 불러오기는 `saessak/fable`의 관문 변수 검사가 `lazyel` 호출에 한해 묻는다 |
| 규칙 08.3·08.9·11.5·13, Go, 서식 | 없음 | 안 넣음 | 문장으로만 되거나 도메인 규칙이다 |

### lazyargon

| 기능 | 라젤 상태 | 판정 | 이유 |
|---|---|---|---|
| 훅 stdin 상한 | 없음 | 넣음 H01 | 열린 stdin에 훅이 멈춘 관측(CLI 1.4.12) |
| 큰 쓰기 가드 | 없음 | 넣음 H13 | #1255 60초 무음 끊김. 지금 호스트에서는 [미확인]이라 값을 설정에 둔다 |
| 마크다운 구조 가드, JSON 가드 | 없음 | 넣음 H07 | |
| PostToolUse → PreInvocation 되먹임 | 없음 | 안 넣음 | 훅 이벤트 둘이 늘어 도구 호출마다 프로세스가 뜬다. `/lz` 안에서는 `report`가 대신한다 |
| 조회 실패 가드 | 없음 | 보류 | 도구 출력은 PostToolUse에서만 보인다. 줄인 꼴은 H04 |
| Stop 자가 점검 재질문 7종 | 일부 | 수치 H03, 범위·부재 H04 | 재질문 훅은 턴을 더 쓴다. 옛 재생 실험에서 1,052턴 중 44~59%가 재질문이었다 |
| 증거 없는 완료 주장, 주장 파일 되짚기 | 있음 | H06만 | |
| 관찰 모드와 교정률 통계 | 없음 | 안 넣음 | 이번에 넣는 검사는 막지 않고 표시만 한다 |
| 범위 잠금·핀 재주입 | 일부 | 넣음 H15 | 세션마다 싣는 대신 `status`로 본다 |
| 호스트가 알린 모델만, injectSteps만 | 있음 | 안 넣음 | |
| SessionStart 자동 업데이트 | 없음 | 안 넣음 | 네트워크 |
| doctor: 스킬 경로, description 콜론, 버전 일치 | 없음 / 일부 | 넣음 H14 | |
| doctor: 규칙 용량 | 있음 | 다른 레인 | lazyel-fable 몫 |
| doctor: API 키 폴백, live RPC | 없음 | 안 넣음 | 호스트 설정과 로컬 소켓을 읽는다 |
| 분류기, hook-runner | 있음 | 안 넣음 | |
| 영향 시험·인계 순위 (`codegraph`) | 없음 | 넣음 H19 (영향 시험만) | 인계 순위(PageRank)는 쓸 곳이 없어 넣지 않았다 |
| 구문 기준선 (새 파싱 오류) | 없음 | 안 넣음 | 완료 확인 명령이 잡는다 |
| 업스트림 확인 기록, 연구 주장 게이트 | 없음 | 안 넣음 | 애드온 몫. "수치는 인용 안에" 규칙은 H03 |
| 수리 루프 상한 (같은 결함 서명) | 일부 | 넣음 H09 | |
| 상시 규칙 10.4 KB, 스킬 26개 | 없음 | 안 넣음 | |

### lazyneon (lazyargon 위에 더한 것)

| 기능 | 라젤 상태 | 판정 | 이유 |
|---|---|---|---|
| 공용 stdin 읽기 (바이트로 이어 붙임) | 없음 | 넣음 H01 | |
| 되먹임 중계 (ID만 넘김) | 없음 | 안 넣음 | lazyargon과 같다 |
| 고친 경로 수집, 셸 쓰기 대상 파서 | 일부: 지키는 경로만 | 안 넣음 | 쓸 곳이 없다 |
| 거절할 때만 판정을 낸다 (플러그인 공존) | 다름: 라젤은 `allow`를 낸다 | 보류 | 호스트가 `allow`를 승인 생략으로 읽는지 [미확인]. 실기 확인 항목 |
| 큰 쓰기 가드 (개정판) | 없음 | 넣음 H13 | |
| 삭제 가드 | 있음 | 안 넣음 | |
| 한국어 답 형식 가드 | 다른 레인 | 다른 레인 | lazyel-fable 몫 |
| 일꾼 수락 계약 (`worker-contract`) | 일부: `stage --receipt` | 다른 레인 | lazyel-orch2에 알린다 |
| 인계 계약 (`handoff-contract`) | 일부 | H15 (줄여서) | 세션을 넘는 인계 파일은 보류 |
| 메모 소독 (`noteData`) | 일부: 찾기만 | H11·H12에 넣음 | |
| 출처 표식 (`provenance`) | 없음 | 넣음 H16 | |
| 세션 모델 표식 유효기간 | 있음: 10분, 미래 5초 | 안 넣음 | |
| 사용량 가드, 재계획 상한 | 있음: 풀 가드, 보류, 승급 2번 | 안 넣음 | |
| 근거 있는 승급 | 있음: `--cite`를 실패 로그와 대조 | 안 넣음 | |
| 죽은 잠금 회수 | 다름: 잠금은 열린 실행을 가리키고 닫힌 실행이면 치운다 | 안 넣음 | |
| doctor: 훅 배선 서명 | 있음: `hooks.shape` | 안 넣음 | |
| 파일 스위치 (BOM·UTF-16) | 일부 | 넣음 H17 | BOM만 |
| 고정 SHA 업데이트 | 없음 | 안 넣음 | 네트워크 |
| SessionStart 런타임 블록 | 없음 | 안 넣음 | 상시 |
| 주입 사전 필터 | 일부: 다듬기와 풀기가 없다 | 넣음 H11 | |
| 게이트 실행기, v3 판정, 픽셀아트 라우팅, 영어 초안, skeleton | 없음 | 안 넣음 | 모델 전용이거나 호스트 어댑터가 필요하다 |
| dataviz 검사 | 없음 | 안 넣음 | 애드온 몫 |
| 상시 규칙 13.6 KB, 스킬 27개 | 없음 | 안 넣음 | |

## 보류 (결정이나 실기 확인이 필요하다)

- 세션 트리 스냅샷: `open` 때 작업 폴더를 숨은 ref로 남기면 되돌릴 자리가 생긴다. 사용자 저장소에 객체와 ref를 쓰므로 주인이 정한다.
- `allow` 대신 빈 응답: lazyneon은 거절할 때만 판정을 냈다. 라젤은 통과에 `{"decision":"allow"}`를 낸다. 호스트가 이것을 사용자 승인 생략으로 읽으면 바꿔야 한다. 실기에서 본다 [미확인].
- 조회 실패 가드, Stop의 한도 문구 감지: 도구 출력이나 마지막 답이 훅 입력에 오는지 실기에서 본 뒤.

## 다른 레인과 겹치는 곳

- `lib/report.mjs`, `lib/run.mjs`, `lib/cli.mjs`, `lib/hooks.mjs`, `lib/doctor.mjs`는 여러 레인이 함께 고친다. 새 검사는 `lib/guards/`의 새 파일에 두고 이 파일들에는 호출 몇 줄만 넣는다.
- H04는 lazyel-fable의 슬롭 린트 옆에 선다. `lib/guards/slop.mjs`는 건드리지 않는다.
- H10은 lazyel-fable의 시험 약화 감사와 같은 기준(`open` 때의 `HEAD`)을 쓴다. 시험 파일은 그 감사에 맡기고 뺀다.
- lazyneon의 일꾼 수락 계약은 lazyel-orch2 몫이라 만들지 않는다.

## 장부와 겹침

- `FEATURES.tsv`: H09는 F088(진전 없는 실패 3회 멈춤)·F068(같은 실패 명령 세 번째 차단)·F032와 같은 일이다. H05는 F077(주장을 실제 실행과 대조)의 일부다. H15는 F067(모델 없는 인계 요약)·F072에 닿는다. H06은 F097(빈 실행은 통과가 아니다)과 같은 방향이다. 나머지 H 항목은 장부에 없다.
- `SPIRIT.md`: 1번(증거만 완료)은 H03~H06·H10, 3번(같은 실수 두 번이면 구조로)은 H09의 `failures`, 9번(글은 투영)은 `report`가 기계 줄을 스스로 만든다는 점, 10번(조용히 빼지 않기)은 H02.
- `PLAN-NEXT.md`: 1단계 2번(doctor 검사)은 H14가 잇는다. 1단계 4번의 "저장소 설정 신뢰 표시"와 "맞을 땐 0 B인 시작 훅"은 이 수확에 없다.
