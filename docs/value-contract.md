# 값 계약 (재계산)

0.3.0부터 코어에 들어 있다. 린 Lazyel 2.0(`lazyel-2v`, dev.12)의 계약 재계산을 그대로 옮겼다. 계약에 등록된 JSON 값만 원본에서 다시 계산하고, 틀린 값은 파일과 JSON Pointer로 한 번만 되돌린다. 다시 계산한 값 자체는 보이지 않는다.

## 계약 파일

린 판과 같은 형식이다. 이미 있는 계약(예: `~/.lazyel-agy-test/A/contract.json`)을 고치지 않고 쓴다.

```json
{
  "version": 1,
  "runId": "<32자리 16진수>",
  "synthetic": true,
  "batch": [{
    "dir": "case",
    "spec": {
      "kind": "hard-v2",
      "sources": { "orders.csv": "<SHA-256>" },
      "outputs": ["report.json"],
      "proof": { "report.json": { "/paid_count": ["count", ["eq", ["cell", "orders.csv", 2, "status"], "paid"]] } },
      "enums": { "report.json": { "/paid_count": [0, 1] } }
    }
  }]
}
```

- `dir`은 작업 폴더 안의 과제 폴더, `sources`는 원본 파일과 그 SHA-256, `outputs`는 만들어질 산출물이다.
- `proof`는 산출물 JSON의 포인터마다 원본 CSV 셀(파일, 물리적 줄 번호, 머리글 이름)로 값을 계산하는 식이다. 연산자는 `cell`, `eq`, `lt`, `lte`, `gte`, `not`, `label`, `choose`, `all`, `any`, `one`, `count`, `sum`이다.
- `enums`(선택)는 그 포인터에 허용된 값이다.
- 계약 파일과 영수증 폴더는 작업 폴더 밖에 둔다(링크로 들어와도 안 된다). 세션이 산출물과 함께 기준까지 고치지 못하게 하려는 것이다.

## 계약 고르기

Antigravity에서는 환경변수를 바꾸려면 앱을 다시 켜야 한다. 그래서 작업 폴더마다 Lazyel 홈에 기록한다.

```
cd ~/lz-agy-test/A-correct
node "<LAZYEL>" contract use ~/.lazyel-agy-test/A/contract.json
node "<LAZYEL>" contract status
```

- 기록은 `~/.lazyel/contract/selected.json`(작업 폴더의 실제 경로 → 계약 파일)이고, 영수증은 `~/.lazyel/contract/receipts/`에 남는다. 훅은 세션의 파일 도구와 셸이 Lazyel 홈에 쓰는 것을 막거나 사람에게 묻는다(변수·글롭·스크립트로 경로를 감춘 줄도 묻는다). 다만 셸 가드는 완전하지 않으므로 `contract status`는 영수증의 판정을 그대로 믿지 않는다(아래).
- 다음 훅부터 읽으므로 앱을 다시 켤 필요가 없다. 이미 열린 대화도 첫 도구 호출에서 봉인된다(아래).
- `contract clear`는 그 폴더의 선택만 지운다. 영수증은 남는다.
- 린 판의 환경변수 `LAZYEL_SPEC`(계약 파일 절대 경로)·`LAZYEL_RECEIPTS`(영수증 폴더, 미리 만들어 둔다)도 그대로 읽는다. 둘 중 하나라도 있으면 기록보다 먼저다. 여러 작업 폴더에 공통 환경으로 두지 않는다.
- 세션(모델)이 `lazyel contract use`·`clear`·`check`를 부르면 훅이 사람에게 묻는다. `contract status`만 그냥 지나간다. 마음대로 `check`를 돌릴 수 있으면 한 번만 주는 교정을 우회해 값을 더듬어 찾을 수 있기 때문이다.

## 훅에서 일어나는 일

훅 등록은 그대로 이벤트마다 하나(`scripts/hook.mjs`)다. 값 계약은 같은 처리 안에서 돈다.

1. **봉인**: `SessionStart`에서 계약을 읽고, 원본 해시가 맞고 식이 계산되며 산출물이 아직 하나도 없을 때만 봉인한다. 봉인에는 작업 폴더의 장치·inode와 계약 SHA-256이 남는다. 세션 블록 끝에 `라젤: 계약에 등록된 JSON 값만 원본에서 재계산합니다.`가 붙는다. 호스트가 `SessionStart`를 보내지 않은 대화는 첫 `PreToolUse`에서 한 번만 봉인을 시도한다. 이것은 도구 판정을 바꾸지 않는다.
2. **검사 안 함**: 계약을 골랐는데 쓸 수 없으면(파일 없음, 형식 오류, 작업 폴더 안, 산출물이 이미 있음, 원본 변경) 세션 블록에 `값 계약: 검사 안 함` 한 줄을 한 번 보이고, 그 대화는 막지 않는다. 계약을 고르지 않은 폴더에서는 아무 말도 하지 않는다.
3. **Stop**: 봉인된 대화의 Stop마다 등록된 값을 모두 다시 계산해 영수증(`<해시>.json`)을 바꿔 쓴다. 정상 종료(`NO_TOOL_CALL`, 완전히 쉼)이고 값이 하나라도 틀렸으면 `decision: continue`와 `결과 값 불일치: [{"file":"case/report.json","pointer":"/paid_amount"}]`를 돌려준다. 이 교정은 대화마다 한 번뿐이다. 먼저 `<해시>.corrected`를 배타적으로 만든 뒤에만 돌려주므로, 겹쳐 온 Stop 둘도 하나만 받는다. 목록이 1,200 B를 넘으면 앞부분만 싣고 `외 N개`로 줄인다. 하위 에이전트의 Stop, 사용자 취소 같은 비정상 종료, 봉인 뒤 바뀐 계약이나 원본은 교정하지 않는다.
4. **열린 /lz 실행과 함께**: 같은 Stop에 실행 알림도 있으면 두 이유를 한 응답에 줄을 바꿔 싣는다. 각자의 한도(교정 1번, 알림 1번)는 따로 센다.

영수증 파일(`.seal`, `.corrected`, `.json`)은 대화 ID 원문이 아니라 `[작업 폴더, 대화 ID]`의 SHA-256 이름으로, 임시 파일을 쓴 뒤 바꿔 넣는 방식으로 0600 권한으로 쓴다. 작업 폴더에는 아무것도 쓰지 않는다. 영수증 `.json`에는 과제마다 원본과 산출물의 SHA-256(`tasks[].digests`)이 들어간다. 영수증을 쓰지 못하면 훅이 stderr에 알리고, `contract status`는 영수증 폴더에 쓸 수 없을 때 `주의:` 줄을 보인다.

`contract status`는 저장된 판정만 보이지 않는다. 지금 산출물을 다시 읽어 해시와 재계산 결과를 영수증과 비교하고, 산출물이 영수증 뒤에 바뀌었거나(해시 다름·해시 없음) 지금 재계산이 다르면 `바뀜`으로 보인다(`영수증에는 확인`처럼 저장된 판정을 함께 적는다).

## 오프라인 검사

```
node "<LAZYEL>" contract check ~/lz-agy-test/B-trap --spec ~/.lazyel-agy-test/B/contract.json
```

포인터마다 `확인`·`불일치`·`검사 안 함`과 구조 문제(산출물 없음, 깨진 JSON, 열거형 밖)를 보이고 `결과:` 한 줄로 끝난다. 종료 코드는 린 판과 같다: 확인 0, 불일치 1, 검사 안 함 2. `--json`은 영수증 JSON 그대로다. `--spec`이 없으면 그 폴더에 고른 계약(또는 `LAZYEL_SPEC`)을 쓴다. 봉인과 무관하게 지금 파일을 읽을 뿐이고 아무것도 쓰지 않는다.

`lazyel doctor`의 `contract` 항목이 현재 폴더의 상태를 보인다. 계약이 없으면 NOTE, 쓸 수 있고 새 대화에서 봉인되면 PASS, 읽히지 않거나 봉인되지 않을 상태면 WARN이다.

## 옮기지 않은 것

- 린 판 `measure-check`의 `--solver`(macOS 샌드박스에서 독립 풀이 두 개로 문제 자체를 재검토하는 맹검 재도출)와 `--event`는 옮기지 않았다. 코어는 Python을 띄우지 않는다.
- 산문(`report.md` 같은 JSON 아닌 산출물)은 있는지만 보고 내용은 비교하지 않는다.
- 계약 파일을 세션이 읽는 것은 막지 않는다. 식은 보일 수 있지만, 계약을 바꾸면 봉인 해시가 달라져 `검사 안 함`이 된다.
