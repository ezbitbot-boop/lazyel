# 라젤 시험 일소 — 2026-12-10

범위: 코어, 동반 플러그인 6개, `lazyel-diagram-lz`의 문샷 오프라인 시험. 다른 레인에는 쓰지 않았다. 아래 원본의 커밋을 이 레인의 임시 폴더에 복제했다. Node 25.8.1, Python 3.12.12(Workspace·Forensic·Others·Radar) / 3.14.7(Pixel), macOS arm64. 벽시계는 초 단위이며 시스템 부하와 잠금 대기를 포함한다. 초기 병렬 배치는 메모리 압박으로 타임아웃되어, 완료 로그가 없는 검사는 허브 재개 뒤 `/tmp/saessak-rapid-suite.lock` 아래 한 번에 하나씩 실행했다.

## 원본과 동반 플러그인 결과

| 원본 (검사한 커밋) | 명령 | 결과 | 시간 |
|---|---|---|---:|
| 코어 `022b099923a0` | `node bin/lazyel doctor` | 종료 0, FAIL 0, WARN 2; 형제 애드온 6개 발견 | 3초 |
| 코어 | `node --test --test-concurrency=1` | 종료 1, 590 통과 / 1 실패. 원인은 복제 경로의 `.lazyel` 구간; 아래 경로 대조 결과 참고 | 150초 |
| 코어 | `node --test --test-name-pattern='a refusal comes before a question' test/hooks.test.mjs` (`.lazyel` 구간이 없는 동일 커밋 복제본) | 종료 0, 실패했던 검사 1 통과 | 1초 |
| 코어 | `node bench/corpus/validate.mjs` | 종료 0, easy-e12·split-s6 채점기 18/18 검증 | 18초 |
| Workspace `d3b5d4da996c` | `node --test test/*.test.mjs` | 종료 0, 51 통과 / 1 스킵(Windows 셸 없음) | 44초 |
| Workspace | `python -m pytest -q --tb=short` (README의 오프라인 플래그) | 종료 1, 1 실패 / 1,640 통과 / 1 스킵 / 17 제외; 서브테스트 1,114 통과 | 719초 |
| Workspace 패치 | `python -m pytest -q tests/test_r4_workspace.py::test_legacy_operational_paths_already_removed` + `node --test --test-name-pattern='instructions erased by the model-name sweep' test/lazyel_port.test.mjs` | 종료 0, 각각 1 통과 | 1초 |
| Workspace | `LAZYEL_WS_OFFLINE=1 node scripts/doctor.mjs --json` | 종료 0, `status: OK`, 옆 코어 호환 | 2초 |
| Pixel `7518464ae3eb` | `python -m unittest discover -s test` | 종료 0, 103 통과; 별도 doctor 명령 없음, 코어 doctor에서 계약 확인 | 27초 |
| Diagram `8d4a90826f29` | `npm test` | 종료 0, 27 통과 / 3 스킵(기본 경로의 코어 없음) | 28초 |
| Diagram | `LAZYEL_DIAGRAM_CORE=<코어 복제본> node --test --test-concurrency=1 --test-name-pattern="the core finds\|the core's matcher\|the contract copies" test/lazyel_addon.test.mjs` | 종료 0, 4 통과; 위 스킵 3개 전부 실행 | 1초 |
| Diagram | `node bin/lazyel-diagram doctor` | 종료 0, FAIL 0, WARN 0; 단독 설치로 진단 | 2초 |
| Forensic `6fca3c5d256f` | `node --test test/*.test.mjs` | 종료 0, 30 통과 | 44초 |
| Forensic | `python -m pytest test/ -q --tb=short` | 종료 0, 810 통과 / 13 스킵 | 115초 |
| Forensic | `sh bin/lazyel-forensic doctor` | 종료 0, FAIL 0, WARN 0; 단독 설치로 진단 | 2초 |
| Others `da96f575e001` | `python scripts/lazyel_doctor.py` | 종료 0, FAIL 0, WARN 1(동반 플러그인이 커스텀 에이전트를 싣는다) | 4초 |
| Others | `python -m pytest -q --tb=short` | 종료 0, 370 통과 | 19초 |
| Others | `node scripts/sync-mcp.mjs` | 종료 0; MCP 등록 확인. Python 의존성 설치는 PEP 668로 실패해 경고로 남음 | 9초 |
| Others | CI의 Python JSON 유효성 검사 (`plugin.json`, `package.json`, `mcp_config.json`, `mcp/**/*.json`) | 종료 0, JSON 20개 | 미계측 |
| Radar `164516395fb4` | `python -m compileall -q scripts/ && python scripts/validate_data.py` | 종료 0, 데이터 100개 통과 | 1초 |
| Radar | `python -m pytest tests/ -q --tb=short` | 종료 0, 55 통과; pytest 계측 4.92초 | 75초 |
| Radar | `python bin/lazyel-radar doctor` | 종료 0, FAIL 0, WARN 0; 옆 코어 호환 | 1초 |
| 문샷 부모 `a8a77dbfd691` | `npm test` | 종료 0, 4 통과 | 9초 |
| 문샷 부모 | `node moonshot/bin/parity-table.mjs` | 종료 0; **기존 기록** 집계: 함 14, 못함 1, 미실행 14 | 2초 |
| 문샷 코어 `3db1fdd` + `moonshot/bin/snapshot.patch` | `node bin/lazyel doctor` | 종료 0, FAIL 0, WARN 2 | 1초 미만 |
| 문샷 구성 | `node moonshot/bin/make-task.mjs <코어 복제본> --task <lat-parity·research-r8·port-b>` 후 각 `expected/grade.mjs` 실행 | 세 묶음 등록(29·8·1건). 채점 대조 66/68 일치, 2건은 입력 복제 경로 때문에 불일치 | 20초 |
| 문샷 경로 대조 | `node .../L15-frontend/expected/grade.mjs <참조해>`; `node .../B-port/expected/grade.mjs <Diagram 복제본>` | 두 검사 모두 종료 0; L15는 Headless Chromium, B-port는 원본 시험까지 통과 | 2초 + 1초 미만 |

코어 doctor 경고는 실제 호스트 훅 발화 미확인과 Workspace·Others의 커스텀 에이전트 탑재다. doctor 통과는 실제 호스트 로드, 애드온 실행, 모델 호출 또는 실측 재수행을 뜻하지 않는다.

코어 원본 복제본에서 `a refusal comes before a question`은 CLI 절대 경로가 `.lazyel` 아래 있을 때 보호 기록 경로 판정과 겹쳐 `ask` 대신 `deny`였다. `.lazyel` 경로 구간이 없는 동일 커밋에서 그 검사만 다시 실행해 통과했다. 관문은 바꾸지 않았고, 작업 브랜치에서는 전체 Node 시험이 통과했다.

Workspace 전체 pytest에서 `test_legacy_operational_paths_already_removed`는 Node 테스트의 출처 설명 주석에 남은 옛 이름 한 곳을 걸었다. 복제본의 주석만 고치고 `.lazyel/workspace-legacy-comment.patch`로 별도 전달한다. 실패한 Python 검사와 해당 Node 검사는 패치 뒤 통과했다. 다른 레인에는 적용하지 않았고 11분짜리 전체 pytest는 패치 뒤 재실행하지 않았다.

문샷 `lat-parity`는 29개의 시작 상태가 실패하고 29개의 제공 정답이 통과함을 확인했다. `research-r8` 8개는 빈 보고서를 거부했다. `port-b`는 원본을 거부하고 이식본을 받았다. L15·B-port 채점기의 복사 필터가 `.lazyel` 아래 입력을 통째로 제외해 처음 두 건이 실패했다. 해당 디렉터리 구간이 없는 임시 경로에서 같은 입력을 재검사했다. 이 결과는 채점기의 오프라인 대조이며, 새 모델 호출·온라인 연구 양성 사례·Antigravity 실기는 하지 않았다.

## 추가한 회귀 시험

- `test/install.test.mjs`: 설치한 코어 CLI가 애드온이 없을 때와 여섯 계약을 형제 폴더에 둔 때를 비교한다. 각 애드온의 `classify` 라우팅과 종류 충돌 시 보호 관문, `doctor --json`의 `addons` PASS를 확인한다. 계약 데이터는 위에 명시한 리비전에서 가져왔고 앱 코드나 모델은 실행하지 않는다.
- `test/hooks.test.mjs`: 기존 보호 명령 분류 26개 × 공백 표기 3개를 `PreToolUse`에 주입해 허용이 없음을, 일반 명령 5개 × 3개가 허용됨을 확인한다. 셸 명령은 실행하지 않는다. 첫 실행에서 일반 명령의 세 번째 공백 변형이 반복 가드의 승인 요구를 받았다. 테스트의 실행 상태를 분리했으며 관문 구현은 바꾸지 않았다.
- `node --test --test-concurrency=1 --test-name-pattern='six companion contracts|spelling and spacing variants' test/install.test.mjs test/hooks.test.mjs`: 종료 0, 2 통과, 5.6초.
- 작업 브랜치의 `node bin/lazyel doctor`: 종료 0, FAIL 0, WARN 4, 1초 미만. 복제본 doctor의 두 경고에 이 작업 폴더의 임시 문샷 픽스처와 바깥의 옛 플러그인 경고가 더해졌다.
- 작업 브랜치의 `flock /tmp/saessak-rapid-suite.lock node --test --test-concurrency=1`: 종료 0, 593 통과 / 0 실패 / 0 스킵. Node 계측 104.2초, 잠금 대기 포함 687초.
