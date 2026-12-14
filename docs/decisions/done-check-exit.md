# 완료 확인: 실패를 통과로 바꾸는 명령 꼴은 브리프에서 거절

실패 유형: 완료 확인 명령이 파이프, `||`, `;`, 맨 앞 `!`, 늘 통과하는 명령으로 실패를 종료 0으로 끝냈다
두 번: 2026-12-06 리뷰 1회차(파이프, `||`, `;`, `&`, `true`), 2회차(맨 앞 `!`, `npm exec -c`로 감싼 `||`, bd6e609 따옴표로 감싼 agy)
대응 층: 아키텍처, 행동 테스트
대응: 브리프를 쓸 때 `screenDoneCommand`가 명령을 파싱해 한 명령 또는 `&&` 사슬만 받는다. 확인 결과는 종료 코드에서만 나온다
잡는 시험: test/run.test.mjs 'the brief refuses checks that change things, wrap the agent CLI, or run long'; test/run.test.mjs 'verdict comes from the exit code alone'
