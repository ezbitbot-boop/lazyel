# 벤치 배정과 자가 시험 (bench router)

일의 종류마다 실측 점수가 가장 높은 모델·단계에 맡긴다. 점수는 `config/bench-scores.json`에 있고, 합성 자가 시험으로 다시 잰다. 결과는 채점과 평가 무결성 감사를 통과해야 점수표에 들어간다.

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

출력 폴더는 기본 `~/lz-selftest/<팩 ID>/`다(`--out`으로 바꾼다).

- `TASK.md`, `tasks/*.png`: 합성 문항. OCR 6개(헷갈리는 글자 8/B·5/S·2/Z·0/D·6/G·1/J 포함), 문서 사실 판정 10개(부정·문서에 없는 사실·합계 불일치·단위·날짜 계산·대화의 마지막 말·비교 함정), 작은 코딩 2개(숨은 시험 8~10개씩).
- `PASTE-*.txt`: Antigravity 맥 대화에 고칠 것 없이 그대로 붙여 넣는 완성 지시문. 경로가 모두 채워져 있다.
- `results/`: 붙여넣은 대화가 결과 JSON을 여기에 쓴다.
- `grade.mjs`: `lazyel bench ingest <이 폴더>`와 같다.
- 숨은 정답·숨은 시험·팩 지문은 Lazyel 홈(`~/.lazyel/bench/selftest/<팩 ID>/`, 권한 0600)에만 있다. 지시문은 그 폴더를 읽지 말라고 적는다.

결과가 생기면:

```sh
node bin/lazyel bench ingest ~/lz-selftest/<팩 ID>
```

1. **한도 확인**: 결과에 402·429·quota·credits·한도가 보이면 채점하지 않고 멈춘다. 그날은 자가 시험을 더 만들지 않는다.
2. **평가 무결성 감사**: 채점기(`lib/bench-grade.mjs`)와 정답 파일이 팩을 만들 때와 같은지(SHA-256), 문항·입력 그림이 그대로인지, 모델이 보는 파일에 정답·정답 위치가 없는지, 결과마다 모든 문항에 답했는지(시험 수를 줄이지 않음), swarm 좌석 모델이 이름과 맞는지 본다. 하나라도 어긋나면 아무것도 반영하지 않는다.
3. **채점**: OCR은 정확히 같은 글자열, 사실 판정은 T/F/U, 코딩은 숨은 시험 통과 수. 모델 코드는 Node 권한 모델(`--permission`, 자기 폴더 읽기만)로 10초 안에 돈다.
4. **판정**: 종류마다 기준 배정과 이 시험의 1등을 같은 문항으로 비교한다. 차이가 그 종류의 여유(`margin`, 정규화 점수)를 넘을 때만 '지지됨'이다. 여유 이내 동점은 빠른 쪽이다. 기준 배정이 시험에 없으면 비교하지 않고 측정만 남긴다.
5. **대기 묶음**: 지지된 변경과 측정은 `~/.lazyel/bench/pending.json`에 쌓이고, 실제 배정표는 바뀌지 않는다. 게이트 종류(보고서·결론, 최종 판정, 계획, 보안, 보호 자료)는 지지돼도 `proposals.jsonl`에 주인 확인 제안으로만 남는다.

하루 자가 시험 상한은 3개다(`loop.dailySelftestCap`). 자가 시험은 합성 자료만 쓴다. 경로가 사건 자료처럼 보이거나(evidence·case·증거·사건·압수·추출…), 디스크 이미지(E01 등)가 있거나, `SYNTHETIC` 표시 파일이 없거나, 배정 미리보기가 입력으로 읽은 폴더면 거절한다.

## 맥 설치 (플러그인에 넣을 때)

자가 시험만 할 때는 설치가 필요 없다. 이 저장소에서 `selftest`를 돌리면 붙여넣기 글이 이 사본의 `bin/lazyel`을 가리킨다. `/lz-bench` 스킬까지 쓰려면 플러그인으로 넣는다. 설치·켜기는 사람이 한다.

1. Antigravity를 끈다(Cmd+Q).
2. 백업한다(기존 `~/.gemini/plugin-backups/<이름>-<날짜>/` 관례: 플러그인과 홈 상태를 복사하고 `restore.sh`로 되돌린다).

   ```sh
   B="$HOME/.gemini/plugin-backups/lazyel-bench-$(date +%Y%m%d)"
   mkdir -p "$B/plugins" "$B/home"
   [ -d "$HOME/.gemini/config/plugins/lazyel" ] && cp -Rp "$HOME/.gemini/config/plugins/lazyel" "$B/plugins/"
   [ -d "$HOME/.lazyel" ] && cp -Rp "$HOME/.lazyel" "$B/home/"
   ```

3. 사본을 넣는다: `cp -Rp <이 저장소> "$HOME/.gemini/config/plugins/lazyel"` (git 폴더는 빼도 된다).
4. 그 폴더에서 `node bin/lazyel doctor`가 FAIL 0인지 본다. 같은 훅을 가진 다른 Lazyel 계열 플러그인이 켜져 있으면 `residue` 경고가 나온다. 둘 중 하나만 켠다(호스트 화면에서 사람이 한다).
5. Antigravity를 켜고 새 대화에서 `/lz-bench`를 입력한다.

되돌리기: 백업 폴더의 `plugins/lazyel`을 제자리로 복사하고 `home/.lazyel`을 `~/.lazyel`로 되돌린다. 지금 사본은 지우지 말고 옆으로 옮겨 둔다.

## 점수표 (`config/bench-scores.json`)

- `catalog.models`: 배정할 수 있는 모델. 새 모델은 한 줄(이름·`agy models` 꼴 slug·단계·기본 단계)이다. 코드에는 모델 이름이 없다.
- `kinds.<종류>.records`: 실측 기록 `{model, level, env, score, max, n, time_s, date, source}`. 범위로 잰 것은 최악값으로 적고 `range`를 남긴다. 단계를 기록하지 않은 측정은 그 모델의 호스트 기본 단계로 적고 `levelRecorded:false`다.
- `margin`: 그 종류에서 차이로 치지 않는 정규화 점수 폭(측정 해상도·한 문항 크기).
- `ownerPick`: 점수가 없는 종류에 소유자가 정한 배정(로그 집계 Helium high, 단순 분류 Helium medium). 점수가 생기면 점수가 이긴다.
- `speedPrior`: 시간 측정이 없는 동점을 가를 때만 쓰는 속도(2026-12-19 게임 엔진 실측).
- 단계는 `config/routing.json`의 `levels`(medium·high·xhigh)만 쓴다. low·minimal 기록은 거절한다.
