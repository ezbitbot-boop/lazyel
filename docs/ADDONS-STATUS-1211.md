# Lazyel 동반 플러그인 설치 판정 · 2026-12-11

**agy의 빈 프로필에 하나씩 시험 설치해도 된다. 6개 일괄 활성화나 실제 사건 자료 투입은 권하지 않는다.** 코어 `7e69af2`에서 6개 모두 발견·분류됐고, 설치 파일의 오프라인 규약 검사와 각 저장소의 기본 시험을 통과했다. 실제 agy의 활성화·훅 발화·MCP 연결은 시험하지 않았다. push 및 실설치 없음. 아래 커밋은 각 저장소의 로컬 `saessak/core-7e69af2` 브랜치다.

| 플러그인 | 버전 · 커밋 | 전체 시험 결과 | doctor | 변경 |
|---|---|---|---|---|
| forensic | 2.0.0 · `6fca3c5` | Node 30 통과; pytest 812 통과, 11 건너뜀 | FAIL 0 / WARN 0 | 없음 |
| workspace | 0.3.0 · `882e75c` | Node 52 통과, 1 건너뜀; pytest 1,641 통과, 1 건너뜀, 17 제외 | 자체 종료 0 | `plugin.json`의 비표준 키 4개 제거. 기존 훅 4종을 `lazyel-workspace` 그룹에 등록 |
| diagram | 3.0.0 · `8d4a908` | Node 30 통과; 예시 3개 자체 검사, Python 컴파일·Mermaid/drawio 추출 성공 | FAIL 0 / WARN 0 | 없음 |
| others | 0.6.0 · `2bad541` | pytest 370 통과 | FAIL 0 / WARN 1 (custom agent) | `lazyel-others` 그룹에 법률 가드 등록. `${PLUGIN_ROOT}` 대신 `node ./scripts/legal_factuality_guard.mjs`를 쓰고 doctor도 해당 명령을 실행 |
| radar | 0.1.0 · `1645163` | pytest 55 + airadar 10 통과; 저장 데이터 100건 검증 | FAIL 0 / WARN 0 | 없음 |
| pixel | 0.2.0 · `7518464` | unittest 103 통과 (Pillow 설치된 저장소 venv) | 자체 doctor 없음. 코어 `addons` PASS, 스키마 3종 통과 | 없음 |

합계 **3,103 통과, 실패 0, 13 건너뜀**. workspace의 pytest 하위 검사 1,114개는 합계에 중복 산입하지 않았다. workspace는 저장소가 금지한 Kakao 검사 제외 설정을 유지했다(마커로 17개 제외, 파일명 수집 제외도 유지). workspace 건너뜀은 PowerShell·Windows 전용 검사, forensic은 파일시스템·운영체제·외부 도구·공개 표본 조건에 따른 것이다. 다른 OS에서의 실행 결과는 아니다.

## 코어와 함께 확인한 것

- 공유 브랜치의 이동과 무관하게 `7e69af2` 전용 체크아웃, 빈 `LAZYEL_HOME`, 여섯 로컬 폴더만 가리키는 `LAZYEL_ADDONS_DIR`에서 확인했다. `node bin/lazyel addons`가 6개 전부를 경고 없이 열거했다. `classify`는 각 애드온의 실제 신호어로 해당 종류를 선택했다. 법률 초안은 workspace와 others가 함께 맞았고, 보호 자료·위임 금지가 유지됐다.
- 코어 검증기로 `plugin.json`, `lazyel.addon.json`, 라우팅 조각을 각각 검사했다(18/18 통과). 실제 선언·라우팅은 코어의 `fixtures/companion-contracts.json`과 모두 일치했다. 훅을 싣는 3개는 실제 등록 파일과 스크립트를 코어 검사 사본에 넣어 `hooks.shape` PASS를 확인했다. **`addons` PASS만으로는 호스트용 `plugin.json`이나 훅 형식 오류를 잡지 못한다.**
- 새 홈에서 코어 `node bin/lazyel doctor`: **FAIL 0 / WARN 2**, `addons` PASS(6개, 선언 상시 비용 합계 3,087 B). `hooks.fired`는 실제 호스트 호출 기록이 없어 WARN이다. `agents.addons`는 workspace·others가 custom agent를 실어 WARN이다. 해당 agent로 실행한 대화의 높은 쿼터 사용 보고가 있어 `/lz` 일꾼으로 사용하지 않는다.

## 호스트에서 켜는 순서

1. 공개 저장소 기본 브랜치가 아니라 위 **검사한 로컬 커밋**을 사용한다. 빈 작업용 프로필에서 코어와 필요한 애드온 하나만 활성화한다. 같은 기능의 옛 플러그인은 함께 켜지 않는다. workspace는 forensic과 스킬 이름 8개, others와 10개가 겹친다. 개별 설치 가능 판정은 이 조합의 호스트 우선순위까지 보증하지 않는다.
2. 민감하지 않은 예시로 새 대화에서 셸 명령을 한 번 실행한 뒤 코어 `doctor`의 `hooks.fired`가 PASS인지 본다. 이 항목은 **코어 훅**의 기록이므로 해당 애드온의 스킬 노출·가드 동작도 따로 확인한다. 실패하거나 미발화이면 보호 자료를 넣지 않는다.
3. MCP와 선택 도구는 쓰려는 기능에 대해서만 확인한다. 이번 검사는 실제 MCP 요청, 모델 호출, 라이브 레이더 갱신, 배포나 전역 설치를 포함하지 않는다.

## 재현 명령

각 행은 해당 애드온 루트에서 실행한다. `$CORE`는 `7e69af2` 체크아웃의 절대 경로다. 이 점검에서는 무거운 시험을 `flock /tmp/saessak-rapid-suite.lock`으로 직렬 실행하고 `RAPIDTRIAGE_NO_BROWSER=1`을 사용했다.

| 저장소 | 시험 · 진단 |
|---|---|
| forensic | `LAZYEL_FORENSIC_CORE="$CORE" node --test test/*.test.mjs`; `python3.12 -m pytest test/ -q -rs -p no:cacheprovider`; `bin/lazyel-forensic doctor` |
| workspace | `.venv/bin`을 PATH 앞에 두고 `LAZYEL_WS_CORE="$CORE"`, `LAZYEL_WS_OFFLINE=1`, `LAZYEL_WS_NO_UPDATE_CHECK=1`을 export. `node --test test/*.test.mjs`; `python -m pytest -q -rs -p no:cacheprovider`; `node scripts/doctor.mjs` |
| diagram | `LAZYEL_DIAGRAM_CORE="$CORE" npm test`; `node bin/lazyel-diagram doctor`; Python 부가 검사는 저장소 `.github/workflows/ci.yml`의 예시·픽스처 단계 |
| others | `LAZYEL_OTHERS_CORE="$CORE" .venv/bin/python -m pytest tests -q -p no:cacheprovider`; `bin/lazyel-others doctor` |
| radar | `LAZYEL_RADAR_CORE="$CORE" python3.12 -m pytest tests -q`; `(cd airadar && .venv/bin/python -m pytest tests -q)`; `python3.12 scripts/validate_data.py`; `python3.12 bin/lazyel-radar doctor` |
| pixel | `.venv/bin/python -m unittest discover -s test`; 코어에서 `node bin/lazyel addons` 및 `node bin/lazyel doctor` |
