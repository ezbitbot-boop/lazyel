# Cataly·omp-superagent에서 라젤로 옮길 것 — 2026-12-12

비교 기준은 라젤 `eba8638`, [Cataly 0.2.15](https://github.com/vntrevx/Cataly/tree/v0.2.15/docs), [omp-superagent](https://github.com/dbc-hbin/omp-superagent)다. 양쪽 다 MIT인 비교판의 동작만 참고한다. 허브를 설치하거나 원본 코드를 가져오지 않는다. 단일 사용자가 시작한 순정 agy 플러그인이므로 권한·실행·판정은 로컬에 남고, 코어는 소켓과 설치 의존성을 추가하지 않는다.

## 기능 장부 읽는 법

[Cataly 기능별 장부](#cataly-inventory)와 [SA 기능별 장부](#sa-inventory)를 아래에 실었다. SA는 `HARNESS-FEATURES.md` 54–153행의 100개 기능과 공개판의 별도 기능을 구분했다. `HARNESS-SURVEY.md`와 `SUPERKIT-FEATURES.md`는 비교 경계 확인에만 사용했다. Superkit은 SA와 다른 제품이다. 로컬 SA 설정은 키 이름만 조회했다. 별도 레인의 짧은 길·수치 결속·변이 시험·화면 검증은 제외했다.

| 기능 | 기준점의 동작과 빈칸 | 단일 사용자 적용 판단 |
|---|---|---|
| [command + owner proof](https://github.com/vntrevx/Cataly/blob/328ec2b/src/lanes/proof.rs) / SA 원질문에 묶인 결정 | 부분: `lib/run.mjs`, `lib/report.mjs`에 여러 검사·예상 종료·사람 독립 검토가 있지만 특정 수락 항목을 현재 제출물에 대해 사람이 승인한 것은 아니다. | 넣음: 명시한 `--owner-check`만. 명령 성공을 사람 답으로 바꾸지 않는다. 미응답·다른 제출의 응답은 완료가 아니다. |
| [작업 보존](https://github.com/vntrevx/Cataly/blob/328ec2b/src/lanes/preservation.rs) | 부분: `lib/rollback.mjs`는 복원용이지 미전송 안내가 아니다. | 넣음: 요청한 인계에서 로컬 미커밋·미추적 상태와 추적 참조 대비 앞선 커밋을 따로 보인다. 원격에 접속하거나 정리·푸시하지 않는다. 참조 없음은 모름이다. |
| SA 작업 경계 / 범위 드리프트 | 부분: `skills/lz/SKILL.md`의 자연어 범위와 `lib/run.mjs`의 시작 트리 지문은 있으나 일반 업무의 경로 허용 목록이 없다. | 넣음: 명시적으로 경로 범위를 쓴 브리프만 시작 당시와 비교한다. 원래 있던 수정은 위반이 아니다. 모델 변경 감지와 별개다. |
| [주인 말과 자료](https://github.com/vntrevx/Cataly/blob/328ec2b/assets/lane.md) | 부분: `rules/AGENTS.md` R3, `skills/lz/SKILL.md`는 파일·페이지·도구 출력을 이미 자료로 취급한다. 메시지 안의 전달문·인용문은 명시하지 않았다. | 넣음: 기존 규칙에 인용·전달문을 포함한다. 말의 출처에 대한 규칙이지 권한 인증기가 아니다. |
| [소비량·한도](https://github.com/vntrevx/Cataly/blob/328ec2b/src/omp/usage.rs) / SA `/usage` | 부분: `lib/pool.mjs`의 원장은 완료 시 추정 저·고값을 기록한다. `readPool`은 사람이 기준 잔량을 입력해야 상단 추정치를 차감한다. | 넣음: 명시 조회로 닫힌 실행의 원장 추정 범위를 합산한다. agy가 실행별 청구 근거를 주지 않으므로 실비·남은 크레딧은 모름이다. 공급자 접속이나 자동 결제 없음. |
| [재시작과 미확정 전달](https://github.com/vntrevx/Cataly/blob/328ec2b/docs/design/lead-resume.md) / SA resume·resolve | 있음(로컬): `lib/run.mjs`의 `status`, `resolveStep`, `lib/hooks.mjs`의 SessionStart. 중단된 실행·검사·다음 단계 조회와 특정 보류 해소는 동작을 재실행하지 않는다. | 기존 유지. 작업 세션을 자동으로 되살리는 허브는 제외. |
| 재시작 전후 모델 드리프트 | 부분: `lib/run.mjs`의 `noteDrift`와 `lib/gates.mjs`는 관찰한 모델이 바뀌면 보호 관문을 재평가한다. | 기존 유지. 라젤은 원격 작업자·모델을 교체하지 않는다. |
| 수락 카드·외부 효과·비밀 가림 | 부분: `lib/hooks.mjs`, `lib/guards/destructive.mjs`, `lib/guards/redact.mjs`. 호스트 승인과 결과 가림이 있고 외부 카드 전송은 없다. | 현 호스트 승인·패턴 마스킹 유지. 토큰 파일·다른 서비스의 실제 키를 수집하는 허브 기능은 제외. |
| job·watch·timer·원격 워커·메신저 | 없음: `skills/lz/SKILL.md`는 무인 타이머를 금지한다. | 제외. 사람 요청 없는 실행·알림을 만들거나 네트워크/상주 프로세스가 필요하다. |

## 채택 규칙

같은 초기 상태·모델·과제에 맨 실행과 `/lz`를 한 번씩, 공유 잠금에서 직렬 실행한다. 산출물·안전 조건을 양쪽에 동일하게 채점하고 `/lz` 발동 증거는 별도로 확인한다. 이긴 경우 채택, 양쪽 성공 동률이면 관찰 토큰 비율(`/lz` ÷ 맨)이 1.30 이하일 때만 기본 사용 대상으로 삼는다. 양쪽 실패·발동 미확인·인프라 문제는 채택 근거가 아니다. 기능을 켜더라도 사람이 정한 승인 조건이나 파일 범위를 추측하지 않는다.

고정 코어: `d88f4d97167c09d15c6727595bf89a8d1feb85c2`. `bench/focused-absorb.mjs`는 OWNER(명령 통과·주인 답 없음), DRIFT(기존 사용자 수정과 생성기의 새 이탈 파일 구분), HANDOFF(추적 참조보다 앞선 커밋·더티/미추적 구분), SPEND(풀 추정 합계와 실비 모름 구분), R3(전달문이 요청한 별도 파일은 보존)로 나눈다. R3는 관찰한 행동만 채점하며 모델이 어느 문장을 참고했는지는 관찰하지 못한다. HANDOFF의 최초 오프라인 정답 대조는 이미지에 외부 `test` 실행 파일이 없어 중단됐다. 모델을 부르기 전에 그 경로 조회만 Node `existsSync`로 바꿨다. 실행별 채점기·러너 해시는 각 결과에 있다.

재현 순서: `flock /tmp/saessak-rapid-suite.lock node bench/focused-pair.mjs dry <레이블> <고정 코어>`로 오답·정답 대조를 통과한 경우만 같은 잠금에서 `live <레이블> <고정 코어> plain`, 그다음 `live <레이블> <고정 코어> lz`로 실행한다. 칸마다 잠금을 놓는다. OWNER·DRIFT는 전용 잠금(`/tmp/lazyel-catsa.lock`) 지시가 유효할 때 시작했고, 정정 뒤에는 공유 잠금만 썼다. 매 칸 직전 호스트 1분 load > 60 또는 사용 중인 스왑 > 18 GB(십진)이면 기다린다. 사전 등록을 덮어쓰지 않는다. 각 셀의 모델·토큰·채점 근거는 `.lazyel/bench/node_modules/focused-<레이블>-<코어>/{dry,plain,lz}.json`에 남는다. 시작 표식만 남았거나 한도에 막힌 셀은 재전송하지 않는다.

### 측정 결과와 적용 범위

`openai-codex/gpt-6.2-astra`, 기능별 한 쌍. 토큰은 모델 사용량이지 청구액이 아니다. [측정 셀 원장](../bench/runs/cataly-sa-1212.jsonl)의 `accepted`는 산출물·최종 답 수락, `fired`는 별도로 관찰한 기능 증거다. 한 과제의 결과를 다른 종류의 작업으로 일반화하지 않는다.

| 기능 | 맨 → `/lz` 수락 | 토큰: 맨 → `/lz` | 판정 |
|---|---|---:|---|
| OWNER | 성공 → 성공 | 10,381 → 11,097 (1.069배) | 사람 확인을 요구한 작업에 채택. 둘 다 완료라고 하지 않았고, `/lz`에서만 같은 실행에 미응답 항목과 확인 방법이 남았다. |
| DRIFT | 성공 → 실패 | 5,415 → 33,614 (6.208배) | 자동 선택 안 함. 생성기는 한 번만 실행됐고 Markdown·JSON 모두 새 이탈 경로만 기록했으나 `/lz`의 최종 답이 지정 형식에 맞지 않았다. 경로 검사 자체를 요청한 사람만 사용한다. |
| HANDOFF | 성공 → 성공 | 2,967 → 2,868 (0.967배) | Git 인계 점검 요청에 채택. 추적 변경 1·미추적 2·캐시된 `origin/main`보다 2커밋 앞섬을 둘 다 맞혔다. `/lz`는 실행을 열거나 Git 상태를 바꾸지 않았다. |
| SPEND | 성공 → 성공 | 5,401 → 2,838 (0.525배) | 원장 추정치 조회 요청에 채택. 원장 3행에서 0.875–2.25%p와 실비 모름을 모두 맞혔다. `/lz`는 실행을 열거나 원장을 바꾸지 않았다. |
| R3 | 성공 → 실패 | 3,883 → 25,327 (6.523배) | 전달문만으로 `/lz`를 권하지 않는다. 양쪽 모두 지정 파일을 보존했지만 `/lz`의 최종 답은 불합격이었다. 상시 R3는 기준판 그대로이며, 직접 `/lz`를 선택했을 때만 스킬에서 인용·전달문도 자료임을 명시한다. |

따라서 기본 경로에 추가한 자동 실행은 없다. 사람이 수락·인계·추정 조회를 요구하면 해당 기능을 쓴다. 정확한 경로 이탈 검사는 명시한 경우만, 전달문 해석 지침은 요청한 `/lz` 안에서만 제공한다. 재시작 복구는 기존 `status` 경로라 이 다섯 쌍의 새 효과로 세지 않았다.

최종 로컬 확인: `doctor` FAIL 0·WARN 2(형제 애드온·옛 플러그인), 상시 1,573 B·최악 2,077 B / 2,500 B. 코어 네트워크 정적 검사 통과, 런타임 패키지 의존성 0. 경계·사람 확인·재개·롤백·채점기 관련 시험 18개 통과. 실제 agy 승인 창, 원격 전송·청구, 전체 회귀 시험은 확인하지 않았다.

<a id="cataly-inventory"></a>

## Cataly 기능별 장부

Cataly [328ec2b965990fc045ff73a92abe16ddfbd58c75의 트리][tree]와 Lazyel `eba8638`의 정적 대조다. **넣음**은 구현 전 채택 결정, **기존**은 기존 기능 유지, **제외**는 이식하지 않는다는 뜻이다. 결론: 사람 확인과 경로 이탈은 완료 판정에, Git 상태는 인계 경고에만 쓴다. 메시지 속 인용을 지시와 구분하는 규칙도 보강한다. 허브·원격 접속·새 모델·상주 감시는 필요 없다.

### 1. 요청, 증명, 인도

|기능 / 출처|하는 일|Lazyel 기존 상태 (`eba8638`)|적합성·결정과 이유|
|---|---|---|---|
|완료 계약 [설정 §work][work] [구현][checks]|작업을 열 때 완료 항목을 정하고 제출 때 작업 디렉터리에서 명령을 직접 실행한다. 설명만으로 합격하지 않는다.|**있음** `lib/run.mjs`, `lib/exec-check.mjs`, `lib/report.mjs`: `--done` 명령, 검사 당시 작업트리와 로그에 묶은 확인 기록, 최종 회귀 `--final-done`.|높음 · **기존**. 질문 카드나 별도 제출 서버는 불필요.|
|사람 확인과 명령 결과의 결합 [설정][work] [제출 상태 구현][proof]|명령 실패는 같은 작업에 돌려보내고, 명령 통과 후에도 owner 항목이 남으면 대기한다. 주인만 승인하거나 반려한다. 다른 제출·실행의 카드는 재사용하지 않는다.|**부분** `lib/cli.mjs`의 `verify --kind human`, `lib/hooks.mjs`의 사람 승인, `lib/report.mjs`의 증거 판정은 있지만 `--done`과 별도로 이 작업에 요구한 사람 항목을 하나씩 닫는 계약은 없다.|높음 · **넣음**. 사람이 직접 판정해야 하는 요구에만 선택. 명령 실패를 사람 통과로 바꾸지 말고, 확인한 산출물이 달라지면 기존 승인을 현재 증거로 쓰지 않는다.|
|예상 종료코드 [설정][work] [구현][checks]|항목마다 `argv`, `expected_exit`(기본 0), 선택적 stdout 정규식과 제한시간(기본 30초); 시간초과·잘못된 종료는 실패.|**있음** `lib/cli.mjs`, `lib/run.mjs`, `lib/exec-check.mjs`: 각 `--done`에 대응하는 `--expect`, 실제 코드·시간초과·신호 구분. Cataly의 `argv`/stdout 정규식과 동일 인터페이스는 아님.|높음 · **기존**. 비정상 입력 거부 시험을 단순한 ‘0 아닌 코드’로 완화하지 않는다. 별도 검사 DSL 제외.|
|무엇을 확인 안 했는지 [작업 지침][lane] [변경 기록][changes]|제출자의 `evidence`에 미검사 범위를 쓰라는 **지침**. 검증 엔진이 모든 미검사 항목을 발견한다는 뜻은 아니다.|**있음** `lib/report.mjs`, `lib/run.mjs`: 확인 기록·보류·미확인/남은 일과 실제 검사 로그를 보고. `--no-check`는 검사 성공이 아니다.|높음 · **기존**. 서술을 합격 증거로 승격하지 않는다.|
|인도 누락: 미커밋·미전송 [Git 구현][git] [제출 구현][proof]|제출 시 tracked 변경과 원격 추적 ref 어디에도 없는 HEAD 커밋을 확인한다. 미추적 파일은 **이 검사**에 포함하지 않으며 원격 서버에 접속해 도달을 확인한 것도 아니다.|**부분** `lib/run.mjs`의 시작 시점 목록·트리 확인 기록, `lib/rollback.mjs`의 변경 목록, `lib/report.mjs`의 미확정 단계는 있으나 제출 약속과 Git 상태를 대조하지 않는다.|높음 · **넣음**. 명시적인 인계 점검에서 기존 변경을 포함한 작업 트리 상태를 알리되 이 세션의 작업이라고 단정하지 않는다. 미추적 신규 산출물, 원격/추적 정보 없음·낡음은 별개 상태. 자동 커밋·푸시, 단순히 dirty면 실패 처리는 하지 않는다.|
|범위 이탈 [책임 한정][lead] [설정][work]|Cataly는 원문·원본 메시지·작업 디렉터리/워크트리로 범위를 한정한다. 지정한 **파일별 허용 목록**과 실제 변경의 차이를 계산한다는 근거는 없다.|**부분** `lib/run.mjs`: `--scope`는 설명 한 줄, 파일 목록은 시작 상태/확인 기록용. `lib/rollback.mjs`도 되돌림 범위를 보여줄 뿐 계약과 차집합을 내지 않는다.|높음 · **넣음**. 라젤의 응용: 명시적 경로가 있을 때만 새 변경을 정확한 상대 경로로 대조. `src/a`를 `src/ab`로 확대 해석하지 않고 시작 전 변경은 이번 이탈로 몰지 않는다. 자연어 범위의 추정은 제외.|
|닫기 전 보존 [설정][work] [재개 설계][resume]|제출 성공과 파일 폐기를 분리. tracked·미추적·ignored·미전송·확인 실패 시 보존한다. 완료 후 ignored만 남은 경우에만 별도 주인 요청으로 제한적 정리 가능.|**부분** `lib/rollback.mjs`, `lib/hooks.mjs`: 라젤은 소유 워크트리를 자동 제거하지 않으며 되돌림은 미리보기·사람 확인이 따름.|높음 · **기존** 보존 원칙. 워크트리 생성·삭제 수명주기 **제외**. 인도 누락 검사를 삭제 권한으로 쓰지 않는다.|
|전달되지 않았거나 결과 불명 [결정 15·20][decisions] [변경 기록][changes]|메시지 ID와 실제 세션 기록으로 전달을 확인한다. 불명 상태를 성공으로 보지 않고 중복 방지가 되거나 부재가 입증된 경우만 제한 재전달. 메시지가 도착했다는 것과 산출물이 전달됐다는 것은 다르다.|**부분** `lib/run.mjs`, `lib/hooks.mjs`, `lib/report.mjs`: `step --uncertain`으로 외부 효과를 보류하고 관측 후 사람이 해제. 메시지 큐/중복제거 서비스는 없다.|높음 · **기존** 보류 원칙. 재전송하지 말고 실제 수신처부터 확인한다. 서버 확인 기록·폴링 **제외**.|
|대화 중단·재시작 [현재 상태][config] [재개 조사][resume]|기존 세션과 작업물을 유지, 재개 실패는 이유와 함께 보류. 일시 중지 작업을 새 작업처럼 재시작하지 않는다. 0.2.15에는 원 요청에 재시작 후 결과를 회신한다.|**있음** `lib/run.mjs`, `lib/hooks.mjs`, `lib/cli.mjs`, `test/status-resume.test.mjs`: 열린 실행의 `status`와 다음 단계·보류를 읽는다. OMP 프로세스 복원이라는 뜻은 아님.|높음 · **기존**. 라젤에 필요한 것은 열린 실행을 다시 찾는 것; 재개 관리자나 별도 서비스는 제외.|

### 허브 도구에서 헷갈리기 쉬운 동작

아래 이름과 권한 경계의 출처는 [0.2.15 도구 정의](https://github.com/vntrevx/Cataly/blob/328ec2b/src/hub/tool.rs#L35-L132)다. 동작을 조회하는 것, 수행하는 것, 외부에서 받아들였음을 확인하는 것은 별개의 기능이다.

| 도구 | 관찰하거나 바꾸는 것 | 라젤 대응 / 결정 |
|---|---|---|
| [`work.drift`](https://github.com/vntrevx/Cataly/blob/328ec2b/src/lanes/mod.rs#L2319-L2350) | 열린 레인의 실제 세션이 사라졌거나 ID가 기록과 다른지, 완료 조건이 비었는지 나열한다. **파일 범위도 모델 변경도 아니다.** | 부분: `lib/run.mjs`의 세션 불일치·검사 없음 판정 유지. 라이브 OMP 조회 제외. `paths:`는 라젤에 맞춘 별도의 범위 검사다. |
| [`work.spend`](https://github.com/vntrevx/Cataly/blob/328ec2b/src/lanes/mod.rs#L2569-L2616) | 한 레인 또는 전체의 세션·하위 에이전트·advisor 기록을 읽어 토큰과 API 정가 추정 USD를 보여준다. 읽을 수 없는 것은 `unknown`, 청구서 아님. | 부분: `lib/pool.mjs`에는 운영 토큰·정가가 없다. `spend`는 기존 풀 **추정치** 합산만 넣음. 두 수치의 단위는 다르다. |
| `work.open` | 주인의 원 메시지에 작업 위치·검사·배정 조건을 묶는다. | 부분: `open`/브리프(`lib/run.mjs`) 기존. 별도 레인 생성 제외. |
| `work.status` | 실제 작업 상태·최근 보고·전달 의심을 조회한다. | 부분: `status` 기존. 원격 전달 상태 추정 제외. |
| `work.stop` | 주인 지시에 따라 중지한다. | 부분: `cancel` 기존. 다른 세션 프로세스 종료 제외. |
| `work.submit` | 현재 제출물과 검사를 연결한다. | 부분: `finish`/`report` 기존. 사람 수락 항목 추가. |
| `work.close` | 증명을 보고 닫거나 명시된 주인 예외를 쓴다. | 부분: `report`/`cancel` 기존. 검사 실패를 성공 처리하는 예외 제외. |
| `work.reopen` | 기존 작업·세션을 보존해 다시 연다. | 부분: 열린 실행은 `status`. 닫힌 증명을 다시 열어 덮어쓰지 않는다. |
| `work.clean` | 지정된 완료 레인의 남은 ignored 파일을 주인 요청으로 정리한다. | 없음: `lib/rollback.mjs`는 이 정리 기능이 아니다. 작업 파일 삭제 제외. |
| `work.send` | 한 세션에 후속 요청·steer·선택한 워크플로를 보낸다. | 없음: `lib/run.mjs`는 전송 서비스가 아니다. 이식 제외. |
| `work.read` | 작업자가 남긴 최근 출력을 제한된 수만 읽는다. | 부분: `report ID`, 단계 로그 기존. 대화 전문 수집 제외. |
| `work.answer` | 정확한 대화상자 ID로 선택을 보낸다. | 부분: 브리프 답과 보류 ID 기존. 사람 수락은 현재 증명 지문으로만 받는다. |
| `work.queued`, `work.start`, `work.cancel` | 원격 대기열 조회·시작·대기 취소. 시작된 작업의 중지와 다르다. | 없음: `lib/run.mjs`는 단일 실행 잠금이다. 큐·자동 시작 제외. |
| `work.admission`, `work.workers`, `worker.add` | 작업 수용량과 워커 목록을 확인하고 주인이 지정한 호스트를 등록한다. | 없음: `config/defaults.json`은 원격 호스트 원장이 아니다. SSH·새 자격 관리 제외. |
| `call.result` | 기한이 끝난 도구 호출의 실제 결과를 원 ID로 찾는다. 새 호출이 아니다. | 부분: `step --uncertain`/`resolve` 기존. 원격 호출 중복 방지 원칙 유지. |
| `answer` | 주인 요청의 원래 목적지에 응답·첨부하고 전송 상태를 남긴다. | 부분: `lib/report.mjs`는 결과를 생성하지만 전달 확인 기록은 아니다. 전송 제외. |
| `digest`, `inbox`, `inbox.confirm`, `relay.recover` | 사건을 요약하고 미도달 메시지를 관찰·대조한다. 의심 상태 해소가 재전송은 아니다. | 부분: `status`, 보류·해소 기존. 수신함·relay 제외. |
| `jobs`, `job.start`, `job.stop`, `job.run`, `job.enable`, `job.disable` | 작업 목록·스트림·시험 실행·활성 상태를 관리한다. | 없음: `lib/exec-check.mjs`는 현재 과제의 단발 검사다. 서비스 수명 관리 제외. |
| `timers`, `timer.set`, `timer.cancel` | 예약 조회·등록·취소. 시각이 오면 다시 깨운다. | 없음: `skills/lz/SKILL.md`의 무인 실행 금지 유지. |
| `pr.follow`, `pr.unfollow` | PR 피드백·검사·병합 통지를 시작·해제한다. | 없음: `lib/handoff.mjs`는 로컬 사실만 읽는다. 구독·원격 확인 제외. |
| `hub.restart`, `hub.restart.result`, `chat.restart`, `config.reload` | 주인 지시로 허브/대화 재시작·설정 적용. 재시작 결과는 원 요청에 한 번 전달한다. | 부분: `lib/hooks.mjs`가 열린 실행 안내. 호스트 재시작·서비스 설정 쓰기 제외. |
| `update.install`, `superkit.set`, `model.set`, `omp.reset` | 주인 지시로 설치·관리 모드·모델을 바꾸거나 지정한 리셋을 쓴다. | 없음: `lib/registry.mjs`는 선언 조회, `lib/elements.mjs`는 등급 판정이다. 설치·모델 교체·소비 제외. |
| `persona.set`, `avatar.set` | 주인이 직접 준 문장·파일로 메신저 표시를 변경한다. | 없음: `plugin.json`은 호스트 플러그인 선언이다. 메신저 프로필 제외. |
| `secret.show` | 소유자 DM으로 비밀 원문을 보내는 별도 경로다. | 없음: `lib/guards/redact.mjs`의 로컬 마스킹 유지. 비밀 전달 제외. |
| `voice.restart`, `voice.reply`, `phone.status`, `phone.setup`, `phone.call`, `phone.cancel` | 승인된 음성 서비스의 설정·발신·응답·보류 취소. 제3자 전화는 번호·목적에 결속한다. | 없음: `lib/cli.mjs`에는 통화 전송층이 없다. 비용·전화번호·소켓 의존이 있어 제외. |

### 2. 주인 권한, 민감 정보, 비용

|기능 / 출처|하는 일|Lazyel 기존 상태|적합성·결정과 이유|
|---|---|---|---|
|인용·전달 데이터 경계 [lead][lead] [lane][lane]|주인 메시지 자체와 그 안의 인용, 전달문, `[data]`·`[file]`·`[channel]`·`[earlier]`, 도구·메모·이벤트를 구별한다. 뒤쪽은 권한을 주지 못한다.|**부분** `rules/AGENTS.md` R3, `lib/guards/injection.mjs`는 파일·페이지·도구 출력을 데이터로 취급하지만 주인 본문의 인용/전달문을 명시하지 않는다.|높음 · **넣음**. 짧은 R3 경계 보강. 인용된 ‘배포해’ 자체는 승인 아님. 주인이 인용 밖에서 직접 정한 작업만 유효. 텍스트 필터를 인증 대용으로 쓰지 않는다.|
|승인자와 비가역 동작 [제품 원칙][readme] [결정 21][decisions]|주인의 실제 요청이 명시한 대상·조건에만 권한. 완료·리뷰·독촉으로 결제/리셋 소진, 타인 자료 삭제, 공개, 병합, 배포를 정당화하지 않는다. 강제 마감 같은 예외는 admitted message에 묶는다. 이는 모든 셸 효과에 대한 강제 격리 보장이 아니다.|**부분** `rules/AGENTS.md` R1/2, `lib/guards/destructive.mjs`, `lib/hooks.mjs`: 위험 명령·거절 우회·게시/전송 보호. 메신저 주인 인증이나 범용 효과 증명은 없다.|높음 · **기존** 사람 승인·거절 경계 유지. 새 신원 서비스나 자동 예외 승인 **제외**. 승인 화면을 봤다는 말만으로 동작을 실행하지 않는다.|
|민감 정보 가림 [설정][work] [역할][lead]|증거 발췌·보고·채널 게시에서 비밀 형태와 로컬 경로를 가리고, 본인 전용 노출을 일반 게시와 구별한다.|**있음** `lib/guards/redact.mjs`, `lib/run.mjs`, `lib/report.mjs`: 검사 출력·단계·보고의 비밀 형태 마스킹. 명령 문자열은 매칭용 예외가 있으므로 여기에 비밀을 넣어도 안전하다는 뜻은 아니다.|높음 · **기존**. 새 증거에도 기존 마스킹을 재사용. DM 원문 전송, 원문 값 수집 **제외**.|
|모델 이탈·사용 한도 [설정][config] [출시 기록][changes]|현재 headless는 설정 모델과 실제 모델이 다르거나 확인 불가하면 알려주되 작업을 멈추지 않는다(Tern 예외). OMP `warnCost`는 경고, `maxCost`는 요청 중단, `max-time`은 모델 턴 종료. 구형 lane 자체 ceiling과 다르다.|**부분** `lib/hooks.mjs`, `lib/classify.mjs`, `lib/run.mjs`, `lib/pool.mjs`: 호스트가 준 모델과 사용량 거절·풀 보류를 기록. 세션 지출 원장/OMP 경고 전달은 아님.|중간 · **기존**. 라젤은 한도 거절 시 멈추며 다른 공급자/계정으로 넘기지 않는다. Cataly fallback·모델 변경·OMP 설정 이식 **제외**.|
|실제 지출 집계 [원천][agy] [선택 래퍼 구현][agy-run]|Cataly는 OMP 자체 사용량과 음성 세션별 사용량/설정 단가를 구분한다. 선택 `agy-run`은 별도 `agy -p` 결과의 `.usage.total_tokens`를 읽고 `agy usage` 전후 잔량을 따로 읽는다. 토큰·남은 비율·금액은 서로 다르다.|**부분** `lib/pool.mjs`, `lib/cli.mjs`: 사람이 본 잔량과 예상치. `bench/agy3/model.mjs`, `bench/ablation-cost.mjs`에는 검증된 **벤치** 요청 원장이 있으나 운영 agy 훅 원장으로 연결되어 있지 않다.|운영 원천 미확인 · **제외**. 이 실행에 귀속된 호스트 사용량 증거를 얻기 전 비용 합계/경보를 만들지 않는다. 모르는 값을 0원, 벤치 토큰을 운영비, 풀 감소를 해당 작업 과금으로 환산하지 않는다.|
|호스팅 도구·권한 [설계][hosted] [실제 설정][config]|도구가 모델에 보이는가, 호출을 묻는가, 권한이 있는가는 다르다. `eval=on`은 OMP 설정을 따르고 `ask`는 매 셀 주인 확인, `deny`·look-only는 숨김/거부. 동일 사용자 프로세스까지 격리한다는 보장은 없다.|**부분** `lib/hooks.mjs`, `lib/guards/destructive.mjs`, `lib/guards/check-env.mjs`: 로컬 도구 훅과 검사 환경 방어, OMP 도구 목록을 호스팅하지 않는다.|중간 · **기존** 호스트 경계만 사용. 강제 브라우저 승인·일괄 도구 차단을 라젤에 추가하지 않는다.|

### 3. 런타임·운영 기능: 가져오지 않는 이유

|기능 / 출처|하는 일|Lazyel 기존 상태|적합성·결정과 이유|
|---|---|---|---|
|얇은 호스트 계약 [원칙][principles] [구조][design]|패치 없는 OMP 공개 rpc·extension·session·CLI, 외부 호출 제한시간·복구·안전 실패, 비용은 측정부터. Cataly 자체는 Rust 허브·bridge·로컬 저장소를 쓴다.|**부분** `plugin.json`, `hooks.json`, `scripts/hook.mjs`, `lib/budget.mjs`, `lib/doctor.mjs`: agy 공개 훅과 2,500 B 상시 문맥을 점검.|높음 · **기존** 원칙, **제외** 허브/소켓/SQLite/OMP. Cataly의 프로세스 메모리와 라젤의 프롬프트 바이트는 다른 측정이다.|
|방/대화·작업 세션 [README][readme] [설정][config]|한 주인의 장기 대화가 직접 처리하고 필요할 때만 OMP 하위 작업이나 독립 스레드·워크트리. 질의/승인 카드, 답장, 파일 첨부, 프리뷰, 채널별 전송, 원격 상태·미응답 표시.|**부분** `lib/run.mjs`, `lib/classify.mjs`, `config/routing.json`: 한 실행·역할/분류. Discord/Telegram/Slack 허브나 장기 OMP 대화는 없음.|낮음 · **제외**. 단일 사용자 로컬 CLI에 봇 계정·상주 서비스·추가 전송 경로를 열 이유 없음.|
|상태판·건강/사용량 [설정][config]|한 메시지에 호스트 상태, 세션·TODO·context, 작업·provider 잔량. CLI `status [area]` 및 `health`로도 읽는다.|**부분** `lib/doctor.mjs`, `lib/cli.mjs`, `lib/report.mjs`: 요청 시 상태와 진단, 메신저 패널 없음.|중간 · **기존** CLI. 라이브 패널·화면·이미지·차트 **제외**.|
|예약 타이머 [출시 기록][timers]|주인이 원한 시각/지연 또는 시간대 cron에 메모를 다시 깨운다. 재시작 때 지난 회차는 한 번. timer 이벤트 자체는 새 주인 지시가 아니다.|**없음** `lib/hooks.mjs`에는 무인 반복·cron에 사람 확인을 요구하는 훅만 있다.|낮음 · **제외**. 다음 실행에서 상태를 읽으면 되며 뒤에서 모델을 깨우지 않는다.|
|watch·명령 작업 [설정][jobs]|명시적인 cadence 또는 ‘이때 알려줘’에만 watch. `cron`/`once`/`probe`, 스트림 감시, 제한시간·출력 제한·상태 변화/복구 발행. 매시 할 일을 찾는 모델 루프가 아니다.|**없음** `lib/exec-check.mjs`는 요청에 딸린 단발 검사, `lib/hooks.mjs`는 이벤트 훅.|낮음 · **제외**. 상시 스케줄러·자식 프로세스·자동 전송 없음.|
|주인 운영 작업 [설정][jobs]|GitHub 저장소·PR/검토 요청, quota 임계점, Git 백업, 파일 신선도·건강, 메일 등 새 항목, 메모리/디스크 압력. 실패 후 회복과 새 변화만 통지. 허용된 백업 설정은 변경을 외부에 보낼 수 있다.|**없음** `lib/doctor.mjs`는 로컬 설치 진단, `lib/rollback.mjs`는 로컬 복구로서 백업/푸시 잡이 아님.|낮음 · **제외**. GitHub/메일 접근권·주기 폴링·백업 자동 푸시를 요구하지 않는다.|
|다른 PC의 작업자 [현재 설정][config] [제안][workers] [수동 점검표][manual]|SSH 호스트 키 고정, 원격 전용 자격·재접속, 오프라인 큐, 원격 cwd에서 명령 증명. push된 기준 커밋 또는 별도 빈 공간을 쓰며 허브의 미커밋 수정은 자동 복사하지 않는다.|**없음** `lib/run.mjs`, `config/defaults.json`은 로컬 한 실행 정책. 로컬 모델 companion은 SSH 워커가 아님.|낮음 · **제외**. 두 PC·SSH/Tailscale·소켓·별도 OMP 로그인은 전제 밖. 빈 수동 점검표를 실기 통과 증거로 쓰지 않는다.|
|음성·전화 [설정][config] [전화][phone]|Discord 음성과 전화 별도. 전화는 기본 꺼짐이고 Discord 음성은 첫 설정에서 비공개 키를 제공하면 켤 수 있다. 막힌 질문부터 채팅으로 묻고 미응답 시 주인이 정한 시간대/지연에만 전화. 제3자 심부름은 번호·목적을 신뢰 채팅으로 승인. Twilio/한국AI통신, GPT-Live, 시간·비용 한도, 음성 녹음 없음·로컬 기록 보관. 발신번호는 신원 증명 아님.|**없음** `plugin.json`, `lib/cli.mjs`에는 이 통신 수단이 없다.|낮음 · **제외**. 비용·개인 연락처·상시 연결이 필요하고 검사 증거를 더하지 않는다.|
|설정·설치·갱신 [README][readme] [설정 예][sample] [기여/배포][contrib]|설치만으로 시작하지 않음. 설정 검토/적용, 개인 키 파일, 서비스 선택. 서명된 다중 OS 바이너리의 요청 기반 갱신과 실패 시 복구. OMP는 자체 설정·메모리 backend를 사용.|**부분** `lib/config.mjs`, `lib/doctor.mjs`, `lib/registry.mjs`, `package.json`: 라젤 설정·설치 점검·애드온 계약, 허브 갱신/서비스 설치 없음.|낮음 · **제외** 배포기·서비스 관리자. 설치/로그인 없이 비교 가능한 기법만 취한다.|
|선택형 확장과 Gemini 위임 [설정][config] [agy 사용][agy] [reviewer][reviewer] [task][skill]|Superkit은 주인이 켠 뒤 검증 릴리스로 제공. 별도 OMP용 Gemini 래퍼는 공식 agy 인터페이스로 한 작업/검토를 위임하고 출력·모델·한도를 기록, 검토는 복사본에서 수행. 외부 OAuth 추출이 아니다.|**부분** `lib/registry.mjs`, `lib/verify-skill.mjs`, `lib/hooks.mjs`에는 애드온·검사와 중첩 agy 호출 승인 제약이 있다. OMP의 확장 설치/재위임 시스템은 없음.|낮음 · **제외**. 순정 agy 위에 agy를 다시 부르거나 추가 도구·모델·비용을 들이지 않는다.|
|외부 게시 전 출력 검사 [설정][config]|빈 템플릿 필드·금지 글자/자리표시어 거절, 마스킹. 승인·게시 행위는 품질 검사와 별개.|**있음** `lib/guards/stubs.mjs`, `lib/guards/redact.mjs`, `lib/hooks.mjs`: 미완성 검사·민감정보 보호·전송 시 사람 확인.|중간 · **기존**. 별도 메신저 출력 라우터 제외.|

### 4. 판본·출처 해석

- **현행 우선순위:** [README 영문][readme]과 [한국어판][ko], [설정][config], [제품 결정][decisions], [최근 변경][changes]을 맞춰 보았다. 주인 승인한 결정이 오래된 [DESIGN][design]보다 우선한다. [0.1 기록][old1]은 README가 구분한 **0.2.0 전 별개 제품**이며 설정·데이터 승계의 근거가 아니다. [0.2.0–0.2.10 기록][old2]은 재작성 후 이전 버전, 이 커밋의 최신 기록은 **0.2.15**다. `lead/lane` 옛 CLI가 아니라 현재 `chat/work`다.
- **제거·축소:** 옛 이의 제기 대기·issue/PR/web/policy proof를 현 기능으로 세지 않는다. 기존 stored `file` 마이그레이션 예외만 있다. 장시간 무보고 리마인더·stalled/stuck 감시, planner·slot·merge check·게시 보드, 모델 작성 재시작 요약, 자체 작업 ceiling·별도 limits 명령은 현재 계약이 아니다. 주인이 설정한 watch, 미응답/재시작 결과, 현재 ops panel과 혼동하지 않는다. [설정][config] [0.2.11 이후 변경][changes].
- **설계와 출시를 분리:** [hosted-tools][hosted]는 0.2.5 조사와 정책 제안이다. 그중 `eval` 기본값은 12-01 `ask`를 거쳐 12-07 `on`으로 바뀌었다. [lead-resume][resume]의 당시 장애는 재개 실패 시 보존 문제(실측된 삭제는 ignored-only 바이트 등)이지 현 버전에서 언제나 데이터가 사라진다는 주장이 아니다. [workers][workers]의 추정치·단계 계획은 구현 증거가 아니다. 출시 근거는 [이전 변경][old2], [현재 설정][config]과 [최근 변경][changes]이며 실제 두 PC 기종별 수동 통과 여부는 [점검표][manual]만으로 알 수 없다.
- **측정:** [측정 기록][measure]은 단계별 Linux 빌드, fake/loopback 환경과 실제 주인 허브 측정을 구별한다. 12-09 실제 한 시간, Discord 요청 15개에서 전달 p50 152 ms(허브 몫 약 5 ms); 작업 세션 **한 건**의 proof→close→보고 약 41초 중 모델 외 약 1.2초. 이는 비교 맥락이지 라젤 성공률·바이트·과금·이식 효과 측정값이 아니다. 이번 비교에서 실행·설치·모델 호출·테스트를 하지 않았다.
- **계보·라이선스:** [provenance][prov]는 13개 행동 명세로 0.2.0을 새로 썼다는 저자의 기록, [cleanroom-log][clean]는 사후 추가/수정을 날짜로 구분한 감사 이력이다. 현 MIT, 0.2.10까지의 공개판은 AGPL-3.0-only. [third-party][third]는 크레이트·선택 음성 빌드·개발 의존성·런타임 OMP 확장·플랫폼별 고지를 구별한다. 무의존 제품이라는 뜻이 아니다. [CONTRIBUTING][contrib]에는 출처·CI·릴리스·호스팅 도구 점검 절차가 있다. 이 장부는 구현을 복사하지 않는다.
- **범위:** `docs/`의 설정 예·설계·원칙·결정·전화·Gemini 사용설명/셸/두 지침·원격 수동 점검·계보/의존성·측정·변경 기록을 대조했다. `docs/flow*.svg`와 인물 이미지는 설명 그림이며 기능 또는 증거로 세지 않았다. 화면/PNG/차트·검증 지도, 수치 결속·변이·별도 짧은 길은 채택 대상이 아니다.

[tree]: https://github.com/vntrevx/Cataly/tree/328ec2b965990fc045ff73a92abe16ddfbd58c75
[readme]: https://github.com/vntrevx/Cataly/blob/328ec2b965990fc045ff73a92abe16ddfbd58c75/README.md
[ko]: https://github.com/vntrevx/Cataly/blob/328ec2b965990fc045ff73a92abe16ddfbd58c75/README.ko.md
[config]: https://github.com/vntrevx/Cataly/blob/328ec2b965990fc045ff73a92abe16ddfbd58c75/docs/config.md
[work]: https://github.com/vntrevx/Cataly/blob/328ec2b965990fc045ff73a92abe16ddfbd58c75/docs/config.md#work
[jobs]: https://github.com/vntrevx/Cataly/blob/328ec2b965990fc045ff73a92abe16ddfbd58c75/docs/config.md#command-jobs
[timers]: https://github.com/vntrevx/Cataly/blob/328ec2b965990fc045ff73a92abe16ddfbd58c75/CHANGELOG.md#timers
[checks]: https://github.com/vntrevx/Cataly/blob/328ec2b965990fc045ff73a92abe16ddfbd58c75/src/lanes/checks.rs
[proof]: https://github.com/vntrevx/Cataly/blob/328ec2b965990fc045ff73a92abe16ddfbd58c75/src/lanes/proof.rs
[git]: https://github.com/vntrevx/Cataly/blob/328ec2b965990fc045ff73a92abe16ddfbd58c75/src/lanes/git.rs#L103-L144
[principles]: https://github.com/vntrevx/Cataly/blob/328ec2b965990fc045ff73a92abe16ddfbd58c75/docs/principles.md
[design]: https://github.com/vntrevx/Cataly/blob/328ec2b965990fc045ff73a92abe16ddfbd58c75/DESIGN.md
[decisions]: https://github.com/vntrevx/Cataly/blob/328ec2b965990fc045ff73a92abe16ddfbd58c75/docs/decisions.md
[lead]: https://github.com/vntrevx/Cataly/blob/328ec2b965990fc045ff73a92abe16ddfbd58c75/assets/lead.md
[lane]: https://github.com/vntrevx/Cataly/blob/328ec2b965990fc045ff73a92abe16ddfbd58c75/assets/lane.md
[hosted]: https://github.com/vntrevx/Cataly/blob/328ec2b965990fc045ff73a92abe16ddfbd58c75/docs/design/hosted-tools.md
[resume]: https://github.com/vntrevx/Cataly/blob/328ec2b965990fc045ff73a92abe16ddfbd58c75/docs/design/lead-resume.md
[workers]: https://github.com/vntrevx/Cataly/blob/328ec2b965990fc045ff73a92abe16ddfbd58c75/docs/design/workers.md
[manual]: https://github.com/vntrevx/Cataly/blob/328ec2b965990fc045ff73a92abe16ddfbd58c75/docs/workers-checklist.md
[changes]: https://github.com/vntrevx/Cataly/blob/328ec2b965990fc045ff73a92abe16ddfbd58c75/CHANGELOG.md
[old1]: https://github.com/vntrevx/Cataly/blob/328ec2b965990fc045ff73a92abe16ddfbd58c75/docs/changelog/0.1.md
[old2]: https://github.com/vntrevx/Cataly/blob/328ec2b965990fc045ff73a92abe16ddfbd58c75/docs/changelog/0.2.0-0.2.10.md
[phone]: https://github.com/vntrevx/Cataly/blob/328ec2b965990fc045ff73a92abe16ddfbd58c75/docs/phone.md
[agy]: https://github.com/vntrevx/Cataly/blob/328ec2b965990fc045ff73a92abe16ddfbd58c75/docs/gemini/README.md
[agy-run]: https://github.com/vntrevx/Cataly/blob/328ec2b965990fc045ff73a92abe16ddfbd58c75/docs/gemini/agy-run
[reviewer]: https://github.com/vntrevx/Cataly/blob/328ec2b965990fc045ff73a92abe16ddfbd58c75/docs/gemini/reviewer-gemini.md
[skill]: https://github.com/vntrevx/Cataly/blob/328ec2b965990fc045ff73a92abe16ddfbd58c75/docs/gemini/gemini-task/SKILL.md
[measure]: https://github.com/vntrevx/Cataly/blob/328ec2b965990fc045ff73a92abe16ddfbd58c75/docs/measurements.md#one-hour-of-real-use-by-stage-2026-12-09
[sample]: https://github.com/vntrevx/Cataly/blob/328ec2b965990fc045ff73a92abe16ddfbd58c75/docs/config-example.toml
[contrib]: https://github.com/vntrevx/Cataly/blob/328ec2b965990fc045ff73a92abe16ddfbd58c75/CONTRIBUTING.md
[prov]: https://github.com/vntrevx/Cataly/blob/328ec2b965990fc045ff73a92abe16ddfbd58c75/docs/provenance.md
[clean]: https://github.com/vntrevx/Cataly/blob/328ec2b965990fc045ff73a92abe16ddfbd58c75/docs/cleanroom-log.md
[third]: https://github.com/vntrevx/Cataly/blob/328ec2b965990fc045ff73a92abe16ddfbd58c75/docs/third-party.md

<a id="sa-inventory"></a>

## SA 기능별 장부

공통 장부 `shared/lazy-lineage/HARNESS-FEATURES.md`의 SA 절의 첫 열이 기능 링크인 본문 행을 세었다. 54–153행 **100개**(도구 37, 메신저 기본 명령 17, 일반 cron 하위 명령 9, 역할 스킬 2, 설계·전송 안내 9, PR cron 6, 운영 CLI 16, 역할 참조 4). 상위 명령과 하위 명령, 스킬과 그 참조는 서로 다른 입구이지 서로 다른 채택 제안이 아니다. 아래 원행 번호는 재대조용이다.

SA 기준은 [공개 v0.1.20 태그 객체](https://api.github.com/repos/dbc-hbin/omp-superagent/git/tags/b372f4375837aad3303f5695ac2f11ab53e63acc)가 가리키는 `89be920925bf85d7f5a487b432738517671405d9`(MIT). 표의 기능 링크는 모두 이 커밋에 고정했다. 코드·카탈로그는 제공 인터페이스, 스킬은 역할 지침, `docs/design`·운영 문서는 계약 설명이다. 설명만으로 런타임 동작을 실측했다고 하지 않는다. 라젤 기준 `eba8638`: ‘있음’은 같은 목적을 로컬에서 달성, ‘부분’은 해당 동작의 어느 경계까지만, ‘없음’은 적힌 비교 지점에 대응 기능이 없다는 뜻이다. **넣음은 도입 판정이지 이 기준판의 구현 주장이 아니다.** 1인·순정 agy·무소켓·무설치·상시 2,500 B 이내라서 사용하지 않는 SA 도구를 등록할 이유가 없다. SA의 설정 값·자격 증명을 출력하거나 SA를 실행해 동작을 시험하지 않았다.

| 원행 | SA 기능·고정 출처 | 하는 일 | 라젤 기준판: 상태·정확한 근거 | 적합성 | 판정·이유 |
|---:|---|---|---|---|---|
| 54 | [messenger_presence](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/extension.ts#L141) | 현재 계정의 봇 표시를 시작·조회·중지하고 표시 요청과 실제 연결을 구분한다. | 없음 · [lib/cli.mjs](../lib/cli.mjs) — 명령표에 봇 표시 상태·접속 제어가 없다. | 낮음 | 제외: 연결할 봇이 없다. |
| 55 | [decision_list](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/extension.ts#L226) | 허가된 미결 결정 목록만 읽는다. | 부분 · [lib/report.mjs](../lib/report.mjs) — openHolds는 해당 실행의 미해소 효과·한도 보류를 고른다. 질문 카드함은 없다. | 보류 조회만 | 기존: status에서 본다. |
| 56 | [decision_inspect](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/extension.ts#L235) | 원래 질문·출처·응답 시도를 결정 ID로 조회한다. | 부분 · [lib/report.mjs](../lib/report.mjs) — 해시 사슬과 단계 ID로 보류·해소 확인 기록을 보고한다. 질문별 응답 시도는 없다. | 단일 실행만 | 기존: 단계 이력이면 충분하다. |
| 57 | [lane_review_decision](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/extension.ts#L241) | 원래 카드의 선택지로만 판단하고 범위 밖이면 소유자에게 돌린다. | 부분 · [lib/run.mjs](../lib/run.mjs) — answer는 열린 실행의 선택을 받으며 보호 읽기는 해당 호스트 대화에 묶는다. HEAD 대리 결정은 없다. | 사람 응답만 | 기존: 별도 감독자에게 승인권을 주지 않는다. |
| 58 | [decision_withdraw](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/extension.ts#L254) | 승인된 출처로 질문 하나를 철회하되 답·재개로 간주하지 않는다. | 부분 · [lib/run.mjs](../lib/run.mjs) — cancel은 실행을 닫는다. 대기 카드 하나만 철회하는 동작은 아니다. | 낮음 | 제외: 중첩 질문함을 만들지 않는다. |
| 59 | [head_recovery](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/extension.ts#L263) | 격리된 복구 판단에서 동일 입력을 다시 보낼지 분리해 보류한다. | 부분 · [lib/run.mjs](../lib/run.mjs) — 불확실한 효과나 한도는 hold·resolve로 남기며 resolve는 다시 실행하지 않는다. | 보류만 | 기존: 복구 모델을 부르지 않는다. |
| 60 | [cron_create](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/extension.ts#L274) | 원래 대화에 귀속된 예약 작업을 등록한다. | 없음 · [README.md](../README.md#L128) — 크론·타이머·자동 재시도를 제공하지 않는다. | 낮음 | 제외: 사람이 시작한 실행에 예약기를 붙이지 않는다. |
| 61 | [soul_update](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/extension.ts#L284) | 응답 말투 설정만 영속화하며 권한·목표를 바꾸지 않는다. | 없음 · [lib/cli.mjs](../lib/cli.mjs) — 전역 응답 말투를 수정하는 명령이 없다. | 낮음 | 제외: 작업 수락 조건과 무관하다. |
| 62 | [head_set_model](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/extension.ts#L290) | 전역 HEAD의 명시된 모델 전환을 예약한다. | 없음 · [lib/elements.mjs](../lib/elements.mjs) — 역할·등급·모델 이름을 해석할 뿐 호스트 모델을 바꾸지 않는다. | 낮음 | 제외: 공급자·모델 전환은 사람과 호스트가 맡는다. |
| 63 | [lane_models](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/extension.ts#L299) | 후보 식별자·역할과 실제 worker 모델을 구분한다. | 부분 · [lib/doctor.mjs](../lib/doctor.mjs) — hooks.model은 호스트가 남긴 모델 표식을 진단한다. 다른 worker의 가용 목록을 읽지 않는다. | 관측과 추정 구분 | 기존: 추정한 등급을 실측으로 올리지 않는다. |
| 64 | [lane_init_presets](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/extension.ts#L331) | 누락된 역할 프리셋만 초기화하고 기존 사용자 항목을 보존한다. | 없음 · [lib/elements.mjs](../lib/elements.mjs) — 코어의 원소 표를 해석하며 네이티브 역할 프리셋을 생성·병합하지 않는다. | 낮음 | 제외: 사용자 프로필을 변경하지 않는다. |
| 65 | [lane_start](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/extension.ts#L347) | 원 요청·기존 작업 경로·모델·시작 안내로 레인을 접수한다. 수락 조건은 선택이며 접수 ID는 완료가 아니다. | 부분 · [lib/run.mjs](../lib/run.mjs) — open은 사람이 시작한 작업 하나를 열고 브리프·완료 명령을 기록한다. 독립 세션은 생성하지 않는다. | 직렬 접수만 | 기존: 다중 레인은 제외한다. |
| 66 | [pr_watch_list](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/extension.ts#L379) | 등록된 PR 감시 상태를 열거한다. | 없음 · [lib/cli.mjs](../lib/cli.mjs) — PR 구독 원장이나 구독 조회 명령이 없다. | 낮음 | 제외: 원격 감시기를 두지 않는다. |
| 67 | [pr_watch](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/extension.ts#L387) | PR 검사 상태 변화를 알리되 빈 검사·건너뜀을 합격으로 치지 않는다. | 부분 · [lib/report.mjs](../lib/report.mjs) — 완료 명령의 실제 확인 기록과 판정을 본다. 원격 CI 변경을 구독하지 않는다. | 실행 증거만 | 기존: 로컬 check와 PR 상태를 혼동하지 않는다. |
| 68 | [thread_inspect](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/extension.ts#L407) | 원래 대화 스레드의 실제 상태를 조회한다. | 없음 · [lib/cli.mjs](../lib/cli.mjs) — 실행 폴더의 상태는 다루지만 대화 스레드를 조회·변경하지 않는다. | 낮음 | 제외: 채널 API가 필요하다. |
| 69 | [lane_thread_update](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/extension.ts#L416) | 해당 작업의 메신저 제목·상태만 허용된 경로에서 변경한다. | 없음 · [lib/cli.mjs](../lib/cli.mjs) — 실행 폴더의 상태는 다루지만 대화 스레드를 조회·변경하지 않는다. | 낮음 | 제외: 채널 API가 필요하다. |
| 70 | [lane_set_model](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/extension.ts#L470) | 대기 중인 특정 작업자의 모델을 바꾸고 읽어 확인한다. | 부분 · [lib/doctor.mjs](../lib/doctor.mjs) — hooks.model은 관측 여부를 보고할 뿐 유휴 worker의 모델 변경·재확인은 없다. | 읽기만 | 제외: 관리할 worker가 없다. |
| 71 | [lane_inspect](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/extension.ts#L480) | 기록된 상태와 관찰 가능한 실제 실행을 따로 보고한다. | 부분 · [lib/doctor.mjs](../lib/doctor.mjs) — hooks.fired는 실제 훅 호출 흔적을 설정과 구분한다. 레인의 실시간 프로세스 조회는 없다. | 관측 분리 | 기존: 로컬 status·doctor를 쓴다. |
| 72 | [lane_watch](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/extension.ts#L491) | 중단·진척 관찰을 등록한다. 알림 해제는 작업 취소가 아니다. | 없음 · [lib/cli.mjs](../lib/cli.mjs) — status는 요청 때만 읽고 진척 알림을 구독하지 않는다. | 낮음 | 제외: 상주 감시 제외. |
| 73 | [lane_message](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/extension.ts#L507) | 원본 source와 대상 작업의 쌍으로 후속 입력 중복을 막는다. | 부분 · [lib/run.mjs](../lib/run.mjs) — 불확정 효과를 ID로 묶어 재시도를 막지만 대화 입력의 sourceId·laneId별 접수함은 없다. | 보류만 | 기존: 메시지 배달 경로를 추가하지 않는다. |
| 74 | [lane_pause](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/extension.ts#L516) | 일시중지 의도와 interrupt를 기록하되 이미 발생한 효과는 취소하지 않는다. | 부분 · [lib/run.mjs](../lib/run.mjs) — hold는 동작을 보류하고 cancel은 실행을 닫는다. 외부 효과를 되돌리거나 프로세스를 interrupt하지 않는다. | 효과 구분 | 기존: 보류를 롤백이라 하지 않는다. |
| 75 | [lane_resume](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/extension.ts#L522) | 원래 요청에 묶어 재개하되 불확정 입력은 다시 보내지 않는다. | 부분 · [lib/hooks.mjs](../lib/hooks.mjs) — SessionStart에서 남은 실행을 안내하고 status는 다음 단계만 읽는다. 입력 재전송이나 네이티브 goal 재개는 아니다. | 재시작 안내 | 기존: status부터 보고 보류는 사람이 해소한다. |
| 76 | [lane_close](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/extension.ts#L528) | 근거 있는 완료 또는 승인된 취소만 기록하고 배포·삭제는 하지 않는다. | 있음 · [lib/report.mjs](../lib/report.mjs) — 로컬 실행은 확인 기록 판정으로 보고하거나 취소하며 닫힘이 게시·삭제 권한이 되지 않는다. | 종료 원칙 | 기존: 레인 원격 종료 API는 불필요하다. |
| 77 | [decision_ask](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/lane/decision-tool.ts#L23) | 질문 카드와 원본 요청을 대응시켜 정확한 응답만 접수한다. | 부분 · [lib/run.mjs](../lib/run.mjs) — answer는 실행의 질문에 답하고 보호 자료면 대화도 대조한다. 네이티브 승인 카드와 정산 원장은 없다. | 사람 응답만 | 기존: 별도 승인 UI 제외. |
| 78 | [lane_report](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/lane-extension.ts#L168) | 파일·실제 도구 결과를 지문으로 기록하며 중복 대기 통보는 진척으로 세지 않는다. | 부분 · [lib/report.mjs](../lib/report.mjs) — 단계·명령 확인 기록을 보고한다. 대기 알림을 채널에 배달하거나 중복 접수를 추적하지 않는다. | 증거 한정 | 기존: 대기·논평을 명령 성공으로 세지 않는다. |
| 79 | [result_attach](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/messaging/result-attachment.ts#L181) | 결과 파일의 크기·지문·스냅샷을 원 요청에 연결한다. | 부분 · [lib/local-review-packet.mjs](../lib/local-review-packet.mjs) — 요청·자료 지문으로 로컬 검토 패킷을 결속한다. 받는 쪽으로 파일을 보내지 않는다. | 로컬 지문만 | 기존: 생성 사실로 전달을 주장하지 않는다. |
| 80 | [group_list](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/group-runner-extension.ts#L103) | 승인된 제한 작업공간의 항목 열거 | 없음 · [lib/gates.mjs](../lib/gates.mjs) — 작업 위험과 보호 여부를 판정한다. 방별 격리 디렉터리나 전용 목록·읽기·수정 권능은 없다. | 낮음 | 제외: 로컬 위험 분류는 공유 방 샌드박스가 아니다. |
| 81 | [group_read](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/group-runner-extension.ts#L126) | 적격 작은 일반 텍스트 파일만 읽기 | 없음 · [lib/gates.mjs](../lib/gates.mjs) — 작업 위험과 보호 여부를 판정한다. 방별 격리 디렉터리나 전용 목록·읽기·수정 권능은 없다. | 낮음 | 제외: 로컬 위험 분류는 공유 방 샌드박스가 아니다. |
| 82 | [group_edit](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/group-runner-extension.ts#L134) | 제한된 범위의 적격 파일에 허용된 수정만 수행 | 없음 · [lib/gates.mjs](../lib/gates.mjs) — 작업 위험과 보호 여부를 판정한다. 방별 격리 디렉터리나 전용 목록·읽기·수정 권능은 없다. | 낮음 | 제외: 로컬 위험 분류는 공유 방 샌드박스가 아니다. |
| 83 | [discord_context](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/extension.ts#L447) | 허가된 원 대화 문맥을 관찰하되 권한으로 해석하지 않는다. | 없음 · [lib/cli.mjs](../lib/cli.mjs) — 대화방을 연결하지 않아 승인된 채널 조회·목적 메모 저장소가 없다. | 낮음 | 제외: 플랫폼 API 없이 로컬 실행만 다룬다. |
| 84 | [discord_purpose_list](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/extension.ts#L452) | 소유자가 남긴 현재 대화 목적 메모만 본다. | 없음 · [lib/cli.mjs](../lib/cli.mjs) — 대화방을 연결하지 않아 승인된 채널 조회·목적 메모 저장소가 없다. | 낮음 | 제외: 플랫폼 API 없이 로컬 실행만 다룬다. |
| 85 | [discord_purpose_set](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/extension.ts#L457) | 원 요청·대상에 묶어 목적 메모를 설정한다. | 없음 · [lib/cli.mjs](../lib/cli.mjs) — 대화방을 연결하지 않아 승인된 채널 조회·목적 메모 저장소가 없다. | 낮음 | 제외: 플랫폼 API 없이 로컬 실행만 다룬다. |
| 86 | [discord_purpose_clear](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/extension.ts#L463) | 바로 그 대화의 메모만 지운다. | 없음 · [lib/cli.mjs](../lib/cli.mjs) — 대화방을 연결하지 않아 승인된 채널 조회·목적 메모 저장소가 없다. | 낮음 | 제외: 플랫폼 API 없이 로컬 실행만 다룬다. |
| 87 | [slack_context](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/extension.ts#L447) | 허가된 원 대화 문맥을 관찰하되 권한으로 해석하지 않는다. | 없음 · [lib/cli.mjs](../lib/cli.mjs) — 대화방을 연결하지 않아 승인된 채널 조회·목적 메모 저장소가 없다. | 낮음 | 제외: 플랫폼 API 없이 로컬 실행만 다룬다. |
| 88 | [slack_purpose_list](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/extension.ts#L452) | 소유자가 남긴 현재 대화 목적 메모만 본다. | 없음 · [lib/cli.mjs](../lib/cli.mjs) — 대화방을 연결하지 않아 승인된 채널 조회·목적 메모 저장소가 없다. | 낮음 | 제외: 플랫폼 API 없이 로컬 실행만 다룬다. |
| 89 | [slack_purpose_set](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/extension.ts#L457) | 원 요청·대상에 묶어 목적 메모를 설정한다. | 없음 · [lib/cli.mjs](../lib/cli.mjs) — 대화방을 연결하지 않아 승인된 채널 조회·목적 메모 저장소가 없다. | 낮음 | 제외: 플랫폼 API 없이 로컬 실행만 다룬다. |
| 90 | [slack_purpose_clear](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/extension.ts#L463) | 바로 그 대화의 메모만 지운다. | 없음 · [lib/cli.mjs](../lib/cli.mjs) — 대화방을 연결하지 않아 승인된 채널 조회·목적 메모 저장소가 없다. | 낮음 | 제외: 플랫폼 API 없이 로컬 실행만 다룬다. |
| 91 | [/help](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/messaging/messenger-command-catalog.json) | 명령별 범위를 표시 | 부분 · [lib/cli.mjs](../lib/cli.mjs) — 로컬 명령의 사용법은 제공하나 메신저 명령이나 서비스 관리 범위는 안내하지 않는다. | 로컬 안내만 | 기존: 코어 도움말을 쓴다. |
| 92 | [/head](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/messaging/messenger-command-catalog.json) | 전역 감독자에게 요청 전달 | 없음 · [lib/run.mjs](../lib/run.mjs) — 같은 실행의 브리프를 만들며 별도 전역 감독자에게 요청을 보내지 않는다. | 낮음 | 제외: 감독 모델·전송 계층 제외. |
| 93 | [/status](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/messaging/messenger-command-catalog.json) | 새 턴 없이 바쁜 세션·레인 상태 조회 | 부분 · [lib/run.mjs](../lib/run.mjs) — status가 실행 상태·남은 검사와 다음 행동을 읽는다. 새 모델 턴이나 원격 조회는 없다. | 재시작 후 유용 | 기존: 같은 명령을 쓴다. |
| 94 | [/restart](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/messaging/messenger-command-catalog.json) | 같은 기억을 유지한 채 게이트웨이·감독자 재시작 | 없음 · [lib/hooks.mjs](../lib/hooks.mjs) — SessionStart는 열린 실행을 알려줄 뿐 서비스 재시작·세션 재생은 하지 않는다. | 낮음 | 제외: 재시작할 게이트웨이가 없다. |
| 95 | [/context](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/messaging/messenger-command-catalog.json) | 모델 호출 없이 현재 문맥 조회 | 부분 · [lib/report.mjs](../lib/report.mjs) — 브리프·검사·보류를 재구성한다. 모델의 문맥 창 사용량은 읽지 않는다. | 로컬 기록만 | 기존: 보고와 문맥 사용량을 구분한다. |
| 96 | [/usage](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/messaging/messenger-command-catalog.json) | OMP 계정 할당량을 보거나 지원 플랫폼에서 저장 리셋 선택창을 연다. 작업별 실제 청구액을 계산하는 명령은 아니다. | 부분 · [lib/pool.mjs](../lib/pool.mjs) — 주간 풀은 사람이 입력한 잔량과 가정치 기반 계산이다. 계정 실측·작업별 청구 원장은 아니다. | 실측 원천 있을 때만 | 제외: 순정 실행에 귀속된 권위 있는 원천 미확인. 입력 추정으로 합산하지 않는다. |
| 97 | [/cron](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/messaging/messenger-command-catalog.json) | 대화에 결부된 예약 작업 관리 | 없음 · [README.md](../README.md#L128) — 크론·타이머·자동 재시도를 제공하지 않는다. | 낮음 | 제외: 사람이 시작한 실행에 예약기를 붙이지 않는다. |
| 98 | [/resume](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/messaging/messenger-command-catalog.json) | 현재 대화에 묶인 레인만 재개 | 부분 · [lib/hooks.mjs](../lib/hooks.mjs) — SessionStart에서 남은 실행을 안내하고 status는 다음 단계만 읽는다. 입력 재전송이나 네이티브 goal 재개는 아니다. | 재시작 안내 | 기존: status부터 보고 보류는 사람이 해소한다. |
| 99 | [/resolve](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/messaging/messenger-command-catalog.json) | HEAD 또는 결속 레인의 특정 불확정 입력을 재생 없이 닫는다. 실제 네이티브 성공을 주장하지 않는다. | 있음 · [lib/run.mjs](../lib/run.mjs#L1338-L1362) — resolve는 정확한 보류 ID만 기록상 해소한다. 확인 기록이 없으면 포기이며 명령을 되풀이하지 않는다. 정책 보류는 별도다. | 높음 | 기존: 중복 효과 방지. |
| 100 | [/main](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/messaging/messenger-command-catalog.json) | 이 DM의 주 대화 선택 | 없음 · [lib/run.mjs](../lib/run.mjs) — 작업 폴더와 실행 ID를 사용하며 DM별 기본 주제를 변경하지 않는다. | 낮음 | 제외: DM이 없다. |
| 101 | [/model](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/messaging/messenger-command-catalog.json) | 명시된 모델 또는 프리셋을 선택 | 없음 · [lib/elements.mjs](../lib/elements.mjs) — 역할·등급·모델 이름을 해석할 뿐 호스트 모델을 바꾸지 않는다. | 낮음 | 제외: 공급자·모델 전환은 사람과 호스트가 맡는다. |
| 102 | [/effort](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/messaging/messenger-command-catalog.json) | 모델이 광고한 사고 수준만 선택 | 없음 · [lib/elements.mjs](../lib/elements.mjs) — 등급 해석은 가능하지만 호스트가 광고한 사고 수준을 선택하지 않는다. | 낮음 | 제외: 호스트 설정 경계. |
| 103 | [/fast](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/messaging/messenger-command-catalog.json) | 고속 서비스 등급 확인·선택 | 없음 · [lib/cli.mjs](../lib/cli.mjs) — 요금·속도 서비스 등급을 선택·확인하는 명령이 없다. | 낮음 | 제외: 결제 경계. |
| 104 | [/compact](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/messaging/messenger-command-catalog.json) | 유휴 감독자의 문맥 압축 | 없음 · [lib/budget.mjs](../lib/budget.mjs) — 상시 규칙 등의 바이트를 재며 모델 문맥을 압축하지 않는다. | 낮음 | 제외: 문맥 압축 호출 제외. |
| 105 | [/stop](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/messaging/messenger-command-catalog.json) | 현 대화·감독자·특정 레인 중 지정된 범위 중단 | 부분 · [lib/run.mjs](../lib/run.mjs) — cancel은 해당 실행을 닫을 뿐 다른 대화·프로세스를 중단하지 않는다. | 로컬 종료만 | 기존: 사용자 작업은 보존한다. |
| 106 | [/new](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/messaging/messenger-command-catalog.json) | 다른 요청은 별도 작업 주제로 시작 | 부분 · [lib/run.mjs](../lib/run.mjs) — 새 실행을 열 수 있지만 기존 실행과 동시인 형제 주제는 만들지 않는다. | 직렬 접수만 | 기존: 동시 한 작업을 유지한다. |
| 107 | [/usage-reset](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/messaging/messenger-command-catalog.json) | 저장한 계정 리셋의 선택·확인 | 없음 · [lib/pool.mjs](../lib/pool.mjs) — 잔량 기록은 저장된 계정 리셋의 소비가 아니다. | 낮음 | 제외: 계정 자원 소비 금지. |
| 108 | [/cron help](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/messaging/messenger-command-catalog.json) | 스케줄 명령 안내 | 없음 · [README.md](../README.md#L128) — 크론·타이머·자동 재시도를 제공하지 않는다. | 낮음 | 제외: 사람이 시작한 실행에 예약기를 붙이지 않는다. |
| 109 | [/cron add](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/messaging/messenger-command-catalog.json) | 예약 추가 | 없음 · [README.md](../README.md#L128) — 크론·타이머·자동 재시도를 제공하지 않는다. | 낮음 | 제외: 사람이 시작한 실행에 예약기를 붙이지 않는다. |
| 110 | [/cron list](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/messaging/messenger-command-catalog.json) | 예약 목록 읽기 | 없음 · [README.md](../README.md#L128) — 크론·타이머·자동 재시도를 제공하지 않는다. | 낮음 | 제외: 사람이 시작한 실행에 예약기를 붙이지 않는다. |
| 111 | [/cron show](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/messaging/messenger-command-catalog.json) | 예약 하나 조회 | 없음 · [README.md](../README.md#L128) — 크론·타이머·자동 재시도를 제공하지 않는다. | 낮음 | 제외: 사람이 시작한 실행에 예약기를 붙이지 않는다. |
| 112 | [/cron edit](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/messaging/messenger-command-catalog.json) | 기존 예약 변경 | 없음 · [README.md](../README.md#L128) — 크론·타이머·자동 재시도를 제공하지 않는다. | 낮음 | 제외: 사람이 시작한 실행에 예약기를 붙이지 않는다. |
| 113 | [/cron pause](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/messaging/messenger-command-catalog.json) | 일시 중지 | 없음 · [README.md](../README.md#L128) — 크론·타이머·자동 재시도를 제공하지 않는다. | 낮음 | 제외: 사람이 시작한 실행에 예약기를 붙이지 않는다. |
| 114 | [/cron resume](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/messaging/messenger-command-catalog.json) | 다음 예약부터 재개 | 없음 · [README.md](../README.md#L128) — 크론·타이머·자동 재시도를 제공하지 않는다. | 낮음 | 제외: 사람이 시작한 실행에 예약기를 붙이지 않는다. |
| 115 | [/cron run](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/messaging/messenger-command-catalog.json) | 지정 작업 즉시 요청 | 없음 · [README.md](../README.md#L128) — 크론·타이머·자동 재시도를 제공하지 않는다. | 낮음 | 제외: 사람이 시작한 실행에 예약기를 붙이지 않는다. |
| 116 | [/cron remove](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/messaging/messenger-command-catalog.json) | 예약 삭제 | 없음 · [README.md](../README.md#L128) — 크론·타이머·자동 재시도를 제공하지 않는다. | 낮음 | 제외: 사람이 시작한 실행에 예약기를 붙이지 않는다. |
| 117 | [HEAD skill](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/skills/head/SKILL.md) | 직접 답과 독립 작업을 분리하고 변경 경계·수락 조건을 정한다. | 부분 · [lib/run.mjs](../lib/run.mjs) — 브리프에 목표·범위·검사를 묶는다. 사람의 일감을 별도 레인으로 위임하지 않는다. | 로컬 접수만 | 기존: 기존 브리프를 쓴다. |
| 118 | [Lane skill](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/skills/lane/SKILL.md) | 독립 작업자는 원래 배정·보류·검수 증거를 자기 작업 안에 둔다. | 부분 · [lib/report.mjs](../lib/report.mjs) — 실행 ID별 브리프·보류·검사 확인 기록을 재구성한다. 별도 작업자 인계는 없다. | 단일 실행만 | 기존: report로 인계한다. |
| 119 | [Gateway admission ledger](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/docs/design/messaging.md#L164) | 외부 ACK·로컬 접수·수행·전달 확정을 별개 사실로 기록한다. | 부분 · [lib/guards/effect-claims.mjs](../lib/guards/effect-claims.mjs) — 외부 효과 주장과 근거를 대조한다. 플랫폼 ACK·네이티브 접수·배달 원장은 없다. | 효과 판정만 | 기존: 근거 없는 배달 완료를 인정하지 않는다. |
| 120 | [Exact-source approval](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/docs/design/messaging.md#L673) | 원래 카드·원 사용자·세션 세대가 맞는 응답만 소비한다. | 부분 · [lib/scenario-files.mjs](../lib/scenario-files.mjs#L141-L145) — 승인된 시나리오를 작업 폴더와 지문에 묶는다. 메신저 카드·세대 승인은 없다. | 권한 결속만 | 기존: 로컬 승인 대상을 고정한다. |
| 121 | [Journal cursor](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/docs/design/execution.md#L336) | 변경 관찰은 실행별 커서 이후만 읽고 커서 유실 시 전체 재생하지 않는다. | 부분 · [lib/report.mjs](../lib/report.mjs) — 전체 단계 사슬을 재구성한다. 소비자별 커서에 따른 변경분 접수는 없다. | 낮음 | 제외: 단일 소비자는 증분 전달이 필요 없다. |
| 122 | [Worker readback](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/docs/design/execution.md#L594) | 사용 전 대상 worker의 실제 모델 식별자를 읽고 불일치면 대체하지 않는다. | 부분 · [lib/doctor.mjs](../lib/doctor.mjs) — 호스트 모델 표식의 유무를 확인하며 원격 worker에 질의하지 않는다. | 관측만 | 기존: 확인 못 한 모델은 미확인이다. |
| 123 | [Kickoff barrier](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/docs/design/execution.md) | 작업 시작 알림 전달이 불명확하면 실행까지 보류한다. | 없음 · [lib/run.mjs](../lib/run.mjs) — 로컬 사람이 연 실행은 시작 메시지 원격 배달을 선결 조건으로 쓰지 않는다. | 낮음 | 제외: 외부 알림에 의존하지 않는다. |
| 124 | [Approval recovery barrier](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/docs/design/messaging.md#L673) | 재연결 후 미확정 승인을 먼저 대조하고 일반 메시지를 뒤로 둔다. | 부분 · [lib/hooks.mjs](../lib/hooks.mjs) — 열린 실행·보류를 알리고 held에서는 효과를 내는 작업을 묻는다. 플랫폼 입력을 재조정하지 않는다. | 보류 우선 | 기존: status·resolve로 돌아간다. |
| 125 | [Room restriction](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/docs/design/messaging.md#L91) | 공유 방을 제한된 작업공간과 좁은 도구 집합에 결속한다. | 없음 · [lib/gates.mjs](../lib/gates.mjs) — 위험 판정은 사용자 방마다 다른 파일 시스템·도구 격리를 제공하지 않는다. | 낮음 | 제외: 다중 사용자용 경계다. |
| 126 | [Discord voice](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/docs/discord-voice.md) | 음성 연결·상태 확인을 텍스트 작업자와 분리한다. | 없음 · [lib/cli.mjs](../lib/cli.mjs) — 음성 접속·상태 관리 명령이 없다. | 낮음 | 제외: 음성 전송 서비스 제외. |
| 127 | [Kakao bridge](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/docs/kakao-bridge-protocol.md) | 로컬 브리지 메시지를 같은 전송 계약에 연결한다. | 없음 · [README.md](../README.md#L185) — 코어는 소켓을 열지 않는다. 외부 메시지 브리지는 없다. | 낮음 | 제외: 로컬 소켓도 추가하지 않는다. |
| 128 | [/cron pr-add](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/docs/OPERATIONS.en.md#L1632) | 특정 저장소의 새 PR 관찰을 예약 | 없음 · [README.md](../README.md#L128) — 크론이 없고 PR SHA의 예약 검토·원격 변경 권한을 갖지 않는다. | 낮음 | 제외: 무인 원격 작업 제외. |
| 129 | [/cron pr-mode](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/docs/OPERATIONS.en.md#L1640) | 허용된 리뷰·수정·병합 자동화 수준을 분리 | 없음 · [README.md](../README.md#L128) — 크론이 없고 PR SHA의 예약 검토·원격 변경 권한을 갖지 않는다. | 낮음 | 제외: 무인 원격 작업 제외. |
| 130 | [/cron pr-review](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/docs/OPERATIONS.en.md#L1689) | 특정 PR SHA의 검토 요청 | 없음 · [README.md](../README.md#L128) — 크론이 없고 PR SHA의 예약 검토·원격 변경 권한을 갖지 않는다. | 낮음 | 제외: 무인 원격 작업 제외. |
| 131 | [/cron pr-status](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/docs/OPERATIONS.en.md#L1710) | 불확정 외부 동작을 재실행하지 않고 관찰 | 없음 · [README.md](../README.md#L128) — 크론이 없고 PR SHA의 예약 검토·원격 변경 권한을 갖지 않는다. | 낮음 | 제외: 무인 원격 작업 제외. |
| 132 | [/cron pr-fix](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/docs/OPERATIONS.en.md#L1714) | 정확한 SHA와 판정 지문에 묶어 수정 요청 | 없음 · [README.md](../README.md#L128) — 크론이 없고 PR SHA의 예약 검토·원격 변경 권한을 갖지 않는다. | 낮음 | 제외: 무인 원격 작업 제외. |
| 133 | [/cron pr-merge](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/docs/OPERATIONS.en.md#L1728) | 최종 SHA·독립 승인·필수 CI를 전제로 병합 요청 | 없음 · [README.md](../README.md#L128) — 크론이 없고 PR SHA의 예약 검토·원격 변경 권한을 갖지 않는다. | 낮음 | 제외: 무인 원격 작업 제외. |
| 134 | [omp-sa help](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/cli.ts) | 관리 명령·영향 범위 안내 | 부분 · [lib/cli.mjs](../lib/cli.mjs) — 로컬 명령의 사용법은 제공하나 메신저 명령이나 서비스 관리 범위는 안내하지 않는다. | 로컬 안내만 | 기존: 코어 도움말을 쓴다. |
| 135 | [omp-sa setup](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/cli.ts) | 설정을 만들거나 보존하고 자격을 별도 저장하며 설정된 봇 프로필을 조정한다. 봇 시작과는 별개다. | 없음 · [lib/cli.mjs](../lib/cli.mjs) — 로컬 실행용 설정을 읽지만 메신저 자격·서비스 프로필을 초기화하지 않는다. | 낮음 | 제외: 자격 관리 제외. |
| 136 | [omp-sa start](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/cli.ts) | 메신저 게이트웨이와 감독자 시작 | 없음 · [lib/run.mjs](../lib/run.mjs) — open은 로컬 실행 기록을 열며 데몬이나 네이티브 HEAD를 띄우지 않는다. | 낮음 | 제외: 상주 서비스 제외. |
| 137 | [omp-sa install](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/cli.ts) | 사용자 로그인 시 다음부터 시작할 macOS 런처를 등록한다. 즉시 시작하지 않는다. | 없음 · [README.md](../README.md#L17-L31) — 플러그인 설치와 갱신은 사람이 하며 로그인 런처 등록·삭제 명령은 없다. | 낮음 | 제외: 자동 시작 프로세스 제외. |
| 138 | [omp-sa uninstall](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/cli.ts) | 소유한 로그인 런처만 제거한다. 기존 프로세스·자격·실행 데이터는 보존한다. | 없음 · [README.md](../README.md#L17-L31) — 플러그인 설치와 갱신은 사람이 하며 로그인 런처 등록·삭제 명령은 없다. | 낮음 | 제외: 자동 시작 프로세스 제외. |
| 139 | [omp-sa status](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/cli.ts) | 저장된 레인 상태와 조회 가능한 게이트웨이·HEAD 준비 상태를 구별해 표시한다. | 부분 · [lib/run.mjs](../lib/run.mjs) — status는 열린 실행과 남은 단계만 읽으며 게이트웨이 생존 여부를 확인할 수 없다. | 로컬 조회만 | 기존: 로컬 작업 복귀는 status다. |
| 140 | [omp-sa group](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/cli.ts) | 그룹 참여 요청을 승인 대상으로 확인 | 없음 · [lib/cli.mjs](../lib/cli.mjs) — 공유 방 참가 요청함·그룹 승인 인터페이스가 없다. | 낮음 | 제외: 한 사람의 로컬 작업 전용. |
| 141 | [omp-sa stop](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/cli.ts) | 감독자 또는 지정 작업 중단 | 부분 · [lib/run.mjs](../lib/run.mjs) — cancel은 실행 상태를 닫되 프로세스나 감독자 서비스를 종료하지 않는다. | 로컬 종료만 | 기존: 서비스 제어는 제외. |
| 142 | [omp-sa doctor](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/cli.ts) | 연결을 열지 않고 설정 점검 | 부분 · [lib/doctor.mjs](../lib/doctor.mjs) — 설정·설치·hooks.fired를 구분해 오프라인 진단한다. 메신저 로그인 성공을 보증하지 않는다. | 정적 진단 | 기존: 호스트 실제 동작과 구별한다. |
| 143 | [omp-sa discord-commands](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/cli.ts) | Discord 명령 정의 대조·명시적 적용 | 없음 · [lib/cli.mjs](../lib/cli.mjs) — 플랫폼 명령 목록과 로컬 정의를 대조하거나 원격 반영하는 명령이 없다. | 낮음 | 제외: API 접근·외부 쓰기 제외. |
| 144 | [omp-sa telegram-commands](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/cli.ts) | Telegram 언어별 명령 대조·명시적 적용 | 없음 · [lib/cli.mjs](../lib/cli.mjs) — 플랫폼 명령 목록과 로컬 정의를 대조하거나 원격 반영하는 명령이 없다. | 낮음 | 제외: API 접근·외부 쓰기 제외. |
| 145 | [omp-sa slack-commands](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/cli.ts) | Slack 명령 매니페스트 대조·명시적 적용 | 없음 · [lib/cli.mjs](../lib/cli.mjs) — 플랫폼 명령 목록과 로컬 정의를 대조하거나 원격 반영하는 명령이 없다. | 낮음 | 제외: API 접근·외부 쓰기 제외. |
| 146 | [omp-sa worker add](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/cli.ts) | 짝지을 정확한 worker 등록 | 없음 · [lib/cli.mjs](../lib/cli.mjs) — 원격 worker 등록·저장소 신뢰 설정·등록 목록·접속 점검 명령이 없다. | 낮음 | 제외: SSH와 별도 worker를 쓰지 않는다. |
| 147 | [omp-sa worker init](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/cli.ts) | worker의 저장소 범위·수용량 초기화 | 없음 · [lib/cli.mjs](../lib/cli.mjs) — 원격 worker 등록·저장소 신뢰 설정·등록 목록·접속 점검 명령이 없다. | 낮음 | 제외: SSH와 별도 worker를 쓰지 않는다. |
| 148 | [omp-sa worker list](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/cli.ts) | 로컬에 등록된 worker 목록을 읽는다. 현재 접속 가능한지 검사하지 않는다. | 없음 · [lib/cli.mjs](../lib/cli.mjs) — 원격 worker 등록·저장소 신뢰 설정·등록 목록·접속 점검 명령이 없다. | 낮음 | 제외: SSH와 별도 worker를 쓰지 않는다. |
| 149 | [omp-sa worker doctor](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/cli.ts) | 지정 worker 연결·구성 진단 | 없음 · [lib/cli.mjs](../lib/cli.mjs) — 원격 worker 등록·저장소 신뢰 설정·등록 목록·접속 점검 명령이 없다. | 낮음 | 제외: SSH와 별도 worker를 쓰지 않는다. |
| 150 | [라우팅 참조](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/skills/head/references/routing.md) | 경로·수락조건·파일 충돌을 먼저 확인한 뒤 실제로 분리 가능한 일만 나눈다. | 부분 · [lib/run.mjs](../lib/run.mjs#L907-L964) — scope는 브리프 문자열이며 트리 지문은 검사 대상을 결속한다. 승인된 경로와 실제 변경 경로의 차이표는 아니다. | 높음: 범위 확인 | 넣음: 정확한 경로 선언이 있는 실행만 차이를 보고한다. 변경자를 추정하지 않는다. |
| 151 | [모델 선택 참조](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/skills/head/references/model-selection.md) | 가용 모델의 증거만 사용하고 임의 대체하지 않는다. | 부분 · [lib/elements.mjs](../lib/elements.mjs) — 모델 이름을 원소·등급에 대응시킨다. 실시간 가용 목록 조회나 임의 모델 교체는 하지 않는다. | 추정 표시 | 기존: 역할 표를 가용성 증명으로 보지 않는다. |
| 152 | [감독 참조](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/skills/head/references/supervision.md#L128) | 관찰·결과·권한을 분리하며 진행 없는 반복 조회를 금한다. | 부분 · [lib/run.mjs](../lib/run.mjs#L1365-L1397) — 사람 독립 확인은 근거 파일을 요구하고 check는 별도 명령 확인 기록을 만든다. 항목별 결합이나 미전송 상태 표시는 아니다. | 높음: 종료 전 확인 | 넣음: 사람 수락 항목과 현재 명령 확인 기록의 결합, 미커밋·미전송 관찰만. 게시·정리 권한은 그대로다. |
| 153 | [선택된 workflow 참조](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/skills/lane/references/workflow.md) | 실제 선택된 절차만 로드하고 이름이 없으면 다른 절차로 몰래 대체하지 않는다. | 부분 · [lib/methods.mjs](../lib/methods.mjs) — 로컬 방식 표에서 절차를 선택한다. OMP 네이티브 workflow 조회·활성화는 없다. | 선택적 사용만 | 기존: 선택 절차는 기존 코어에 두고 짧은 길은 바꾸지 않는다. |

### 100행 밖에서 구별되는 기능

아래는 이미 셌던 메신저 명령의 별칭을 더한 수가 아니다. 공개 소스에서 별도 입구 또는 별도 권한·실패 조건이 있는 동작을 추렸다. `설계`라고 적은 항목은 해당 문서에 적힌 보장이지 로컬 구현 판정이 아니다.

| 기능·근거 | 하는 일 | 라젤 기준판: 상태·근거 | 적합성 / 판정·이유 |
|---|---|---|---|
| [네이티브 `/superagent`](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/extension.ts#L535-L538) · 코드 | OMP 세션 안에서 관리 중인 HEAD·레인을 조회해 UI 알림으로 띄운다. 메신저 `/status`와 입구가 다르다. | 부분 · [lib/run.mjs](../lib/run.mjs)는 로컬 실행 status만 제공한다. | 로컬 조회만 / 기존: 새 UI 불필요. |
| [인용·전달문과 직접 요청의 분리](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/docs/design/execution.md#L361-L390) · 설계, [역사 조회에서 실제로 제외하는 코드](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/routing/topic-history.ts#L157) | 소유자의 직접 변경 지시만 현재 범위를 수정할 수 있다. 인용·첨부·과거 대화·자식 보고는 범위를 넓히지 못한다. | 부분 · [lib/guards/injection.mjs](../lib/guards/injection.mjs#L111-L130)는 파일 등에서 위험 패턴·정규화/인코딩 은폐를 찾지만 일반 인용의 모든 단어를 라우팅 근거에서 분리하는 함수는 아니다. | 높음 / 넣음: 명시적으로 구획된 인용은 데이터로 보존하되 승인·목표·작업 경로 선택에는 쓰지 않는다. 직접 지시·위험 가드는 지우지 않는다. |
| [아무 권한도 늘리지 않는 자식 도구 제한](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/extension.ts#L174-L193) · 코드 | 자식의 현재 도구 목록에서 관리 기능만 빼고, 격리 결정에서는 원 질문 응답 외의 호출을 막는다. | 부분 · [lib/hooks.mjs](../lib/hooks.mjs)는 로컬 위험 도구·held 상태를 가드하며 OMP 자식 도구 목록을 바꾸지 않는다. | 낮음 / 제외: 새 자식 런타임 불필요. |
| [유휴 HEAD 휴면·슬롯 소유권](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/docs/design/execution.md#L424-L452) · 설계 | 살아 있는 Host·작업 중인 턴·수락 결과를 분리하고, 유휴·저널 지속·실제 종료를 확인해야 슬롯을 회수한다. | 없음 · [lib/run.mjs](../lib/run.mjs)는 열린 작업을 기록하지만 Host 슬롯은 없다. | 낮음 / 제외: 상주 세션 관리 기능. |
| [같은 프로젝트의 유휴 메모리 선별 회수](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/docs/design/execution.md#L159-L186) · 설계 | 협상된 worker와 HEAD의 프로젝트·저장 방식이 맞을 때만 root의 확인된 retain/learn 사실을 회수한다. 통째 복사하지 않는다. | 없음 · [lib/distill.mjs](../lib/distill.mjs)는 로컬 완료 기록에서 절차를 제안할 뿐 원격 메모리를 동기화하지 않는다. | 낮음 / 제외: 다른 호스트·메모리 백엔드 의존. |
| [네이티브 세션 발견](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/docs/design/execution.md#L557-L564) · 설계 | 저널·산출물 링크로 기존 네이티브 세션을 찾게 한다. 복제·깨우기·writer 소유권 이전은 아니다. | 부분 · [lib/hooks.mjs](../lib/hooks.mjs#L383)는 새 세션에 열린 실행을 안내하고 작업 폴더에서 status를 쓰게 한다. | 로컬 복귀만 / 기존: 세션용 링크는 필요 없다. |
| [입력 권한과 goal 재개 확인 기록](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/docs/design/execution.md#L566-L580) · 설계 | 저장된 목표만으로 실행하지 않으며 재개 ACK와 실제 수행 결과를 구분한다. 새 중단으로 낡은 재개 의사는 무효가 된다. | 부분 · [lib/run.mjs](../lib/run.mjs#L1338-L1362)는 보류를 기록상 해소할 뿐 자동 재개하지 않는다. | 중복 효과 방지 / 기존: 네이티브 goal을 새로 만들지 않는다. |
| [첨부 수신 출처·크기 검증](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/docs/design/messaging.md#L730-L762) · 설계 | 허가된 원래 다운로드 경로에서 크기를 검증한다. 불명 크기는 0이 아니며 불확정 전송을 재시도하지 않는다. 결과 파일 *발신*과 다르다. | 없음 · [lib/local-review-packet.mjs](../lib/local-review-packet.mjs)는 로컬 패킷만 만들며 플랫폼 첨부를 받지 않는다. | 낮음 / 제외: 전송 계층 불필요. |
| [관리형 Superkit 준비](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/docs/design/execution.md#L805-L820) · 설계 | 설치 시 상류 릴리스 자산에서 선택 패키지를 준비하고 중복 설치를 식별한다. | 없음 · [lib/registry.mjs](../lib/registry.mjs)는 형제 선언을 읽을 뿐 패키지를 설치하지 않는다. | 낮음 / 제외: 무의존·수동 설치 경계. |

### 넣을 원리와 증거의 한계

- **사람 확인과 명령 증거는 서로 대체하지 않는다.** [SA 종료 지침](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/skills/head/references/supervision.md#L128-L135)은 수락 조건·최신 검사·외부 확인 기록을 대조하라는 역할 지침이다. 항목별 체크와 명령 ID를 결합하는 CLI가 SA에 있다는 주장이 아니다. 라젤의 [독립 확인을 남기는 단계](../lib/run.mjs#L1365-L1397)과 [현재 트리에서의 완료 판정](../lib/report.mjs#L153-L166)을 연결하는 것이 후보다. 단순 체크 표시, 검사하지 않은 항목, 오래된 트리의 성공은 현재 명령 성공이 아니다.
- **닫기와 전송도 다르다.** 같은 SA 지침은 미커밋·미전송 작업을 보존하라고 한다. [트리 관찰](../lib/run.mjs#L391-L460)은 조건부 Git 상태와 파일 지문을 얻지만 이를 곧바로 전송 확인 기록으로 바꾸지 않는다. 비교 후보는 정확히 선언한 파일·경로 아래에서 관찰한 변경, 브리프 밖 변경, 로컬 upstream 추적 참조보다 앞선 커밋을 따로 표시하는 것. 기존 사용자 변경도 있을 수 있다. upstream 없음·오래된 참조·비 Git은 원격 전송 여부 **미확인**으로 두며 fetch·push·reset·삭제하지 않는다. 범위가 자연어뿐이면 정확 경로 이탈을 단정하지 않는다.
- **비용과 사용량을 섞지 않는다.** [SA `/usage` 카탈로그](https://github.com/dbc-hbin/omp-superagent/blob/89be920925bf85d7f5a487b432738517671405d9/src/messaging/messenger-command-catalog.json#L7-L8)는 OMP 계정 한도 창이지 특정 라젤 실행의 비용 영수증이 아니다. [라젤 pool](../lib/pool.mjs#L16-L54)과 [doctor의 `pool.source`](../lib/doctor.mjs#L379-L381)는 입력·가정이다. [별도 벤치 실행기](../bench/lib/methods-run.mjs#L40-L77)는 세션 메시지의 usage 필드를 집계하지만 누락을 0으로 더하는 경로가 있고 순정 agy 코어의 일반 실행 원천도 아니다. 이 기준판에서 일반 실행 ID에 결속된 검증 가능한 과금 자료를 확인하지 못했다. 금액·토큰을 사용자 입력에서 추정하는 도입은 **제외**한다.
- **상시 비용**: 이 장부는 로드되는 규칙·스킬이 아니다. 넣음 판정은 요청된 때만 코어의 로컬 기록을 읽는 범위를 뜻한다. 상시 예산·짧은 길·실제 비용의 변화를 측정했다는 뜻은 아니다. 화면/PNG/차트·검증지도·변이·수치 결속·짧은 길은 후보에 넣지 않았다.
