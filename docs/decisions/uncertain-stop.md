# 결과를 모르는 단계 뒤에 일을 이어 가지 않는다

실패 유형: 결과를 모르는 단계(시간 초과, 한도 거절) 뒤에 같은 일을 다시 하거나 다음 일을 이어 가서 같은 효과가 두 번 나거나 실패가 줄줄이 이어졌다
두 번: 2026-12-08 메이린 HEAD 큐(shared/notes.md 02:35Z, 02:53Z): 입력 67이 uncertain으로 막힌 뒤 68~90 23건이 연달아 실패, 코덱스 한도 뒤에도 같은 호출이 이어졌다. Lazyel 0.1.0도 `step --uncertain` 뒤에 check·step·push를 막지 않았다
대응 층: 아키텍처, 행동 테스트
대응: 보류가 생기면 실행 상태가 held가 되고, CLI는 check·step·escalate·verify를 거절하며, 훅은 읽기와 status·report·cancel·resolve 밖의 명령과 파일 쓰기를 사람에게 묻는다. 한도 거절은 Lazyel 홈의 한도 보류로 다음 실행도 막는다. 푸는 것은 사람이 하는 `lazyel resolve`뿐이고 아무것도 다시 실행하지 않는다
잡는 시험: test/run.test.mjs 'an uncertain effect stops the run: no check, step or escalation until a person releases it'; test/run.test.mjs 'a quota refusal holds this run and every run after it, and nothing calls to test it'; test/hooks.test.mjs 'a held run does no more work until a person releases it'
