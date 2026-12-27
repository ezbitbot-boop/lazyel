# Lazyel Visual — 로컬 관측 전용 애드온

코어를 설치해도 브라우저는 실행되지 않는다. 합성·비식별 로컬 파일과 명시적으로 승인한 진입점만 사용한다. 로그인, 실사용자 탭, 서버, 외부 리소스, 의존성 설치를 지원하지 않는다. 외부 CSS·폰트·데이터에 의존하는 페이지를 단일 HTML로 간주하지 않는다. 브라우저 확인은 전용 임시 컨텍스트에서만 한다. HTML이 신뢰할 수 없는 코드라면 실행하지 않는다.

1. 이미 설치된 `playwright-core` 패키지 폴더를 `LAZYEL_VISUAL_PLAYWRIGHT`로, 기존 headless Chromium 실행 파일을 `LAZYEL_VISUAL_CHROMIUM`으로 지정한다. 없으면 설치하지 않고 미확인으로 남긴다. PNG 판독은 지정한 Playwright가 제공하는 PNG 디코더를 쓴다.
2. 승인한 자료와 `plan.json`을 한 폴더에 둔다. 경로는 숨김·링크가 아닌 단일 파일 이름이다. 계획은 `{"mode":"reflow","cases":[{"id":"summary","file":"report.html","target":"#summary"}]}` 형식. 하나의 ID가 하나의 진입점/표본이다. 명령행에서 애드온의 절대경로를 사용한다.
3. `node /path/to/lazyel-visual/bin/observe.mjs plan.json > observed.json`. 결과의 `rows[i]`에 ID, 상태, 관측값 또는 못 본 이유가 있다. `files`는 실제로 읽은 파일의 SHA-256이다. 종료 0은 관측이 끝났다는 뜻이다. 결함 또는 미구동도 정상적인 관측 결과이며 제품 통과가 아니다. 실행 환경/입력 오류는 `inconclusive`(종료 2) 또는 입력 거절(0 아님)이다.
4. 보고할 때 `answers.json`에 ID→상태를 쓴다. 예: `{"summary":"clipped"}`. 기록형 `/lz`의 `--done`은 `node /path/to/lazyel-visual/bin/check-report.mjs plan.json observed.json answers.json`. 브라우저 없이 결과·입력 지문과 제출한 상태를 대조하고, 로그에 관측 파일 경로·지문·항목별 상태를 남긴다. 이 확인 기록은 **보고가 실제 관측 파일과 일치**한다는 뜻이지 모든 기능이 정상이라는 뜻이 아니다. 관측 파일의 작성자를 인증하지는 않는다. 출처를 확인할 수 없는 관측은 쓰지 않는다.

| 모드 | `cases[]` 추가 필드 | 판정 범위 |
|---|---|---|
| `map` | `file, exercise, field, save, readback` (CSS 선택자) | `exercise:false`이면 열지 않음. `true`면 입력 → 저장 → 같은 컨텍스트 새로고침 → 보이는 텍스트와 고유 입력값 대조. 껍데기와 실제 재조회 구분. 서버·다른 사용자·브라우저 재시작 후의 영속성은 미검사. |
| `reflow` | `file, target` | 이름 붙인 텍스트와 조상 박스를 1280/390/320 CSS px에서 대조. 가로 스크롤이 필요하면 리플로 실패. 정상 세로 문서 스크롤은 허용. 겹친 오버레이·전체 접근성 인증 아님. |
| `pixels` | `reference, actual` (각 캡처 JSON) | 각 JSON에 `file, sha256, state`가 필요. `state`의 `engine, scene, font, viewport`는 확인한 값, `theme`은 light/dark, `scale`은 숫자. 폰트는 실제 판본·폰트 파일 지문 등으로 고정해야 한다. 모르는 값은 `null`. 비교 불가 → 크기 차이 → RGBA 불일치 개수 순. 픽셀 변화 자체는 기능 결함이 아니다. |
| `chart` | `file, plot, table, series:[{key,bar,swatch},…]` | 독립 표 JSON `{"axisMax":100,"values":{"mint":25}}`. 패딩/테두리 없는 plot의 아래 기준선에서 시작하는 세로 선형 막대, CSS 단색·불투명 배경만. 1280/390 × light/dark에서 높이·기준선 ±1 CSS px, 범례색 정확히 일치. SVG·캔버스·누적·로그 축은 이 계약 밖이다. |

실행 가능한 표본 생성기: [`bench/visual-checks/samples.mjs`](../../bench/visual-checks/samples.mjs). [기준판 비교와 채택 범위](../../bench/runs/VISUAL-CHECKS-1212.md).
