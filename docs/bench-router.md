# 벤치 배정과 자가 시험 (bench router)

일의 종류마다 실측 점수가 가장 높은 모델·단계에 맡긴다. 점수는 `config/bench-scores.json`에 있고, 합성 자가 시험으로 다시 잰다. 결과는 채점과 평가 무결성 감사를 통과해야 점수표에 들어간다. 한 바퀴는 **새 모델 감지 → 자가 시험 → 반영(대기 묶음 → 적용 정책) → 실제 사용(결과 기록, 여러 환경) → 주인 피드백(연구 과제) → 다시 시험**이다.

## 배정 미리보기 (`lazyel route`)

```sh
node bin/lazyel route <추출한 폴더> [--task "사진들 진위 확인하고 보고서 써줘"] [--json]
```

- 아무것도 실행하지 않는다. 입력은 읽기 전용으로 열고 파일마다 SHA-256을 Lazyel 홈 `bench/plans/<배정 ID>.json`에 남긴다. 입력 폴더에는 쓰지 않는다. 직접 지정한 링크도 따라가지 않고 목록에만 적는다. 특수 파일과 읽지 못한 파일·폴더는 경로와 이유를 `errors`에 남긴다. 이때 읽은 파일의 배정은 보존하고 `incomplete: true`와 종료 4로 알린다.
- 파일 종류는 매직 헤더가 먼저, 확장자가 다음이다(`lib/filekind.mjs`, 순수 Node). 음성·이미지·화면 캡처·영상·스캔 문서(글꼴 없는 PDF)·문서·대화 내보내기(카카오톡·WhatsApp·Telegram)·로그·표·DB·코드·실행 파일·압축·디스크 이미지·미분류. 헤더와 확장자가 다르면 '확장자 위장'으로 표시하고 헤더대로 배정한다.
- **E01은 열지 않는다.** 순수 Node로 EWF를 파싱하지 않으므로, 다른 도구로 추출한 폴더를 준다. 폴더 안의 E01·Ex01·AFF·VMDK 같은 디스크 이미지와 압축 파일은 '제외'로 표시한다(압축은 풀어서 그 폴더로 다시 route).
- 일 나누기: 요청에 일 종류 낱말(받아쓰기·OCR·진위·집계·보고서…)이 있으면 그 종류가 파일 종류보다 우선한다. 요청이 파일 종류를 말하면("사진들") 그 파일만 다룬다. 일 종류가 없거나 넓은 요청("분석", "전부")이면 파일 종류별 기본 일(음성→받아쓰기, 이미지→내용, 화면 캡처·스캔→OCR, 문서·대화→사실 판정, 로그·표→집계, 실행 파일→보안 판정, 미분류→단순 분류)로 나눈다. 파일과 무관한 일(보고서·계획·그림)은 요청 전체 하위 작업 하나다.
- 배정: 게이트 종류(보고서·결론, 최종 판정, 계획, 보안, 보호 자료)는 `config/routing.json` 역할 자리에 고정이다. 나머지는 적용된 배정(대기 묶음을 반영한 것) → 점수 1등(여유 이내 동점은 빠른 쪽) → 점수가 없을 때만 소유자 결정 순이다. 측정이 하나도 없으면 배정하지 않는다.
- 위임 안내: Antigravity 하위 에이전트·run_workflow는 **등급만** 받는다(flash·pro). 그래서 배정마다 등급 자리(`config/elements.json` seats)와 지시문에 넣을 권장 단계를 보이고, 정확한 모델·단계가 필요하면 swarm 좌석 ID(`gemini-…-high`)를 보인다. 등급 자리가 없는 모델(Carbon)은 swarm 좌석이나 사람이 연 세션이다.
- 환경(env): 점수에 `env`(agy-mac, agy-win, gemini-app …)가 있다. 현재 env 점수를 먼저 쓰고, 없으면 전체 점수로 폴백하며 미리보기에 그렇게 적는다. env는 `LAZYEL_ENV`, `~/.lazyel/config.json`의 `bench.env`, 운영체제 순으로 정한다. env 이름은 점수 기록·가지 이름·PR에 실리므로 영문 소문자·숫자·`-` 1~32자만 받는다. 아니면(호스트 이름·사람 이름 등) bench 명령이 거절하고 doctor가 FAIL로 알린다.

## 주인 피드백 = 연구 과제 (`lazyel feedback`)

```sh
node bin/lazyel feedback <하위 작업 ID> "계약 날짜 계산을 틀렸다" [--kind doc_judgment] [--expect "정답 예시"]
node bin/lazyel feedback --list
```

피드백 한 건이 과제 하나다(autoresearcher 방식). 원장은 Lazyel 홈 `bench/research/<과제 ID>.json`이고 상태는 `open → reproduced | not-reproduced → classified → experimenting → supported | rejected | needs-owner`다. 단계마다 근거 파일(팩 ID, 무결성 감사 파일)을 남긴다.

1. **재현**: 그 종류를 다시 재기로 표시한다. 다음 `selftest <종류>` 팩에 과제마다 합성 재현 문항 두 개를 넣는다. 그때 배정된 모델이 그 문항을 실제로 틀려야 '재현됨'이다. 맞히면 '재현 안 됨'으로 남기고 주인께 되묻는 글(정답 예시나 같은 실패가 나는 합성 예시를 달라)을 만들며, **배정을 바꾸지 않는다.** 실제 사건 자료로는 재현하지 않는다. 합성 생성기가 없는 종류는 곧바로 `needs-owner`와 질문이다.
2. **분류**: 하위 작업 종류와 피드백 종류가 다르면 '배정 탓(일 나누기)', 입력에 위장·미분류 파일이 있었으면 '입력 탓', 다른 후보가 재현 문항을 맞히면 '배정 탓(모델)', 모두 틀리면 '시험·채점기 탓 또는 모델 한계'.
3. **가설**: 주장, 반론(합성 문항과 실제의 차이, 적은 문항), "전제가 틀렸을 수 있음" 메모를 함께 남긴다.
4. **실험·감사**: 같은 팩의 결과를 무결성 감사가 통과해야 쓴다. 감사 실패면 `needs-owner`이고 아무것도 반영하지 않는다.
5. **판정**: 배정 탓(모델)이고 1등이 여유를 넘게 앞서면 `supported`이며 전후 점수 차이를 기록한다. 피드백으로 연 팩에서는 지지된 과제가 하나라도 있어야 배정이 바뀐다. 게이트 종류는 지지돼도 `needs-owner`(주인 확인 제안)까지다.

## 실제 사용 결과 (`lazyel outcome`)

하위 작업이 끝날 때 `lazyel outcome <하위 작업 ID> ok|fail [--retries N] [--seconds S]`로 남긴다. 원장 `bench/usage.jsonl`에 종류×모델×env로 쌓이고, 같은 칸에서 5건 이상이고 실패율이 30%를 넘으면(`loop.usage`) 그 종류를 다시 재기로 표시한다. 자동으로 기록하는 경로는 없다(사람이나 /lz 세션이 부른다).

## 새 모델 (`lazyel models`)

- 배정 목록은 데이터다: `config/bench-scores.json`의 `catalog.models` 한 줄 + Lazyel 홈 `bench/models.json`(추가·제거). 코드에 모델 이름이 없다.
- `models add <모델 ID>`와 자동 감지(훅이 본 세션 모델, `models refresh --from <파일>`이 읽는 공개 `https://antigravity.google/api/releases.json`의 `product:"models"`, `isModelLaunch:true` 항목)는 계열 이름 뒤 **원소 이름**(118개 표, `config/element-names.json`)만 알아본다. 등록된 모델은 medium·high·xhigh 모두 '미측정'이다. 원소 순서나 이름으로 성능을 짐작하지 않는다: 측정 전에는 배정하지 않는다. 코어는 네트워크를 쓰지 않으므로(doctor `safety.static`) 그 JSON은 사람이 받는다(`curl -o releases.json <주소>`). 받지 않으면 이 감지는 건너뛴다. `catalog.ignore`(Hydrogen, Argon)는 등록하지 않는다.
- `selftest --new-models`는 합성 시험이 있는 모든 종류로, 미측정 모델·단계 좌석과 기준 좌석을 한 팩에 넣는다.
- `models remove <원소>`: 그 모델이 1등이던 종류는 다음 순위로 내려가고 `changes.jsonl`에 `model-removed`로 남는다.

## 안티 판이 바뀌면

`route`·`selftest`·`loop` 명령이 호스트 판 지문을 읽는다(파일 읽기만: 맥 `/Applications/Antigravity*.app/Contents/Info.plist`의 버전, 이 플러그인 매니페스트의 스키마·키, 배정 목록, 내장 run_workflow·swarm 스킬 파일의 유무). 지문이 달라지면 새 판으로 보고 ① 그 전 점수는 '이전 판 점수'로 폴백에만 쓰고 ② 게이트 아닌 종류를 모두 다시 재기로 표시한다. `lazyel doctor`의 `bench.env`가 "안티 판 바뀜: X→Y, 다시 잴 종류 N개"를 WARN으로 알린다. Antigravity를 실행하거나 조종하지 않는다. run_workflow·swarm을 감지하지 못하면 팩은 모델별 수동 붙여넣기(반자동)로 내려간다.

## 반영: 대기 묶음과 적용 정책

지지된 변경과 측정은 `bench/pending.json`(대기 묶음)에 쌓이고, 실제 배정(`bench/active.json`)은 적용 정책이 올 때만 바뀐다.

- `next_release`(기본): 릴리스·버전 올리기 때 `lazyel loop apply --release`가 묶음을 한 번에 반영한다.
- `schedule`: `~/.lazyel/config.json`에 `{"bench": {"apply_policy": {"mode": "schedule", "schedule": {"weekday": 1, "hour": 10, "minute": 0}}}}`(요일 0=일요일, 없으면 매일, 이 PC 시각). `schedule`을 빼면 기본 시각(월요일 10:00)을 쓴다. 그 시각이 지난 뒤 처음 실행되는 `lazyel` 명령(또는 `loop apply`)이 반영한다. 상주 데몬은 없다. 완료 확인 안과 doctor에서는 반영하지 않는다. 예약 반영이 실패해도 그 명령은 그대로 돌고, stderr에 경고 한 줄만 남긴다.
- 반영 전에 기준 배정과 후보의 현재 등록 여부를 확인한다. 기준이 바뀌었거나 후보가 빠졌으면 측정만 보존하고 재비교 사유를 남긴다. 같은 종류·env의 변경이 둘 이상이면 각 후보가 공통으로 답한 문항 수가 큰 쪽, 같으면 최신을 쓰고 충돌을 기록한다. 반영 중 쓰기에 실패하면 원인을 해결한 뒤 같은 명령으로 재시도한다. 기존 묶음에서 빠진 기록만 이어 쓰고 새 대기 항목은 남겨 둔다. 반영 기록(묶음 ID·항목·시각·정책)은 `bench/applies.jsonl`, 배정 변경은 `bench/changes.jsonl`이다. 반영에 들어간 종류는 그때 배정을 고정해, 기록이 늘었다는 이유만으로 배정이 움직이지 않게 한다.
- `lazyel loop status`가 한 화면에 미측정 모델, 다시 재기 대기 종류, 열린 피드백 과제, 대기 묶음 수와 다음 적용 시점, 최근 배정 변경을 보인다. `lazyel route --history`는 변경 기록 전체다.

## 레포에 올리기 (`lazyel loop publish`)

어느 PC에서 바뀌었든 점수표·배정 변경을 레포 PR로 올린다. 병합은 사람이 한다.

- 새 가지 `bench/<env>-<YYYYMMDD>-<내보내기 해시 7자>`에 커밋한다(임시 worktree, 지금 checkout은 그대로). 기준 가지(`main`)에는 절대 올리지 않는다.
- 올리는 것: `config/bench-scores.json`(반영된 자가 시험 기록을 숫자 칸만), `bench/router/changes.jsonl`, `bench/router/pending.json`(대기 묶음), `bench/router/usage-summary.json`(종류×모델×env 건수만), `bench/router/research-summary.json`(과제 상태만), `bench/router/cases.json`(합성 시험 생성기와 시드만; 시드는 그 팩을 채점(ingest)한 뒤에만 싣고, 숨은 정답은 올리지 않음).
- 올리지 않는 것: 사건 파일, 파일 경로·이름, 입력 SHA-256, 피드백 원문, 요청 글, 사람 이름. 내보내는 값은 꼴로 거른다: 모델·단계는 목록(catalog)에 있는 것만(`<모델>:<단계>`), 종류는 점수표의 종류, env는 위의 env 꼴, 팩은 팩 ID, 나머지 글자 칸은 공백 없는 짧은 낱말이다. 하나라도 어긋나면 올리지 않는다. 그다음 내보내기 전체를 NFC로 맞추고 퍼센트 인코딩을 풀어 다시 훑는다: 절대 경로(낱말 중간의 `/Users/`·`/home/`·`/root/`·`/opt/`·`/data/` 등, `C:\Users`·`C:/Users`, `file://`, `\\서버\공유`, `~/`; 저장소 점수표에 이미 있는 경로는 제외), 64자리 해시, 메일 주소(커밋 신원 제외), 보호 패턴(주민번호·휴대전화·카드 등), 배정 미리보기의 파일 이름(한글 낱말 포함, NFD 표기도)·피드백 원문이 보이면 올리지 않는다.
- 커밋 신원은 설정값이다(`loop.publish.name/email`, `~/.lazyel/config.json`의 `bench.publish`로 바꿈. 기본 ezbitbot-boop noreply).
- 기본은 올리지 않는다: 커밋과 `git bundle`, push·PR 명령만 만든다. `--push`이고 `gh`가 있고 로그인돼 있을 때만 그 가지를 push하고 `gh pr create --base main`을 부른다. 같은 env의 열린 bench PR이 같은 종류를 다루면 새 PR 대신 그 가지에 이어 붙인다. 포크에서 온 PR(`isCrossRepository`)은 가지 이름이 같아도 이어 붙이지 않는다.

## 무엇이 자동이고 무엇이 아닌가

- Lazyel은 모델을 직접 부를 수 없다. Antigravity 훅이 할 수 있는 일은 허용·거절·인자 덮어쓰기·메시지 주입뿐이다(hooks.md). 그래서 자가 시험은 **팩 → 사람이 Antigravity 대화에 붙여넣기 → ingest** 순서로 도는 반자동이다. 완전 자동 실행은 지원하지 않는다.
- 팩 만들기, 숨은 정답 보관, 채점, 무결성 감사, 대기 묶음 기록은 Lazyel CLI가 한다(결정적, 모델 없음).
- 실행은 사람이 시작한 대화 안에서만 일어난다. 내장 swarm 스킬은 "사용자 요청 없이 다른 모델을 고르지 말라"고 하므로 붙여넣기 글 자체가 사용자의 요청이다.
- `bench/models.json`의 옛 러너(omp `google-ai-ultra/…`)는 약관 적합성이 [미확인]이라 이 루프에서 쓰지 않는다.

## 실행 경로 두 가지

| 경로 | 붙여넣기 파일 | 고르는 것 | 비고 |
|---|---|---|---|
| run_workflow | `PASTE-workflow.txt` | 등급만(flash·pro) | `parallel()`로 동시에, `schema=`로 답 형식 고정. 단계는 지정할 수 없어 등급 자리의 원소(`config/elements.json` seats)와 그 모델의 호스트 기본 단계(Helium high, Neon·Carbon medium)로 기록하고 `levelRecorded:false`를 붙인다 |
| swarm 좌석 | `PASTE-swarm-<모델>-<단계>.txt` | 정확한 모델 ID와 단계 | 파일 하나에 좌석 하나(블라인드, 직렬). 쿼터를 많이 쓴다. 쿼터 0이거나 AI credits로 넘어가면 좌석을 만들지 않는다 |

팩을 만들 때 이 PC의 Antigravity 내장 스킬 파일(`~/.gemini/antigravity/builtin/skills/run-workflow`, `native_swarm`)이 있는지만 읽어 본다(실행·조종하지 않는다). 둘 다 없으면 `PASTE-manual-<모델>-<단계>.txt`로 내려간다: 사람이 모델 선택기에서 그 모델·단계를 고른 새 대화에 붙여 넣는 반자동이다.

## 맥에서 자가 시험 한 번

```sh
node bin/lazyel selftest ocr doc_judgment coding
```

출력 폴더는 기본 `~/lz-selftest/<팩 ID>/`다(`--out`으로 바꾼다). 팩 폴더와 코어 경로는 붙여넣기 명령에 그대로 들어가므로 글자·숫자·공백과 `. _ - : / \`만 받는다. 따옴표(윈도우 PowerShell이 따옴표로 읽는 U+2018–U+201F 포함)·`$`·`%`·`;`·백틱이 든 경로는 팩을 만들기 전에 거절한다.

- `TASK.md`, `tasks/*.png`: 합성 문항. OCR 6개(헷갈리는 글자 8/B·5/S·2/Z·0/D·6/G·1/J 포함), 문서 사실 판정 10개(부정·문서에 없는 사실·합계 불일치·단위·날짜 계산·대화의 마지막 말·비교 함정), 작은 코딩 2개(숨은 시험 5~12개씩).
- `PASTE-*.txt`: Antigravity 맥 대화에 고칠 것 없이 그대로 붙여 넣는 완성 지시문. 경로가 모두 채워져 있다. 비밀 표시(nonce)는 없다: 팩 폴더의 어떤 파일에도 좌석 표시가 없어서, 붙여넣기 글을 글롭으로 다 읽은 세션(`cat P*`)도 얻을 것이 없다. `selftest`는 붙여넣기 글마다 SHA-256 앞 12자리를 보여 준다. 붙여 넣기 전에 `shasum -a 256 <파일>`(윈도우 `Get-FileHash <파일>`)로 맞춰 본다.
- `results/drafts/`: 좌석이 결과 JSON을 먼저 저장하는 곳(`<모델>-<단계>.json`, `workflow.json`). 채점은 이 파일을 읽지 않는다.
- `results/`: `lazyel bench submit`이 좌석 결과를 쓰는 곳. 손으로 쓴 파일은 좌석을 채우지 않는다.
- `grade.mjs`: `lazyel bench ingest <이 폴더>`와 같다.
- 숨은 정답·숨은 시험·팩 지문·문항 시드·좌석 표시(nonce)·제출 기록(`submissions/`)은 Lazyel 홈(`~/.lazyel/bench/selftest/<팩 ID>/`, 권한 0600)에만 있다. 문항은 팩 ID가 아니라 그 비밀 시드(무작위 16바이트)로 만든다. 코딩의 숨은 시험도 입력을 그 시드로 뽑고, 기대값을 먼저 정한 뒤 그에 맞는 입력을 만든다(풀이 없이 만든다). 숨은 시험은 숨은 정답에만 둔다. 팩 ID와 공개된 생성기로는 정답을 다시 만들 수 없다. 지시문은 그 폴더를 읽지 말라고 적는다.

좌석마다 결과를 내는 길은 하나다. 붙여넣기 글이 시키는 대로 좌석이 결과 JSON을 `results/drafts/`에 저장하고 이렇게 낸다:

```sh
node bin/lazyel bench submit ~/lz-selftest/<팩 ID> <좌석: workflow|모델:단계> ~/lz-selftest/<팩 ID>/results/drafts/<좌석 파일>.json
```

`bench submit`은 Lazyel 훅이 사람에게 묻는다(`bench` 명령은 모두 묻는다): 사람은 좌석 이름과 파일이 그 좌석의 것인지 보고 승인한다. submit은 결과를 ingest와 같은 꼴 검사(배정된 좌석과 요청한 모든 workflow 등급, `model`, `track`, `time_s`, 모든 문항에 답함)로 보고, 어긋나면 이유를 보여 주고 받지 않는다(그 좌석은 꼴을 고쳐 다시 낸다. run_workflow의 한 등급이 `"result": null`이면 출력을 고치지 말고 실행 전체를 `error`로 낸다). 맞으면 숨은 매니페스트의 그 좌석 표시(nonce)를 붙여 `results/<좌석>.json`에 쓰고, 쓴 파일의 SHA-256을 숨은 폴더 `submissions/`에 남긴다. 좌석마다 **한 번**만 받는다: 이미 낸 좌석을 다시 내면 거절하고, 그 좌석이 낸 적이 없다면 다른 세션이 먼저 낸 것이니 그 팩은 버리고 새 팩을 만든다. 채점한 팩과 submit 이전 형식의 팩(옛 팩)은 받지 않는다. 옛 팩은 ingest도 거절한다: 새 팩을 만든다.

모든 좌석이 내면:

```sh
node bin/lazyel bench ingest ~/lz-selftest/<팩 ID>
```

1. **한도 확인**: submit으로 낸 그대로인 좌석 결과에 402·429·quota·credits·한도가 보이면 채점하지 않고 멈춘다. 그날은 자가 시험을 더 만들지 않는다. 손으로 쓴 파일, 남의 좌석 결과를 베낀 파일, 낸 뒤 고쳐 쓴 파일은 한도 신호로 보지 않는다(한 좌석이 하루를 멈추지 못한다).
2. **모든 좌석 기다리기**: 채점은 팩마다 **한 번뿐**이다. 팩이 배정한 좌석(run_workflow, swarm·반자동 후보마다 하나)이 모두 submit으로 결과(실패면 error를 적은 것)를 낼 때까지는 채점하지 않고, 아직 안 온 좌석만 알린다. 제출 기록이 없는 파일(손으로 쓴 것, 표시를 베낀 것)은 그 좌석을 채우지 않고 '받지 않은 결과 파일'로 알린다: 한 좌석이 남의 결과 파일을 채워도 그 좌석은 아직 안 온 것이다. 낸 뒤 바뀌거나 지워진 결과 파일은 경고로 알리고, 채점 때 감사 실패가 된다. 좌석마다 붙여넣기 글 끝에서 ingest를 부르므로 마지막 좌석의 ingest가 채점한다. 돌리지 않을 좌석은 `{"answers": {}, "error": "돌리지 않음"}`을 파일에 적어 그 좌석으로 submit한다. 채점을 시작하면 그 팩은 채점 끝으로 기록되고, 같은 팩을 다시 ingest하면 감사 실패다. 틀린 문항 ID는 그 한 번의 채점 뒤에만 보인다.
3. **평가 무결성 감사**: 채점기(`lib/bench-grade.mjs`)와 정답 파일이 팩을 만들 때와 같은지(SHA-256), 문항·입력 그림·붙여넣기 글이 그대로인지, 좌석 결과 파일이 submit으로 낸 그대로인지(제출 기록의 SHA-256), 모델이 보는 파일에 정답·정답 위치·시드가 없는지, 결과마다 모든 문항에 답했는지(시험 수를 줄이지 않음) 본다. 결과는 자기 신고라 꼴도 본다(submit이 먼저 보고, 감사가 다시 본다): 후보는 팩이 배정한 좌석(`<모델>:<단계>`, 목록에 있는 단계)이어야 하고, swarm·반자동 결과에는 `model`(좌석 모델 ID)이 있어야 하며 후보와 맞아야 하고, 좌석 하나에 결과 파일은 하나, `time_s`는 10초~6시간의 수다(run_workflow는 빈 값 허용). 하나라도 어긋나면 아무것도 반영하지 않는다.
4. **채점**: OCR은 정확히 같은 글자열, 사실 판정은 T/F/U, 금액은 답 전체가 숫자 표기일 때만(`62,000원`·`62000`은 맞음, `62000.9`·`62000원 아니면 0`·`6,2,0,0,0,`은 0점), 코딩은 숨은 시험 통과 수. 기대값이 null인 시험은 과제마다 3개 이하이고, 같은 코드가 null 아닌 시험을 절반 이상 통과해야 점수가 된다(`return null`만 하는 함수는 0점, 작은 사례 하나를 우연히 아는 표도 null 시험 몫은 얻지 못한다). 모델 코드는 Node 권한 모델(`--permission`, 자기 폴더 읽기만, 문자열 코드 생성 금지)의 자식 프로세스에서 10초 안에 돈다. 시험마다 새 V8 컨텍스트(`vm.constants.DONT_CONTEXTIFY`)에서 돌고, 그 안에는 `process`·`require`가 없어 표준 출력·IPC·채점 틀에 닿지 못한다. 그 상수가 없는 Node(22.8 미만)에서는 코드 답을 채점하지 않는다: ingest가 팩을 쓰지 않은 채 멈추고, 채점 함수는 사유와 함께 0점을 낸다. 자식은 함수가 돌려준 값만 부모가 준 일회용 표시(nonce)를 붙여 보고하고, 기대값은 부모만 갖고 비교한다. 성능 시험(많이 나오는 낱말 15개와 그 횟수를 시드로 먼저 정하고 나머지를 채운 20만 낱말)은 따로 5초 상한으로 돈다.
5. **판정**: 종류마다 기준 배정과 이 시험의 1등을 같은 문항으로 비교한다. 차이가 그 종류의 여유(`margin`, 정규화 점수)를 넘을 때만 '지지됨'이다. 여유 이내 동점은 빠른 쪽이다. 기준 배정이 시험에 없으면 비교하지 않고 측정만 남긴다.
6. **대기 묶음**: 지지된 변경과 측정은 `~/.lazyel/bench/pending.json`에 쌓이고, 실제 배정표는 바뀌지 않는다. 게이트 종류(보고서·결론, 최종 판정, 계획, 보안, 보호 자료)는 지지돼도 `proposals.jsonl`에 주인 확인 제안으로만 남는다.

하루 자가 시험 상한은 3개다(`loop.dailySelftestCap`). 자가 시험은 합성 자료만 쓴다. 경로가 사건 자료처럼 보이거나(evidence·case·증거·사건·압수·추출…), 디스크 이미지(E01 등)가 있거나, `SYNTHETIC` 표시 파일이 없거나, 배정 미리보기가 입력으로 읽은 폴더면 거절한다.

## 맥 설치와 업데이트

자가 시험만 할 때는 설치가 필요 없다. 이 저장소에서 `selftest`를 돌리면 붙여넣기 글이 이 사본의 `bin/lazyel`을 가리킨다. `/lz-bench` 스킬까지 쓰려면 플러그인으로 넣는다. 설치·켜기는 사람이 한다.

첫 설치(이 저장소 사본에서 한 줄):

```sh
node bin/lazyel update --from .
```

- 설치 폴더는 `update.pluginDir`(기본 `~/.gemini/config/plugins/lazyel`)다. 새 사본은 플러그인 폴더 옆이 아니라 Lazyel 홈 `staging/`에 받아(호스트가 검사 전 사본을 읽지 않게) 그 사본의 doctor가 FAIL 0인지 보고, 이미 있던 폴더는 Lazyel 홈 `versions/<이전 판>`에 보관(최근 3개)한 뒤 이름 바꾸기로 교체한다. 교체 뒤 doctor가 실패하면 자동으로 되돌린다. 실패·중단으로 남은 `staging/` 사본은 그 자리에서, 또는 다음 update가 지운다. Lazyel 홈과 플러그인 폴더가 다른 디스크면(EXDEV) 이름 바꾸기 대신 복사 뒤 지우기라 그동안 플러그인 폴더가 잠깐 비거나 덜 찬다. `~/.lazyel`의 상태(점수·대기 묶음·원장·피드백)는 건드리지 않는다.
- 상대 경로로 적은 `update.pluginDir`은 명령을 친 폴더가 아니라 Lazyel 홈 기준이다.
- doctor는 받은 사본 자신의 코드다: 설치 전 확인이라도 받은 코드를 실행한다. 그래서 `PATH`·`HOME`·`LAZYEL_HOME`(윈도우는 `USERPROFILE`·`SystemRoot`·`TEMP`도)만 넘기고 토큰 등 나머지 환경 변수는 넘기지 않는다. "설치 거절"은 "실행 안 됨"이 아니다. 믿는 원격만 쓴다.
- 기존 `update.pluginDir`에 `name`이 `lazyel`인 `plugin.json`이 없으면(예: 상위 `plugins` 폴더를 잘못 적음) 아무것도 옮기지 않고 거절한다. 오래된 보관 판 정리도 Lazyel 사본만 지운다. 보관 순서는 폴더 시각이 아니라 보관할 때 Lazyel 홈 `versions.json`에 적은 순서다. 한 번에 하나만 돈다: `update.lock`(pid·시각)이 있으면 거절하고, 그 프로세스가 없거나 30분 넘은 잠금은 넘겨받는다.
- 그다음부터: `lazyel update check`(최신 안정판 태그 `vX.Y.Z`와 비교만, 프리릴리스 제외), `lazyel update`(최신 안정판), `lazyel update --tag v0.2.0`, `lazyel update rollback [--expect v0.2.0]`(없으면 지금 설치본과 다른 가장 최근 보관 판). 설치본이 최신 안정판보다 새것이면(`--from`·프리릴리스로 넣은 경우) `lazyel update`는 내리지 않고 그렇게 알린다. 내릴 때는 `--tag`로 판을 적는다. 원격은 `update.remote`(기본 `ezbitbot-boop/lazyel`, 공개 저장소. 비공개 저장소로 바꿔 적으면 사용자의 git 인증이 필요하다: `gh auth setup-git` 또는 SSH)다. `owner/repo`는 지금 폴더에 같은 이름 폴더가 있어도 늘 `https://github.com/owner/repo.git`이다. 그 밖에는 `https://`·`git@`·`file://` 주소나 절대 경로만 받고, `-`로 시작하는 값은 거절한다. git은 작업 폴더가 아닌 임시 폴더·Lazyel 홈에서 돌고, 결과에 받은 곳을 적는다. 네트워크는 이 명령만 쓴다. 기존 `check`(완료 확인)·`rollback`(실행 되돌리기)과 겹치지 않게 `update` 아래에 두었다.
- 설치가 끝나면 대기 묶음을 반영한다(`next_release` 정책). SessionStart는 마지막 `update check` 기록만 읽어 새 판이 있으면 한 줄 알린다.
- git은 호출한 쪽의 `GIT_*` 환경 변수(`GIT_CONFIG_COUNT`/`KEY_*`/`VALUE_*`·`GIT_CONFIG_PARAMETERS`·`GIT_CONFIG_GLOBAL`·`GIT_SSH_COMMAND` 등; `GIT_ASKPASS`만 남김) 없이, 시스템 설정 없이(`GIT_CONFIG_NOSYSTEM=1`) 돈다. 사용자 `~/.gitconfig`는 인증 때문에 읽으므로, 받기 전에 `git ls-remote --get-url`로 주소 바꾸기(`url.*.insteadOf`)를 펼쳐 원래 주소와 다르면 두 주소를 보이고 거절한다. `git@` 원격은 `~/.ssh` 설정과 `core.sshCommand`로만 SSH를 고른다. 윈도우에서는 git·`icacls`·`attrib`를 절대 경로로 부른다(git은 PATH의 절대 경로 항목에서만 찾고 작업 폴더는 보지 않는다, `icacls`·`attrib`는 `%SystemRoot%\System32`).
- Antigravity가 실행 중이면 "안티 재시작 후 적용"이라고만 알린다. 앱을 조종하지 않는다.
- 같은 훅을 가진 다른 Lazyel 계열 플러그인(예: lazyel-2v)이 켜져 있으면 doctor `residue` 경고가 나온다. 둘 중 하나만 켠다(호스트 화면에서 사람이 한다). 그 뒤 새 대화에서 `/lz-bench`.
- 손으로 되돌릴 때를 위해 기존 백업 관례(`~/.gemini/plugin-backups/<이름>-<날짜>/` + `restore.sh`)도 그대로 쓸 수 있다.

## 점수표 (`config/bench-scores.json`)

- `catalog.models`: 배정할 수 있는 모델. 새 모델은 한 줄(이름·`agy models` 꼴 slug·단계·기본 단계)이다. 코드에는 모델 이름이 없다.
- `kinds.<종류>.records`: 실측 기록 `{model, level, env, score, max, n, time_s, date, source}`. 범위로 잰 것은 최악값으로 적고 `range`를 남긴다. 단계를 기록하지 않은 측정은 그 모델의 호스트 기본 단계로 적고 `levelRecorded:false`다.
- `margin`: 그 종류에서 차이로 치지 않는 정규화 점수 폭(측정 해상도·한 문항 크기).
- `ownerPick`: 점수가 없는 종류에 소유자가 정한 배정(로그 집계 Helium high, 단순 분류 Helium medium). 점수가 생기면 점수가 이긴다.
- `speedPrior`: 시간 측정이 없는 동점을 가를 때만 쓰는 속도(2026-12-19 게임 엔진 실측).
- 단계는 `config/routing.json`의 `levels`(medium·high·xhigh)만 쓴다. low·minimal 기록은 거절한다.

## 한계

- 자가 시험 실행은 반자동이다(붙여넣기 → 결과 JSON → `bench submit`(사람 확인) → ingest). run_workflow 경로는 단계를 고를 수 없어 호스트 기본 단계로 기록한다.
- **남는 위험:** 훅의 가드(Lazyel 홈·플러그인 폴더·숨은 정답·PASTE 파일·`bench`/`loop`/`update` 묻기)는 실수와 쉬운 길을 막을 뿐, 마음먹은 세션을 가두는 경계가 아니다. 세션은 같은 OS 사용자로 돌기 때문에 난독화한 스크립트나 여러 호출로 나눈 우회로 결국 이긴다. 완전한 격리가 필요하면 Antigravity의 명령 승인(자동 실행 끄기)이나 샌드박스, 또는 별도 OS 사용자로 돌린다.
- 자가 시험은 끝까지 **명예 제도**다. 결과 JSON은 시험을 돌린 대화(세션)가 쓰므로 Lazyel이 막는 것은 위조의 쉬운 길뿐이다: 팩 ID로 정답 다시 만들기(비밀 시드), 같은 팩 거듭 ingest해 틀린 문항 알아내기(팩당 한 번), `model` 빼기·목록 밖 단계·배정 안 된 좌석·터무니없는 `time_s`(submit 거절, 감사 실패), 남의 좌석 결과 파일 채우기·남의 좌석 이름으로 한도 신호 내기(좌석 표시는 숨은 폴더에만 있고, 결과는 submit의 제출 기록과 SHA-256이 맞아야 받는다; 낸 뒤 덮어쓰면 감사 실패), 붙여넣기 글 고치기(감사 실패), 공개 소스의 코딩 시험 입력·기대값으로 답표 만들기(시드로 뽑은 입력), 공개 소스의 참조 풀이 베끼기(모든 코딩 과제가 기대값을 먼저 정하고 입력을 만드는 방향이라 `lib/`에 풀이가 없다), 채점 틀 속이기(새 컨텍스트·부모 비교). 남는 길: 같은 사용자 계정의 세션은 `~/.lazyel/bench/selftest/<팩>/answers.json`·`manifest.json`(시드·좌석 표시 포함)을 읽을 수 있다(권한 0600은 같은 계정을 막지 못한다; 읽기 차단은 훅 가드 몫). `bench submit`은 누가 부르는지 모른다: 좌석은 명령 줄의 좌석 이름으로 정해지므로, 사람이 확인 창에서 다른 좌석 이름을 단 submit을 승인하면 한 세션이 남의 좌석을 먼저 차지할 수 있다(좌석마다 한 번이라 진짜 좌석의 submit이 '이미 받았다'로 거절되어 드러난다; 그 팩은 버린다). 좌석이 submit하기 전에 다른 세션이 그 좌석의 `results/drafts/` 초안을 바꿔 쓰면 submit은 바뀐 내용을 낸다(초안은 팩 폴더에 있다). 기준 배정 좌석의 결과를 일부러 `error`로 적거나 틀리게 적을 수 있고, `time_s`는 10초~6시간 안이면 확인할 수 없다. 테스트 파일(`test/`)에는 코딩 과제의 정직한 풀이 예시가 있고 플러그인 사본에도 함께 들어간다. 채점 틀의 V8 컨텍스트는 보안 경계가 아니다: 컨텍스트 탈출이 생기면 성능 시험의 시간 보고는 속일 수 있다(기대값은 부모에만 있어 값 비교는 속일 수 없다). 그래서 지지된 변경은 대기 묶음을 거쳐 적용 정책 때만 반영되고, 게이트 종류는 주인 확인 제안으로만 남는다.
- 합성 생성기는 OCR·문서 사실 판정·코딩·값 계약 재계산 네 가지이고 각각 난이도 1~3이다. 모든 후보가 만점이면 '천장'으로 보고(변별 안 됨, 동점이라 시간으로 판단) 그 생성기의 다음 팩을 한 단계 올린다(`selftest --level N`으로 직접 정할 수도 있다). 1: 기본. 2: OCR 저대비·소회전, 문서 판정 절반이 함정(이력 덮어쓰기·숨은 단위·이중 부정·과반/전원·취소 뒤 금액), 코딩 경계 조건(한국어 금액 파싱·이력 덮어쓰기 상태). 3: OCR 더 낮은 대비·큰 회전·0/O·1/l/I 구별(대소문자 채점), 문서 판정 7할 함정, 코딩 성능 제한(20만 낱말, 함수 호출 중 채점 자식의 사용자·시스템 CPU 시간 합계 1.5초 미만, 대기 포함 전체 경과 시간 5초 상한). 값 계약 팩은 정정·중복 수신·취소 후 재결제(단계 2: 추가 취소, 3: 취소 무효 정정·부분 추가 결제)를 반영한 총액을 숫자로 채점한다. 음성·영상·진위·이미지 내용·그림·게이트 종류는 `--data <SYNTHETIC 폴더>`(items.json + answers.json, exact·tfu·number 채점)로만 잰다.
- `answerType: "number"`는 정수와 올바른 천 단위 쉼표, 끝의 `원`을 허용한다. `12,000원`과 `12000`은 같다. 절댓값이 9007199254740991보다 큰 정수는 정답과 제출 답 모두 십진 문자열로 적는다. 소수나 여러 대안을 쓴 정답은 팩을 만들 때 거절한다.
- `--data`의 `tfu` 정답도 제출 답과 같이 읽는다. 예를 들어 `false`, `"거짓"`, `"F"`는 같은 정답이다. 어느 쪽인지 읽을 수 없는 정답은 팩을 만들 때 알린다.
- swarm 좌석 이름은 Antigravity 제한(24자, "일 이름으로")에 맞춰 `lzb-<팩 끝 4자>-<모델 3자>-<단계>`(예 `lzb-ebb3-hel-hi`)다.
- 윈도우: 팩은 그 PC에서 만든다(`selftest --pack win`은 확인용). 붙여넣기 글의 경로는 역슬래시, 명령은 PowerShell에서 그대로 도는 따옴표(`$`·백틱 이스케이프)다. 숨은 정답 폴더(`%USERPROFILE%\.lazyel\bench\selftest`)는 `icacls`로 현재 사용자만 읽게 하고, 실패하면 숨김 표시 뒤 경고한다. env는 `agy-win`, 판은 `%LOCALAPPDATA%\Programs\Antigravity*\resources\app\package.json` 등에서 읽고 못 찾으면 `unknown (fp-…)`이다. `lazyel update`가 실행 중인 플러그인 폴더를 바꾸지 못하면(EPERM·EBUSY) 새 판을 플러그인 폴더 옆이 아닌 Lazyel 홈 `staging/`에 받아 두고 '다음 AGY 종료 후 적용'을 알린다. 안티를 끈 뒤 사람이 직접 친 `lazyel update --finish`만 교체·doctor·자동 되돌림을 마저 한다(대기 기록과 사본은 Lazyel 홈에만 있어 그것만으로는 믿을 수 없으므로 다른 명령은 자동으로 하지 않고 한 줄 알림만 낸다. 대기 기록이 `staging/` 밖이나 다른 설치 폴더를 가리키거나 깨졌으면 무시하고 지운다. 미뤄 둔 되돌리기가 doctor에서 실패하면 그 보관 판은 `versions/`의 제자리로 돌아간다. 그사이 다른 update·rollback이 교체를 마치면 옛 대기 기록은 지운다). 윈도우에서 잰 점수는 `loop publish` PR의 `config/bench-scores.json`에 `env: agy-win`으로 실리고, 병합되면 맥은 ingest 없이 그 점수를 '전체 점수 폴백'으로 쓴다. 실제 윈도우에서는 돌려 보지 않았다 [미확인]: 시험은 `platform` 주입으로 경로·명령 생성만 확인한다.
- 12-19 시드 점수는 대부분 env가 기록되지 않아(`unrecorded`) 맥에서도 '전체 점수로 폴백'으로 표시된다. 코딩만 Antigravity 맥 실측이다.
- 실사용 결과는 사람이 `outcome`으로 남겨야 쌓인다.
- 파일 종류 판별은 헤더 64 KiB(PDF는 2 MiB)만 본다. 암호화·손상 파일은 미분류가 될 수 있다.

점수·고정 배정·대기 파일은 처음 만들 때만 빈 상태에서 시작한다. 기존 파일을 읽거나 해석할 수 없으면 해당 경로를 확인하고 복구한 뒤 다시 적용한다. 내보내기에서 대기 파일을 읽지 못하면 기준 목록을 유지하고 오류를 알리며 반영을 중단한다.
