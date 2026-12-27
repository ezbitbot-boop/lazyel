# TLA-ts 모델 검사

훅의 "한 번만" 규칙을 작은 TypeScript 모델로 옮겨 [TLA-ts](https://www.tla-ts.com/docs)(npm `tla`, Java 없이 TLC로 모든 순서를 훑는다)로 검사한다. 플러그인은 이 폴더를 쓰지 않고 `npm test`에도 없다. 라젤 본체는 의존성이 없고, 이 폴더만 `tla`를 devDependency로 받는다(`npm run verify:tla`가 `verify/tla/node_modules`에 설치).

## 실행

```
npm run verify:tla                                   # 루트에서. verify/tla에 tla를 받고 모든 규칙을 검사
node verify/tla/check-each.mjs verify/tla/model-stop.ts   # 모델 하나만
```

규칙마다 따로 돌린다(TLC는 한 상태에서 처음 깨진 규칙만 알린다). `witness`로 시작하는 규칙은 **깨져야** 정상이다: 그 반례가 "그 상태에 실제로 닿는다"는 증거라서, 다른 규칙이 헛되이 통과하지 않았음을 보인다. 하나라도 기대와 다르면 종료 코드 1이고, 출력과 반례는 `verify/tla/.out/`에 남는다. 규칙마다 5~30초, 전체 약 4분(M-series Mac, Node 25).

## 모델

| 파일 | 옮긴 코드 | 규칙 |
|---|---|---|
| `model-repeat.ts` | `lib/hook-observation.mjs` `repeatedCall`, `reservePrompt`; `lib/hooks.mjs` `repeatShape`, `handle` | 대화당 최대 한 번 묻는다 · 같은 호출 6번 연속이면 묻는다 · 고치고→시험 순환은 묻지 않는다 · 변경 없이 같은 호출 6번이면 묻는다 |
| `model-stop.ts` | `lib/hooks.mjs` `onStop`·`claimStop`·`runStop`; `lib/value-contract/session.mjs` `measure` | `continue`는 실행을 다시 열어도 대화당 최대 한 번 · 확인 기록 `correctionUsed`는 실제로 보냈을 때만 · `stopNudges`는 보낸 알림만 센다 · 첫 정상 Stop은 해당하는 교정·알림을 모두 싣는다 |
| `model-stop-race.ts` | 같은 Stop에 훅 프로세스 두 개가 겹칠 때, 파일 연산 단위로 | `continue` 최대 한 번 · 값 교정·주장 교정·실행 알림이 사라지지 않는다 · 확인 기록이 사실과 같다 |

모델의 각 규칙 위에 옮긴 코드의 `파일:줄`이 있다. **훅 코드가 바뀌면 모델도 같이 고친다.** 모델은 코드를 import하지 않는다(TLA-ts는 `node:fs` 같은 호스트 호출을 실행하지 못한다). 그래서 코드만 바뀌고 모델이 그대로면 검사는 옛 코드를 통과시킬 뿐이다. 범위는 작다: 호출 종류 3개·9회, Stop 4번·실행 2개, 프로세스 2개.

모델의 해당 줄을 고치기 전 논리로 되돌리면(반복: 모든 쓰기 줄을 변경으로 봄 / 겹침: `.stop` 없이 `.corrected`·`stopNudges`를 먼저 씀) `unchangedLoopAsks`, `wrongValueCorrected`, `nudgeGiven`, `receiptTruthful`이 다시 깨진다(2026-12-20 확인).

## 찾았던 반례 (2026-12-20, 0.3.3 직후 코드)

- **반복 확인** (PR #19에서 고침): 파일에 이미 같은 내용이 있을 때 `npm test` 5번 → 같은 내용 다시 쓰기 → `npm test`. 변경이 없는데 쓰기 줄에서 세기가 끊겨, `시험 2번 → 같은 내용 쓰기`를 되풀이하는 루프를 끝까지 묻지 않았다. 지금은 직전 쓰기와 같은 쓰기는 변경으로 보지 않는다. 대화의 첫 쓰기는 여전히 변경으로 본다(원래 내용을 모른다): `witnessFirstWriteCounts`가 그 경우를 보여 준다.
- **Stop 차례 검사** (PR #20에서 고침): 실행 알림이 대화의 `continue`를 쓴 뒤에 틀린 값이 생기면, 값 교정은 보내지 않았는데 `.corrected`와 확인 기록 `correctionUsed: true`가 남아 `contract status`가 `교정 씀`이라 했다. 두 번째 실행의 `stopNudges`도 알림 없이 1이 되었다.
- **겹친 Stop** (PR #20에서 고침): 두 프로세스 중 하나가 값 교정을 예약하고 다른 하나가 실행 알림만 들고 `.stop`을 먼저 잡으면 값 교정이 사라졌다. 진짜 `scripts/hook.mjs` 두 개로 300번 중 15번 재현.
