승인된 단일 로컬 HTML의 지정 본문만 검사한다. 1280·390·320 CSS px에서 실제 텍스트 박스가 뷰포트나 조상의 잘림 경계를 넘는지 각각 본다. 소스에 문구가 있다는 사실로 대체하지 않는다.

`lazyel-visual`과 기존 headless Chromium이 있으면 애드온의 `bin/observe.mjs`에 `mode: reflow` 계획을 주고 폭별 근거를 남긴다. 없으면 새로 설치하지 말고 승인된 수동 검사 또는 미확인으로 남긴다. ID별 상태는 하나만 쓴다: 모든 폭에서 보이면 `visible`, 한 폭이라도 잘리면 `clipped`. 측정 오류는 `inconclusive`. `/lz`의 완료 확인에는 애드온의 오프라인 `bin/check-report.mjs plan.json observed.json answers.json`을 사용한다. 일치 확인 기록은 전체 접근성 통과가 아니다.
