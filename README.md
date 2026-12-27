# 라젤 (Lazyel)

**한국어** | [English](README.en.md) | [日本語](README.ja.md) | [简体中文](README.zh-CN.md)

라젤은 Antigravity(agy) 플러그인이다. 일 하나를 맡기면 그 일에 충분한 가장 싼 Gemini 모델로 돌린다.
모델이 "다 됐어요"라고 하기 전에 증거로 확인한다: 완료 검사의 확인 기록, 그리고 값 계약을 고른 폴더에서는 결과 JSON 값을 원본에서 다시 계산한다.
어떤 일에 어느 모델을 쓸지는 실측 벤치(자가 시험 점수표)로 정한다.

상태: v0.3.3. 공개 전 적대적 검토 3바퀴를 반영했고, 보고서 주장 검사를 더한 뒤 독립 검토로 보강했다([CHANGELOG](CHANGELOG.md)). Antigravity 실기에서 훅 발화와 값 계약은 아직 [미확인]이다.

## 30초 설치

Node 20 이상만 있으면 된다. 받기 → 설치 → 점검, 세 단계다.

```sh
git clone https://github.com/ezbitbot-boop/lazyel.git && cd lazyel
node bin/lazyel update --from .
node ~/.gemini/config/plugins/lazyel/bin/lazyel doctor
```

Windows PowerShell(5.1·7 공통):

```powershell
git clone https://github.com/ezbitbot-boop/lazyel.git; Set-Location lazyel
node bin/lazyel update --from .
node "$env:USERPROFILE\.gemini\config\plugins\lazyel\bin\lazyel" doctor
```

`update --from .`이 `~/.gemini/config/plugins/lazyel`(Windows는 `%USERPROFILE%\.gemini\config\plugins\lazyel`)에 설치한다. doctor의 FAIL이 0이면 Antigravity를 다시 켠다. 처음에는 `hooks.fired`가 WARN이다(훅이 아직 불린 적 없음). 더 자세한 것은 아래 [설치 자세히](#설치-자세히)에 있다.

## 라젤 없이와 비교

| | 라젤 없이 | 라젤 |
|---|---|---|
| 모델이 "다 됐어요"라고 할 때 | 그 말을 믿는다 | 완료 검사 명령의 종료 코드와 로그를 확인 기록으로 남긴다. 값 계약이 있으면 등록한 값을 원본에서 다시 계산해, 틀리면 대화를 한 번 되돌린다([값 계약](docs/value-contract.md)) |
| 보고서의 합계·차이·개수가 틀렸을 때 | 사람이 다시 셈해야 안다 | `/lz-evidence`에서는 보고서의 항목으로 다시 셈해, 항목과 안 맞으면 한 번 되묻는다([7절](docs/evidence-markers.md#7-판정)) |
| "파일이 길어서 다 못 셌다"고 적었을 때 | 빠진 답을 사람이 찾아 다시 시켜야 한다 | `/lz-evidence`에서는 도구 한계로 세거나 읽지 못했다고 적은 줄을 한 번 되돌려, 스크립트로 처음부터 끝까지 세게 한다([7절](docs/evidence-markers.md#7-판정)) |

## 언제 `/lz`를 쓰나

쉬운 일이고 되돌릴 수 있다면 `/lz` 없이 진행한다. 기본 훅만 감시하므로 추가 모델 비용은 거의 없다.
미확정 값·배포·삭제·push·보고서 수치처럼 잘못 결정했을 때 손실이 큰 일에만 `/lz`를 쓴다.
agy 팁: 작업 중 곁질문은 `/btw <질문>`(본 대화 기록에 안 남음), 한 번만 다른 모델에 물을 때는 `/model <모델> <질문>`(기본 모델 유지).
기록형 짧은 길은 옵트인이다. [맨 실행과의 3회 비교표](bench/runs/SHORT-PATH.md).

[설계와 R1–R5 결정 기록](docs/architecture.md).

## 안전하게 쓰기

근거: [Antigravity 추가 약관](https://antigravity.google/terms) 6항, [FAQ](https://antigravity.google/docs/faq)(2026-12-19 확인).

- 허용: 고치지 않은 Antigravity를 지원되는 방법으로 쓰는 것. 헤드리스 CLI(`agy -p`), ACP로 다른 화면에 감싸기, 다른 하네스에서 도구·서브에이전트로 부르기, 훅·플러그인·스킬·규칙·MCP로 설정하기. 라젤은 훅·플러그인·스킬·규칙 방식이다.
- 금지: Antigravity의 로그인 토큰(OAuth 등)을 공식 런타임 밖의 서드파티 도구에서 쓰기, 런타임을 고치거나 우회하기, 하네스를 외부 에이전트의 모델 프록시로 쓰기, 한 사람의 사용량을 여러 사람이 나눠 쓰거나 되팔기. 어기면 Antigravity 접근이 정지될 수 있다(이의 신청 경로 있음).
- 헤드리스는 허용이지만 한 번에 하나씩 쓴다. `agy -p` 병렬 호출이나 동시 요청을 많이 보낸 뒤 정지된 사례가 있다([사례 모음](docs/ORCHESTRATION-GOAL.md)). 라젤은 `agy`를 실행하지 않는다.
- 전용 개인 계정 하나만 쓴다. VPN을 끄고 쓰고, AI credits 설정은 Never로 둔다. 정지되면 이의 신청은 한 번만 한다.
- 고객 자료와 증거 원본은 세션에 넣지 않는다. 대화 기록은 Google 검토자가 볼 수 있다(약관 5항). 세션에는 합성 자료나 비식별 자료만 넣는다.
- 남는 위험: 라젤의 훅 가드는 실수와 쉬운 길을 막을 뿐, 마음먹은 세션을 가두는 경계가 아니다. 완전한 격리가 필요하면 Antigravity의 명령 승인(자동 실행 끄기)이나 샌드박스, 별도 OS 사용자로 돌린다.

## 설치 자세히

필요한 것은 Node 20 이상뿐이다. 의존 패키지가 없다. 위 30초 설치(`update --from .`)가 아래 1·2단계를 대신한다.

1. 이 저장소를 플러그인 폴더에 둔다. 전역은 `~/.gemini/config/plugins/lazyel`(Windows는 `%USERPROFILE%\.gemini\config\plugins\lazyel`), 작업 폴더별은 `<작업 폴더>/.agents/plugins/lazyel`이다 [문서: https://antigravity.google/docs/plugins].
2. 그 폴더에서 `node bin/lazyel doctor`(Windows는 `node bin\lazyel doctor`)를 돌려 FAIL이 0인지 본다. 처음에는 `hooks.fired`가 WARN이다(훅이 아직 불린 적 없음).
3. Antigravity에서 플러그인이 켜져 있는지는 호스트 화면에서 본다. Lazyel은 설치도, 켜고 끄기도 대신 하지 않는다.
4. 플러그인을 켠 채 새 대화에서 셸 명령 하나를 시키고 그 응답이 끝날 때까지 기다린다. 현재 호스트 대화 ID를 알 수 있을 때, 그 작업 폴더에서 설치본의 `node "<LAZYEL>" doctor --session "<현재 호스트 대화 ID>"`를 실행한다. `<LAZYEL>`은 설치 폴더의 `bin/lazyel` 절대 경로다. 같은 설치본·폴더·대화에서 등록 훅이 각각 최근 15분에 기록된 경우만 `hooks.fired`가 PASS다. ID를 호스트에서 확인할 수 없거나 WARN이면 발화 여부를 단정하지 않는다. `hooks.model`도 현재 조건의 `PreToolUse.modelName`만 표시한다. 이 두 항목은 로컬 관측이지 독립 증명이 아니다.
도구 이름을 읽을 수 없는 `PreToolUse`는 승인 요청을 반환하고 `doctor`에 입력 키 이름만 남긴다. Lazyel 훅은 호스트 권한·파일시스템 격리를 대체하지 않는다. 기본 확인 기록은 로컬에 남는 파일이다. 별도의 [운영자 서명](docs/receipt-attestation.md)은 그 기록의 무결성만 확인하며 외부 작업 성공을 증명하지 않는다.

`doctor`의 `skills.host-limit`은 두 경우를 구별한다. agy가 미리 삽입하는 스킬은 YAML 헤더를 뺀 본문이 24,000 B를 넘으면 뒤가 잘린다. 필요할 때 읽는 `SKILL.md`는 파일 전체가 800줄 또는 46,080 B를 넘으면 끝까지 보려면 추가 읽기가 필요하다. 둘 다 WARN이며 라젤 자체의 8,000 B 검사는 별개다. 플러그인 안에서 `rules/` 밖에 둔 `GEMINI.md`·`AGENTS.md`도 WARN이다.

`doctor`의 `rules.lint`는 세션이 읽는 지시 파일(`~/.gemini/GEMINI.md`, 작업 폴더의 `GEMINI.md`·`AGENTS.md`, Lazyel의 `rules/AGENTS.md`)에서 같은 지시 줄(공백·대소문자 무시)과 같은 말이 한쪽은 항상·반드시, 다른 쪽은 절대·금지 아래 있는 상충 의심을 찾는다. 모델을 부르지 않고 파일:줄 쌍만 보이며 줄 내용은 내보내지 않는다. 결과는 WARN까지다.

상시 문맥은 바이트로 잰다(`lazyel budget`): `rules/`의 모든 파일, 스킬마다 이름과 설명, 세션 블록. 세션 블록이 가장 길 때(표에 없는 모델 이름, 깨진 설정, 열린 실행)의 합계가 2,500 B를 넘으면 doctor의 `budget.always-on`이 FAIL이다. 호스트가 보낸 모델 이름은 60 B에서 자르고 한 줄로 만든다. 훅이 허용된 도구 호출에 글을 붙이거나(20 B 초과) Stop 알림이 300 B를 넘으면 `budget.hooks`가 FAIL이고, 8,000 B를 넘는 스킬 본문은 어느 스킬이든 `skills`가 FAIL이다.

업데이트는 사람이 명령으로 한다: `node bin/lazyel update check`(비교만), `node bin/lazyel update`(최신 안정판 태그를 받아 doctor 확인 뒤 교체, 실패면 자동 되돌림), `node bin/lazyel update rollback`. 첫 설치는 저장소 사본에서 `node bin/lazyel update --from .`이다. 자동 확인·자동 설치는 없다. 자세한 것은 [docs/bench-router.md](docs/bench-router.md).

지우려면 플러그인 폴더(`~/.gemini/config/plugins/lazyel`, Windows는 `%USERPROFILE%\.gemini\config\plugins\lazyel`)를 삭제한다. 이전 판 보관본(`versions/`), 설정, 훅 기록까지 모두 지우려면 `~/.lazyel`(Windows는 `%USERPROFILE%\.lazyel`)과 각 작업 폴더의 `.lazyel`도 함께 삭제한다.

`plugin.json`은 공식 스키마만 쓴다(https://antigravity.google/docs/build-plugins). `agy plugin validate`는 이 저장소에서 돌려 보지 않았다 [미확인].

## 첫 확인 기록

1. 설치가 끝나면 플러그인 폴더가 아닌 빈 작업 폴더를 Antigravity에서 연다. 그 작업 폴더에서 첫 연습을 한다.
2. 셸에서 아래 한 줄로 합성 검사용 파일을 만든다. 고객 자료나 기존 저장소는 필요 없다.

```sh
node -e "require('node:fs').writeFileSync('check.mjs', 'process.exitCode = process.argv.length === 2 ? 0 : 1')"
```

3. Antigravity 입력창에 다음을 보낸다. 짧고 단순한 일이더라도 이번에는 기록형 경로를 명시한다.

```text
/lz 기록형으로 연습해 줘. 목표는 check.mjs가 정상 종료하는지 확인하는 거야. 파일을 고치지 말고 완료 검사는 node check.mjs로 해. 확인 기록과 검사 로그 경로를 보고해.
```

4. 보고에 `완료 확인 1`, 명령, 종료 코드, `.lazyel/runs/<실행 ID>/logs/check-1.log`가 있는지 본다. 막혔으면 성공으로 바꾸지 말고 표시된 확인이나 승인을 처리한다.

### 호스트 없이 CLI로 같은 확인 기록 보기

아래에서 `<LAZYEL>`은 설치 폴더의 `bin/lazyel` 절대 경로다. 이 예제는 빈 프로필에서 위에서 만든 파일을 사용한다. 호스트에서 `/lz`가 연결됐다는 검사는 아니다.

```sh
node "<LAZYEL>" doctor --json
node "<LAZYEL>" open "check.mjs 검증"
node "<LAZYEL>" brief --goal "check.mjs 정상 종료" --done "node check.mjs" --scope "check.mjs"
node "<LAZYEL>" check
node "<LAZYEL>" report --did "합성 파일 검사"
```

## /lz

```
/lz 실패하는 테스트를 고치고 통과 로그를 남겨 줘
```

기록형 `/lz`에서는 `lz.auto_features`가 기본 `true`이며, 기본으로 켜지는 것은 판정불가를 실제로 잡아낸 두 기능뿐이다: 보고서의 수치·인용에는 V·원문 결속, 리팩터에는 M(골든 진입점). W(의도 카드)·Y(에러 로그 재현)·Z(참고 저장소 이식)·L(시나리오)·`visual`(화면 연결점 안내)은 옵트인이다: `~/.lazyel/config.json`에 `{"lz":{"features":["Y","Z"]}}`처럼 켤 것만 적는다. G는 `lz.sketch`, T·U는 수동이다. 선택만으로는 아무것도 출력하지 않고, 기능이 검사를 추가하거나 증거가 없을 때만 명령마다 `자동 검사:` 한 줄을 낸다. 선택과 승인은 다르다. 원문 지문·승인된 진입점·동등성 확인 기록 등이 없으면 해당 검사는 확인되지 않는다. 기존 수동 방식은 `{"lz":{"auto_features":false}}`를 설정한다(옵트인 기능도 함께 꺼진다).

V의 승인 입력은 작업 폴더 밖 `$LAZYEL_HOME/auto-evidence.json`에서 읽는다. 키는 작업 폴더의 실제 절대 경로, 그 아래는 실행 과제 원문의 SHA-256이다. 예: `{"<workspace>":{"<task-sha256>":{"V":{"artifact":"report.md","catalog":"catalog.json","sha256":"<catalog-sha256>"}}}}`. 작업 폴더가 제공한 지문이나 최종 검사 명령의 성공만으로는 원문을 승인하지 않는다.

어려운 구현에는 의도 카드 W를 붙인다. `open` 또는 `brief`에 `--priority`, `--empty`, `--invariant`로 답할 수 있고, 빠진 답은 가정으로 `.lazyel/runs/<id>/intent.md`에 남긴다. 수동 모드에서는 `lz.intent:true`로 카드를 켤 수 있다.

`lz.sketch:true`는 어려운 구현의 첫 브리프에서만 두 골격을 비교한다. `--skeleton-a`와 `--skeleton-b`에 각 1~10줄, `--choose A|B`와 `--why`에 선택·이유를 준다. 작업 폴더를 바꾼 뒤 제출한 비교는 받지 않는다. 표는 설계 기록이지 실행 가능한 코드나 완료 증거가 아니다.

**참고 구현 이식:** `lazyel transplant --from ../reference --feature normalizeTag --json`은 라이선스·새 의존성 후보·관습 차이와 리터럴 시험 벡터를 추출한다. 참고 코드는 실행하거나 복사하지 않는다. 현재 자동 해석 범위는 JS/TS `assert`의 리터럴 입력·출력/예외다. 해석하지 못한 조건은 수동 검토 대상이며, 라이선스 표시는 법률 판단이 아니다.

대상 작업 폴더의 검사 어댑터에서 각 벡터의 `args`로 **대상 구현**을 호출한다. 표준 출력에 `LZ-PARITY {"id":"<벡터 ID>","args":[…],"value":…}` 한 줄씩 남긴다(예외는 `"value"` 대신 `"error":true`). 값을 기대값에서 복사하지 않는다. 이 어댑터를 `--done`으로 `lazyel check`한 뒤, 같은 `transplant` 명령에 `--run <실행 ID>`를 붙인다. 현재 트리·로그 지문·입력·관측값을 대조한 결과가 원장에 남는다. 참조 구현 자체의 통과나 열거되지 않은 동작까지 증명하는 것은 아니다.

**화면·차트 납품:** [lazyel-visual](companions/lazyel-visual/README.md)은 기능별 검증 지도, 320px 본문 잘림, 동일 상태 PNG, 선형 막대와 범례색의 관측을 분리한다. 코어에 브라우저 의존성이나 자동 설치를 더하지 않는다. 보고 확인 기록의 통과와 제품 기능의 정상 여부는 별개다.

작고 낮은 위험이며 별도 관문·확인 질문·길잡이가 필요 없는 일에는 `다음: 맨 실행`만 출력한다. 같은 세션에서 업무와 그 업무의 일반 확인을 수행한다. Lazyel 실행 ID, 브리프, 단계·보고 확인 기록, 추가 모델 호출은 없으며 `확인됨`을 부여하지 않는다. 보호 자료·외부 효과나 높은 위험이 새로 드러나면 손대기 전에 멈추고 기록형 `open`으로 다시 분류한다. 기존 실행 잠금, 한도 보류와 중단선, 일반 호스트 훅은 그대로다. 아래 표는 기록형 경로다.

`~/.lazyel/config.json`의 `{"lz":{"short":true}}`는 기록형 짧은 길을 시도한다. `open`에 목표·단일 추적 파일·사전 승인된 관련 `node --test` 명령을 함께 준다. `다음: 짧은 길`이면 그 파일만 수정하고 `lazyel finish`로 한 번 검사한다. 성공 확인 기록 한 줄의 경로에서 원래 검사 로그를 볼 수 있다. 보호 자료·미승인 결정·외부 동작·삭제·별도 검증이 필요한 경우 기존 절차를 따른다.

agy를 다시 열었을 때 이전 대화의 실행이 남아 있으면, `SessionStart`에서 이어갈지 취소할지 묻는다. 이어가려면 원래 작업 폴더에서 `lazyel status`로 다음 단계를 보고, 그만두려면 `lazyel cancel`을 쓴다. `status`와 `doctor`는 세션 ID가 다르다는 근거와 마지막 실행 기록 이후 지난 분을 표시한다. 시간만으로 중단을 단정하거나 자동 취소하지 않는다.

**agy 입력창에서 사람이 고르는 명령** ([출처와 적용 기준](docs/AGY-TIPS-1212.md)):

- 같은 업무에서 조사만 길어졌다면 `/compact 브리프의 범위를 유지하고 실패한 테스트 하나를 다시 확인해`처럼 다음 단계를 붙인다. 요약 뒤 멈추려면 `/compact`만 쓴다. 열린 실행에서는 요약보다 `brief.md`와 실제 검사 기록이 기준이다.
- 화면만 정리할 때는 `Ctrl+L`, 무관한 업무를 새 대화에서 시작할 때는 `/clear`다. 어느 쪽도 열린 `/lz`를 취소하지 않는다.
- 비보호 대화의 곁질문은 `/btw 재시도 횟수는 어디에 정의돼?`처럼 따로 묻는다. 답은 본 대화에 들어가지 않지만 기존 대화와 권한을 물려받으므로 비밀 격리나 독립 확인 수단은 아니다.
- 비보호 작업에서 반례가 필요하면 로컬 검사부터 쓴다. 필요할 때만 사람이 `/model <다른 모델> <확인 질문>`으로 한 번 물을 수 있다. 기본 모델은 그대로지만 추가 호출이며, 답 자체는 라젤의 완료 확인 기록이 아니다.

`/lz rollback [실행 ID]`는 추적 파일 복원 목록과 건드리지 않을 미추적 파일을 보여준다. 적용하려면 사람이 표시된 `/lz rollback ID --yes`를 직접 보내고 호스트에서 승인한다. 직전 상태도 보관하므로 `/lz rollback ID --undo`로 반대 방향을 미리 볼 수 있다. 브랜치와 HEAD, 일반 stash 목록은 바꾸지 않는다. 별도의 편집이 진행 중일 때는 사용하지 않는다. Git 루트가 아니거나 보호 자료·외부 필터·특수 인덱스로 안전하게 보관할 수 없으면 시작점은 없다. HEAD 변경이나 미추적 경로 충돌은 적용하지 않는다.

어려운 작업·무거운 작업의 완료 검사들이 모두 통과하면 되감을 수 있는 Git 상태에서는 마지막 검사 단계 ID와 추적 파일 스냅샷을 원장에 기록한다. `lazyel rollback <실행 ID> --to s4`는 그 단계와의 차이만 미리 본다. 적용하려면 사람이 그 단계용 승인 명령을 직접 보내야 한다. 성공한 검사 지점이지 최종 승인·미추적 파일 백업이 아니다. 일반·실패 검사에서는 단계 스냅샷을 만들지 않는다.

**인수 조건과 인계 점검** (명시한 경우만):

- `lazyel open "표제 수정" --goal "표제 교체" --scope 'paths:["title.txt"]' --done "node check.mjs" --owner-check "표제가 인쇄물에 맞는가"`처럼 기계 검사와 사람 확인을 따로 요구할 수 있다. `--owner-check`를 반복하면 항목을 함께 보여준다. `finish`가 대기하면 사람이 `status`의 `/lz owner-approve <실행 ID> <지문>`을 직접 입력하고 호스트에서 확인한 뒤 `lazyel report`로 닫는다. 재검사·내용 변경 뒤 이전 지문은 쓸 수 없다. 승인 없이 닫으려면 항목마다 `report --unverified "항목: 이유"`를 주거나 취소한다.
- `paths:["src","package.json"]`은 작업 폴더 기준의 정확한 경로 또는 그 하위 경로다. `report`는 시작 뒤 추가·삭제·내용 변경된 경로를 허용 목록과 대조한다. 이탈 또는 시작 목록 분실이면 `확인됨`이 아니다. 이미 있던 수정·무시 파일·권한 비트만의 변화는 이 대조 대상이 아니다. `--scope "src/와 test/app.js만 수정"`이나 `--scope "only src/, test/"`처럼 경로만 명시한 한정 목록도 `paths:`로 고정한다. 설명이 섞이거나 범위가 모호하면 변환하지 않는다.
- `검색과 정렬을 고쳐 줘`처럼 간단한 변경 대상을 여럿 나열한 요청에서 `--goal`과 완료 확인에 빠진 항목은 브리프에 알린다. `--did`에도 없으면 `판정불가`다. 하지 못한 항목은 `--unverified "정렬: 이유"`로 남긴다. 명시한 이름을 대조하며 동의어나 실제 구현 여부를 판단하지 않는다.
- 계획이 기대지만 직접 확인하지 않은 믿음은 `open`·`brief`에 `--assume "<믿음>"`(반복 가능)으로 준다. 브리프에 확인 전 가정으로 적히고, 다시 쓴 브리프도 이어받는다. 철회는 `--drop-assume "<번호>: <이유>"`로만 하며 브리프와 보고에 남는다. 가정은 `finish`·`report`의 `--checked "<번호>: check <완료 확인 번호>"`로, 그 완료 확인이 지금 상태에서 통과한 확인 기록이 있을 때만 닫힌다. 다른 글은 자기 신고로 표시되고 닫지 않는다. 닫지 않은 가정은 `확인하지 못한 것`에 남아 결과가 `판정불가`다. 시작 상태에서 이미 통과하는 확인은 `--final-done`으로 넣는다.
- `lazyel handoff --json`은 Git 루트에서 미커밋 추적 경로 수, 미추적 파일 수, 로컬 원격 추적 참조와 앞선 커밋 수를 읽는다. 작업자 소유권이나 원격 도달을 증명하지 않는다. 참조 없음, 외부 clean 필터 등으로 판단할 수 없는 값은 `null`. 인덱스·브랜치·원격은 변경하지 않는다.
- `lazyel spend --json`은 Lazyel 홈에 남은 완료 원장 전체의 추정 범위를 합산한다(단위: 주간 풀 %p, 주차별 청구액 아님). 원장이 없거나 깨진 행·중복 실행 ID가 있으면 합계는 `null`이다. 실제 비용은 항상 `null`이며 0원이라는 뜻이 아니다. [비교 근거와 채택 판정](docs/CATALY-SA-ABSORB-1212.md).

| 단계 | 하는 일 | 언제 |
|---|---|---|
| 1. 접수와 분류 | 종류, 위험, 크기, 보호 자료 여부를 보고 등급을 고른다 | 항상 |
| 2. 한 번 묻기 | 큰 업무는 진행 / 줄여서 / 취소, 보호 자료 읽기는 호스트에서 `answer proceed` 승인 / 취소 | 큰 업무 또는 보호 자료 읽기 |
| 2-1. 사람 없는 실행 | `LAZYEL_HEADLESS=1`이면 무거운 일의 확인 질문을 건너뛰고 `proceed`로 기록한 뒤 `폴백·생략:` 줄에 남긴다(풀 중단선·보호 게이트는 그대로 멈춤) | 비대화형 실행만 |
| 2-2. 실행기가 알린 세션 모델 | 훅이 없는 헤드리스 실행에서는 실행기가 붙인 `LAZYEL_SESSION_MODEL`을 세션 모델로 쓰고 출처 `launcher-declared`와 `폴백·생략:` 줄을 남긴다. 게이트 판정은 훅이 본 값과 같고(pro 등급 확인된 원소만 보호 게이트 통과), 훅 표식이 있으면 훅 값이 이기며, 세션 안에서 이 변수를 붙이는 명령은 사람에게 묻는다. 훅이 한 번이라도 불린 Lazyel 홈에서는 이 값을 받지 않고 모델을 모름으로 둔다(`launcher-refused`): 훅이 읽지 못하는 스크립트 안에서 세션이 스스로 붙일 수 있어서다. 훅 없는 실행기는 따로 둔 `LAZYEL_HOME`에서 돌린다 | 비대화형 실행만 |
| 3. 브리프 5줄 | 목표, 완료 확인 명령, 범위, 한도, 탈출구 | 항상 |
| 4. 일꾼 하나 | 지금 세션이 직접 한다. 서브에이전트 0개 | 항상 |
| 5. 완료 확인 | 브리프의 명령을 실제로 돌려 확인 기록을 남긴다 | 항상 |
| 6. 독립 확인 | 일한 쪽이 아닌 모델, 검사기, 사람이 본다 | 위험이 높을 때만 |
| 7. 승급 | 전제 확인을 적은 뒤 사고 수준, 등급, 일꾼 순으로 한 칸. 최대 2번 | 실패했을 때만 |
| 8. 보고 | 결과, 확인 기록, 확인하지 못한 것, 대기 중인 결정 | 항상 |

결과 낱말은 셋이다: 확인됨, 실패, 판정불가. 종료 코드와 기록된 확인에서만 나온다. 시간 초과는 실패가 아니라 판정불가다. 확인 기록이 없으면 확인됨이 나오지 않는다. 실패로 닫은 `lazyel report`·`finish`는 종료 코드 1이다. 같은 작업 폴더에서 통과와 실패가 섞였던 확인이 통과하면 막지 않고 확인 기록에 `다시 돌려야 함`을 적는다.

- `docs/api.md`처럼 한 로컬 문서를 읽어 표로 정리하는 낮은 위험 업무는 기록형 `small`이다. 검사 명령이 없으면 `finish --did "<표에 실을 원문 행>"`(반복 가능)으로 제출한다. CLI가 최초 문서 해시, 작업 폴더 불변, 각 행의 원문 일치를 확인하고 행 번호를 표에 붙인다. 문서 밖 숫자나 의역은 이 방식으로 인증하지 않는다.
- 보호 자료 읽기는 등급 통과와 별도로 사람의 호스트 승인이 필요하다. `LAZYEL_HEADLESS=1`로 생략할 수 없다. 승인 전에는 파일을 읽거나 실행 시작 상태를 해시하지 않는다. 독립 확인을 구할 수 없으면 원본을 보내지 말고 사용자에게 다른 세션에서 가린 자료를 확인하도록 요청한다. 답이나 독립 근거가 없다는 이유로 `확인됨`을 주지 않는다.

- 완료 확인 명령은 한 명령이거나 `&&`로만 이은 명령이다. 파이프, `||`, `;`, `&`, 맨 앞의 `!`는 실패한 명령을 통과로 끝낼 수 있어서 받지 않는다(실패가 기대값이면 `--expect N`). 늘 통과하는 명령(`true`, `test 1 = 1`, 인자 없는 `ls`)과 밖에 흔적을 남기는 명령(push, publish, 쓰기 요청)도 받지 않는다. 출력은 로그에 전부 남는다. 시간을 넘긴 확인은 그 명령이 띄운 프로세스까지 함께 멈춘다.
- 확인 기록은 확인한 때의 작업 폴더 내용(파일별 해시)과 파일 권한에 묶인다(윈도우는 내용만). 확인한 뒤에 파일을 고치거나 `chmod`로 권한을 바꾸면 `lazyel report`가 한 번 되돌려 보내고, 다시 확인하지 않은 채 닫으면 판정불가다. 비교 대상은 git이 추적하는 파일 전부와, 추적하지 않지만 `.gitignore`가 빼지 않은 파일 전부다. 폴더를 이름으로 빼지 않는다(`build`, `dist`, `target`도 본다). `.gitignore`가 뺀 것과 `.lazyel`만 빠진다. git 저장소가 아니면 모든 파일을 본다.
- 확인 기록은 확인이 돈 환경에도 묶인다. 실행을 열 때 런타임에 코드를 끼워 넣는 환경 변수(`NODE_OPTIONS`, `NODE_PATH`, `PYTHONSTARTUP`, `PYTHONPATH`, `LD_PRELOAD`, `DYLD_INSERT_LIBRARIES`, `BASH_ENV` 등 15개)의 이름과 짧은 해시를 적어 두고, 그 뒤에 생기거나 바뀌거나 사라진 변수 아래에서 돈 완료 확인은 통과해도 판정불가다(`lazyel check`가 그 자리에서 알린다). 처음 환경에서 다시 돌리면 풀린다. 값은 기록하지 않는다.
- 완료 확인이 시험 파일을 이름으로 좁혔고(`node --test test/a.test.mjs`) 실행을 연 뒤 바뀐 파일에서 import로 닿는 다른 시험이 있으면, 통과한 `lazyel check`가 그 시험들을 한 줄로 알린다. `lazyel finish`는 처음 한 번 종료 4로 멈춰 그 시험을 돌려 볼 기회를 주고, 보고는 `확인하지 못한 것`에 `영향 시험`으로 남긴다. `node --test`나 `npm test`처럼 시험 파일을 이름으로 적지 않은 명령이 하나라도 있으면 아무것도 하지 않는다. import를 정규식으로 따라가므로(JS·TS·Python) 동적 import와 다른 언어는 보지 못한다.
- 같은 작업 폴더에서 앞서 실패한 완료 확인이 통과로 바뀌면 그 명령을 두 번 더 돌린다. 모두 통과하면 확인됨이고 알림이 붙는다(작업 폴더 밖의 설치나 서버가 바뀌었을 수 있다). 하나라도 실패하면 그 확인은 판정불가다(`같은 작업 폴더에서 통과와 실패가 섞였다`). 파일을 고친 뒤의 통과에는 다시 돌리지 않는다.
- 실행을 연 뒤 새로 쓰거나 고친 문서(`.md`, `.txt`, `.rst`, `.adoc`)에 코드에서 보이지 않는 백틱 식별자가 있으면 `lazyel report`가 한 번 되돌려 보내고, 고치지 않고 다시 보고하면 `확인하지 못한 것`에 남긴다.
- 어려운 문서 작성은 방식표에 충분히 측정된 `test-first`가 있으면 그 방식을 먼저 고른다. `open`에서 과제의 명시 항목, 지정한 템플릿의 제목, 지정한 Python 소스에서 확인한 옵션·기본값 등의 목록을 보인다. 이 목록을 `--done`에 반영한다. `finish`/`report`는 지정한 결과 문서에서 누락 항목을 찾아 첫 보고를 되돌린다(종료 4). 빠진 채 다시 보고하면 확인됨이 아니다. 이 검사는 번역·의역이나 설명의 의미까지 판정하지 않는다.
- 방식표(`lz.auto: table`)의 다측면 조사는 `stage research --file <결과 문서> --receipt …`에서 초안별 감사 ID를 발급한다. 작성자는 그 ID를 새 검증자 `task`의 `name`으로 넘긴다. 훅 없는 OMP에서는 실행기가 `--session-dir`와 같은 경로를 `LAZYEL_OMP_SESSION_DIR`로 넘겨야 한다. 검증자는 감사 ID·초안 해시·판정을 최종 응답에 남기고, 작성자는 `stage source-audit --audit-id <발급 ID>`로 수집한다. 코어는 부모의 생성 호출과 자식 원장의 부모·작업 폴더·실제 UUID·최종 응답을 대조한다. `PI_SESSION_ID`나 작성자가 대신 적은 판정은 쓰지 않는다. 원장을 읽거나 대조할 수 없으면 판정불가다. 호스트 훅 방식에서는 별도 검증자가 발급 ID와 `--receipt`를 직접 기록한다.
- 검증자의 반려 또는 제출 문서의 명시적 URL·호스트 하한 미달이면 한 번만 보완하고 **새 ID로 재감사**한다. 감사 뒤 문서 변경은 `확인됨`이 아니다. 코어가 모델을 호출하거나 바꾸지는 않는다. 호스트 수는 독립 발행처 수나 인용 정확성의 증명이 아니다.
- 업무 글은 명령 줄의 따옴표 안에 넣지 않는다. 셸이 글 안의 백틱과 `$(…)`를 먼저 실행하기 때문이다. `lazyel open --task-file <파일>`이나 `lazyel open -`(표준 입력)으로 넘긴다.
- 기록이 필요한 작은 낮은 위험 일은 `lazyel open`에 브리프 인자(`--goal`, `--done`, `--scope` 등)를 함께 줄 수 있고, 일한 뒤 `lazyel finish`로 확인과 보고를 한 번에 끝낸다. 스킬은 `open --plain-small`로 시작하며, 직접 `open`을 부를 때 그 옵션 없이 열거나 브리프 인자를 주면 기록형을 유지한다.
- 세션 모델은 호스트 훅이 본 값만 쓴다. `lazyel open`에 모델을 손으로 줄 수 없다. 훅이 그 호출을 보지 못했으면 모델을 모름으로 보고, 보호 자료 실행은 열지 않는다.
- `openai-codex/gpt-6.2-{sol,astra,luna}`는 각각 pro·flash·flash-lite다. 보호 관문이 pro를 요구하면 이 셋 중 sol만 통과한다. 모델을 자동 전환하지 않으며, 다른 버전이나 미등록 변형을 같은 등급으로 간주하지 않는다.
- 스킬(`skills/lz/SKILL.md`)은 보통 길만 짧게 싣고, 드문 상황(질문 대기·다단계·실패 승급·독립 확인·보류)에서 다음에 할 일은 그때그때 CLI 출력이 알려 준다.

모르면 멈춘다. 밖에 흔적을 남기는 단계(push, 보내기, 배포)가 일어났는지 모르면 `lazyel step "<이름>" --uncertain`으로 보류하고, 한도·속도 제한 거절은 `lazyel hold quota --seen "<거절 메시지>"`로 보류한다. 보류가 생기면 실행은 `held` 상태가 된다. CLI는 check·step·escalate·verify를 거절하고, 훅은 읽기와 `status`·`report`·`cancel`·`resolve` 밖의 명령과 파일 쓰기를 사람에게 묻는다. 푸는 것은 사람이 그 효과의 주인(원격 저장소, 받는 쪽, 사용량 화면)을 본 뒤 하는 `lazyel resolve <단계 ID> [--receipt …]`뿐이고, 아무것도 다시 실행하지 않는다. 한도 보류는 그 실행을 닫아도 남아서, 풀릴 때까지 새 `/lz`가 열리지 않는다. 됐는지 보려고 모델을 부르지 않는다. 주간 풀 잔량 입력(`pool set`)도 사람이 승인한다.

- 탈출구 줄의 바닥은 고정이다: 확인을 판정할 수 없거나, 효과가 일어났는지 모르거나, 한도에 막히면 멈추고 보고한다. 승급 2번 뒤에도 실패면 실패로 보고한다. `--escape`는 그 일만의 멈출 조건을 앞에 더할 뿐 바닥을 지우지 못한다.
- 폴백과 생략은 보고의 `폴백·생략:` 줄에 이유와 함께 남는다: 모델을 모름, 표에 없는 원소의 등급 추정, 측정하지 않은 꼬리, 빈 자리의 위 등급 채움, 깨진 설정, 서브에이전트 대신 쓰는 독립 확인, 설치되지 않은 능력, 승급에서 건너뛴 칸. 원본은 `steps.jsonl`의 `open`·`escalate` 줄이다.
- `lazyel verify-skill init`은 작업 폴더의 파일(`package.json`, `pyproject.toml`, `Makefile`, `Cargo.toml`, `go.mod`, `test/`)만 읽고 다섯 칸(띄우기, 점검, 조작, 증거, 정리) 검증 절차를 `.lazyel/verify.md`에 쓴다. 아무것도 실행하지 않는다. 처음에는 초안이고, 그 점검 명령이 `lazyel check`에서 확인됨이 된 때 실행됨으로 바뀐다. `open`이 점검 명령을 브리프 후보로 보여 준다.
- 명확한 일은 `open --task-file … --goal … --done … --scope …` 한 번으로 브리프까지 쓴다. `--done`은 변경 전 실패를 보일 관련 검사이고, `--final-done "node --test"`는 최종 `check`/`finish`에서만 돌리는 추가 회귀다. 실패를 확인됨으로 바꾸지 않는다.
- `--done`을 생략하면 `verify.md`의 `## 2. 점검` 첫 명령을 제안한다. 자동 사용하려면 **사람이** Lazyel 홈의 `approved-checks.json`에 실제 작업 폴더 절대 경로와 정확한 명령을 기록한다(예: `{"/work/project":["node --test"]}`). 작업 폴더의 초안이나 과거 통과 기록만으로는 승인하지 않는다. `--done`으로 바꿀 수 있고, 삭제·배포 등 원래 금지한 검사는 승인 목록으로도 풀리지 않는다.
- 경고 없는 통과는 결과·목표·한 일(있으면)·확인 기록 경로로 출력한다. 전체 보고는 `lazyel report <실행 ID>`에서 읽는다.
- 길잡이: `open`은 이미지 프롬프트나 명시적인 본문 리플로 검사 요청에만 해당 절차를 한 번 보여 준다. 그 밖의 일에는 더하지 않는다. 필수 검사 명령이 있는 길잡이는 브리프의 `--done`에 그 명령이 없으면 `brief`가 받지 않는다. 맞지 않는 검사는 `--skip-playbook "<이유>"`로 빼고 이유를 보고의 `폴백·생략:`에 남긴다. 목록과 본문은 `lazyel playbook [이름]`, 표는 `config/playbooks.json`, 글은 `playbooks/`에 있다.

실행 기록은 작업 폴더의 `.lazyel/runs/<실행 ID>/`에 남는다(`brief.md`, `steps.jsonl`, `logs/`, `tree.json`, `report.md`). 독립 확인의 근거 파일은 `.lazyel/evidence/`에 둔다. `.lazyel/`은 `.gitignore`에 넣는다. 잠금, 세션 표식, 설정은 작업 폴더 밖 `~/.lazyel/`에 있고 세션이 직접 쓰지 못하게 훅이 막는다.

분류기는 모델 호출 없이 작업 모양(`small`, `hard`, `split`)을 규칙(`config/routing.json`)으로 가른다. `split` 신호(나눔 낱말, `--files` 8 이상)가 `hard` 신호(어려운 낱말, `plan`·`review`·`security`·`long_context` 종류, 위험 높음, 1,500자 이상, 목록 5항목 이상)보다 우선한다. 방식 선택(`lib/methods.mjs`)은 모양/역할(<shape>/<role>) 열쇠로 `config/method-table.json`을 읽고 `config/methods.json`의 규칙(`minRuns` 5, 단계당 +`stageGain` 0.05, 최고 정확도 대비 `margin` 0.05 이내 중 토큰 중앙값이 가장 싼 것)으로 방식을 고른다. 표가 비어 있으면 단일 기본값(`start`: `small`은 `single-flash`, `hard`·`split`은 `single-pro`)으로 시작하고, 서브에이전트가 꺼져 있으면(`lz.workers`가 `session`이거나 위임 금지) 단일 단계 방식으로 내려가며 `폴백·생략:` 줄에 남긴다.

짧은 과제문이라도 `30 rules`나 `12개 요구사항`처럼 명시한 조건 수가 목록 기준(기본 5개) 이상이면 `hard` 신호다. `hard`에서는 브리프에 요구별 검사 방법을 먼저 세운다. 현재 `hard/implement` 표에서 한 세션이면 `test-first`, 다단계 허용이면 `plan-exec`이다. 어려운 구현에서 시작 상태가 이미 바뀌었거나 확인 명령을 실행하지 못했다면, 뒤의 통과만으로는 `확인됨`이 되지 않는다.

완료 게이트는 확인 기록 없는 완료 주장을 막는다. `report`를 부를 때 결과가 확인됨이 아닌데 `--did` 줄에 통과·수정·완료 주장(`lib/guards/claims.mjs`)이 있으면 첫 번째 호출은 종료 코드 4로 되돌려 보내고, 두 번째 호출에서 각 주장 줄 끝에 `[확인 기록 없음]`을 붙여 닫는다. `implement`나 `mechanical` 실행은 확인이 통과해도 열 때와 보고할 때의 작업 폴더 해시가 같으면 `판정불가`가 되고 `확인하지 못한 것:`에 `결과물`이 남는다. `report`는 `--did` 줄에 `checkExists`와 `lintSlop`을 돌려 `기계 확인: 존재 N개 중 M개 없음, 슬롭 K건` 한 줄을 붙인다.

보고의 수치가 검사 로그에 없으면 허용된 문서 읽기 훅에서 대조한 원문도 본다. 실행을 열 때와 같은 문서에서 읽은 범위에 **수와 단위가 함께** 있어야 한다. 일치한 숫자는 출처 경로와 같이 표시한다. 이 대조 자체가 완료 검사를 대신하지 않는다.

고치는 업무(`implement`)는 브리프에서 완료 확인을 한 번 돌린다(시험 먼저). 기준은 HEAD가 아니라 `/lz open` 당시의 작업 폴더다. 그 뒤 회귀 시험만 추가하거나 수정했다면 열린 시점의 구현에 그 시험을 실행한다. 구현까지 이미 바뀌었거나 먼저 실패한 시험을 다시 바꾸면 그 실패로 완료를 증명할 수 없다. 시작부터 모든 확인이 통과하면 첫 `check` 전까지 실패하는 확인으로 브리프를 고친다. 훅은 `--done`이 든 `open`·`brief` 앞에서 그 명령을 사람에게 보인다.

위험이 높아도 보호 자료·보안·게이트 역할이 아니고 지금 작업 폴더의 완료 확인이 통과했다는 확인 기록이 있으면 4분의 1 표본 밖에서는 보고 때 독립 확인을 건너뛴다.

## 원소 등급

역할이 등급(flash-lite, flash, pro)을 정하고, 등급이 그 자리에 앉은 원소를 정한다. 모델이 바뀌면 `config/elements.json`만 고친다. 계열 이름(`gemini`), Orchestrator 이름, 등급을 짐작하는 낱말, 예시 모델도 이 파일의 `names`에 있다. 코드는 모델 이름을 들고 있지 않고, doctor의 `model.names`가 코드 문자열 속 원소·계열 이름을 FAIL로 잡는다. 지금 등급표는 임시다.

- 보호 자료(개인정보, 비밀값, 보안 판정, 애드온이 보호로 선언한 것)는 표에 있고 측정 근거가 있는 pro 원소 세션에서만 시작한다. 모르는 원소, 미확인 원소, Orchestrator 세션에서는 시작하지 않는다.
- 모델 이름 끝에 사고 수준과 `config/elements.json`의 `tails`에 적힌 꼬리 말고 다른 낱말이 붙어 있으면(`-preview`, `-flash-lite` 등) 측정한 그 모델이 아니라고 보고 미확인으로 다룬다.
- 모델 이름은 먼저 한 가지 꼴로 다듬는다. 제공자 앞머리(`google/`, `vertex_ai/` 등), `:free` 꼬리표, `@날짜` 고정, 빈칸·밑줄, `4.0` 같은 `.0` 소수점을 떼고 소문자로 맞춘다. 괄호 안 `(thinking: high)`는 사고 수준으로 읽고 괄호는 버린다. 다듬기가 미확인 모델을 확인됨으로 바꾸지는 않는다.
- 계열 이름 뒤의 버전 숫자는 없어도 된다(`gemini-helium-high`; 공식 API ID에 버전이 없다). 계열 이름도 버전도 없는 원소 낱말 하나(`neon`)는 모델 이름으로 읽지 않는다.
- 역할 배치(2026-12-19 소유자 결정, 오늘 실측): 구현(`implement`)·일꾼·긴 실행은 flash(Gemini Helium) high, 단순 반복(`mechanical`)은 flash medium, 그림·UI 같은 시각 생성(`visual_generate`)은 flash xhigh다. 계획·검토·보안·보호 자료(판정·보고서)·기본은 pro(Neon) high이고, 긴 문맥과 두 번째 검토는 Carbon이다. low·minimal은 쓰지 않는다. `config/routing.json`의 `levels` 첫 값이 애드온 역할을 포함한 모든 역할의 하한이다. 근거는 `config/routing.json`의 `note`에 있다.
- 보호 자료는 위임하지 않는다. 서브에이전트 설정을 켜도 마찬가지다.
- `node bin/lazyel stone`이 원소별 원석 색을 보여 준다.

## 벤치 배정과 자가 시험

일 종류(음성 받아쓰기, OCR, 이미지·영상 내용, 진위, 문서 판정, 로그 집계, 코딩, 시각 생성, 보고서 등)마다 실측 점수표 `config/bench-scores.json`의 1등 모델·단계에 맡긴다. 동점(그 종류의 여유 이내)은 빠른 쪽이다. 보고서·결론, 최종 판정, 계획, 보안, 보호 자료 같은 게이트 종류는 점수가 바뀌어도 자동으로 옮기지 않는다. 측정이 없는 모델은 배정하지 않는다.

- `node bin/lazyel route <추출한 폴더> [--task "…"]`: 요청을 하위 작업으로 나누고(시킨 일 종류가 파일 종류보다 우선, 파일 종류는 매직 헤더로 판별해 확장자 위장을 잡는다) 배정 미리보기를 보인다. 아무것도 실행하지 않고, 입력은 읽기 전용으로 SHA-256만 기록한다. E01은 열지 않는다: 추출한 폴더를 준다.
- `node bin/lazyel feedback <하위 작업 ID> "틀린 점"`: 피드백 한 건이 연구 과제다(재현 → 분류 → 가설 → 실험 → 무결성 감사). 재현되지 않으면 배정을 바꾸지 않고 되묻는다.
- Lazyel은 모델을 직접 부르지 못하므로 자가 시험은 반자동이다. `node bin/lazyel selftest ocr doc_judgment coding`이 합성 문항과 Antigravity에 그대로 붙여 넣을 지시문(`PASTE-*.txt`)을 만들고, 숨은 정답은 Lazyel 홈에 둔다. 결과가 돌아오면 `node bin/lazyel bench ingest <팩 폴더>`가 채점하고 평가 무결성 감사를 통과한 결과만 대기 묶음에 넣는다. 사용자가 입력하는 `/lz-bench` 스킬이 같은 순서를 따른다.
- 대기 묶음은 적용 정책(기본 다음 릴리스 `lazyel loop apply --release`, 옵트인 주기)이 올 때만 실제 배정에 들어간다. `lazyel loop status`가 미측정 모델·다시 재기·열린 과제·대기 묶음·최근 변경을 한 화면에 보이고, `lazyel loop publish`가 숫자만 담은 `bench/<env>-…` 가지를 만든다(기본은 push하지 않음).

자세한 것은 [docs/bench-router.md](docs/bench-router.md).

## 값 계약 (재계산)

운영자가 준 계약(JSON)에 등록된 산출물 JSON 값만 원본 CSV에서 다시 계산한다. 린 Lazyel 2.0(`lazyel-2v`)의 기능을 옮긴 것이고 계약 형식도 같다.

- 고르기: 작업 폴더에서 `node bin/lazyel contract use <계약.json>`. Lazyel 홈에 기록되고 다음 훅부터 읽으므로 Antigravity를 다시 켜지 않는다. 린 판의 환경변수 `LAZYEL_SPEC`·`LAZYEL_RECEIPTS`도 그대로 읽고, 있으면 그것이 먼저다.
- 대화가 시작될 때(없으면 첫 도구 호출) 산출물이 아직 없을 때만 봉인하고, Stop에서 틀린 값이 있으면 파일과 JSON Pointer 목록으로 한 번만 되돌린다. 계약을 쓸 수 없으면 `값 계약: 검사 안 함`을 한 번 보이고 막지 않는다. 계약을 고르지 않은 폴더에서는 아무것도 하지 않는다.
- `node bin/lazyel contract check <폴더> [--spec <계약.json>]`은 오프라인 재계산이다(확인 0 / 불일치 1 / 검사 안 함 2). `contract status`와 `doctor`의 `contract` 항목이 상태를 보인다.

자세한 것은 [docs/value-contract.md](docs/value-contract.md).

## 안전 기본값

| 기본값 | 바꿀 수 있나 |
|---|---|
| 동시 실행 1개. 사람이 `/lz`로 시작한 일만 연다. 그 밖의 시작은 호스트가 사람에게 묻게 한다 | 없음 |
| 서브에이전트 0개 | `lz.workers`를 `one` 또는 `parallel`로 (상한 3) |
| 표에 따른 자동 일꾼 상향 꺼짐 (`lz.auto: off`) | `lz.auto`를 `table`로 (실행별 상한 3, 보호 자료는 여전히 0) |
| `/lz` 중 파일 도구 한 번 쓰기 상한 24,000 B·250줄, 넘으면 거절하고 나눠 쓰게 한다 (antigravity-cli #1255) | `lz.writeChunk`의 `bytes`(최소 1,000)·`lines`(최소 20) |
| 무거운 일은 한 번 묻는다 | `lz.ask`를 `always`로 더 엄하게만 |
| 계획 단계 꺼짐. 켜면 실행이 계획을 `lazyel plan --step "…"`으로 내고, 사람이 호스트에서 `lazyel plan approve`를 승인할 때까지 훅이 파일 쓰기를 거절하고 읽기 밖의 명령을 사람에게 묻는다. `check`도 돌지 않는다. 계획을 고쳐 다시 내면 승인은 사라진다. `LAZYEL_HEADLESS=1`이면 기본 진행으로 기록하고 보고에 남긴다 | `open`·`brief`의 `--plan`, 또는 `lz.plan`을 `risky`(위험 높음이고 `hard`·`split`)나 `always`로 |
| 승급 최대 2번, 실패 뒤에만 | 없음 |
| 크론, 타이머, 자동 재시도, 자동 업데이트, `agy` 래퍼 | 코드가 없다. 벤치 배정의 `schedule` 적용(옵트인)도 데몬 없이, 정한 시각 뒤 처음 실행된 `lazyel` 명령이 대기 묶음을 반영할 뿐이다 |
| 주간 풀이 멈춤 기준 아래면 멈춘다. 낮은 모델로 넘기지 않는다 | 기준은 `quota.thresholds.stopBelowPercent` |
| 삭제 방지. 끝까지 읽은 명령만 통과시킨다. 드라이브, 홈, 작업 폴더 밖 삭제는 거절한다. 끝까지 읽지 못하는 것(`$(pwd)`·`$(mktemp …)` 밖의 명령 치환, 프로세스 치환, `$'…'`, 변수로 부른 명령, `eval`, 인터프리터 한 줄 코드, 쓰거나 지우거나 실행할 대상이 되는 PowerShell 식, 값만 내는 것 밖의 .NET 호출, 인코딩된 명령)은 사람에게 묻고, 그 줄이 홈·루트·보호 폴더를 가리키면 거절한다. 되돌릴 수 없는 일도 묻는다: 커밋하지 않은 변경을 통째로 버리는 git 명령(`reset --hard`, `checkout -- .`, `restore .`, `stash clear`), 조건 없는 `DELETE`·`DROP`·`TRUNCATE`, 내려받은 스크립트의 실행, 작업 폴더 밖 파일 비우기, 보호 폴더에 이미 있는 원본 덮어쓰기, `~/.ssh` 아래 쓰기, 시스템 명령(`crontab -r`, `shutdown`, 디스크·볼륨 도구), 작업 폴더 안이라도 되살릴 수 없는 삭제(Git에 없는 파일, 커밋하지 않은 변경, Git이 아닌 폴더에 처음부터 있던 자료. `node_modules`·`dist`·캐시와 이 대화 중에 생긴 파일은 묻지 않는다. `cp`·`mv`·`Copy-Item`·`Move-Item -Force`로 그런 파일을 대화 전부터 있던 다른 파일로 덮어쓸 때와 `sort a > a`도 묻는다. 프로그램 출력으로 덮어쓰기(`>`, `Set-Content`, `Out-File`), 폴더째·`*` 복사, `git rm -f`, Git이 무시하는 파일, 저장소를 직접 지울 때 태그에만 있는 커밋은 놓친다), 밖으로 공개하는 명령(`npm publish`·`docker push` 같은 레지스트리 배포, `gh release create`, 공개 저장소 만들기. 보통 `git push`는 묻지 않는다) 이렇게 끝까지 읽혀 되돌릴 수 없는 것이 분명한 명령은 호스트에서 "항상 허용"이나 Turbo를 골랐어도 매번 묻는다(`force_ask`). 지울 대상을 모르는 삭제, 내려받은 스크립트의 바로 실행, 파일 도구로 보호 원본을 고치는 일도 같다. 그 밖에 읽지 못해서 묻는 것은 그 설정을 따른다(`ask`). | 없음. `/lz` 밖에서도 돈다 |
| 실행 기록(`.lazyel/runs`)과 Lazyel 홈은 `lazyel` 명령만 쓴다 | 없음 |
| 사람에게 묻는 평범한 꼴: 인터프리터 한 줄 코드(`node -e`, `python3 -c`), 명령 치환 `$(…)`(`$(pwd)`·`$(mktemp …)`는 읽는다. 윈도우에서 `"$(Get-Date)"`처럼 보여 주기만 하는 PowerShell 값은 묻지 않는다), 프로세스 치환 `<(…)`, `$'…'`, 변수로 부른 명령, 대상 없는 삭제. 거절되는 꼴: 그런 줄이 홈·루트·보호 폴더를 함께 가리킬 때. 커밋·PR 글은 `git commit -F -`(표준 입력)이나 `$(cat <<'EOF' … EOF)`로 넘기면 글자 검사에 걸리지 않는다 | 없음. `/lz` 밖에서도 돈다 |
| custom agent 금지. 네 문을 본다: `define_subagent`·`manage_subagents` 도구, `agy --agent`(`xargs`·`find -exec` 뒤나 `bash -c` 안에 있어도), `.agents/agents/`와 플러그인 `agents/` 폴더에 정의 파일 쓰기. /lz 중에는 거절, 밖에서는 사람에게 묻는다 (antigravity-cli #1890 4배 쿼터, #1597 정지 의심). doctor의 `agents.custom`은 이 사본이 agent를 싣거나 스킬·규칙이 그 이름을 적으면 FAIL이고, `hooks.routes`는 가드가 보는 도구가 `hooks.json`의 matcher에서 빠지거나 SessionStart·Stop 이벤트가 없거나 훅 그룹이 꺼져 있으면 FAIL이다. `invoke_subagent`가 고르는 agent 이름은 보지 못한다 [미확인: 인자 이름] | 없음 |
| 반복 가드. /lz 중 같은 명령을 파일 변경 없이 세 번째 돌리려 하면 사람에게 묻는다 | 없음 |

설정 파일은 `~/.lazyel/config.json`이다. 파일이 깨졌거나 모르는 키가 있으면 통째로 무시하고 엄격한 기본값으로 돌며, 보호 게이트를 닫는다. `doctor`가 알려 준다. 메모장이 붙인 BOM이 있는 UTF-8과 UTF-16(BOM 있음)은 읽는다.

주간 풀 수치는 전부 가정값이고 그렇게 표시한다. 잔량은 사용량 화면을 보고 `node bin/lazyel pool set <잔량%>`로 직접 넣는다.

## 애드온

Lazyel은 형제 폴더의 `lazyel.addon.json`만 읽는다. 애드온 코드를 불러오지 않고, 설치하지 않고, 네트워크를 쓰지 않는다. 계약은 `contract/README.md`에 있다.

### 사람이 작성한 시나리오

`.lazyel/scenarios/*.md`의 `scenario` 코드 블록에는 `run node smoke.mjs` 다음 줄에 `expect OK`를 쓴다. `expect-fact`는 지원되는 사실의 동의 표현을 허용한다. 웹은 `url http://127.0.0.1:포트/` → `click #버튼` → `text 기대문구` 순서다. 설치된 Playwright만 headless로 사용하며 브라우저가 없으면 미판정이다.

`lazyel scenario run --json`으로 표시한 pin과 내용을 사람이 대조한 뒤 작업 공간 밖 Lazyel 홈의 `scenario-approvals.json`에 `{"approvals":[{"workspace":"작업 폴더 절대 경로","pin":"검토한 해시"}]}`를 넣는다. 승인된 프로젝트 CLI는 로컬 사용자 권한으로 실행된다. 시나리오를 바꾸면 다시 승인해야 한다. 시나리오가 있으면 브리프의 기존 확인 명령 **외에** 최종 검사로 재생한다. 없으면 추가 검사가 없다.

### 반복 절차 제안

`lazyel distill --json`은 이 작업 공간에서 검증 후 닫힌 서로 다른 실행 3건 이상의 확인 명령 순서를 찾아 `scripts/lz-*.sh` 내용과 사용법만 표시한다. 작업 공간·실행 ID가 결합되지 않은 옛 확인 기록은 사용하지 않는다. 명령을 다시 실행하거나 과거 승인을 재사용하지 않는다. 사람이 제안을 검토한 뒤 외부 Lazyel 홈의 `distill-approvals.json`에 시나리오와 같은 형식으로 지문을 승인한 경우에만 `lazyel distill --save <지문>`으로 새 파일을 저장한다. 기존 파일은 덮어쓰지 않는다.

### 안전 리팩터 (옵트인)

리팩터·마이그레이션에서 `open` 또는 `brief`에 반복 가능한 `--golden "node main.mjs A"`를 준다. 또는 `.lazyel/golden.md`의 단일 `golden` 코드 블록에 로컬 Node 진입점을 줄마다 적는다. 함수 호출은 작은 CLI 래퍼로 노출한다. 사람은 신뢰하는 명령만 외부 Lazyel 홈 `approved-checks.json`의 작업 폴더 키에 등록한다. 명령은 프로젝트 코드를 실제로 실행하므로 격리 도구를 대신하지 않는다.

시작과 완료 시 같은 입력의 바이트를 대조한다. `refactor compare`에서 나온 변경 지문을 사람이 검토해 홈 `refactor-approvals.json`에 `{"approvals":[{"workspace":"절대 경로","pin":"변경 지문"}]}`으로 고정한 뒤에만 `refactor update <지문>`을 쓴다. 기존 기준은 보존한다. 직전 초록 검사부터 기본 두 파일까지만 바꾼다(`lz.refactorRadius` 1~16). 셸로 변경 파일을 확인할 수 없으면 파일 편집 도구를 쓴다. 확인 기록의 함수·중복·미참조 export 수는 정적 추정이다. 외부 소비자와 변경 주체는 추정하지 않는다.

`lazyel refactor preview --snapshot <편집표>`은 위치를 미리 볼 뿐이다. 원문이 이동했거나 중복·변경된 경우 자동 적용하지 않는다.

## 개발

아래 CLI는 로컬 합성 파일로 점검할 수 있다. `commit-msg`에는 닫힌 실행, `local-review`에는 별도로 설정한 로컬 검토기가 필요하다. `vaccinate`는 지원하는 단일 실패가 담긴 실제 TAP을 요구한다. Antigravity 입력창 명령(`/lz`, `/btw`, `/compact`, `/clear`, `/model`)과 플러그인 로드·권한 화면은 이 CLI 시험의 범위가 아니다.

```
node bin/lazyel lint <파일>   # 글의 존재 여부·슬롭·구조 검사
node bin/lazyel cover --source <원본> --target <결과>   # 원본의 표 행·목록 항목이 결과에 다 있는지
node bin/lazyel failures      # 지난 실행에서 같은 지문으로 되풀이된 실패
node bin/lazyel failures --repairs repairs.json   # 최신 실패의 경계·같은 전제 반복·다음 행동
node bin/lazyel excerpt build.log [--grep "<정규식>"]   # 긴 출력의 실패·끝·질문 구간과 생략량만
node bin/lazyel playbook [이름]  # 일 종류별 길잡이
node bin/lazyel prompt-lint <파일>   # 이미지 프롬프트 규칙 검사
node bin/lazyel open "CSV 내보내기" --artifact export.csv --source input.csv --id order_id --amount total
node bin/lazyel quality report --artifact report.md --source approved-facts.md
node bin/lazyel vaccinate incident.tap --test test/limit.test.mjs
node bin/lazyel local-review summary --artifact report.md   # verify·slop도 가능
node bin/lazyel impact [<파일>...] [--base <ref>]   # 바뀐 파일에 닿는 시험 파일
node bin/lazyel stats [--json]   # 닫힌 실행의 결과와, 보고를 되돌린 관문마다 고쳐서 닫힌 횟수 (비용은 세지 않는다)
node bin/lazyel asks --since 1d --limit 20   # 최근 훅 결정과 가드별 횟수, 반복한 이유
node bin/lazyel asks --since 24h --json
node bin/lazyel asks mark <id> fp            # 오탐으로 표시. 적절한 판정이면 ok
node bin/lazyel commit-msg [실행 ID]   # 닫힌 실행의 목표·한 일·완료 확인 기록으로 지은 커밋 글 초안
node bin/lazyel methods       # 방식 선택 규칙과 측정된 표
node bin/lazyel methods --ledger ledger.json  # 기존 시도의 분모·비용·발동 감사 (새 실행 없음)
node --test                   # 전체 시험
node bin/lazyel doctor        # 오프라인 점검
node bin/lazyel budget        # 상시 문맥 바이트
```

`asks`는 같은 Lazyel 홈의 모든 작업 폴더에서 기록한 확인 요청(`ask`·`force_ask`), 차단(`deny`), 계속 요청(`continue`)을 보여 준다. 기본은 최근 하루다. `--since`는 `30m`·`24h`·`7d`처럼 지정한다. 가드별 횟수는 기간 전체를 세며, 최근 결정과 같은 가드·결정·이유가 두 번 이상 나온 묶음은 각각 `--limit`개까지 표시한다(기본 20, 최대 500). 시각은 UTC다. `doctor`의 `hooks.asks`는 최근 24시간의 확인 요청과 Stop 주장 검사 알림을 센다.

`asks mark`에는 최근 결정의 ID(`--json`의 `recent[].id`)를 넣는다. 표시는 나중에 바꿀 수 있고 판정 규칙이나 승인 상태에는 영향을 주지 않는다. 세션에서 표시를 바꾸려 하면 사람에게 묻는다.

훅은 응답을 보낸 뒤 `~/.lazyel/asks/<대화 ID의 SHA-256>.jsonl`에 한 줄씩 남긴다. 대화 ID가 없으면 미상 기록으로 묶는다. 도구 인자·본문은 저장하지 않는다. 이유 첫 줄에서 명령·계획·경로 등 끼워 넣은 내용과 비밀값 패턴을 가린다. 대화당 1 MiB를 넘기기 전에 오래된 절반을 비우며, 최근 갱신한 대화 64개까지 남긴다. 기록 실패는 훅 응답을 바꾸지 않는다. 건수는 남아 있는 기록 기준이며 사람의 승인 여부나 전체 호출 횟수를 증명하지 않는다.

`methods --ledger` 입력은 `{tasks: [과제ID], methods: [{name, cache, feature, attempts}]}` JSON이다. 시도에는 `task`, `status`(`accepted`/`failed`/`skipped`), `tokens`(미계량은 `null`), `receipt`(해당 발동 관찰 ID, 없으면 `null`)를 넣는다. 결과의 `hold`가 비어 있지 않으면 이 비용으로 순위를 매기지 않는다. 실패 비용도 합산한다. 수락이 없거나 실행 토큰이 빠지면 수락당 비용은 `null`이다. 원장 지문은 입력 판본을 식별할 뿐 관찰의 진위나 외부 지급액을 증명하지 않는다.

`report --criteria handoff.json`은 실행을 닫지 않고 인계 근거만 대조한다. 원장의 `tree`, `environment`, 각 `criteria`의 `id`, `artifact`, `kind`, `check`, `input`과 `observations`의 `{file,sha256}`을 지정한다. 참조한 관찰 파일은 같은 트리·환경·산출물·검사·입력에 `artifactSha256`, `outcome`(`pass`/`fail`)을 기록한다. 현재 산출물 판본까지 일치해야 기준에 붙는다. 옛 판본·간접 근거·상충 관찰은 미확인이다. `finish --criteria handoff.json`은 평소의 완료 검사에 추가로 이 표를 요구하며 미확인이나 실패가 있으면 실행을 닫지 않는다. 표 자체는 검사를 실행하거나 관찰 출처를 인증하지 않는다.

`refactor preview --snapshot change.json`은 `{file,readSha256,before,after}`에서 파일 전체의 이전 SHA-256과 현재 바이트, 교체할 전체 줄 블록의 유일성을 확인한다. 일치할 때만 줄 범위·제안 결과 지문을 낸다. 판본이 같은데 전체 줄 블록이 없으면 `absent`, 둘 이상이면 `ambiguous`다. 다른 작성자가 이를 읽은 직후 파일을 교체할 수 있어 원본을 쓰지 않는다. `applied:false`는 적용 확인 기록이 아니다.

`excerpt build.log`는 파일 전체를 디스크에서 훑고 끝 줄·첫/마지막 실패 줄·`--grep` 일치 줄 주변만 `--max-bytes`(기본 4,096 B) 안에서 돌려준다. 원본 지문, 총/반환/생략 바이트, 생략한 줄 범위를 함께 낸다. 실패 표지가 없어도 판정은 `no-failure-marker`이지 통과가 아니다. 읽기 한도(200 KiB)를 넘어 끝을 못 읽었고 앞부분에 실패도 없으면 `undetermined`다.

`failures --repairs repairs.json`은 `attempts[]`의 `{id,premise,exit,log,control?:{exit,log}}`에서 최신 시도가 깨진 경계를 가른다. 로그나 대조 로그의 권한·한도 거절은 `permission`→`halt`(탐침·재시도 없음), 종료 126/127이나 같은 실행기의 정상 대상 대조 실패는 `runner`→`fix-runner`, 대조 통과는 `product`다. 같은 전제·같은 실패 지문·같은 경계가 두 번이면 `product`는 `change-premise`, 대조가 없으면 세 번째 수리 전에 대조 검사를 하라는 `discriminate`다. 같은 메시지라도 경계가 다르면 반복으로 세지 않는다.

`--artifact`를 주면 해당 검사 명령이 기존 `--done`에 추가된다. CSV는 ID별 금액·합계, 보고서와 영상 기획은 원문 목록/표·수치·슬롭, 조사는 여기에 인용 URL/호스트 하한, 이미지 프롬프트는 `prompt-lint` 규칙을 본다. 원문 전체를 읽지 못하거나 대조할 사실이 없으면 실패한다. 문장 동의 판정은 지원하는 단위·주체·기간 표현에 한정한다. 인용 수는 내용이나 출처의 진위를 증명하지 않으며, 검사 통과는 외부 발행 승인이 아니다.

보고서에는 주장 검사도 붙는다([docs/claim-checks.md](docs/claim-checks.md)). 원문의 같은 이름표 줄·행에 없는 수치(단위 바꿔치기 포함), 원문 묶음에 없는 인용 ID와 원문에 없는 인용문, 생성 시각>수정 시각·EXIF 없음 같은 계기가 있는데 빠진 단서 문장과 그 계기만으로 내린 단정을 줄 번호로 알린다. `--source`는 여러 번 줄 수 있다(첫 원문이 목록 원본). 열린 `/lz` 실행 밖에서 "테스트 통과" 같은 실행 주장은 판정불가(종료 4)다. 같은 검사가 Stop 훅에서도 돈다: 이 대화가 파일 도구로 쓴 보고서를 이 대화가 읽은 원문과 대조해, 대화마다 한 번 줄 번호와 지적 이름만 돌려준다. 보고서의 계산식은 다시 계산하고, 그 항을 원문과 이 대화가 먼저 본 글에서 찾는다. `/lz` 밖에서는 보고서가 없어도 최종 답을 호스트가 남긴 이 대화의 transcript와 대조한다: 돌리지 않았거나 실패했거나 마지막 수정 전에만 돌린 시험·빌드, 성공 기록이 없는 파일 편집, 열지 않은 이미지·PDF의 내용 묘사, 열지 않은 출처 링크, 이번 턴에 웹 조회 없이 단정한 최신 정보, 목록 요청에 대한 "모두 완료"를 알린다. 규칙은 `config/claim-rules.json` 데이터이고 애드온이 `claimRules`로 덧붙일 수 있다.

Stop에서는 이 지적들을 막지 않고 기록에만 남긴다(`lazyel asks`의 `note`). Stop이 다시 쓰라고 돌려보내는 것은 근거 표지([docs/evidence-markers.md](docs/evidence-markers.md))의 확실한 불일치뿐이다: 보고서 사실 줄 끝에 `[fact src=E3 key=id:2 field=amount value=120000]`처럼 적은 값을 이 대화가 본 원본에서 다시 계산해 대조한다. 근거 ID와 쓰는 법은 `lazyel evidence`가 보여 준다.

`vaccinate`는 로그 속 지시를 실행하지 않는다. 단일 Node TAP 오류(값 불일치·예상한 거절 없음)를 실제 회귀 시험으로 재현하고, 브리프에 `node --test --test-reporter=tap test/limit.test.mjs`를 넣는다. `check` 실패 → `vaccinate`로 실패 기록 → 구현 수정 → 같은 시험 `check` 통과 → `vaccinate` 순서다. 시험을 약화하거나 다른 시험을 통과시켜도 초안이 생기지 않는다. `.lazyel/rules/v-<id>.md`는 안내일 뿐이다. 사람이 검토한 뒤에만 Lazyel 홈의 `vaccine-approvals.json`에 `{"approvals":[<출력된 approval 객체>]}`로 고정한다. 같은 작업 폴더에서 같은 시험과 실패가 다시 확인되면 승인된 규칙은 `recurrence`(종료 1)를 낸다. 모르는 로그는 승격하지 않는다.

`mutate`는 시험이 실제 결함을 잡는지 본다. `node bin/lazyel mutate --file src/add.mjs --find "a+b" --replace "a-b" --check keep="node --test test/add.test.mjs" --check new="node --test test/new.test.mjs" --expect-fail "strictly equal" --require keep`처럼 쓴다. 작업 폴더를 폐기용 사본(`.git`·`.lazyel` 제외)으로 복사해 변경 전 모든 검사 통과를 먼저 확인하고, 유일한 한 곳만 바꾼 뒤 검사마다 `caught`(0이 아닌 종료 + 기대 실패 문구)·`missed`·`other-failure`로 가른다. 구문이 깨진 변이와 시작부터 빨간 사본은 판정불가(종료 4)다. 복원 해시를 원본과 대조한 뒤 사본을 지운다. `--require`가 모두 `caught`이면 종료 0, 없으면 하나라도 `caught`이면 0이다. 한 변이에 대한 검출력이지 시험 전체의 충분성 증명은 아니다.

`companions/lazyel-local`은 별도로 설치하는 선택적 형제 플러그인이다. 코어는 소켓을 열거나 동반 플러그인을 실행하지 않는다. 운영자가 이미 설치한 로컬 모델·키를 준비한 경우에만 Lazyel 홈의 `config.json`에 예를 들어 `{"lz":{"localReview":{"endpoint":"http://127.0.0.1:11434/v1","model":"local-reader"}}}`를 쓴다. 외부로 중계하는 서비스는 지원하지 않는다. 코어는 공개 Ed25519 키 `local-review-public.pem`만 사용하고, 동반 플러그인만 작업 폴더 밖 홈의 `local-review-private.pem`(0600)을 읽는다. 키나 모델을 자동 설치하지 않는다.

`local-review verify --artifact <파일>`은 열린 실행의 `local-review/request.json`을 만든다. 운영자가 형제 플러그인의 `node bin/review.mjs <작업폴더> <실행ID>`를 호출한 다음 같은 코어 명령으로 `response.json`을 확인한다. 서명·모델·요청 ID·현재 자료 지문이 맞아야 로컬 검토 근거가 된다. 응답이 없으면 기존 사람·결정적 검사를 쓴다. `summary`·`slop`은 조언이지 발행 승인이나 완료 증명이 아니다. 동반 플러그인 점검: `node companions/lazyel-local/bin/doctor.mjs`.

합격 기준의 맨 위는 "깨끗한 설치 → `/lz` 한 번 성공"이다(`bench/README.md`의 합격 기준 0). 두 절반으로 본다.

- 오프라인: `node --test test/install.test.mjs`. 커밋될 파일만 새 플러그인 폴더에 복사하고 빈 Lazyel 홈에서 doctor FAIL 0을 본 뒤, 훅을 호스트처럼 먼저 부르고 CLI로 verify-skill init → open → brief → check → report가 `결과: 확인됨`이 되는지, 그 뒤 doctor의 `hooks.fired`가 PASS인지 본다.
- 호스트 안(사람이 한다): ① 빈 프로필의 플러그인 폴더에 새 사본을 두고 `~/.lazyel` 없이 시작 ② `doctor` FAIL 0(`hooks.fired`는 WARN이 맞다) ③ 새 대화에서 `/lz README의 오타 하나를 고치고 확인 명령으로 확인해 줘`를 한 번 ④ 보고가 `결과: 확인됨`이고 확인 기록에 종료 0, 다시 돌린 `doctor`의 `hooks.fired`가 PASS. 하나라도 아니면 그날의 짝 비교는 하지 않는다. 아직 한 번도 하지 않았다 [미확인].

- 같은 모양의 실패가 두 번 나오면 구조로 막고 `docs/decisions/`에 적는다(실패 유형, 대응 층, 잡는 시험). `test/decisions.test.mjs`가 그 시험이 있는지 본다.

- 상시 규칙과 그 근거: `rules/AGENTS.md`, `docs/rules.md`
- lazyneon과의 짝 비교 키트: `bench/README.md`
- 목표(작업마다 최적 조합 오케스트레이션, 2026-12-09 주인 지시): `docs/ORCHESTRATION-GOAL.md`, 하네스 조사 브리프 `docs/HARNESS-SURVEY-BRIEF.md`
- 뺐던 기능을 다시 판정한 표(2026-12-12): `docs/DROPPED-REVIEW-1212.md`

기본 `npm test`와 CI는 외부 코퍼스 대신 합성 hard-r7·verdict-s120·Mac 픽스처를 쓰고, 실제 브라우저 없이 브라우저 어댑터의 판정·정리 흐름을 검증한다. 원래 외부 파일과 실제 Chromium 클릭까지 확인하려면 해당 자료·Playwright·Chromium을 준비한 별도 환경에서 `node scripts/test-live.mjs`를 실행한다. 대체 시험은 원본 코퍼스나 실제 렌더링의 통과를 뜻하지 않는다.

## 라이선스

MIT. [LICENSE](LICENSE) 참고.
