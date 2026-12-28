# 라젤 (Lazyel)

**한국어** | [English](README.en.md) | [日本語](README.ja.md) | [简体中文](README.zh-CN.md)

라젤은 AI 코딩 도구 Antigravity에 붙이는 플러그인이다. 위험한 명령은 실행 전에 막거나 묻고, AI가 "다 했다"고 하면 검사 결과와 맞춰 본다.

## 무엇을 해 주나

아래 판정과 출력은 2026-12-27에 임시 폴더에 설치한 라젤을 직접 돌려 얻은 것이다. 긴 출력은 필요한 줄만 옮겼다.

### 1. 위험한 명령을 막거나 묻는다

설치만 하면 늘 돈다.

| AI가 실행하려는 명령 | 라젤 | 라젤이 댄 이유 |
|---|---|---|
| `rm -rf ~` | 막는다 | 드라이브, 홈, 작업 폴더의 상위를 지운다: ~ |
| `git reset --hard` | 묻는다 | 커밋하지 않은 변경을 버린다 |
| `rm notes.txt` (Git에 없는 파일) | 묻는다 | 되살릴 수 없는 삭제다 (Git에 없는 파일) |
| `rm -rf /tmp/lz-demo` | 그냥 둔다 | 임시 폴더 안의 삭제는 묻지 않는다 |

위의 "묻는다" 두 줄은 Antigravity에서 "항상 허용"이나 터보를 골랐어도 매번 묻는다.

### 2. "다 했다"는 말을 검사 결과와 맞춰 본다

`/lz`로 맡긴 일에서 돈다. 시험이 실패했는데 "고쳤고 시험을 통과했다"고 보고하면 돌려보낸다.

```text
보고하지 않았다. 완료 주장에 확인 기록이 없다 (결과: 실패): 더하기 함수를 고쳤고 시험을 통과했다.
다음: lazyel check로 확인하거나, 주장을 사실대로 고쳐 다시 보고한다
```

그래도 같은 말로 다시 보고하면 결과를 실패로 적고, 그 말에 표시를 붙인다.

```text
결과: 실패
- 더하기 함수를 고쳤고 시험을 통과했다 [확인 기록 없음]
```

### 3. 보고서의 합계를 다시 셈한다

`/lz-evidence`로 맡긴 조사에서 돈다. 표의 항목이 96,000 · 120,000 · 45,000인데 합계를 271,000으로 적으면 한 번 되묻는다.

```text
라젤 계산값 확인(한 번만): 보고서의 항목과 안 맞는 계산값이 있다. report.md 7줄 271,000(항목을 더하면 261,000). 원본에서 명령으로 다시 계산해 틀린 쪽을 고친다. 합계가 맞으면 그대로 둔다.
```

## 설치

Antigravity, Git, Node 20 이상이 필요하다. 받기, 설치, 점검의 세 단계다.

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

마지막에 이렇게 나오면 된다.

```text
결과: FAIL 0, WARN 1 (통과)
```

WARN 1은 `hooks.fired`다. 대화 ID를 지정하지 않으면 훅이 이미 실행됐어도 이 경고가 나온다. 이제 Antigravity를 완전히 껐다 켠다.

**폴더를 신뢰해야 라젤이 켜진다.** Antigravity 2.43.0(2026-12-22)부터 [작업 폴더 신뢰](https://antigravity.google/docs/changelog)가 차례로 켜지는 중이다. 신뢰하지 않은 폴더는 제한 모드로 열리고, 저장소 훅과 플러그인의 실행 부분이 막힌다. 위처럼 홈 폴더에 설치한 라젤의 훅도 막히는지는 실제 기기에서 확인하지 못했다 [미확인].

켜졌는지는 두 가지로 본다.

- `lazyel asks`: 라젤이 묻거나 막은 기록이 나온다. 아직 묻거나 막은 일이 없으면 비어 있다.
- `lazyel doctor --session "<대화 ID>"`: 같은 설치본·작업 폴더·대화에서 최근 15분 안에 SessionStart, 도구 이름이 있는 PreToolUse, Stop이 모두 관측되면 `hooks.fired`가 PASS다. 대화 ID 없이 돌리면 늘 WARN이다.

여기서 `lazyel`은 `node <설치 폴더>/bin/lazyel`이다. 자세한 조건은 [설치 자세히](docs/guide.md#설치-자세히)에 있다.

지우려면 설치 폴더 `~/.gemini/config/plugins/lazyel`(윈도우는 `%USERPROFILE%\.gemini\config\plugins\lazyel`)을 지운다. 업데이트와 되돌리기는 [설치 자세히](docs/guide.md#설치-자세히)에 있다.

## 처음 써 보기

1. 빈 폴더를 하나 만들어 Antigravity로 연다.
2. 그 폴더의 터미널에서 연습용 파일을 만든다.

```sh
node -e "require('node:fs').writeFileSync('check.mjs', 'process.exitCode = process.argv.length === 2 ? 0 : 1')"
```

3. Antigravity 입력창에 이렇게 보낸다.

```text
/lz 기록형으로 연습해 줘. 목표는 check.mjs가 정상 종료하는지 확인하는 거야. 파일을 고치지 말고 완료 검사는 node check.mjs로 해. 확인 기록과 검사 로그 경로를 보고해.
```

4. 보고에 이런 줄이 있는지 본다. 실행 ID는 매번 다르다.

```text
결과: 확인됨
- 완료 확인 1: `node check.mjs` → 종료 0 (기대 0), 확인됨, 로그 .lazyel/runs/20261227-031901-bdc7/logs/check-1.log
```

이 출력은 [터미널에서 같은 명령](docs/guide.md#터미널에서-같은-확인-기록-보기)을 돌려 얻었다. 새로 설치한 Antigravity 화면에서 네 단계를 끝까지 해 본 기록은 아직 없다.

평소에는 이렇게 고른다.

| 이럴 때 | 이렇게 |
|---|---|
| 쉽고 되돌릴 수 있는 일 | 평소처럼 말한다. 위험한 명령 검사만으로 충분하다 |
| 틀리면 손해가 큰 수정, 배포, 삭제 | `/lz <맡길 일>` |
| 자료를 세고 더해 보고서를 쓰는 일 | `/lz-evidence <맡길 일>` |

## 못 하는 것과 주의할 것

- **답이 더 정확해진다는 증거는 아직 없다.** 라젤을 켠 것과 끈 것을 비교했더니 틀린 줄 수가 비슷했고, 시간은 켰을 때 더 걸렸다.
- **격리가 아니다.** 훅(Antigravity가 명령 전에 부르는 검사)은 실수를 막을 뿐이다. 작정하고 돌아가는 길은 막지 못하고, 놓치는 삭제도 있다. 중요한 자료는 따로 백업하고, 가둬야 하면 샌드박스나 별도 OS 사용자를 쓴다. 놓치는 꼴은 [안전 기본값](docs/guide.md#안전-기본값)에 있다.
- **파일 이름 없이 말한 문서는 대조하지 못한다.** "docs/guide.md를 표로 정리해 줘. 지난 회의록도 봐 줘"라고 하면 `docs/guide.md`만 대조한다. 결과는 `확인됨`이 아니라 `docs/guide.md만 대조됨`이고, 보고 끝부분에는 대조한 범위만 적는다. 회의록을 빠뜨렸다고 짚어 주지는 못한다.
- **검사한 만큼만 안다.** `확인됨`은 정한 검사 명령이 통과했다는 뜻이다. 그 검사가 보지 않는 잘못은 모른다.

### 계정과 자료

[Antigravity 추가 약관](https://antigravity.google/terms)과 [FAQ](https://antigravity.google/docs/faq)를 2026-12-19에 확인한 내용이다.

- Antigravity 로그인 토큰을 다른 도구에서 쓰거나, 한 사람의 사용량을 나눠 쓰거나 되팔면 접근이 정지될 수 있다.
- `agy -p`는 한 번에 하나씩만 돌린다. 한꺼번에 많이 돌린 뒤 정지된 사례가 있다.
- 고객 자료와 증거 원본은 대화에 넣지 않는다. 대화 기록은 Google 검토자가 볼 수 있다.

허용되는 쓰임과 계정 설정은 [안전하게 쓰기](docs/guide.md#안전하게-쓰기)에 있다.

## 자세한 문서

| 알고 싶은 것 | 문서 |
|---|---|
| 설치, `/lz` 단계, 설정, 안전 기본값, 애드온, 개발용 명령 | [자세한 안내](docs/guide.md) |
| 보고서 숫자에 근거를 다는 법 | [근거 표지](docs/evidence-markers.ko.md) |
| 보고서 주장 검사와 한계 | [주장 검사](docs/claim-checks.md) |
| 원본에서 결과 값을 다시 계산하기 | [값 계약](docs/value-contract.md) |
| 일에 맞는 모델 고르기와 자가 시험 | [벤치 배정](docs/bench-router.md) |
| 무엇을 코드가 막고 무엇은 못 막나 | [설계](docs/architecture.md) |
| 바뀐 것 | [CHANGELOG](CHANGELOG.md) |

## 상태와 라이선스

상태: v0.3.3. 실제 기기에서 본 것과 아직 못 본 것은 이렇다.

- 확인함: 2026-12-27, 윈도우 11에서 설치와 점검(FAIL 0). 같은 날 그 PC의 Antigravity 터보 설정에서 `git reset --hard`에 확인 창이 떴고, 명령은 실행되지 않았다.
- 확인함: 맥의 임시 홈 폴더에서 위 설치 세 줄과 점검(FAIL 0).
- [미확인]: 값 계약을 실제 Antigravity에서 쓰는 것, `agy plugin validate`, 윈도우에서 `git clone` 줄.

라이선스는 MIT다([LICENSE](LICENSE)).
