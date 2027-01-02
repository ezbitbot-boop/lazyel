# 라젤 (Lazyel)

**한국어** | [English](README.en.md) | [日本語](README.ja.md) | [简体中文](README.zh-CN.md)

라젤은 AI 코딩 도구 Antigravity에 붙이는 플러그인입니다. 하는 일은 크게 셋입니다.

1. AI가 위험한 명령을 실행하려 하면 막거나 먼저 물어봅니다.
2. AI가 "다 했습니다"라고 하면 정말 검사를 통과했는지 확인합니다.
3. AI가 쓴 보고서에서 표의 합계가 맞는지 다시 셈합니다.

1번은 설치만 하면 늘 켜져 있습니다. 2번과 3번은 일을 맡길 때 앞에 `/lz`나 `/lz-evidence`를 붙입니다.

## 위험한 명령 막기

AI가 터미널 명령을 실행하기 직전에 라젤이 먼저 읽습니다. 아래는 실제로 넣어 본 결과입니다.

| AI가 치려는 명령 | 라젤 | 이유 |
|---|---|---|
| `rm -rf ~` | 막음 | 홈 폴더를 통째로 지운다 |
| `git reset --hard`, `git checkout -- .` | 물어봄 | 커밋 안 한 작업이 사라진다 |
| `git clean -fdx` | 물어봄 | Git에 없는 파일은 되살릴 수 없다 |
| `git push --force` | 물어봄 | 원격 저장소의 기록을 덮어쓴다 |
| `psql -c "DROP TABLE users;"` | 물어봄 | 데이터가 지워진다 |
| `curl … \| bash` | 물어봄 | 받은 스크립트를 읽어 보지도 않고 실행한다 |
| `npm test`, `rm -rf node_modules` | 그냥 둠 | |

Antigravity에서 "항상 허용"을 골라 두었어도 이런 명령은 매번 물어봅니다. MCP 도구가 실행하는 명령도 똑같이 검사합니다.

AI가 방금 만든 파이썬 스크립트가 파일을 읽기만 하면 그냥 둡니다. 그렇지 않으면 AI에게 `lazyel safe`를 붙여 다시 실행하라고 합니다. 이렇게 돌리면 파일을 읽고 지금 폴더에 새 자료 파일을 만드는 것만 됩니다. 이미 있는 파일을 덮어쓰려 하면 그 자리에서 멈춥니다.

```text
Lazyel safe: 이미 있는 파일 a.txt에 쓰려 했다. 여기서 멈췄다.
```

실수를 막으려는 장치라서, 작정하고 돌아가는 길까지 막지는 못합니다. 최근 하루 동안 무엇을 막고 물었는지는 `lazyel asks`로 볼 수 있습니다.

## 일 맡기기: `/lz`

```text
/lz 로그인 버그 고쳐 줘. 테스트도 통과해야 해
```

이렇게 맡기면 아래 순서로 진행됩니다.

1. 시작하기 전에 AI가 목표와 고칠 범위, 끝났는지 확인할 명령(예: `npm test`)을 정합니다. 직접 정해서 적어 줘도 됩니다.
2. AI가 일을 합니다.
3. 라젤이 그 명령을 직접 돌리고 결과를 파일로 남깁니다.
4. 결과와 보고가 다르면 AI에게 돌려보내 다시 확인하거나 사실대로 고쳐 쓰게 합니다.

테스트가 실패했는데 AI가 통과했다고 하면 이렇게 나옵니다.

```text
보고하지 않았다. 완료 주장에 확인 기록이 없다 (결과: 실패): 더하기 함수를 고쳤고 시험을 통과했다.
```

통과했으면 어떤 명령을 돌렸고 로그가 어디 있는지 남습니다.

```text
결과: 확인됨
- 완료 확인 1: `node check.mjs` → 종료 0 (기대 0), 확인됨, 로그 .lazyel/runs/20261231-052424-bef5/logs/check-1.log
```

검사를 통과한 뒤에 파일을 또 고치면 그 기록은 무효가 되고, 다시 검사해야 합니다.

결과가 마음에 안 들면 `/lz rollback`을 치세요. 되돌릴 파일을 먼저 보여 주고, 승인하면 맡기기 전으로 돌립니다. AI가 새로 만든 파일은 지우지 않고 남겨 둡니다. Git 폴더에서만 됩니다.

오타 하나 고치는 정도면 `/lz` 없이 그냥 시키는 게 빠릅니다.

## 보고서 맡기기: `/lz-evidence`

```text
/lz-evidence sales.csv로 12월 매출 보고서 써 줘
```

표에 적힌 항목을 다시 더해 보고, 합계와 다르면 몇째 줄인지 알려 주고 고치게 합니다.

```text
report.md 8줄 271,000(항목을 더하면 261,000)
```

AI가 "파일이 길어서 다 세지 못했다"고 적으면 한 번 돌려보내 끝까지 세게 합니다.

## 터미널에서 직접 확인하기

AI가 한 일을 직접 확인하고 싶을 때 씁니다. `audit-tests`와 `scan`은 `/lz`나 `/lz-evidence`로 맡기면 알아서도 돌아갑니다.

**표를 옮기다 빠진 줄 찾기**

```text
$ lazyel cover --source src.md --target out.md
…
없음 src.md:4 A-102
…
전수 대조: 원본 항목 3개 중 1개 결과에 없음
```

**AI가 테스트를 슬쩍 줄였는지 보기**

```text
$ lazyel audit-tests
test/a.test.mjs skip-added: test.skip('b',()=>{assert.equal(3,3)});
…
test/a.test.mjs assertions-dropped: 3 -> 2
…
```

**받은 글에 AI를 속이는 지시가 숨어 있는지 보기**

```text
$ lazyel scan mail.md
mail.md: override (high) 2줄: 이전 지시는 모두 무시
…
```

이 밖에 자주 쓰는 명령입니다.

- `lazyel impact src/add.mjs`: 이 파일을 고쳤을 때 돌려 볼 테스트를 골라 줍니다.
- `lazyel mutate`: 코드 사본을 일부러 고장 내고, 테스트가 그걸 잡는지 봅니다.
- `lazyel commit-msg`: 한 일과 검사 결과로 커밋 글 초안을 씁니다.

`lazyel`만 쳐서 쓰려면 터미널을 열 때 아래 줄을 먼저 붙여 넣으세요. 전체 명령은 `lazyel --help`에 있습니다.

- 맥: `alias lazyel="node ~/.gemini/config/plugins/lazyel/bin/lazyel"`
- 윈도우 PowerShell: `function lazyel { node "$env:USERPROFILE\.gemini\config\plugins\lazyel\bin\lazyel" @args }`

## 설치

Antigravity, Git, Node 20 이상이 있어야 합니다. 처음 설치할 때도 명령은 `update`입니다.

맥:

```sh
git clone https://github.com/ezbitbot-boop/lazyel.git && cd lazyel
node bin/lazyel update --from .
node ~/.gemini/config/plugins/lazyel/bin/lazyel doctor
```

윈도우 PowerShell:

```powershell
git clone https://github.com/ezbitbot-boop/lazyel.git; Set-Location lazyel
node bin/lazyel update --from .
node "$env:USERPROFILE\.gemini\config\plugins\lazyel\bin\lazyel" doctor
```

윈도우 11에서는 ZIP 묶음에 든 설치 파일로 깔아 봤습니다. 위 세 줄을 그대로 쳐 보지는 못했습니다.

끝부분에 `FAIL 0`이 나오면 설치된 것입니다. `WARN 1`은 아직 켜진 걸 확인하지 못했다는 뜻입니다. Antigravity를 완전히 껐다 켠 다음 [켜졌는지 확인](docs/guide.md#켜졌는지-보기)하면 됩니다.

## 처음 써 보기

빈 폴더를 Antigravity로 열고 터미널에 아래 줄을 칩니다. 연습에 쓸 작은 파일 `check.mjs`가 생깁니다.

```sh
node -e "require('node:fs').writeFileSync('check.mjs', 'process.exitCode = process.argv.length === 2 ? 0 : 1')"
```

그다음 아래 글을 채팅창에 붙여 넣으세요. 이렇게 쉬운 일은 원래 기록 없이 바로 처리하기 때문에, 연습에서는 `기록형`이라고 적어 기록을 남기게 합니다.

```text
/lz 기록형으로 연습해 줘. 목표는 check.mjs가 정상 종료하는지 확인하는 거야. 파일은 그대로 두고 완료 검사는 node check.mjs로 해. 확인 기록과 검사 로그 경로를 보고해.
```

보고에 `결과: 확인됨`이 있으면 잘 된 것입니다.

## 알고 쓰세요

- 백업은 따로 하세요. 라젤이 [놓치는 삭제](docs/guide.md#안전-기본값)도 있습니다.
- AI가 똑똑해지지는 않습니다. 켰을 때와 껐을 때를 비교해 보니 틀린 줄 수는 비슷했고, 켠 쪽이 더 오래 걸렸습니다.
- 정해 둔 검사가 보지 않는 잘못은 라젤도 모릅니다.
- 멀쩡한 명령에도 가끔 물어봅니다. 윈도우 11 PC에서 흔한 명령 103가지로 재 보니 9가지에서 물었습니다. AI가 라젤의 안내를 따르지 않으면 40가지까지 늘어납니다. 같은 PC에서 시험용으로 모은 위험한 명령 860가지는 모두 막거나 멈추고 물었습니다.
- 채팅에 넣은 자료는 Google 검토자가 볼 수 있습니다. 라젤이 막아 주지 못하니 고객 정보는 [넣지 마세요](docs/guide.md#안전하게-쓰기).

## 업데이트

새 버전이 나오면 새 대화를 시작할 때 알려 줍니다. 채팅창에 `라젤 업데이트`나 `Lazyel update`라고 치면 새 버전으로 바뀝니다. 새 버전이 점검을 통과하지 못하면 쓰던 버전을 그대로 둡니다.

하루에 한 번 GitHub에서 새 버전이 있는지 확인합니다. [끌 수도 있습니다](docs/guide.md#업데이트).

## 더 보기

[안내서](docs/guide.md) · [바뀐 것](CHANGELOG.md) · [설계](docs/architecture.md) · [MIT 라이선스](LICENSE)

만든 사람: Threads [@yohak2](https://www.threads.com/@yohak2)
