# 모델 이름은 등급표에만

실패 유형: 모델 이름의 철자(접두어, 꼬리, 계열 이름)를 코드가 직접 다뤄, 새 철자가 나올 때마다 코드를 고쳤다
두 번: 2026-12-06 641f26d(이름 꼬리로 게이트가 열림), 2026-12-07 293e2a2(중계 서비스 철자와 판 번호). 코드에 `gemini-`와 `orchestrator`가 박혀 있었다
대응 층: 아키텍처, 린트·CI
대응: 계열(`family`)·조합 세션 이름(`composite`, 지금 orchestrator)·등급 낱말·예시 모델을 `config/elements.json`의 `names`로 옮겼다. 코드 안의 세션 종류 이름도 `composite`로 바꿨다. doctor의 `model.names`가 코드 문자열 속 원소·계열·조합 세션 이름을 FAIL로 잡는다
잡는 시험: test/doctor.test.mjs 'doctor catches: ${name}'; test/elements.test.mjs 'the family, the orchestrator and the tier words come from the table, not the code'
