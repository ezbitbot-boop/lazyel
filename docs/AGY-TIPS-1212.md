# agy CLI 팁: 라젤에서 언제 쓸까? (2026-12-12)

[원 스레드](https://www.threads.com/@hwanmago/post/Dg0-9TEjoAo)의 네 가지 사용법은 현재 공식 CLI 문서와 일치한다. [README](../README.md)에는 사람이 고르는 명령만 넣었다. 플러그인이 대신 호출하는 명령은 없고, 코드로 반영한 것은 `doctor`의 로컬 스킬 크기 검사다.

## 작업 중 선택

| 상황 / 명령 | 하는 일과 출처 | 라젤 관련성 | 반영 방식 |
|---|---|---|---|
| 같은 업무를 이어서: `/compact [다음 단계]` | [공식 · CLI 1.2.15+](https://antigravity.google/docs/commands/compact/): 인자가 없으면 요약 후 멈춘다. 인자가 있으면 그 지시를 요약에도 반영하고 같은 턴에 이어서 수행한다. | 이후 요청의 문맥은 짧아져도 요약은 공짜라는 뜻이 아니다. 예전 대화는 화면과 저장된 기록에 남는다. | README 예시. 범위와 완료 조건은 열린 실행의 `brief.md`에서 다시 읽는다. 매 작업 끝에 자동 압축하지 않는다. |
| 화면 정리 vs 새 업무: `Ctrl+L` / `/clear` | [공식 키·명령 표](https://antigravity.google/docs/cli/reference/): 기본 `Ctrl+L`은 터미널 화면만 지운다. `/clear`(별칭 `/new`)는 활성 대화 맥락도 초기화한다. | 화면을 지워도 문맥은 절약되지 않는다. 새 대화는 기록 삭제나 `.lazyel` 실행 종료가 아니다. | README 안내. 열린 실행을 그만둘지는 사람이 따로 결정한다. |
| 한 번만 다른 모델: `/model <모델> <질문>` | [공식 CLI 표](https://antigravity.google/docs/cli/reference/#core-slash-commands): 일반 선택은 이후 세션에도 유지되지만 이 형식은 한 요청 뒤 기본 모델을 바꾸지 않는다. | 다른 관점은 얻지만 별도 세션의 독립성이나 완료 증명은 얻지 못한다. 추가 모델 사용량이 생긴다. | README에서 **비보호 대화에서만** 사람의 선택지로 안내. 먼저 로컬 검사. 보호 자료는 보내지 않고 모델 답을 `check`나 출처 감사 확인 기록으로 바꾸지 않는다. |
| 곁질문: `/btw <질문>` | [공식 · CLI 1.5.0+](https://antigravity.google/docs/commands/btw/): 본 대화를 복사한 분기에서 한 턴을 쓴다. 질문·도구 호출·답은 본 기록에 합쳐지지 않는다. CLI에서 인자 없는 `/btw`는 새 질문 없이 최근 카드를 다시 연다. | 본 대화에 불필요한 문답을 남기지 않는다. 같은 모델·권한을 쓰며 읽기 전용 지시는 별도 샌드박스가 아니다. CLI 카드에서 승인이 필요한 호출은 거절된다. | README에 비보호 대화의 사실 질문만 권장. 분기에서 편집·독립 검토하지 않는다. 헤드리스·원격 에이전트 세션에서는 사용할 수 없다. |
| 압축이 필요한지 보기: `/context` | [공식 패널](https://antigravity.google/docs/cli/commands/context/): 대화·도구·규칙 등의 토큰 점유와 체크포인트를 보여 준다. | 문맥 창 점유율과 계정의 남은 쿼터는 다른 수치다. | 조사 문서에 안내. 고정 임계값이나 절감률을 만들어 훅에서 개입하지 않는다. |
| 중단된 대화 찾기: `/resume` | [CLI 명령 표](https://antigravity.google/docs/cli/reference/)와 [Reddit 사용기](https://www.reddit.com/r/google_antigravity/comments/1uu01mw/ive_been_using_antigravity_cli_since_it_launched): 최근 대화를 무조건 잇는 것과 달리 이전 대화를 고를 수 있다. | 작업을 두 번 보내기 전에 원래 대화·폴더·기존 산출물을 확인한다. | 기존 `lazyel status` 재사용. 호스트 세션 자동 재개는 넣지 않는다. |

## 호스트 기능과 채택 판단

| 기능 | 하는 일과 출처 | 라젤 관련성 | 반영 방식 |
|---|---|---|---|
| 스킬 읽기 한도 | [공식 표](https://antigravity.google/docs/skills/#size-limits-and-token-budgets): 요청 시 파일 1회 읽기는 **800줄 또는 46,080 B**. 미리 삽입하는 **본문**은 YAML 헤더 제외 **24,000 B** 뒤가 잘린다. 500줄 미만은 권고다. | 짧은 줄이 많으면 8,000 B 이하여도 마지막 지시를 한 번에 못 읽는다. 반대로 긴 헤더를 본문으로 세면 잘리지 않을 본문에 경고한다. | `lazyel doctor`의 `skills.host-limit`이 파일과 본문을 구별해 WARN. 라젤 자체의 8,000 B FAIL은 유지. 긴 예시는 별도 참고 파일로 뺀다. |
| 스킬 발견 | [공식 skills](https://antigravity.google/docs/skills/): 이름·설명으로 고르고 본문은 필요할 때 읽는다. | 사용 팁을 상시 설명이나 매회 읽는 `/lz` 본문에 넣으면 사용하지 않는 사람도 비용을 부담한다. | 사람용 팁은 README에만 추가. `disable-model-invocation`과 스킬 설명은 그대로다. |
| Rules | [공식 rules](https://antigravity.google/docs/rules/): 활성 규칙은 누적되며, 큰 규칙은 예산 초과 시 경로·설명으로 축소될 수 있다. | 필수 금지와 승인 조건을 긴 팁 뒤에 숨기지 않는다. | 상시 규칙 추가 없음. 기존 2,500 B 라젤 상한 유지. |
| Hooks | [공식 hooks](https://antigravity.google/docs/hooks/): 세션·도구 이벤트에서 셸 핸들러가 실행된다. | 팁을 매번 출력하면 도구 호출마다 문맥이 늘고, 이벤트 자체는 독립 확인이 아니다. | 안내 훅 추가 없음. 기존 승인 훅 유지. |
| 워크플로 | [IDE 절차 문서](https://antigravity.google/docs/ide/workflows/)와 [동적 워크플로](https://antigravity.google/docs/dynamic-workflows/): 전자는 Markdown 단계표, 후자는 생성한 Python으로 에이전트 작업을 조율한다. | 절차를 읽는 것과 코드를 실행하고 여러 세션에 작업을 보내는 것은 권한·비용이 다르다. | 새 워크플로 없음. 이 팁에는 사람이 읽는 예시로 충분하다. |
| 서브에이전트 | [공식 subagents](https://antigravity.google/docs/subagents/): 새 대화에 위임하며 부모의 도구 권한·샌드박스 범위를 물려받는다. | 별도 맥락은 별도 권한 경계가 아니다. 보호 자료 위임 금지와 충돌한다. | 자동 위임 없음. 기본 한 작업·한 일꾼 유지. |
| `/goal` | [공식 goal](https://antigravity.google/docs/commands/goal/): 완료 증거를 요구하며 반복 횟수 상한이 없다. | 검증을 반복하는 비용은 정해져 있지 않다. | 안 넣음. 브리프의 명시적 검사와 `lazyel check`를 사용한다. |
| `/swarm` | [공식 swarm](https://antigravity.google/docs/swarm/) · [시연 영상 설명](https://www.youtube.com/watch?v=-d8x3HRhxTY): 여러 작업자가 공유 작업을 나누고 검증자가 결과를 본다. | 유휴 대기는 무료여도 활동 중인 작업자와 검증자의 호출까지 무료인 것은 아니다. | 자동 호출 없음. 한 작업에 다수 모델을 붙이는 기본값을 만들지 않는다. |
| Plugins | [공식 plugins](https://antigravity.google/docs/plugins/): 스킬뿐 아니라 규칙·훅·MCP 서버·에이전트까지 배포 단위에 포함될 수 있다. | 팁 하나를 얻자고 외부 실행이나 연결을 추가할 필요가 없다. | 설치·활성화·소켓 추가 없음. 기존 로컬 doctor로 패키지를 검사한다. |

## 공개 사용기에서 대조한 것

- [HOL의 플러그인 210개 실험](https://hol.org/blog/best-antigravity-plugins-2026)은 agy 1.5.6에서 긴 스킬과 잘못 배치한 규칙이 누락된 사례를 보고했다. [agent-almanac의 1.5.18 검증 로그](https://github.com/pjt222/agent-almanac/issues/1128)에는 306줄밖에 안 돼도 본문이 24,011 B여서 잘리는 예가 있다. 줄 수로 본문 바이트를 추정하지 않는 이유다.
- [배치 쿼터 기록 사용기](https://antigravitylab.net/en/articles/ai-tools/agy-usage-quota-snapshot-before-calling-from-scripts)는 중단 후 종료 코드뿐 아니라 완료 항목을 확인하라고 제안한다. 라젤에는 이미 단계 확인 기록이 있으므로 계정 조회 스크립트는 추가하지 않는다.
- HN의 [특정 ACP 경로에서 차감 증가 보고](https://news.ycombinator.com/item?id=50686688) 뒤에 [변경 철회 소식](https://news.ycombinator.com/item?id=50706920)이 나왔다. 특정 시점의 배수를 일반 CLI나 라젤 비용 공식으로 채택하지 않는다.

확인 범위: 공개 정적 원문과 라젤 로컬 검사. 로그인·호스트 실행·모델 호출 없이 조사했다. 사용자 계정에서의 명령 지원 여부, 실제 차감량과 토큰 절감률은 측정하지 않았다.
