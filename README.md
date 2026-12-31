# 라젤 (Lazyel)

**한국어** | [English](README.en.md) | [日本語](README.ja.md) | [简体中文](README.zh-CN.md)

AI 코딩 도구 Antigravity에 일을 맡겼는데 "다 했어요"라더니 열어 보면 안 돼 있다. 저장 안 한 작업을 AI가 날려 버리기도 한다.

라젤은 이런 일을 줄이려고 Antigravity에 붙이는 플러그인이다.

폴더를 통째로 지우는 것 같은 위험한 명령은 실행 전에 막거나 묻고, `/lz`로 맡긴 일은 미리 정한 검사가 통과해야 `확인됨`이라고 적는다.

## 이럴 때 끼어든다

**AI가 홈 폴더를 통째로 지우려 할 때.** 실행 전에 막는다. 저장 안 한 작업을 버리는 `git reset --hard`는 멈추고 나에게 묻는다.

```text
Lazyel 삭제 방지: 드라이브, 홈, 작업 폴더의 상위를 지운다: ~
```

**안 됐는데 됐다고 할 때.** `/lz`로 맡긴 일에서 시험이 실패했는데 "통과했다"고 보고하면 돌려보낸다.

```text
보고하지 않았다. 완료 주장에 확인 기록이 없다 (결과: 실패): 더하기 함수를 고쳤고 시험을 통과했다.
```

**보고서 합계가 틀렸을 때.** `/lz-evidence`로 맡긴 보고서는 표의 숫자를 다시 더해 보고, 안 맞으면 몇째 줄인지 짚어 되묻는다.

```text
report.md 8줄 271,000(항목을 더하면 261,000)
```

**윈도우 11 실제 PC에서 확인(2026-12-31, 커밋 `3679872`)**

- 설치 통과, 실패 0(따로 받은 묶음의 `START.cmd`로 설치). 함께 돌린 작은 시험 묶음 158개도 통과했다.
- 위험한 꼴 281개를 모두 막거나 물었다. 흔한 정상 명령 15개는 모두 통과시켰고, 한 번에 보통 0.3초쯤 걸렸다.
- 숫자 하나를 바꾼 보고서(120,000 → 130,000)를 잡았고, 맞는 보고서는 통과시켰다.

## 할 수 있는 것

| 이런 일이 생기면 → 이렇게 해 준다 | 쓰는 말 |
|---|---|
| **막기** | **켜 두면 저절로** |
| 홈 폴더나 드라이브를 통째로 지우려 한다 → 막는다([놓치는 경우](docs/guide.md#안전-기본값)도 있다) | |
| 저장 안 한 작업, 데이터베이스 자료, 깃(Git) 수정 기록을 날리려 한다 → 멈추고 묻는다 | |
| 인터넷에서 받은 스크립트를 바로 실행하려 한다 → 멈추고 묻는다 | |
| **일 맡기기** | **Antigravity 입력창에** |
| AI가 대충 하고 끝낼까 걱정된다 → 시작 전에 완료 검사를 정하게 하고, 그 결과를 기록으로 남긴다 | `/lz <맡길 일>` |
| 자료를 세어 보고서를 써야 한다 → 합계를 다시 셈하고, "길어서 다 못 셌다"고 하면 마저 세라고 한 번 돌려보낸다 | `/lz-evidence <맡길 일>` |
| 고친 게 마음에 안 든다 → 되돌릴 파일을 보여 주고, 승인하면 맡기기 전으로 돌린다(Git 폴더만) | `/lz rollback` |
| **알려 주기** | **`/lz`나 `/lz-evidence`로 맡기면 저절로, 따로 볼 때는 터미널에** |
| 받은 글에 AI를 속이는 지시가 숨었을까 → 의심되는 줄을 알려 준다 | `lazyel scan <파일>` |
| AI가 테스트를 슬쩍 줄여 통과시켰을까 → 줄어든 검사를 찾아 준다 | `lazyel audit-tests` |
| 이 파일을 고치면 무엇을 돌려 봐야 할까 → 걸리는 테스트만 골라 준다(저절로는 완료 검사를 정하지 않았을 때만) | `lazyel impact <파일>` |
| **직접 확인하기** | **설치한 뒤 터미널에(표 아래 준비 한 줄 먼저)** |
| 표를 옮기다 빠뜨린 줄이 있을까 → 빠진 줄을 찾아 준다 | `lazyel cover --source <원본> --target <결과>` |
| 이 테스트가 고장을 잡기는 할까 → 코드 사본에 일부러 오류를 넣고 테스트가 알아채는지 본다 | [`lazyel mutate`](docs/guide.md#개발) |
| 커밋 글 쓰기 귀찮다 → 한 일과 검사 결과로 초안을 써 준다 | `lazyel commit-msg` |

처음에는 `/lz` 하나만 알아도 된다. 쉽고 되돌릴 수 있는 일은 평소처럼 말한다.

"직접 확인하기"를 쓸 때만, 터미널 창을 새로 열면 한 줄을 먼저 붙여 넣는다. 명령 57개는 `lazyel --help`에 모두 나온다.

- 맥: `alias lazyel="node ~/.gemini/config/plugins/lazyel/bin/lazyel"`
- 윈도우 PowerShell: `function lazyel { node "$env:USERPROFILE\.gemini\config\plugins\lazyel\bin\lazyel" @args }`

## 설치

먼저 Antigravity, Git, Node 20 이상을 깐다. 그다음 세 줄을 차례로 친다. 받기, 설치(처음에도 `update`), 점검(`doctor`)이다.

맥 터미널:

```sh
git clone https://github.com/ezbitbot-boop/lazyel.git && cd lazyel
node bin/lazyel update --from .
node ~/.gemini/config/plugins/lazyel/bin/lazyel doctor
```

윈도우 PowerShell(이 세 줄을 그대로 쳐 본 기록은 아직 없다 [미확인]):

```powershell
git clone https://github.com/ezbitbot-boop/lazyel.git; Set-Location lazyel
node bin/lazyel update --from .
node "$env:USERPROFILE\.gemini\config\plugins\lazyel\bin\lazyel" doctor
```

`결과: FAIL 0, WARN 1 (통과)`가 나오면 깔린 것이다. WARN 1은 고장이 아니라 켜졌는지 아직 모른다는 뜻이고(`hooks.fired`), 바로 아래에서 확인한다. 이제 Antigravity를 완전히 껐다 켠다.

## 켜졌는지 보기

1. Antigravity에서 새 대화를 열고 붙여 넣는다. 대화 ID는 AI가 채운다.

```text
라젤이 켜졌는지 확인해 줘. 파일은 고치지 마.
지금 이 대화 ID로 아래를 돌리고 hooks.fired 줄을 그대로 보여 줘.
node "%USERPROFILE%\.gemini\config\plugins\lazyel\bin\lazyel" doctor --session "이 대화 ID"
```

맥은 셋째 줄을 `node ~/.gemini/config/plugins/lazyel/bin/lazyel doctor --session "이 대화 ID"`로 바꾼다.

2. 답이 끝나면 같은 대화에 `같은 명령을 한 번 더 돌리고 hooks.fired 줄만 보여 줘.`라고 보낸다. 맨 앞이 `PASS`면 켜진 것이다.

```text
PASS  hooks.fired        현재 세션·작업 폴더·설치본: 최근 15분 내 등록 훅 모두 관측
```

첫 답은 WARN이 정상이다. 답이 끝날 때 불리는 훅(Antigravity가 라젤을 부르는 연결)이 있어서 한 번 더 돌려야 한다. 둘째도 WARN이거나 AI가 ID를 모르면 [안 켜졌을 때](docs/guide.md#안-켜졌을-때)를 본다.

## 처음 써 보기

1. 빈 폴더를 만들어 Antigravity로 열고, 그 폴더의 터미널에서 연습용 파일을 만든다.

```sh
node -e "require('node:fs').writeFileSync('check.mjs', 'process.exitCode = process.argv.length === 2 ? 0 : 1')"
```

2. Antigravity 입력창에 이렇게 보낸다. 기록형은 검사 기록을 남기는 방식이다.

```text
/lz 기록형으로 연습해 줘. 목표는 check.mjs가 정상 종료하는지 확인하는 거야. 파일을 고치지 말고 완료 검사는 node check.mjs로 해. 확인 기록과 검사 로그 경로를 보고해.
```

3. 보고에 `결과: 확인됨`과 `종료 0 (기대 0)`이 있으면 된다.

## 못 하는 것

- **AI를 더 똑똑하게 만들지는 못한다.** 켜고 끄고 견줘 보니 답에서 틀린 줄 수가 비슷했고, 켜면 더 오래 걸렸다.
- **작정하고 돌아가는 길은 못 막는다.** [놓치는 삭제](docs/guide.md#안전-기본값)도 있으니 중요한 자료는 따로 백업한다.
- **정해 둔 검사가 안 보는 잘못은 모른다.** "지난 회의록도 봐 줘"처럼 파일 이름 없이 부탁한 문서도 대조하지 못한다.
- **아직 가끔 묻는다.** 윈도우에서 흔한 정상 명령 103꼴 가운데 8꼴을 묻는다(윈도우를 흉내 낸 맥에서, AI가 라젤의 안내대로 다시 부른다고 치고 잰 값). 32꼴은 사람 대신 AI에게 한 번 돌려보낸다. 방금 만든 스크립트는 `lazyel safe`로 읽기와 새 자료 파일 쓰기만 되게 돌리고, 변수로 가린 명령은 풀어서 다시 적게 한다. 감시 실행은 실수를 막는 것이지 완전한 가두기가 아니다. AI가 안내를 안 따르면 40꼴까지 묻는다. 진짜 윈도우에서는 아직 재지 못했다. 앞 판은 실제 PC에서 69꼴을 물었다.
  - 윈도우 PC 한 대의 30일 기록에서 막거나 물어서 멈춰 세운 것: 내용을 끝까지 읽을 수 없는데 드라이브 전체·홈·보호 폴더를 가리킨 명령 43번, 작업 폴더 밖 삭제 4번, 저장 안 한 변경 버리기 2번, 휴지통 비우기 1번. 실제로 위험했는지는 하나하나 가려 보지 않았다.
- **대화에 넣은 자료는 지켜 주지 못한다.** Google 검토자가 볼 수 있으니 고객 자료와 증거 원본은 [넣지 않는다](docs/guide.md#안전하게-쓰기).

## 자세한 문서

- [자세한 안내](docs/guide.md): 업데이트, 지우기, 설정, 계정 주의, 출력 예
- 보고서 검사: [근거 표지](docs/evidence-markers.ko.md), [주장 검사](docs/claim-checks.md)
- [설계](docs/architecture.md), [바뀐 것](CHANGELOG.md)

## 상태와 라이선스

상태: v0.3.3. 라이선스는 MIT다([LICENSE](LICENSE)).

2026-12-31 확인. [미확인 목록](docs/guide.md#확인한-것과-아직-못-본-것)

- 윈도우 11 Pro PC: 설치(FAIL 0), Antigravity 새 대화에서 `hooks.fired` PASS. `git clone`이 아니라 따로 받은 묶음(zip)의 `START.cmd`로 깔았다.
- 맥의 임시 홈 폴더: 위 세 줄(FAIL 0).
