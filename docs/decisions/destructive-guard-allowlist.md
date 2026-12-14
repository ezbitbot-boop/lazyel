# 삭제 방지: 새 꼴을 하나씩 막기 → 끝까지 읽은 명령만 통과

실패 유형: 삭제 방지가 모르는 셸 꼴(리다이렉션, 중괄호, 인라인 코드, PowerShell, here-string, 변수로 부른 명령)을 그냥 통과시켰다
두 번: 2026-12-06 리뷰 1회차(ef8d8e7, 7206d4a, 8f62b2a), 2회차(62b15b2, 245b541). 리뷰마다 새 우회 꼴이 나왔다
대응 층: 아키텍처, 행동 테스트
대응: 677a376에서 방식을 바꿨다. 막을 꼴의 목록 대신, 끝까지 읽은 명령만 통과시키고 못 읽은 것은 사람에게 묻고, 그 줄이 홈·루트·보호 폴더를 가리키면 거절한다
잡는 시험: test/guards.test.mjs 'the one-line home deletes of review round 2 are refused, each for its own reason'; test/guards.test.mjs 'the one-line home deletes of review round 3 lose the trust in the name'; test/guards.test.mjs 'what the reader cannot follow is asked about, and refused once it also names a root'
