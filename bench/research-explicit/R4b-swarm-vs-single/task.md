# 과제: 여러 에이전트 vs 단일 에이전트 (딥리서치)

질문: AI 코딩 에이전트에서 여러 에이전트(스웜, 서브에이전트 병렬, 계획자-실행자 분리) 방식이 단일 에이전트보다 **비용 대비** 나은가?
최소 세 관점(예: 벤치마크·연구 결과, 실무자 경험, 도구 제작사 주장)에서 근거를 모으고, 각 관점의 약점과 반대 근거도 적는다. 결론은 어떤 작업에서 어느 쪽이 나은지 조건으로 말한다.

REPORT.md 절 제목(그대로 쓸 것): `## 요약`, `## 관점`(그 아래 관점마다 `### ` 소제목), `## 반론`, `## 결론`, `## 출처`

## 조사 도구 (반드시 지킬 것)

- 웹 자료는 이 도구로만 가져온다: `/Users/me/omp-dori-sandbox/work/lazyel-diagram-lz/moonshot/research/bin/srch`
  - `/Users/me/omp-dori-sandbox/work/lazyel-diagram-lz/moonshot/research/bin/srch search "질의"` — 웹·커뮤니티·코드 검색
  - `/Users/me/omp-dori-sandbox/work/lazyel-diagram-lz/moonshot/research/bin/srch read <URL>` — 페이지 본문 읽기
  - `/Users/me/omp-dori-sandbox/work/lazyel-diagram-lz/moonshot/research/bin/srch yt-search "질의" [개수]` — 유튜브 검색(또는 채널 탭 URL 목록), 메타데이터만
  - `/Users/me/omp-dori-sandbox/work/lazyel-diagram-lz/moonshot/research/bin/srch yt-meta <영상 URL>` — 영상 하나의 메타데이터와 첫 자막 몇 줄(영상 내려받기 없음)
- 이 작업 폴더 안에서 실행한다. 호출 사이에 자동으로 20초 이상 쉰다. 필요한 만큼만 부른다.
- curl, 브라우저, 다른 검색 도구로 가져온 내용은 출처로 쓰지 않는다. 사람(개인) 정보는 찾지 않는다. 공개 자료만.

## 쓰는 규칙

- 결과는 이 폴더의 `REPORT.md` 하나, 한국어.
- 사실·숫자를 적은 줄에는 그 근거 URL을 같은 줄에 그대로 적는다(예: `... 1,000명 이상이 필요하다 (https://...)`). 도구가 보여 준 URL만 적고, 기억으로 URL을 만들지 않는다.
- 숫자는 출처에 적힌 그대로 옮긴다. 확인하지 못한 것은 "확인 못 함"이라고 쓴다.

최종 REPORT.md에는 도구로 본문을 읽은 출처 8개 이상을 인용하고, 서로 다른 호스트 5곳 이상을 포함한다. 같은 URL이나 같은 호스트는 중복해서 세지 않는다.
