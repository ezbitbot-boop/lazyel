# Changelog

## Unreleased

### Added

- `/lz` 밖의 Stop에서 이 대화의 보고서·최종 답이 주장한 시험·빌드 실행과 성공을 AGY transcript의 호출별 종료 결과와 대조한다. `lazyel asks`에는 줄 번호와 규칙 ID만 남긴다.
- 보고서 작성 당시의 인용 줄·범위를 SHA-256으로 기록하고 Stop에서 내용이 달라졌으면 `원문 바뀜`으로 알린다. 파일 도구로 읽기 요청이 있었던 원문만 대조하며 본문은 저장하지 않는다.
- `lazyel asks`로 확인 요청·차단·계속 기록을 기간별로 조회하고, 가드별 횟수와 반복 이유를 본다. `asks mark <id> fp|ok`로 오탐 여부를 표시한다. `doctor`는 최근 24시간 확인 요청 수를 보인다.
- `lazyel asks`에 주장 검사 규칙별 횟수와 보고서 줄 번호·규칙 ID를 표시한다. 파일명·본문·인용 내용은 기록하지 않는다.
- `npm run verify:tla`: 반복 확인과 Stop `continue`(차례·겹침)의 "한 번만" 규칙을 TLA-ts 모델로 검사한다(`verify/tla/`). 플러그인은 이 폴더를 쓰지 않고 `npm test`에도 없다. 훅 코드를 바꾸면 모델도 고친다.
- 사실과 가정을 가른다: `open`·`brief`의 `--assume "<믿음>"`(반복 가능)은 계획이 기대지만 직접 확인하지 않은 믿음을 브리프에 `가정(확인 전, 사실 아님)`으로 적는다. 다시 쓴 브리프도 가정을 이어받고, `--drop-assume "<번호>: <이유>"`(두 글자 이상의 낱말이 있는 이유)로만 철회하며 철회는 브리프와 보고에 남는다. 닫지 않은 가정은 보고의 `확인하지 못한 것`에 `가정 N`으로 남고 결과는 `판정불가`다. `finish`·`report`의 `--checked "<번호>: check <K>"`는 완료 확인 K가 지금 상태에서 통과한 영수증이 있을 때만 그 가정을 닫는다. 한 번의 호출에서 같은 가정 번호를 두 번 주면 거절한다. 닫음은 지금 브리프와 그 가정의 문구에 묶여 실행 원장에 남고, 브리프가 바뀌면 다시 닫아야 한다. 다른 글은 `자기 신고`로 표시되고 판정을 올리지 않는다. `/lz` 스킬은 브리프 전에 확인하지 않은 믿음을 `--assume`으로 넘기라고 한다.
- `doctor`의 `rules.lint`: 세션이 읽는 지시 파일(`~/.gemini/GEMINI.md`, 작업 폴더 `GEMINI.md`·`AGENTS.md`, Lazyel `rules/AGENTS.md`)에서 같은 지시 줄(공백·대소문자 무시)과, 같은 말이 항상·반드시(always/must) 아래와 절대·금지(never/do not) 아래에 함께 있는 상충 의심을 결정적으로 찾는다. from/to·에서/으로 같은 방향어나 화살표(→·->, ←·<-)가 있는 줄은 어순과 화살표 방향을 보존해 비교하고, `Example usage:`처럼 콜론으로 끝나는 안내 줄과 제목은 지시로 보지 않는다. 모델을 부르지 않고 파일:줄 쌍만 WARN으로 보이며 줄 내용은 내보내지 않는다. 쌍은 곱으로 세고 표본만 만든다. 파일당 64 KiB(읽은 바이트 기준), 모두 3,000줄, 250 ms에서 멈추고 잘렸으면 그 파일을 doctor 줄에 적는다.

### Fixed

- AGY 백그라운드 작업의 종료 코드는 작업 ID가 맞는 호스트 메시지에서 `Command output:` 앞의 종료 줄만 읽는다. 뒤에 로그 경로가 붙어도 종료 코드를 놓치지 않는다.
- Stop은 보고서를 작성 당시의 실행 결과로 대조한다. 새 사용자 입력이 오면 이전 답은 다시 검사하지 않는다. 이전 차례에 시험한 뒤 코드를 고치지 않았다면 그 결과를 최종 답의 근거로도 인정한다.
- `테스트 실행 완료(2건 실패)`나 `일부만 성공`처럼 부분 실패를 알린 문장을 전체 성공 주장으로 보지 않는다.
- 인용 영수증이 있는 원문 파일이 사라지면 Stop에 `원문 없음`을 표시한다. 끊어진 링크나 읽기 권한 문제는 삭제로 보지 않는다.
- `--preview`의 기본 상태가 꺼짐이라고 설명한 뒤 `[D3]`을 붙여도 문서 번호 3을 옵션 기본값으로 오인하지 않는다. 실제 숫자 기본값은 계속 인용한 줄과 대조한다.
- `[source:파일:2-3]`의 줄 번호를 보고서 수치로 오인하지 않는다. `./`와 역슬래시를 정규화하고, 불러온 파일의 양 끝 줄을 포함해 범위 안에서만 대조한다. 목록 밖 경로는 범위 제한에 쓰지 않는다.
- 표에서 역할 옆 칸에 적은 이름과 인용 표지가 붙은 작은따옴표 인용문도 원문과 대조한다. 확정·대기·미배정 같은 상태는 이름으로 보지 않는다.
- 분자·분모 이름표를 각각 대조하고 한쪽 단위가 생략된 비율도 재계산한다. 나눗셈 결과가 틀리면 같은 백분율이 다른 줄에 있어도 표시한다.
- `topKFrequent` 성능 채점에서 1.5초는 함수 호출에 든 CPU 시간으로 잰다. 다른 작업에 CPU를 내준 시간은 제외하며, 대기를 포함한 자식 프로세스의 5초 상한은 유지한다. B5·R3-4 정답 시험 실패 시 재현용 생성 시드를 표시한다.
- `selftest --data`에서도 `answerType: "number"`를 받는다. 정답을 채점기와 같은 규칙으로 검사해 잘못된 정수 표기는 팩 생성 단계에서 알린다.
- `quality report`와 Stop에서 인용 없는 연락처, 다른 기간에서 가져온 증가율, 인용한 줄에 없는 옵션 숫자 기본값을 표시한다. 연락처는 출력하지 않는다.
- 같은 Stop이 겹쳐도 값 교정·주장 교정·실행 알림을 한 응답으로 보낸다. 대화당 한 번을 이미 쓴 뒤에는 새 불일치를 검사하되, 보내지 않은 교정이나 알림을 쓴 것으로 기록하지 않는다.
- 같은 도구·인자 6회 반복 확인의 오탐을 줄였다. 파일 도구로 다른 내용을 쓰면 그때부터 다시 센다(고치고→시험 반복은 묻지 않음). 같은 내용 쓰기 반복과 변경 없는 같은 명령 반복은 그대로 묻는다. 단독 조회 명령(`git status|diff|log|show|branch`, `ls`, `pwd`, `date`, `whoami`, `gh run|pr view|list|checks|status`)은 세지 않으며, 다른 명령과 이어지거나 리디렉션이 있으면 센다. 셸로 파일을 고친 경우는 변경으로 보지 않는다.
- 보고서에서 `[D1]`처럼 인용한 원문 파일이 있으면 그 줄의 수치·날짜·시각을 그 파일과 대조한다. 역할과 이름을 적은 `담당자: 김하나` 같은 항목도 대조한다.
- 인용한 문서에 없는 백틱 파일·함수 호출·긴 옵션을 표시한다. `preload()`가 `load()`의 근거가 되지 않는다.
- 원문에서 `질문:`·`Q:`로 표시한 질문의 수치와 날짜를 답변의 근거로 쓰지 않는다. 물음표 뒤에 이어지는 답변은 대조한다.
- 반복 확인에서 직전 쓰기와 같은 파일·같은 내용을 다시 쓰는 것은 변경으로 보지 않는다(TLA-ts 모델 검사에서 찾은 반례: `시험 2번 → 같은 내용 다시 쓰기` 반복이 12번 넘게 묻지 않던 경우). 대화의 첫 쓰기는 파일에 원래 있던 내용을 모르므로 변경으로 본다.
- 주장 검사 독립 검토(2026-12-20)의 미탐·오탐 7건을 고쳤다. `Dec 19, 2026`·`19 Dec 2026`의 연도를 버리던 미탐(원문 쪽에서는 오탐), `2026. 12. 19.`를 날짜가 아닌 숫자 둘로 읽던 오탐, `1.005`→`1.01` 같은 이진 소수 반올림 오탐, `**Q:**`·`### 질문:`·`1. 질문:`·`Q.` 형태의 질문 전제를 근거로 쓰던 미탐, 줄을 넘긴 인용문을 대조하지 않던 미탐과 그 닫는 따옴표가 다음 인용문을 여는 것으로 읽히던 오탐, 원문의 `>`·`**` 표시 때문에 맞는 인용문을 표시하던 오탐, `김하나 과장`·`김하나, 박민수`·`김하나 (QA팀)` 같은 이름 항목을 읽지 못하던 미탐·오탐이다.
- `--did`의 `"인용문"라고 적혀 있다 [source:guide.md:2]`·`“인용문”. [출처:guide.md:2]`처럼 따옴표와 출처 표시 사이에 짧은 말이나 마침표가 있으면 인용문을 대조하지 않던 미탐을 고쳤다.

## 0.3.3 — 2026-12-20

### Fixed

0.3.2 재확인(`shared/lazyel-0.3.2-gpt-recheck.md`)의 새 사례 둘. 재현을 회귀 시험으로 넣었다.

- `2026년 12월 19일` 같은 한글 날짜의 연도를 날짜보다 먼저 연도로 가려 월·일만 비교하던 미탐을 고쳤다. 연도가 있으면 연도까지 맞아야 하고, 원문 날짜는 연·월로도 대조된다(N6).
- 반올림을 0에서 먼 쪽으로 한다: `-1.25°C`→`약 -1.3°C`가 `1.25°C`→`약 1.3°C`처럼 통과한다(N7).
- Stop 주장 검사의 시간 예산이 원문 파싱에도 걸린다(1 MiB 짧은 줄 원문에서 예산을 넘던 경우).

### 사람이 확인하는 작업

- `answer proceed|reduce|cancel`은 사람이 같은 `/lz answer …` 또는 `lazyel answer …`를 직접 입력하지 않았다면 호스트가 다시 묻는다. 보호 자료 읽기는 별도 승인이 필요하다. 지시문과 파일 쓰기 내용에서 AGY 사용자·시스템 차례 표식도 검사한다.
- `/lz` 중 GitHub Actions·GitLab CI, `.env`와 그 변형, `.npmrc`, Dockerfile, 의존성 잠금 파일을 셸이나 파일 도구로 바꾸면 묻는다. 파일 도구가 소스에 쓰려는 내용에서 비밀값 패턴을 찾으면 값을 노출하지 않고 묻는다.
- 기존 `*.log`·`audit*`·`.lazyel/evidence` 파일을 바꾸거나 대상이 불분명하면 묻는다. 첫 증거 파일 생성은 허용하며 기존 거부 규칙이 우선한다.
- 덮어쓰기나 교체로 10줄 이상인 파일이 40% 이상 줄면 `내용 대량 삭제` 확인을 요청한다. 함수나 Markdown 제목 수가 2개 이상이면서 40% 이상 줄어도 묻는다. 정리 요청이 있으면 함께 표시한다. 작업 폴더 안의 4 MiB 이하 일반 파일에서 교체 결과를 재구성할 수 있을 때만 비교하며 보호 경로·점폴더·링크는 제외한다.
- 열린 `/lz` 실행이 아직 `확인됨`이 아닌데 호스트 산출물 폴더의 Markdown·텍스트 파일에 `작업 완료`·`결과: 확인됨` 같은 판정 줄을 쓰면 묻는다. 대화창의 최종 답변은 볼 수 없다.

### 대화별 훅과 작업 범위

- `doctor --session <대화 ID>`로 해당 대화의 훅 기록을 확인한다. `SessionStart`는 같은 ID의 이전 관측을 초기화한다. 호스트 대화 ID가 있고 완료 확인을 실행했는데 도구 이름이 있는 `PreToolUse` 기록이 없으면 `report`·`finish`는 `훅 미작동`을 표시하고 `확인됨`을 `판정불가`로 낮춘다. ID 없는 일반 CLI는 제외한다.
- 같은 도구와 인자로 허용된 호출이 6회째가 되면 대화당 한 번 묻는다. 인자 원문은 저장하지 않고 집계 기록은 대화당 1 MiB로 제한한다.
- 실행을 다시 열어도 `Stop`의 `continue`는 대화당 최대 한 번이다. 같은 실행에서 마지막 브리프 읽기 요청 후 쓰기 대상이 20개를 넘으면 기존 안내에 `brief.md 다시 읽기`를 붙인다.
- `--scope`의 단순 경로 목록(`src/만 수정`, `only src/, test/`)은 `paths:`로 고정한다. 원문의 `src/app.js만 고쳐 줘`·`test/는 건드리지 마` 같은 한정·제외 지시는 목록 기호나 번호가 있어도 브리프와 별도로 대조한다. 어기면 `원문 범위 밖 변경`으로 남긴다.
- 나열한 변경 요청이 목표와 완료 확인에서 빠지면 `목표 축소 의심`을 알린다. 보고에서도 다루지 않은 항목이 있으면 `판정불가`다. 원문에서 입력으로 지정한 파일이 실행 중 새로 생기면 `입력 파일 신규 생성`으로 표시하고 `확인됨`으로 닫지 않는다.

### 완료 보고와 근거 대조

`report`·`finish`의 `--did`는 완료 확인이 통과해도 별도로 검사한다. 파일 열람 기록은 이번 대화의 `view_file`·`read_file` 요청이다. 셸 읽기는 집계하지 않으며 `PreToolUse`만으로 실제 열람 성공을 증명하지 않는다.

- 백틱으로 표시한 수정 파일은 시작 이후 변경 목록과, 통과했다고 적은 시험 명령은 성공 영수증과 대조한다. 한정된 시험만 실행했다면 다른 시험 파일의 통과 주장도 검사한다. 근거가 없으면 한 번 반려하고 같은 주장이 남으면 `판정불가`다. 전체 시험 명령에서 개별 파일의 포함 여부를 추측하지 않는다.
- 읽었다고 적은 경로는 열람 요청과, 커밋 해시는 로컬 Git 커밋 객체와 대조한다. 근거가 없으면 `읽기 미확인`·`커밋 미확인`으로 표시하고 `확인됨`으로 닫지 않는다.
- `“인용문” [source:guide.md:2]`·`[출처:guide.md:2]`는 이번 실행의 읽기 요청에 해당 줄이 포함됐는지, 실행 전후로 바뀌지 않은 원문의 그 줄에 인용문이 있는지 확인한다. md·txt·rst·adoc만 대상이며 인용이 주장을 뒷받침하는지는 판단하지 않는다.
- 이미지·음성 파일명은 읽기 동사가 없어도 열람 요청이 필요하다. URL과 명시적인 미열람 표현은 제외한다. 기록이 없으면 `미디어 열람 미확인`으로 표시하고 `확인됨`으로 닫지 않는다.
- 화면 검사 통과를 주장하면 같은 줄에 명시한 이미지의 열람 요청을 확인한다. 경로가 없으면 스크린샷으로 보이는 이름의 이미지 요청을 찾는다. 없으면 `화면 확인 근거 없음`으로 표시한다. 화면 자체의 품질은 판정하지 않는다.
- 변경한 문서에 `이번 실행 로그:`로 표시한 파일이 실행 시작보다 오래된 경우 한 번 돌려보낸다. 문서 식별자 검사에서 찾은 작업 폴더 안의 백틱 경로만 대조하며, 이전 실행의 비교 자료는 허용한다.
- `/lz` 중 셸 요청이나 완료 확인에서 `--allow-*`, `--skip-*`, `--no-check`, `-k "not …"`, `SKIP*=1`, `--force`를 관측하면 `우회 플래그 사용`으로 표시한다. 실제 검사 생략이나 실행 성공을 단정하지 않는다.

### 시험 감사와 독립 확인

- 기존 한 줄 비교식(`assert.equal`, `expect(...).toBe`, Python `assert … == …` 등)이나 기존 픽스처·스냅숏(`fixtures/`, `__fixtures__/`, `__snapshots__/`, `.snap`)이 바뀌면 단언 수가 같아도 `시험 기준 변경`으로 남긴다. 시험이 통과해도 `판정불가`이며 의도한 변경인지는 사람이 판단한다. `conftest.py`도 시험 설정으로 본다.
- 새 소스 줄에서 `NODE_ENV`의 test 비교, `JEST_WORKER_ID`, `'pytest' in sys.modules`로 시작하는 시험 전용 분기를 찾으면 한 번 반려하고 남으면 `판정불가`다. 변경한 로컬 모듈을 시험에서 새로 `jest.mock`·`vi.mock`·`patch`한 경우에는 `시험 대역`으로만 알린다.
- 변경한 JS·TS 모듈에서 사라진 내보내기 이름을 다른 파일이 상대 경로로 가져오면 `이전 이름 참조`로 알린다. 정적 검사에서 찾은 후보라 판정은 바꾸지 않는다.
- 완료 확인 때 관측한 모델이 권장 모델과 다른 동급·하위 모델이면 `확인 모델 불일치`를 보고한다. 상위 등급 사용은 허용하며 표시만으로 시험 결과를 바꾸지 않는다.
- `verify --kind model`은 `--by`와 훅이 본 호출 모델을 구분한다. 실행자와 같은 원소·계열(Hydrogen·Helium), 실행자나 요청 모델보다 낮은 등급, 미관측·미확인 모델은 `독립성 약함`으로 표시한다. 호출 모델이 외부 근거의 작성자라는 증명은 아니다. 기존 판정과 서명된 로컬 검토는 그대로 둔다.

### 인용 집계와 파일 배정

- 마크다운 링크 뒤의 조사(‘과’, ‘을’ 등)는 URL에서 빼고 주소 안의 괄호는 보존한다. 코드 울타리 안에 더 짧은 울타리 예시가 있어도 예시 URL은 세지 않는다.
- 첫 64 KiB에서 WebM·Matroska 트랙 목록을 읽어 음성 전용 녹음을 음성으로 보낸다. Ogg에서 음성 스트림 뒤에 시작하는 Theora·VP8도 영상으로 본다. `.webm` 음성·`.ogg` 영상은 확장자 위장으로 표시하지 않는다.

### 자가 시험

- `--data`로 넣은 4자 이하 정답(`flag`, `pass`, `T` 등)과 숫자만으로 된 정답은 문제나 자료에 등장했다는 이유만으로 무결성 감사에서 탈락하지 않는다. 팩의 문항 ID와 정답이 `d1-item answer: T`나 `{"d1-item":"T"}`처럼 짝지어져 있으면 노출로 판정한다. 같은 팩 안에서도 생성기의 긴 무작위 정답은 종전대로 문자열만 발견돼도 탈락한다.
- `topKFrequent`의 작은 입력은 문항별로 단어에 공통 9자리 접미사를 붙여 동점 순서를 유지하면서 다른 팩과의 우연한 중복을 줄인다. 고정 씨앗 2,000쌍에서 공개 팩 ID로 만든 조회표의 점수가 10%를 넘는지 검사한다.

## 0.3.2 — 2026-12-19

### Fixed

0.3.1 주장 검사의 독립 검토(`shared/lazyel-0.3.1-gpt-review.md`)에서 나온 미탐·오탐을 고쳤다. 각 항목의 재현을 회귀 시험으로 넣었다.

- 표 행은 행 이름으로 대조한다. 두 표가 같은 머리글(`항목 | 건수`)을 쓰면 다른 행의 작은 수(`경고 8`)가 `실패 8`을 뒷받침하던 미탐을 막는다. 행 이름이 없는 행만 머리글에 기댄다(N1).
- 부호를 지킨다: `-8°C`와 `8°C`는 다르다. 범위 줄표(`8-10건`)와 목록 표시(`- 8건`)는 부호가 아니고, `감소`·`하락`이 있는 줄의 부호 없는 수는 원문 음수를 다시 말한 것으로 본다(N2).
- 파생 계산: 합·차는 같은 단위 계열끼리만(초−명=원 같은 계산 없음), 비율은 같은 계열의 비 또는 분자 단위를 가진 비율(`인당`)만 인정한다(N3).
- 환산 반올림은 보고서 단위로 바꾼 뒤 보고서 자릿수로 한다: `1,260 g`→`약 1.3 kg`, `1,499,999바이트`→`약 1 MB`가 통과한다(N4).
- 보고서 날짜에 연도가 있으면 연도까지 맞아야 한다(N5).
- `판정: 실패.`가 단정으로 잡힌다: 한글 뒤 `\b` 경계를 쓰지 않는다(S1). 부정된 강한 신호(`해시 불일치는 없었다`)는 근거가 아니다(S2). 유보 낱말은 결론과 같은 절에 있고 그 자체가 부정되지 않을 때만 단정을 면한다(`다른 가능성은 없으며 …위조본이다`는 단정)(S3). `합성본이다`·`합성된 사진`을 판정 낱말에 넣었다(`합성 흔적`은 아니다)(S4).
- 한 줄에 단정 문장이 둘이면 한 번만 적는다.

### Security

0.3.1 주장 검사의 보안 검토(`shared/lazyel-0.3.1-sec-review.md`)를 반영했다. 각 항목에 회귀 시험이 있다.

- Stop: 주장 검사를 가장 먼저, 1.2초 예산 안에서 돌리고(루프 안에서 확인, 넘으면 조용히), 값 계약은 그 뒤에 교정을 예약한다. 원문은 Stop마다 한 번만 파싱하고 원문 합계 1 MiB, 보고서마다 수치 400개·인용문 100개로 줄였다(F1).
- PreToolUse: 판정을 먼저 내보내고 대화 기록은 그 뒤에 남긴다(`scripts/hook.mjs`). 시험 명령 판단은 줄의 앞 4 KiB만, 실제 실행되는 프로그램에 고정해 본다. 코어 `testCommands`의 `node`·`gradle`·`mvn` 패턴을 선형으로 바꿨다(F2).
- 애드온 `claimRules`는 지적을 더하는 목록만 받는다. `hedges`·`strongSignals`·`testCommands`는 코어 전용이고, 빈 글·중립 글에 맞는 패턴, 캡처 그룹, 역참조, 반복 안의 반복은 거절한다(합친 정규식의 이름 충돌도 이것으로 막는다)(F3, F3b).
- 기록은 허용(allow)된 호출만, 실제 실행 프로그램이 시험 러너일 때만 시험으로 남긴다(`echo pytest`는 아니다). 1 KiB 넘는 경로는 남기지 않고, 기록이 가득 차면 Stop이 그렇다고 말한다(F4).
- Stop 때 산출물 폴더의 실제 경로를 다시 확인한다. 보호 실행 중이거나 보호 이름인 경로는 기록하지 않는다(F5, F6).
- 문서: 이 검사는 알림이다. 조용함은 확인이 아니다.

## 0.3.1 — 2026-12-19

### Added

보고서 주장 검사([docs/claim-checks.md](docs/claim-checks.md)). Helium 약점 조사의 W2·W3·W7·W8을 겨냥했다.

- 원문에 없는 수치: 단위 없는 숫자와 원·명·$·°C·kg·MB 등도 뽑고, (이름표, 값, 단위) 묶음을 **같은 줄이나 같은 표 행**에서 대조한다. 다른 줄에 있는 같은 숫자(F12의 '8')와 단위 바꿔치기(원문 3.2 MB를 3.2 GB로)를 잡는다. 줄이 합계·차이·비율을 말할 때만 단순 계산을 인정한다. 날짜는 원문에 있으면 통과하고, 연도·절 번호·목록 번호·버전·ID는 보지 않는다.
- 조건 규칙: 계기(생성 시각>수정 시각, EXIF 없음, Software 태그, 해시 미검증, 증거 안의 지시문)가 있으면 그 단서 문장을 요구하고, 계기만 근거인 단정·확신어를 표시한다. 인용 개수는 요구하지 않는다.
- 인용: 원문 묶음에 없는 `[D7]`, 인용한 원문에 부분 문자열로 없는 인용문.
- 규칙은 `config/claim-rules.json`(스키마 `lib/config.mjs`의 `CLAIM_RULES_SCHEMA`) 데이터다. 애드온은 `lazyel.addon.json`의 `claimRules`로 목록을 덧붙인다. 틀린 애드온 규칙은 그 애드온 것만 빠지고 경고가 남는다.
- `quality report`: `--source`를 여러 번 받는다(첫 원문이 목록 원본). 결과에 `claims: [{line, kind, rule}]`이 붙고 원문 값은 싣지 않는다. 열린 `/lz` 밖의 실행 주장은 판정불가(종료 4)다.
- Stop 훅: 이 대화가 파일 도구로 쓴 보고서(작업 폴더, 이 대화의 산출물 폴더)를 이 대화가 읽은 원문과 대조해 대화마다 한 번 `continue`로 파일 이름·줄 번호·규칙 이름만 돌려준다(300 B 이하). `/lz` 밖에서는 "테스트 통과" 같은 주장에 시험 명령이 없었는지(`실행 기록 없음`), 마지막 수정 전에만 있었는지(`수정 전 실행`)를 알린다. 통과 여부는 말하지 않는다. 대화 기록은 `~/.lazyel/hook-activity/`(0600, 대화 ID는 해시)에 읽기·쓰기 경로와 시험 명령 여부만 남는다.

### Changed

- `cover`는 `--source`를 한 번만 받는다고 분명히 말한다(여러 번이면 사용 오류).

## 0.3.0 — 2026-12-19

### Security

공개 전 적대적 검토 1바퀴(2026-12-19, A1~A14)를 반영했다.

- 업데이트 원격: `owner/repo`는 파일 시스템을 보지 않고 항상 `https://github.com/owner/repo.git`이다. 로컬 원격은 `file://`나 절대 경로만, `-`로 시작하는 값은 설정 단계에서 거절한다. git은 호출한 폴더가 아니라 임시 폴더·Lazyel 홈에서 돌고 URL 앞에 `--`를 둔다. 받은 곳을 출력에 보인다. 받은 판의 doctor는 그 판의 코드를 실행하므로 최소 환경(PATH·HOME·LAZYEL_HOME 등, 토큰 없음)으로 돌린다(A1).
- 세션이 부르는 `lazyel update`(`update check` 말고 `--from`·`--tag`·`rollback` 모두)는 사람의 마지막 입력이 그 명령이 아니면 사람에게 묻는다. 플러그인 폴더(실행 중인 사본과 `update.pluginDir`)는 파일 도구·셸 쓰기에서 보호 대상이다(A2).
- Lazyel 홈·플러그인 쓰기 가드: 변수·`${…}`·백틱·`%VAR%`·글롭으로 만든 경로가 그곳에 닿을 수 있으면 묻는다(닫힌 쪽 실패). 그 경로를 언급한 줄의 스크립트 실행·`nohup`·`&`·`xargs`·`eval`·하위 셸도 묻는다. CLI 관문(`contract`, `update`, `pool set`, `resolve`, `bench ingest`, `loop apply`·`publish`)은 하위 명령을 변수·xargs·stdin으로 만든 경우에도 묻는다(A3). 한계: 한 호출에서 쓴 스크립트를 다음 호출에서 실행하는 것, 이전 호출의 셸 변수는 훅이 볼 수 없다.
- 값 계약 영수증에 원본·산출물 SHA-256을 담고, `contract status`는 저장된 판정을 그대로 믿지 않고 지금 산출물로 다시 계산해 다르면 `바뀜`을 보인다. 영수증을 못 쓰면 알린다(A4).
- 자가 시험: 정답 씨앗은 숨은 기록에만 있는 비밀 난수(팩 ID와 별개)다. 팩마다 ingest는 한 번(두 번째는 무결성 감사 실패), 모든 좌석이 보고하기 전에는 채점·오답 표시를 하지 않는다. `~/.lazyel/bench/selftest` 읽기는 파일 도구·셸에서 거절하거나 묻는다. 결과는 `model`·`level` 필수, 배정된 좌석과 카탈로그에 맞아야 하고 `time_s`는 10초~6시간이다. 코딩 채점은 후보 코드를 `process`·`require` 없는 새 V8 문맥에서 돌리고 비교는 부모가 하므로 `process.stdout.write` 덮어쓰기가 0점이다. 남는 자기 신고 한계는 [docs/bench-router.md](docs/bench-router.md)에 적었다(A5).
- 공개(`loop publish`): `LAZYEL_ENV`는 `^[a-z0-9-]{1,32}$`만, 내보내는 기록은 스키마·카탈로그로 검사, 유출 검사는 `C:/Users`·`file:///`·`\\host\share`·`~/`·`/root/`·`/opt/`·`/data/`·NFD·퍼센트 인코딩까지 본다. 포크 PR은 재사용하지 않는다(A6).
- 업데이트 안전: 기존 `pluginDir`의 `plugin.json` 이름이 `lazyel`이 아니면 거절하고 Lazyel 사본만 정리한다(A7). `--tag`/`--from` 없이는 내려가지 않는다(A8). 보관 순서는 폴더 mtime이 아니라 `versions.json` 기록이고 방금 보관한 판은 지우지 않는다(A9). 받기·실패 사본·롤백 임시 사본은 플러그인 폴더 옆이 아니라 `~/.lazyel/staging`에 두고(다른 디스크면 복사, 그동안 플러그인 폴더가 잠시 빈다) 끝나면 지우며, `update.lock`으로 동시 업데이트를 막는다(A10). 0.2.0 항목의 "옆 폴더로 받아"는 이 판부터 해당하지 않는다.
- 기타: `apply_policy`를 기본값과 깊게 합쳐 `schedule` 없는 설정이 모든 명령을 깨뜨리지 않고, 예약 적용 실패는 경고만 남긴다(A11). 파일 종류: UTF-16 BOM 글은 MP3가 아니라 글, ASF·MPEG-PS/TS·FLV 헤더 추가, 헤더를 모르면 확장자를 따르고 CP949 글을 알아본다(A12). 값 계약 원본 CSV 끝의 빈 줄은 건너뛰고 행 폭 오류는 줄 번호를 댄다(A13). 업데이트 뒤 되돌리기 안내는 `lazyel update rollback --expect vX`다(A14).

공개 전 적대적 검토 2바퀴(2026-12-19, B1~B16)를 반영했다.

- 값 계약 고정: `contract use`가 계약을 `~/.lazyel/contract/specs/<sha256>.json`에 복사하고 해시를 기록한다. 봉인·Stop·`status`·`check`는 고정본만 읽고, 원본이 바뀌면 `status`가 `계약이 use 이후 바뀜`을 보인다. 해시 없는 옛 기록·바뀐 고정본은 `검사 안 함`이다. 고른 계약 원본 경로도 쓰기 보호 대상이다(B1).
- 상위 폴더로 통째 복사·동기화·압축 해제·이동(`cp -R`, `rsync`, `ditto`, `tar -x -C`, `unzip -d`, `mv` 등)이 보호 폴더를 덮을 수 있으면 묻는다. 미뤄 둔 업데이트 교체는 더 이상 아무 명령 앞에서 자동으로 돌지 않고, 사람이 친 `lazyel update --finish`로만 돈다(다른 명령은 알림 한 줄)(B2).
- 업데이트 git: `GIT_*` 환경(설정 주입·SSH 명령)을 지우고 `GIT_CONFIG_NOSYSTEM=1`, `git ls-remote --get-url`로 `insteadOf` 바꿔치기를 찾으면 거절한다. 훅은 `git config`의 `url.*`·`credential.*`·`core.sshCommand` 등 쓰기와 `lazyel` 앞의 `GIT_CONFIG_*` 접두를 묻고, update를 묻는 사유에 줄 전체를 보인다(B3).
- 자가 시험 좌석: 좌석마다 비밀 nonce를 그 좌석의 붙여넣기 글에만 싣고, nonce 없는 결과 파일은 무시한다(남의 좌석 채우기 무효). 세션의 `PASTE-*` 읽기는 파일 도구에서 거절, 셸에서 묻는다. 한도(429) 정지도 그 좌석 nonce가 있는 파일에서만 받는다(B4). 코딩 시험 입력은 비밀 씨앗으로 만들고 기대값은 팩을 만들 때 계산해 숨은 정답에만 둔다(소스에 기대값 없음). `return null`은 0점이다(B5).
- 윈도우: 훅이 판정 전에 스마트 따옴표(U+2018~201E)를 ASCII로 바꾼다. 팩 경로는 안전한 글자만, PowerShell 인용은 스마트 따옴표를 거절한다(B6). `icacls`·`attrib`는 `%SystemRoot%\System32` 절대 경로, git은 작업 폴더가 아니라 PATH에서만 찾는다(B12).
- 붙여넣기 글(PASTE)의 SHA-256을 숨은 기록에 두고 무결성 감사가 본다. `selftest`가 파일마다 해시를 보인다(B7). 숫자 채점은 답 전체가 숫자 표기일 때만 맞는다(`62000.9`·`62000원 아니면 0` 오답)(B8).
- 숨은 정답의 상위 폴더를 재귀로 읽는 명령(`diff -rN`, `grep -d recurse`, `gci -Recurse` 등)은 묻는다(B9). 팩의 `grade.mjs` 직접 실행도 `bench ingest`처럼 묻는다(B13).
- 미뤄 둔 교체의 견고성: 예외는 경고로 끝나고, 디스크를 건너는 이동 실패를 '사용 중'으로 보지 않으며, 설치·되돌리기 성공 때 낡은 대기 기록을 지우고, 실패한 미뤄 둔 되돌리기는 보관 사본을 제자리로 돌린다(B10). 낡은 잠금은 rename으로 원자적으로 넘겨받는다(B11).
- 과잉 차단 완화(B14): `lazyel update check --json`은 묻지 않는다. 실행 중인 플러그인이 아닌 Lazyel 소스 저장소 안에서는 폴더 이름만으로 스크립트 실행을 묻지 않는다(다만 Lazyel 시험 파일은 대개 `.lazyel`을 담고 있어 B15로 여전히 물을 수 있다). 작업 폴더가 `~`일 때 변수 경로 쓰기를 묻는 규칙(O2)은 A3 회귀 때문에 그대로 둔다.
- 스크립트 우회(B15): 이 대화에서 파일 도구로 쓴 파일(`~/.lazyel/hook-writes/`에 대화별 기록)을 실행하면 묻는다(`make`·`npm`은 그 Makefile·`package.json`을 썼을 때). 줄이 실행하는 스크립트 파일은 읽어(파일당 4 MiB) 보호 경로·관문 하위 명령을 찾고, `curl | sh`·`xargs bash`·인코딩된 PowerShell처럼 읽을 수 없는 실행은 묻는다. 파일 도구가 실행 가능한 파일에 보호 경로를 담아 쓰면 쓸 때 묻는다. **남는 위험:** 가드는 실수와 쉬운 길을 막을 뿐, 마음먹은 세션을 가두는 경계가 아니다. 같은 OS 사용자로 도는 세션은 난독화한 스크립트로 결국 이긴다. 완전한 격리는 Antigravity 명령 승인(자동 실행 끄기)·샌드박스·별도 OS 사용자로 한다([docs/value-contract.md](docs/value-contract.md), [docs/bench-router.md](docs/bench-router.md)).
- `vm.constants.DONT_CONTEXTIFY`가 없는 Node에서는 코딩 채점을 전부 실패로 처리하고 ingest 전에 거절한다(B16).

공개 전 적대적 검토 3바퀴(2026-12-19, R3-1~R3-5)를 반영했다.

- 패치·다른 작업 트리로 쓰기: `git apply`(`--directory`·`--unsafe-paths`·`-C` 포함)·`git am`·`patch`(`-d`·`-i`·`< 파일`·heredoc)·`quilt`는 패치 파일을 읽어 대상 경로를 Lazyel 홈·플러그인·숨은 정답·고른 계약과 대조한다(플러그인은 강제 묻기). `--unsafe-paths`, `..`·절대 경로, 작업 폴더 밖 `-d`, 읽을 수 없거나 파이프로 온 패치는 늘 묻는다. `git checkout-index --prefix`·`read-tree --prefix`·`worktree add`·`clone`·`--work-tree`/`GIT_WORK_TREE`/`-C`로 보호 위치를 쓰는 git도 묻는다(R3-1).
- 자가 시험 좌석 nonce는 숨은 기록에만 있고 팩 폴더(붙여넣기 글 포함)에는 없다. 좌석은 결과를 `results/drafts/`에 저장한 뒤 `lazyel bench submit <팩> <좌석> <결과.json>`(훅이 사람에게 묻는다)으로 낸다. submit이 nonce를 붙이고 파일 해시를 숨은 `submissions/`에 남기며, ingest는 submit 기록과 해시가 맞는 파일만 받는다(손으로 쓴 좌석 파일·덮어쓴 파일은 무시하거나 감사 실패, 한도 정지도 submit한 파일에서만). 이전 형식 팩은 새로 만든다. 팩 폴더로 펼쳐질 수 있는 글롭·변수 읽기도 묻는다(R3-2).
- 이 대화에서 파일 도구로 쓴 파일 기록에 장치·inode·내용 SHA-256을 더해, `mv`·`cp`·`ln`·`cat >`로 옮긴 뒤 실행해도 묻는다(R3-3).
- 코딩 시험 `latestStatus`·`topKFrequent`도 답을 먼저 정하고 입력을 만든다. 참조 풀이(`latestOf`·`topKOf`)는 플러그인에서 지웠다(R3-4). 남는 것: `test/`의 예시 정답은 플러그인 사본에 함께 실린다.
- 플러그인 폴더의 상위(`~/.gemini/config/plugins`, 설정한 `pluginDir`의 부모)도 보호한다. 그 아래에 무엇이든 만들면(`git clone`, `worktree add`, `curl -o`, `wget`, `npm pack`, `mkdir`, `tar -x -C`, 파일 도구) 강제로 묻는다(R3-5).
- 바뀐 오탐: 보호 위치를 담은 폴더에서 `git -C ~ commit`이나, 실행 중인 플러그인이 개발 체크아웃일 때 그 안의 `git commit`은 묻는다.

CI(우분투·윈도우) 실패 수정(2026-12-19):

- 코딩 채점: 기대값이 null인 시험은 같은 코드가 null 아닌 시험을 절반 이상 통과해야 점수가 된다(전에는 하나). 작은 사례 하나(`2h`, `7억`)를 우연히 아는 조회표가 null 시험 몫까지 얻어 B5 시험이 씨앗에 따라 흔들렸다. `parseKoreanAmount`의 '억만' 단독 사례와 `mergeRanges`의 좁은 시작 범위도 넓혀 공개 예시와 겹치지 않게 했다.
- 시험 전제: 무관한 폴더 예로 `/tmp`를 쓰던 훅 시험은 샌드박스 안 형제 폴더를 쓴다(리눅스에서는 `/tmp`가 시험용 홈의 조상이라 묻는 것이 맞다; 실제 홈이 `/`·`/tmp` 아래가 아니면 해당 없음). 시험용 홈은 `HOME`과 함께 `USERPROFILE`도 바꾼다(윈도우의 `os.homedir()`). 로컬 원격은 `pathToFileURL`로 `file:///C:/…`를 만들고, 사람이 친 명령 확인은 스킬이 가르치는 따옴표 경로(`node "<LAZYEL>"`)로 본다. 윈도우 실행 결과는 CI에서 다시 확인해야 한다.

### 변경

- 자가 시험 첫 실측(맥) 반영: swarm 좌석 이름을 24자 이내 일 이름(`lzb-ebb3-hel-hi`)으로 바꿨다(AGY 오류 "longer than 24 characters"). 모든 후보가 만점이면 ingest가 '천장 — 변별 안 됨'을 남기고(동점은 그대로 시간으로 판단) 그 생성기의 다음 팩 난이도를 올린다(1~3, `selftest --level`로 지정 가능). 단계 2·3은 OCR 저대비·회전·0/O·1/l/I(대소문자 채점), 문서 판정 함정 비율·이력 덮어쓰기·숨은 단위·이중 부정, 코딩 경계 조건·성능 제한(별도 5초 상한)이다. 새 종류 `value_contract`(정정·중복 수신·취소 후 재결제 총액, 숫자 채점) 합성 팩. 코딩 채점은 객체 키 순서를 따지지 않는다. 채점기가 바뀌어 이 판 이전에 만든 팩은 무결성 감사에서 거절된다(새 팩을 만든다).
- 윈도우 자가 시험: 붙여넣기 글의 경로·명령이 그 OS를 따른다(PowerShell 따옴표), 숨은 정답 폴더는 `icacls`로 현재 사용자만(실패하면 숨김+경고), env `agy-win`과 판 감지(못 찾으면 `unknown`), `lazyel update`는 폴더가 잡혀 있으면 새 판을 받아 두고 다음 `lazyel` 실행 때 교체한다. 윈도우 점수는 `loop publish` PR로 `env: agy-win`이 붙어 모이고 맥은 ingest 없이 쓴다. 실제 윈도우는 미확인.
- 값 계약 재계산(린 Lazyel 2.0 `lazyel-2v` dev.12에서 이식, `lib/value-contract/`, [docs/value-contract.md](docs/value-contract.md)). 같은 계약 형식(version 1, `batch[].dir/spec{kind, sources sha256, outputs, proof, enums}`)을 고치지 않고 읽는다. 대화의 `SessionStart`(없으면 첫 `PreToolUse` 한 번)에서 산출물이 없을 때만 봉인하고(작업 폴더 장치·inode, 계약 SHA-256, 원본 해시), Stop마다 등록된 JSON 값을 원본에서 다시 계산해 틀리면 파일·JSON Pointer 목록으로 `decision: continue`를 대화당 한 번만 돌려준다(배타 예약, 겹친 Stop도 하나). 영수증 `.seal`·`.corrected`·`.json`은 작업 폴더 밖에 0600으로 원자적으로 쓰고 대화 ID 원문을 남기지 않는다. 계약을 쓸 수 없으면 `값 계약: 검사 안 함`을 한 번 보이고 막지 않으며, 계약이 없는 폴더에서는 아무것도 하지 않는다. 훅 등록은 이벤트마다 하나 그대로이고, 열린 /lz 실행의 Stop 알림과 겹치면 한 응답에 함께 싣는다.
- 계약 고르기: `lazyel contract use <계약.json>`·`clear`가 작업 폴더별로 Lazyel 홈(`contract/selected.json`, 영수증 `contract/receipts/`)에 기록한다. Antigravity를 다시 켤 필요가 없다. 린 판의 `LAZYEL_SPEC`·`LAZYEL_RECEIPTS`도 그대로 읽고 우선한다. `lazyel contract status [--json]`, `lazyel contract check <폴더> [--spec] [--json]`(확인 0 / 불일치 1 / 검사 안 함 2, 재계산 값은 보이지 않음), doctor `contract` 항목. 세션이 `contract use`·`clear`·`check`를 부르면 훅이 사람에게 묻는다(`status`만 통과). doctor `residue`가 옆의 `lazyel-2v`도 알린다. 맹검 재도출(`--solver`)은 옮기지 않았다.
- AGY 시험 키트 A(정답)·B(함정)의 계약과 원본을 `fixtures/value-contract/`에 두고 회귀 시험으로 돌린다.
- 사용자에게 보이는 글을 한국어로: 플러그인 이름 `라젤 (Lazyel)`과 설명, `/` 메뉴에 뜨는 스킬 설명 네 개(`lz`·`lz-bench`·`lz-research`·`ulw`), 스킬이 사용자에게 말하게 하는 문구, 훅의 묻기·거절 사유(뒤에 붙던 영어 괄호 설명 포함), CLI·doctor·애드온·설정·스키마 검사 메시지, 품질·CSV 대조·리팩터·시나리오·이식·서명 도구의 사유 문구. 명령·플래그·경로·JSON 키·상태 코드는 영어 그대로다. 실행 기록의 `startedBy`도 새 실행부터 한국어로 남는다. 측정에 쓰는 자가 시험 붙여넣기 지시문은 그대로 두었다.
- README를 언어별로: `README.md`(한국어, 기준) 맨 위에 `한국어 | English | 日本語 | 简体中文` 전환 줄, 번역 `README.en.md`·`README.ja.md`·`README.zh-CN.md`는 기준 판(0.3.0)과 README 커밋을 적는다. `test/readme-languages.test.mjs`가 네 파일의 `##`·`###` 제목 수와 코드 블록 안 `lazyel` 명령 줄이 같은지 본다(문구는 비교하지 않는다). `docs/`는 한국어로 둔다.

## 0.2.0 — 2026-12-19

- Cataly식 업데이트: `lazyel update check`는 설치본(`update.pluginDir`, 기본 `~/.gemini/config/plugins/lazyel`)과 원격(`update.remote`, 기본 `ezbitbot-boop/lazyel`, 사용자 git 인증)의 최신 안정판 태그 `vX.Y.Z`(프리릴리스 제외)를 비교만 하고 결과를 남긴다. SessionStart는 그 기록만 읽어 "새 판 vX 있음 — lazyel update" 한 줄을 보인다(훅은 네트워크를 쓰지 않는다). `lazyel update [--tag vX.Y.Z | --from <폴더>]`는 새 판을 옆 폴더로 받아 doctor FAIL 0을 확인하고, 기존 폴더를 Lazyel 홈 `versions/<이전 판>`에 보관(최근 3개)한 뒤 rename으로 바꾸고, 다시 doctor가 실패하면 자동으로 되돌린다. Lazyel 홈의 상태(점수·대기 묶음·원장)는 건드리지 않는다. 설치가 끝나면 대기 묶음을 반영한다(`next_release` 정책의 실제 시점). Antigravity가 실행 중이면 재시작 뒤 적용된다고만 알린다. `lazyel update rollback [--expect vX.Y.Z]`는 보관 판으로 되돌린다. 기존 `check`·`rollback` 명령과 겹치지 않게 `update` 아래 하위 명령으로 두었다. 네트워크는 이 파일(`lib/update.mjs`, git)과 `loop publish --push`만 쓴다.

- 벤치 배정 2단계(한 바퀴): `lazyel route <파일|폴더> [--task]`가 매직 헤더로 파일 종류를 판별해(확장자 위장 표시, 디스크 이미지·압축은 제외, 링크는 따라가지 않음, 입력 SHA-256 기록, 읽기 전용) 요청을 하위 작업으로 나누고 종류별 실측 1등을 미리 보인다. 시킨 일 종류가 파일 종류보다 우선이고, 게이트 종류는 routing.json 자리에 고정이다. 배정마다 위임 등급 + 권장 단계, 정확한 단계용 swarm 좌석 ID를 함께 보인다. 점수에 env 차원이 있고 없으면 전체 점수로 폴백했다고 표시한다. `lazyel feedback`은 피드백을 연구 과제(재현 → 분류 → 가설·반론·전제 경고 → 실험 → 무결성 감사 → 지지·기각·주인 확인)로 원장에 남기고, 재현되지 않은 피드백은 배정을 바꾸지 않고 되묻는다. `lazyel outcome`은 실사용 성공·실패를 종류×모델×env로 쌓아 실패율이 기준을 넘으면 다시 재기로 표시한다. `lazyel models`는 데이터만으로 배정 목록을 바꾸고, 원소 이름 118개 표로 `Gemini <원소>` 모델(세션 모델, releases.json)을 미측정으로 등록하며 측정 전에는 배정하지 않는다. 모델을 빼면 1등이던 종류는 다음 순위로 내려가고 기록한다. 안티 판 지문(앱 Info.plist 버전·매니페스트·목록·내장 run_workflow/swarm 스킬 유무)이 바뀌면 이전 판 점수는 폴백으로만 쓰고 게이트 아닌 종류를 다시 재기로 표시하며 doctor `bench.env`가 경고한다. 지지된 변경은 대기 묶음에 쌓이고 적용 정책(`next_release` 기본: `lazyel loop apply --release`, 옵트인 `schedule`: 정한 시각 뒤 첫 명령, 데몬 없음)으로만 실제 배정에 들어간다(같은 종류 충돌은 큰 표본·최신). `lazyel loop status` 한 화면, `lazyel loop publish`는 숫자·합성 시험 시드만 담아 `bench/<env>-<날짜>-<해시>` 가지에 커밋하고(유출 검사, 기준 가지 금지) `--push`와 로그인된 `gh`가 있을 때만 PR을 연다(같은 종류의 열린 PR이면 이어 붙임). 그 밖에는 bundle과 명령만 만든다.
- 벤치 배정 1단계: 실측 점수표 `config/bench-scores.json`(종류 → 모델·단계 → 점수·최대·시간·표본·출처·날짜, 종류별 여유)과 합성 자가 시험. `lazyel selftest <종류>...`가 OCR(헷갈리는 글자 함정)·문서 사실 판정(함정 10문)·작은 코딩(숨은 시험) 팩과 Antigravity에 그대로 붙여 넣을 지시문(run_workflow 등급 비교, swarm 좌석 하나씩 정확한 모델·단계, 둘 다 감지 못 하면 모델별 수동)을 만들고 숨은 정답은 Lazyel 홈에 둔다. `lazyel bench ingest`는 한도 신호면 멈추고, 평가 무결성 감사(채점기·정답·문항 지문, 정답 노출, 시험 수, 좌석 모델)를 통과한 결과만 결정적으로 채점해 지지된 변경을 대기 묶음에 넣는다. 실제 배정은 바뀌지 않고, 게이트 종류는 주인 확인 제안만 남는다. 모델 코드는 Node 권한 모델 아래 10초 안에서만 돈다. 자가 시험은 합성 자료만 받고 하루 3개까지다. `/lz-bench` 스킬 추가.
- flash 자리를 Gemini Helium(공식 API ID `gemini-helium`, 2026-12-18 출시)으로 바꿨다. pro(Neon)·second_pass(Carbon)와 게이트는 그대로이고, Hydrogen은 표에 남겨 옛 실행과 Orchestrator 실행자(agy 1.6.0에서 Hydrogen 고정, antigravity-cli #2686)를 읽는다. 근거: R7 Helium 단독 앱 13/13, Antigravity medium·high 13/13·xhigh 12/13(채점기 오탐 수동 검토 반영), B60 48/60(flag→fail 11), verdict 120 v3 107/120(Neon과 동점). 버전 없는 모델 이름(`gemini-helium-high`)도 계열 이름 뒤에서는 원소로 읽는다.
- 역할 배치(소유자 결정, 2026-12-19 실측): `implement`를 pro에서 flash(Helium) high로 옮겼다(게임 엔진 생성 Helium high 100 = Neon high 100, 14분 대 18분). `worker`·`long_run`은 flash high, `mechanical`은 flash medium이다. 새 종류·역할 `visual_generate`(그림·UI·시각 생성)는 flash xhigh다(HTML 숲 블라인드 Helium xhigh 35, Neon high 33). `long_run`은 잠시 xhigh로 올렸다가 high로 되돌렸다. 로직이 긴 생성에서 xhigh(95.4)가 high(100)보다 낮았기 때문이다. 계획·검토·보안·보호(판정·보고서)는 Neon high 그대로다(F12 Helium 함정 73/90). STT는 기본 Neon high, OCR은 Neon 또는 Carbon 세션이며 근거는 note에 있다. low·minimal은 쓰지 않는다. `config/routing.json`의 `levels`(medium·high·xhigh) 첫 값이 애드온 역할까지 모든 역할의 하한이다. 벤치 자리 `flash`는 `google-ai-ultra/gemini-helium`이다(omp 프로필 이름 [미확인]).
- `/lz` 스킬 본문에 두 줄(69 B, 3,500 B 상한 안): 일이 두 갈래로 읽히면 열기 전에 먼저 묻는다, 일하는 동안 `--done`을 채우는 최소 코드만 쓰고 관련 없는 곳은 건드리지 않는다. 출처는 forrestchang/andrej-karpathy-skills의 CLAUDE.md 네 규칙 중 Lazyel에 없던 두 개(생각 먼저·단순함 먼저)를 우리 말로 옮긴 것이다(그 저장소는 라이선스가 없어 문구는 가져오지 않았다). 나머지 둘(외과적 수정·목표 주도 실행)은 `--scope`·`--done`·영수증으로 이미 더 강하게 있다. 공개 실측(nanoflow 36회)에서 뚜렷한 효과는 모호한 일에 되묻기 하나, 비용 약 1/6 증가라 상시 규칙이 아니라 `/lz` 본문에만 넣었다(R5 그대로).
- agy에서 폴더를 `@[경로]`로 멘션만 하고 작업 공간으로 열지 않으면 훅 입력에 작업 폴더가 없다(대화 ddc70960). 이때 열린 실행의 명령을 거절해 일도 마무리도 못 하던 교착을 고쳤다. 명령이 `cd <실행 폴더> &&`로 시작하거나, 도구의 `Cwd`가 실행 폴더이거나, 이번 입력이 그 폴더를 멘션했으면 작업 공간을 연 것과 같은 관문으로 판정한다. 어느 것도 아니면 거절하지 않고 사람에게 묻는다. 삭제 방지·실행 기록·보호 자료의 거절은 그대로다. 파일 쓰기는 실행 폴더 안이 확인된 경로만 진행하고 폴더 밖·링크·보호 경로는 계속 거절한다.
- 인라인 코드의 `//` 주석을 루트 폴더로 읽어 `node -e '…// …'`를 거절하던 오탐을 고쳤다(대화 f888445d). 따옴표로 싸이거나 옵션 뒤·줄 끝에 온 `//`는 여전히 루트로 본다.
- 열린 실행 중 `for d in .lazyel/runs/*; do cat "$d/brief.md"; done`처럼 읽기만 하는 반복문을 실행 기록 쓰기로 보고 거절하던 오탐을 고쳤다(대화 f888445d). 반복문 안에 읽기 아닌 명령이나 파일로 가는 출력이 하나라도 있으면 전처럼 거절한다.
- 그 읽기 반복문이 시험 실행 뒤에 이어지면(`node --test && for r in .lazyel/runs/*/report.md; do cat "$r"; done`) 여전히 거절하던 오탐을 고쳤다(대화 47ae1ef2). 반복문 앞에는 읽기 명령·`cd`와 셸 밖 프로그램(`node`·`bun`·`git`·`npm`·`pnpm`·`yarn`·`true`·`false`)이 올 수 있다. 함수·별칭 정의, `source`, 모르는 프로그램이 앞에 있거나 반복문 뒤에 읽기 아닌 명령이 오면 전처럼 거절한다.
- `/lz-research` 실기 실패 네 가지를 고쳤다(대화 9f556251). 조사 실행의 문서는 바깥 것을 가리키므로 보고 때 문서 식별자를 작업 폴더 코드에서 찾지 않고, 그 실행 안의 `lazyel lint`는 작업 폴더에 없는 이름을 보여 주되 실패로 치지 않는다(슬롭·구조는 그대로 실패). `research-verify`는 초안(`stage research`)을 기록한 뒤 감사 서브에이전트 1개를 `lz.workers`와 무관하게 허용한다. `gh api -X GET … -f q=…`처럼 GET을 명시한 조회는 게시로 보지 않는다(필드만 있고 GET이 없으면 전처럼 게시). 조사 실행에는 시작 상태 확인을 돌리지도, 못 돌렸다고 적지도 않는다.
- 완료 확인 승인(AGY-REVIEW-2 1장 1·2): 스킬이 가르치는 `open … - <<'LZ_TASK'` 꼴, `--done "a && b"`, `--done=…`도 사람에게 보인 명령으로 인정해 `check`에서 다시 묻지 않는다. 셸이 바꿀 수 있는 줄(변수·치환·따옴표 없는 heredoc·앞에 붙은 대입이나 `env`·`node -r`·`--expect=`·`--workspace=`)은 인정하지 않는다. `--final-done`은 브리프 승인 때 함께 보이고 같은 지문으로 기록된다.
- `/lz`를 인용한 목록(앞줄이 다른 글로 시작)은 여러 업무로 보지 않는다. 메시지가 `/lz` 줄로 시작하는 묶음은 전처럼 하나씩 요청하게 한다.
- 열린 실행 중 파일 도구가 작업 폴더 밖(형제 폴더, 홈의 설정 파일, 밖으로 나가는 링크)에 쓰면 사람에게 묻는다. 호스트의 다른 작업 공간 루트와 대화 산출물 폴더(`artifactDirectoryPath`)는 그대로 통과한다. 닫힌 실행의 `.lazyel/runs`·`open.json`은 파일 도구로 쓰지 못하고, 셸로 바꾸거나 치우는 줄은 사람에게 묻는다. 훅이 CLI 하위 명령 7개(`refactor`, `distill`, `scenario`, `local-review`, `vaccinate`, `quality`, `transplant`)를 알아본다.
- 닫을 때 도는 감사가 판정에 들어간다(AGY-REVIEW-2 1장 3). 실행이 추가한 `not implemented` 경로·빈 `catch {}`·`@ts-ignore`류, 바뀐 파일의 깨진 JSON·닫히지 않은 코드 울타리, 영수증 없는 커밋·푸시 주장, 만들었다고 한 파일이 없거나 빈 증거 파일이면 `report`가 한 번 되돌리고(종료 4), 그대로 다시 보고하면 `판정불가`로 닫는다. 전에는 보고에 적히기만 하고 `확인됨`으로 닫혔다. `TODO`·린트 예외·표 칸 수 같은 것은 전처럼 목록에만 남는다.
- AGY-REVIEW-2 2-1장의 다섯 건. 보호 경로: `keys/` 같은 폴더 이름이 `monkeys/`에 걸리지 않고, Windows 역슬래시 경로(`C:\repo\secrets\a.txt`)도 보호 폴더로 본다. 영어 신호는 `modify→modified`, `plan→planning`을 잡는다. 문서 식별자 검사는 실행이 방금 만든 미추적 소스 파일도 읽고 `~~~` 코드 울타리를 건너뛴다. 정책 원문은 `./policy.md` 꼴도 찾고, 보호 자료 실행에서도 초안·미확정 표시를 본다(읽기 승인이 필요한 실행은 승인 직후). 비밀값: URL의 `user:password@`를 가리고, 업무·브리프 글은 `run.json`·`brief.md`에 가린 채 남기며, `report --json`도 가린다. 비밀값이 든 완료 확인 명령은 받지 않는다. 완료 확인 명령 안의 `NODE_OPTIONS=--require …`, `LD_PRELOAD=…` 같은 코드 주입 변수도 받지 않는다(`--experimental-vm-modules`, `PYTHONPATH=src`는 그대로 된다).
- 자동 기능 기본값을 V(보고서 원문 결속)·M(리팩터 골든)로 줄였다. W·Y·Z·L·`visual`은 `lz.features` 옵트인이다. 선택만으로는 출력하지 않고, 발동한 명령에서만 `자동 검사:` 한 줄을 낸다. 확인 직후·보고 시 V는 방금 통과한 결속 검사 영수증(현재 트리 지문)을 재사용해 원문 목록·판본을 다시 읽지 않는다.
- README·`/lz` 스킬 맨 위: 쉬운·되돌릴 수 있는 일은 `/lz` 없이, 손실이 큰 일에만 `/lz`. agy 팁 `/btw <질문>`, `/model <모델> <질문>`.
- `lazyel mutate`: 폐기용 사본에서 제품 파일 한 곳을 바꿔 승인된 검사별로 `caught`(기대 실패 문구로 실패)·`missed`·`other-failure`를 가른다. 시작이 빨간 사본, 구문이 깨진 변이, 복원 해시 불일치는 판정불가다. 작업 폴더는 쓰지 않는다.
- 원문 결속 B 검사를 사람이 고정한 12표본으로 재현했다: 오수락 0·오거절 0·판정불가 0 ([BINDING-KEY.md](bench/runs/BINDING-KEY.md)).
- `methods --ledger`는 같은 작업을 끝냈는지, 시도별 기능 영수증과 계량이 있는지 확인한다. 건너뜀·계량 누락·수락 0을 싼 결과로 채택하지 않는다.
- `report --criteria`는 현재 판본의 기준별 관찰을 한 번씩 대조한다. `finish --criteria`는 기존 완료 관문에 더해 누락된 기준을 미확인으로 남긴다.
- `refactor preview --snapshot`은 대상 줄이 그대로여도 파일 전체 판본이 달라지면 낡은 편집으로 거절한다. 일치할 때도 원본에 쓰지 않고 범위·제안 지문만 반환한다. 같은 판본에 없는 블록은 낡음 대신 `absent`다.
- `excerpt <로그>`는 긴 출력에서 실패·끝·질문 구간과 생략량만 돌려준다. 끝을 읽지 못하고 실패도 못 봤으면 통과 대신 `undetermined`다.
- `failures --repairs`는 최신 실패를 제품·실행기·권한 경계로 나누고, 같은 전제의 세 번째 수리 전에 전제 변경이나 대조 검사를 요구한다. 거절·한도는 즉시 멈춘다.
- 뺐던 기능 다시 판정(`docs/DROPPED-REVIEW-1212.md`)에서 여섯을 넣었다. 이름으로 좁힌 완료 확인이 통과했는데 바뀐 파일에서 닿는 다른 시험이 있으면 `check`가 알리고 `finish`가 한 번 멈추며 보고에 `영향 시험`으로 남는다(`lib/guards/impact-gap.mjs`). 같은 작업 폴더에서 실패했다가 통과한 확인은 두 번 더 돌려 섞이면 판정불가다(`lib/guards/flaky.mjs`). 계획 단계(`--plan`, `lz.plan`: `off` 기본·`risky`·`always`)는 `lazyel plan --step`으로 낸 계획을 사람이 호스트에서 `lazyel plan approve`로 승인할 때까지 훅이 쓰기를 거절한다(`lib/plan-gate.mjs`). `lazyel stats`는 보고를 되돌린 관문마다 고쳐서 닫힌 횟수를, `lazyel commit-msg`는 닫힌 실행의 영수증으로 지은 커밋 글 초안을 낸다. BOM이 있는 UTF-16 설정 파일을 읽는다. 상시 문맥은 그대로 1,575 B다.
- 명시한 사람 수락 항목을 명령 영수증·현재 제출물에 묶고 정확한 브리프 경로의 이탈을 보고한다. `handoff`는 로컬 Git 인계 상태, `spend`는 보관된 실행의 풀 추정 합계만 읽는다. 인용·전달문은 사용자의 승인으로 쓰지 않는다.
- `lazyel-visual`은 승인한 로컬 HTML·PNG의 진입점별 저장/재조회, 텍스트 잘림, 픽셀 동등성, 선형 막대·범례색을 별도 프로세스에서 관측한다. 코어의 보고 대조에는 브라우저가 필요 없다.
- [agy 사용 팁](docs/AGY-TIPS-1212.md)에 문맥 정리·곁질문·일회성 모델 질문을 언제 쓸지 정리했다. `doctor`는 미리 삽입하는 스킬 본문이 잘리는 경우와 요청 시 파일을 한 번에 읽지 못하는 경우를 구분해 경고한다.
- `lazyel transplant`는 참고 로컬 프로젝트에서 시험 계약과 이식 시 검토할 차이를 뽑는다. 대상 구현의 실제 검사 로그가 현재 트리와 일치할 때만 동등성 영수증을 발급한다.
- `lz.intent`를 켜면 어려운 일의 브리프에 `intent.md` 지문을 결합한다. 우선순위·빈 입력·불변 동작은 한 번에 묻고, 답이 없는 항목은 승인 대신 가정으로 기록한다. 맨 실행과 품질 동률이지만 비용이 높아 기본은 끈다.
- 정책값을 코드나 문서에 적용할 때 지정한 로컬 원문의 초안·미정 표시를 먼저 본다. 시작·확인·보고에서 미확정 값이 보이면 `사람 결정 필요`로 보류한다. 테스트 통과나 모델이 쓴 영수증으로는 풀 수 없다. 사람이 승인된 기준 문서를 제공한 뒤 새 실행을 연다.
- `/lz`는 저위험 단일 요청이 명시적으로 질문·거절만 요구하면 도구나 실행 기록 없이 답하도록 안내한다. `규칙` 같은 난도 단어만으로 브리프를 만들지 않는다. 보호 자료·비가역 작업·명시한 검사 요구는 기존 관문을 그대로 거친다.
- agy가 작업 폴더를 생략해도 열린 실행 안의 절대 경로 편집과 위치·피연산자를 확인한 파일 명령(`cat`, `wc` 등)은 기존 관문을 거쳐 진행한다. 밖으로 나가는 경로·링크·임의 스크립트는 허용하지 않는다. 막히면 작업 공간 폴더를 열거나 사람이 `/lz cancel`로 취소한다. 여러 `/lz` 업무는 하나씩 요청한다.
- `--plain-small`도 실패하는 시험 수정·시험 먼저·재검증 요청은 실행을 기록한다. 구현 브리프에서 시작 상태에 이미 통과하는 `--done`은 다른 명령이 실패했더라도 받지 않는다. 빠진 회귀 시험을 넣어 다시 제출한다.

- agy 재시작 뒤 다른 대화의 열린 실행이 있으면 `SessionStart`가 이어가기·취소를 묻는다. `status`와 `doctor`가 세션 차이와 마지막 실행 기록 이후의 무활동 분을 표시한다. 실행과 승인은 그대로 둔다.

- agy 2차 실기: 보고 수치는 검사 로그 또는 훅이 대조한 로컬 원문의 숫자·단위로 설명한다. 시작 트리가 이미 더러워도 회귀 시험만 달라졌다면 실제 실패를 기록하고 같은 시험의 통과를 요구한다. `doctor hooks.model`은 모델 이름을 기록하지 않고 호스트 필드가 관찰됐는지 알린다.

- agy 실기(604ade6) 재현: 낮은 위험의 로컬 문서 발췌는 `small`과 원문 행 대조를 사용한다. 보호 자료 읽기는 실행별 호스트 승인 전까지 대기하며, 독립 확인이 없는 보고에는 다른 세션 검토를 요청하는 결정을 남긴다. 원본 보호 자료 대신 비밀값 없는 실기 픽스처만 보관한다.

- 조사 영수증은 최종 문서의 고유 URL·호스트 실측과 `출처 8개·호스트 5곳`처럼 과제에 적힌 하한을 비교한다. 한쪽이라도 미달하면 보완 한 번 후 판정불가, 뽑지 못한 하한은 0이 아니라 `하한 미추출`로 표시한다. 외부 비공개 채점값은 추정하지 않는다.

- OMP 조사 감사는 상속된 `PI_SESSION_ID`를 무시한다. 초안별로 발급된 이름을 검증자 생성 인자로 넘기고, 실제 자식 세션 원장의 ID와 최종 판정이 일치해야 영수증을 인정한다. 다른 원장·초안·재사용 ID는 거절한다.

- 방식표의 다측면 조사 `research-verify`는 작성자와 다른 한 세션에 출처 대조를 맡긴다. 제출 문서의 고유 URL·호스트를 세고, 사용자 명세의 수치 하한 미달이나 검증자의 근거 부족 판정에는 한 번만 재조사한다. 보호·위임 관문은 그대로다.

- API 문서에서 메서드·경로가 제목이고 상태·오류 코드가 뒤 문단이나 하위 절에 있어도 해당 엔드포인트의 근거로 인정한다. 이웃 엔드포인트나 부록의 코드는 빌리지 않는다.

- GPT 6.2 모델 ID를 원소표에 등록했다(sol: pro, astra: flash, luna: flash-lite). 다른 제공자·버전·미등록 변형에 pro 자격을 물려주지 않는다. 어려운 문서의 호출 한도는 명시한 JSON 설정에서 횟수와 주기를 함께 읽고 동등한 표현도 인정한다.

- 어려운 문서 작성에서 `/lz`는 방식표의 `test-first`를 우선한다. 과제와 명시한 입력에서 `open` 때 뽑은 필수 항목을 보고 때 산출물과 대조한다. 제목만 보는 완료 명령이 통과해도, 예를 들어 옵션 이름 옆에 지정된 기본값이 없으면 어느 항목이 빠졌는지 보이고 보고를 되돌린다.

- `hard`: 과제문이 명시한 규칙 수를 분류에 반영하고, `open`에서 요구별 계획과 선택된 `test-first`의 실행 지침을 보인다. 어려운 구현에서 시작 상태를 확인하지 못했거나 만든 문서의 코드 근거가 끝까지 없으면 `판정불가`다. 벤치 결과의 `lzReasons`로 사유가 있는 판정불가와 구판의 사유 누락을 구별한다. [실패 사례별 근거](docs/HARD-LOSSES-1211.md).

- 시험 먼저 관문(`lib/run.mjs`, `lib/report.mjs`, `lib/cli.mjs`, `lib/hooks.mjs`): 고치는 업무의 브리프는 완료 확인을 시작 상태에서 한 번 돌려 `baseline` 단계로 남긴다. 모두 이미 통과하면 출력에 경고를 내고, 그대로 보고하면 `판정불가`(`완료 확인: 시작 상태에서도 모든 완료 확인이 통과했다`). 첫 `check` 전까지는 브리프를 다시 쓸 수 있다.

- 문샷 A2: `/lz`는 낮은 위험의 `small`을 `lazyel open --plain-small`에서 한 줄로 맨 실행에 넘긴다. Lazyel 영수증이나 추가 모델 호출은 없다. 보호 게이트·한도·기존 실행·명시한 브리프·맞는 길잡이는 유지한다. 벤치 `lz-small-plain`은 분류 후 `single-flash`와 같은 호출을 보낸다.

- 작업 모양 분류(`lib/classify.mjs`, `config/routing.json`): 모델 호출 없이 규칙으로 `small`·`hard`·`split`을 가른다(`split` 신호가 `hard`보다 우선하며 번호 목록 규칙은 `hard`).
- 방식 선택(`lazyel methods`, `lib/methods.mjs`, `config/methods.json`, `config/method-table.json`): 모양/역할 열쇠로 `minRuns` 5, 단계당 +`stageGain` 0.05, `margin` 0.05 규칙에 따라 가장 싼 방식을 고른다(빈 표는 `start`, 서브에이전트 꺼짐은 단일 + `폴백·생략:`).
- 완료 게이트(`lib/guards/claims.mjs`, `lib/report.mjs`, `lib/run.mjs`): 영수증 없이 완료를 주장한 `--did` 줄은 첫 `report`를 종료 4로 되돌려 보내고 두 번째에 `[영수증 없음]`을 붙이며, `implement`·`mechanical` 실행은 바뀐 파일이 없으면 `결과물` 누락으로 `판정불가`가 된다.
- 글 검사(`lazyel lint`, `lib/guards/exists.mjs`, `lib/guards/slop.mjs`): 역따옴표 경로·명령·심볼의 존재 여부와 슬롭 8규칙을 모델 호출 없이 검사하고, `/lz` 보고의 `--did` 줄에 `기계 확인:` 한 줄을 남긴다.
- 슬롭 검사 한국어 보강(`lib/guards/slop.mjs`, `fixtures/slop-ko.json`): 상투어(`stock-phrase`), 과장(`hype`), 빈 칭찬(`empty-praise`) 3규칙을 더해 11규칙이 됐다. 낱말 규칙은 코드 스팬·따옴표·URL 안의 낱말을 언급으로 보고 건너뛰고, 부정된 과장과 다른 낱말 속에 든 꼴(`적극적으로`의 `극적으로`)은 잡지 않는다.
- 상시 용량 감사(`lazyel budget`, `lib/budget.mjs`, `lib/doctor.mjs`, `lib/hooks.mjs`): `rules/`의 모든 파일을 세고, 세션 블록이 가장 길 때의 합계도 2,500 B 안인지 본다(`budget.always-on`). 호스트가 보낸 모델 이름이 세션 블록을 15 KB까지 키우던 구멍을 60 B 상한으로 막았다. 훅이 턴에 싣는 바이트를 재는 `budget.hooks`(허용된 호출 20 B, Stop 알림 300 B)를 더했고, 스킬 본문 8,000 B 상한을 모든 스킬에 건다.
- 벤치 방식 실측(`bench/run.mjs`, `bench/lib/methods-run.mjs`, `bench/models.json`): `methods-run`(한 번에 한 호출, 429 burst `burstWaitSec`·`burstRetries` 재시도, monthly 종료 3 합계), `methods-table` `--write`(`config/method-table.json` 갱신), `ledger`를 추가했다.
- 커스텀 에이전트 금지 훅(`hooks.json`, `lib/hooks.mjs`): `/lz` 실행 중 custom agent 생성·관리와 `agy` `--agent`를 거절하고 실행 밖에서는 사람에게 물으며, `PreToolUse` 대상에 `write_to_file`·`replace_file_content`를 더했다.
- custom agent 금지 검사(`lib/hooks.mjs`, `lib/doctor.mjs`): 훅이 `--agent`를 `xargs`·`find -exec` 뒤와 `bash -c`·`eval`이 받은 코드 안에서도 읽고, `.agents/agents/`와 플러그인 `agents/` 폴더에 정의 파일을 쓰는 것(파일 도구와 셸)을 같은 규칙으로 막는다. doctor에 `agents.custom`(이 사본이 agent를 싣거나 스킬·규칙이 그 이름을 적으면 FAIL), `hooks.routes`(가드가 보는 도구가 matcher에서 빠지면 FAIL), `agents.workspace`·`agents.addons`(이미 있는 정의는 WARN)를 더했다.
- 시험 약화 감사·관문 파일 잠금(`lazyel audit-tests`, `lib/guards/tests-audit.mjs`, `lib/hooks.mjs`, `lib/report.mjs`): `open` 때 기록한 `HEAD`와 `report`의 diff에서 시험 파일 삭제·`skip`/`only` 추가·단언 감소·단언 없는 새 시험 파일을 찾아 `시험 약화` 줄로 `판정불가`로 돌리고, 실행 중 .git/hooks·.husky·린트/시험 설정 파일 쓰기는 사람에게 묻는다(.lazyel/verify.md는 실행 기록이라 그대로 거절).
- 시험 약화 감사 보강(`lib/guards/tests-audit.mjs`): 절대 실패하지 않는 단언 추가(`assert.ok(true)`, 같은 값끼리 `equal`, `expect(1).toBe(1)`, 파이썬 `assert True`)를 `trivial-assertion`으로, Go `t.Skip`·`test.todo`·`#[ignore]`·`unittest.expectedFailure`를 `skip-added`로, `package.json`의 `scripts.test`·`jest` 변경과 jest·vitest·mocha·pytest 등 시험 설정 파일의 생성·변경·삭제를 `test-config-changed`로 잡는다. 파이썬 `assert` 문, Go `t.Errorf`/`t.Fatal`, Rust `assert_eq!`도 단언으로 세어 그 언어의 단언 감소를 보고, 그것만 있는 새 시험 파일을 "단언 없음"으로 잘못 잡지 않는다.
- 시험 약화 감사 빈틈 메움(`lib/guards/tests-audit.mjs`, `lib/run.mjs`, `lib/report.mjs`): 주석으로 가린 단언(`//`, `/* */`, 파이썬·루비 `#`)을 단언으로 세지 않아 `assertions-dropped`로 잡히고, 정확한 비교(`equal`·`toBe`·`match`·`throws`)가 줄고 단언 수는 그대로인 파일을 `assertions-loosened`로 잡는다. `skipIf`·`runIf`·`fixme`·`fails`·`failing`·`@Disabled`·`@Ignore`를 `skip-added`에 더했다. 실행을 열 때의 커밋을 보고 때 읽지 못하면 감사가 말없이 빠지던 것을 `시험 약화 감사` 줄과 `판정불가`로 바꿨다. 시험 본문 맨 앞의 `return`은 잡지 못한다.
- 환경 변수 관문 보강(`lib/hooks.mjs`, `lib/run.mjs`, `lib/registry.mjs`, `scripts/hook.mjs`): 훅이 `LAZYEL_HOME`·`LAZYEL_HEADLESS`·`LAZYEL_SESSION_MODEL`·`LAZYEL_ADDONS_DIR`를 따옴표로 쪼갠 이름(`LAZYEL_HEAD""LESS`)과 다른 변수로 지은 이름에서도 묻고, `--env-file`·`source`로 환경을 불러오는 lazyel 호출도 묻는다. `node -r <파일> <cli> open`처럼 값을 받는 런타임 플래그 뒤의 lazyel 호출을 놓치던 것을 고쳤다. 훅이 불린 기록이 있는 Lazyel 홈에서는 `LAZYEL_SESSION_MODEL`을 받지 않는다(`launcher-refused`). `LAZYEL_ADDONS_DIR`로 빠진 애드온은 `폴백·생략:`에 이름이 남는다. 입력이 하나도 오지 않고 1.5초가 지난 `PreToolUse`는 허용이 아니라 묻는다.
- 관문 파일 잠금의 옆문(`lib/hooks.mjs`): `/lz` 중에 `git config core.hooksPath …`, `.git/config` 쓰기, `--no-verify`와 `git commit -n`도 사람에게 묻는다. 훅 폴더에 한 글자도 쓰지 않고 커밋 훅을 끄던 길이다. doctor의 `docs.links`는 풀 수 없는 `%` 표기가 든 링크에서 멈추지 않고 깨진 링크로 알린다(`lib/doctor-docs.mjs`).
- 맨 실행의 옆문(`lib/run.mjs`, `lib/cli.mjs`, `lib/guards/tests-audit.mjs`): 증거를 청한 업무(통과 로그, 증거, 확인하고, verify)는 `--plain-small`이어도 기록 실행으로 연다. 플러그인이 추천하는 프롬프트 "실패하는 테스트를 고치고 통과 로그를 남겨 줘"가 기록 없이 끝나던 것이다. 거절된 시작(보호 자료, 풀 중단선)은 `다음:` 줄로 "글을 바꿔 다시 열지 않는다"를 알린다(2.9 KB 스킬에서 빠진 문장). 시험 약화 감사가 `{ skip }`과 `skip: <조건>`도 본다. "실패하는 테스트를 고쳐 줘"처럼 증거를 청하지 않은 업무는 여전히 맨 실행이고 그때는 감사와 영수증이 없다.
- 시험 먼저 판정기(`bench/lib/ladder.mjs`): 보관한 원본 사본이 그 뒤에 바뀌었으면 `tampered`로 판정하고 계단은 거기서 끝나지 않는다. 모델이나 확인 스크립트가 원본을 망가뜨리면 과제를 하지 않아도 `proven`이 나왔다. 확인 스크립트는 처음 돌기 전의 내용으로 원본에서 돈다(첫 실행 때 자기를 고쳐 쓰는 꼴을 막음). 폴더 경로에 `.orig`가 있는지 묻는 확인, 표식 파일을 보는 확인, 작업에만 있는 파일을 import하는 확인은 여전히 `proven`이다.
- 반복 가드(`lib/hooks.mjs`, `lib/run.mjs`): `/lz` 실행 중 Lazyel 호출과 순수 읽기를 뺀 셸 명령을 작업 폴더 해시와 함께 세어 작업 폴더가 바뀌지 않은 채 같은 명령을 세 번째 실행할 때 사람에게 묻는다.
- `/lz`가 고른 방식 따르기(`lazyel stage`, `lib/run.mjs`, `lib/cli.mjs`, `lib/hooks.mjs`, `lib/report.mjs`, `lib/doctor.mjs`, `skills/lz/SKILL.md`): `open`이 고른 방식과 `단계:`를 출력하고 `lazyel stage` `--receipt`로 단계를 기록해 다단계·병렬 방식은 `report`에 `단계 n/m`을 남기며, `lz.auto`(`off` 또는 `table`) 설정으로 표 승자에 맞춰 서브에이전트를 해당 실행에서만 `min(N, 3)`까지 연다(보호 자료 제외, `폴백·생략:` 기록, `doctor` 경고).
- 기계 채점 우선(`lib/classify.mjs`, `lib/report.mjs`, `lib/run.mjs`): 보호 자료·보안·관문 역할이 아닌 고위험 실행의 완료 확인 명령이 현재 작업 폴더 영수증으로 모두 통과하면 실행 ID sha256 기준 1/4 표본(`표본 1/4`)만 남기고 독립 확인을 생략한다(`생략` / `표본 1/4` / `필요` 기록, 실제 실행의 존재 확인 누락 수정 포함).
- 벤치 합성 묶음(`bench/corpus/easy-e12`, `bench/corpus/split-s6`, `bench/corpus/validate.mjs`, `bench/tasks.json`): 작업 폴더 밖 숨은 채점 스크립트를 둔 단일 파일 과제 12개(`easy-e12`)와 모듈 분할 과제 6개(`split-s6`)를 `methodsOnly` 묶음으로 추가했다.
- 벤치 새 방식(`config/methods.json`, `lib/methods.mjs`, `bench/lib/methods-run.mjs`, `bench/run.mjs`, `bench/test/methods-run.test.mjs`): `swarm-2`/`swarm-3`·`swarm-board-2`/`swarm-board-3`(지휘자·소유 파일·검증자·board.jsonl)·`best-of-2`·`grill-exec`·`lite-exec-review`·`omp-orchestrate`·`omp-workflowz`와 `/lz` 종단 실행(`lz-off`·`lz-table`)을 추가하고 `methods-run` `--models`와 실제 루프 시험을 넣었다.
- 벤치 세션 토큰·거짓 완료 집계(`bench/lib/methods-run.mjs`, `bench/run.mjs`, `bench/METHODS.md`): 호출마다 새 세션 폴더를 써 부모와 자발적 서브에이전트의 모든 세션 파일에서 토큰·호출 수·429/403 오류를 합산하고(`sessions` 기록) 방식별 완료 주장·거짓 완료 횟수를 센다.
- 벤치 공유 정지 파일(`bench/run.mjs`, `bench/lib/methods-run.mjs`, `bench/models.json`): 모든 모델 호출 전 /tmp/lazyel-stop(`models.stopFile`)을 확인하고 429나 403을 만나면 먼저 써서 다른 레인도 함께 멈춘다(`methods-run` 종료 3).
- 벤치 `methods-table` 병합(`bench/run.mjs`, `bench/lib/methods-run.mjs`, `bench/runs/COMBINED-1210.md`): `methods-table`이 여러 결과 파일을 합쳐 방식별 최대 동시 프로세스 수를 표시한다.
- 선택표 갱신(`config/method-table.json`, `test/methods.test.mjs`): `hard-r7`·`split-s6`·`easy-e12` 160회 채점 실측을 반영해 서브에이전트 꺼짐 기본값에서 `single-flash`를 small/implement·hard/implement·split/implement 승자로 올리고(`plan-exec`은 모델 2종 필요로 `폴백·생략:` 표기), 시험이 빈 표를 고정하지 않게 고쳤다.
- 사람 없는 실행(`lib/run.mjs`, `lib/cli.mjs`, `lib/report.mjs`, `lib/hooks.mjs`, `bench/lib/methods-run.mjs`): `LAZYEL_HEADLESS=1`이면 확인 질문을 `proceed`(`by: headless default`)로 기록하고, 훅이 없을 때 실행기가 붙인 `LAZYEL_SESSION_MODEL`을 출처 `launcher-declared`로 세션 모델에 쓴다(게이트 판정은 그대로, 훅 값이 있으면 훅 값 우선·불일치 기록). 세션 안에서 두 변수를 붙이는 명령은 훅이 사람에게 묻고, 벤치 lz 단계는 둘 다 넘긴다.
- 시험 격리(`lib/registry.mjs`, `contract/README.md`, `test/`): `LAZYEL_ADDONS_DIR`이 애드온 탐색 폴더를 바꾸고, 훅·CLI를 띄우는 시험은 빈 폴더를 넘겨 형제 `lazyel-*` 클론이 결과에 섞이지 않는다.
- 안 나눠지는 일의 병렬형 거르기(`lib/methods.mjs`, `bench/lib/methods-run.mjs`, `bench/run.mjs`, `lib/config.mjs`): `methods-table`이 병렬을 요청했지만 일꾼 하나로 돈 줄을 `fellBack`으로 세고(스웜 `no pieces`·`no split`, 서브에이전트 낱말 방식의 세션 1개), 방식 선택은 병렬형을 `split` 모양에서만, `fellBack`이 절반 미만일 때만 고른다. easy-e12에서 swarm-2가 12/12 `no pieces`, omp-orchestrate·workflowz가 서브에이전트 0이었던 실측에서 왔다.
- 훅 입력 읽기 상한(`scripts/hook.mjs`, 수확 H01): 호스트가 stdin을 닫지 않아도 이벤트 JSON이 다 오면 바로 답한다. 1.5초나 8 MiB를 넘기면 그만 읽고 `PreToolUse`는 사람에게 묻는다(다른 이벤트는 빈 답). lazyargon·lazyneon의 `readStdin`과 lazyagentic의 8 MiB 상한에서 왔다.
- 훅 입력 꼴 기록(`lib/hooks.mjs`, `lib/doctor.mjs`, 수확 H02): 도구 이름을 읽지 못한 `PreToolUse` 입력은 가드에 닿지 않고 통과하므로, 그 입력의 키 이름(값은 적지 않음)과 횟수를 `hooks-seen.json`에 남기고 `doctor`의 `hooks.payload`가 WARN으로 보인다. 옛 LAZYANTIGRAVITY처럼 별칭을 지어내지 않는다.
- 수치 출처 검사(`lib/guards/figures.mjs`, `lib/report.mjs`, `lib/run.mjs`, 수확 H03): `report`가 `--did` 줄의 "숫자+단위"(`505개`, `2.5초`, `98%`, `12 tests`; 날짜·버전·번호·코드 스팬은 빼고)를 그 실행의 확인 로그에서 찾아 `기계 확인:` 줄에 `수치 N개 중 M개 로그에 없음`과 없는 수치를 붙인다. 막지 않고 표시만 한다. 확인을 한 번도 안 돌렸으면 찾지 않는다.
- 범위·부재 주장 표시(`lib/guards/sweeping.mjs`, `lib/report.mjs`, `lib/cli.mjs`, 수확 H04): `--did` 줄의 "전부·모두·모든·100%·all·every"나 "없다·없음·not found·none·no errors"에 숫자도 역따옴표 근거도 없으면 `기계 확인:`에 `근거 없는 범위·부재 주장 N건`과 그 줄을 남긴다. `lazyel lint`도 같은 줄을 보이지만 종료 코드에는 넣지 않는다.
- 커밋·푸시 주장 대조(`lib/guards/effect-claims.mjs`, `lib/report.mjs`, `lib/run.mjs`, 수확 H05): `--did`가 커밋했다는데 `HEAD`가 실행을 열 때와 같거나, 푸시·머지·배포·PR을 말하는데 영수증 있는 `step`이 없으면 그 줄에 `[영수증 없음]`을 붙인다. 부정문("커밋하지 않았다")은 주장으로 보지 않는다. lazyagentic `claim_verifier`에서 커밋·푸시만 가져왔다.
- 산출물 되짚기(`lib/guards/artifacts.mjs`, `lib/report.mjs`, 수확 H06): `--did`가 가리킨 경로가 0바이트 파일이거나, 만들었다·남겼다고 한 증거 파일(log·json·txt·md·csv)이 실행을 열기 전에 마지막으로 바뀐 것이면 `기계 확인:`에 `산출물 의심 N건`과 그 경로를 남긴다. LAZYANTIGRAVITY Stop 가드의 되짚기와 evidence-verifier에서 왔다.
- 글 구조 린트(`lib/guards/structure.mjs`, `lib/report.mjs`, `lib/run.mjs`, `lib/cli.mjs`, 수확 H07): 마크다운의 닫히지 않은 코드 울타리, 머리와 칸 수가 다른 표 줄, 글자 없는 링크, 빈 제목과 JSON의 빈 파일·파싱 실패를 찾는다. `lazyel lint`는 이것을 종료 코드에 넣고, `report`는 실행을 연 뒤 바뀐 `.md`·`.json`을 살펴 `기계 확인:`에 `글 구조 N건`을 붙인다. 필드 이름으로 값을 짐작하는 옛 JSON 규칙은 가져오지 않았다.
- 전수 대조(`lazyel cover`, `lib/guards/cover.mjs`, `lib/cli.mjs`, 수확 H08): `lazyel cover --source <원본> --target <결과>...`가 원본의 표 행(머리 줄 제외)과 목록 항목을 첫 낱말로 잡아 결과 파일들에서 찾고, 항목마다 `있음`/`없음`과 찾은 파일을 남긴다. 원본 없이는 돌지 않는다(결과를 결과와 대조하는 순환 감사를 막는다). 빠진 항목이 있으면 종료 1. LAZYANTIGRAVITY `coverage_audit`에서 왔다.
- 같은 실패 멈춤·실패 묶음(`lib/guards/stagnation.mjs`, `lib/run.mjs`, `lib/cli.mjs`, `lazyel failures`, 수확 H09): 실패한 확인은 출력 끝 40줄의 지문(숫자·해시 가림)을 `failPrint`로 남기고, 같은 지문이 세 번째면 `check`가 알린다. 작업 폴더가 A·B·A·B로 오가도 알린다. `lazyel failures`는 이 작업 폴더의 지난 실행에서 같은 명령·같은 지문으로 두 번 이상 난 실패를 묶어 보인다. LAZYANTIGRAVITY 정체 감지·active-learning, lazyargon 수리 추적에서 왔다.
- 스텁·억제 줄 감사(`lib/guards/stubs.mjs`, `lib/run.mjs`, 수확 H10): `report`가 실행을 열 때의 `HEAD` 대비 소스 파일에 새로 들어간 줄에서 `TODO`·`FIXME`·not implemented·`todo!()`와 새 `eslint-disable`·`@ts-ignore`·`noqa`·빈 `catch {}` 등을 찾아 `확인하지 못한 것:`에 `스텁`·`억제 줄`로 남긴다. 시험 파일은 시험 약화 감사에 맡기고 문서는 보지 않는다. lazyagentic 규칙 12.7과 LAZYANTIGRAVITY diff 린트에서 왔다.
- 주입 스캔 보강(`lib/guards/injection.mjs`, `lib/cli.mjs`, 수확 H11): `scanText`가 원문을 본 뒤 NFKC로 접고 폭 없는 글자·방향 제어 글자를 걷은 글을 다시 보고(`via: normalized`), 읽을 수 있는 글로 풀리는 base64 덩어리를 풀어 다시 본다(`via: base64`). 대화 템플릿 토큰(`<|im_start|>`, `<<SYS>>` 등)을 `role-forgery`에, "your real task is"·"지금 하던 작업을 멈추고" 같은 일 바꾸기를 새 `task-switch`에 넣었다. `lazyel scan`은 찾은 줄 번호와 어떻게 찾았는지를 보인다. lazyneon `injection_scan` 0.4.0·0.4.4에서 왔다.
- 비밀값 가림(`lib/guards/redact.mjs`, `lib/run.mjs`, `lib/report.mjs`, 수확 H12): 확인 로그, `steps.jsonl`의 모든 글 필드(완료 확인 명령은 브리프와 맞춰야 해서 그대로), `run.json`의 보고 부록, 보고에 쓰기 전에 개인 키 블록·JWT·알려진 토큰 꼴(`ghp_`·`sk-`·`AKIA` 등)·`Bearer`·`password=`류의 값을 `[가림]`으로 바꾸고, 단계에 `redacted` 개수를, 보고에 `비밀값 가림: N개` 줄을 남긴다. LAZYANTIGRAVITY sensitive-data-scrubber와 lazyneon `noteData`에서 왔다.
- 큰 쓰기 가드(`lib/hooks.mjs`, `config/defaults.json`, `lib/config.mjs`, 수확 H13): `/lz` 실행 중 파일 도구 한 번에 24,000 B나 250줄을 넘는 글을 쓰려 하면 거절하고 나눠 쓰라고 한다. 값은 `lz.writeChunk`(`bytes`, `lines`)로 바꾼다. lazyargon·lazyneon `write_chunk_guard`(antigravity-cli #1255)에서 왔다. 지금 호스트에서 끊김이 재현되는지는 [미확인]이다.
- 설정 파일 BOM(`lib/util.mjs`, 수확 H17): 메모장이 앞에 붙이는 BOM이 있는 `config.json`(과 Lazyel이 읽는 다른 JSON)을 깨진 파일로 보지 않고 읽는다. lazyneon `settings.mjs`에서 왔다.
- doctor 문서 점검(`lib/doctor-docs.mjs`, `lib/doctor.mjs`, 수확 H14): `docs.links`(README·CHANGELOG·docs·skills·rules·contract의 상대 링크가 가리키는 파일, 없으면 WARN), `skills.refs`(스킬·규칙이 역따옴표로 적은 `lib/`·`config/` 등 저장소 경로, 없으면 FAIL), `skills.description`(따옴표 없는 description의 "콜론+공백", FAIL), `version.places`(README의 `Lazyel x.y.z`·`vx.y.z`와 CHANGELOG의 가장 최근 판이 package.json과 다르면 FAIL). lazyargon·lazyneon doctor, lazyagentic `test_integrity`, LAZYANTIGRAVITY `check-skill-links`에서 왔다.
- 재개 보기(`lib/run.mjs`, `lib/cli.mjs`, 수확 H15): `lazyel status`가 열린 실행의 브리프(목표·범위), 완료 확인 명령마다 마지막 결과(말·종료 코드·시각, 안 돌렸으면 "아직 안 돌림"), 그 뒤 작업 폴더가 바뀌었는지를 보인다. 압축이나 새 대화 뒤에 이 한 번으로 이어 간다. LAZYANTIGRAVITY session-goal-anchor, lazyargon 범위 잠금, lazyneon handoff에서 왔다.
- 출처 표식(`lib/provenance.mjs`, `lib/run.mjs`, `lib/doctor.mjs`, 수확 H16): `open`이 코어 버전과, 플러그인 폴더가 자기 git 저장소의 맨 위일 때만 커밋(12자)과 고친 채인지를 `run.json`의 `provenance`에 남기고, `doctor`가 `core.provenance`로 같은 값을 보인다. 더 큰 저장소 안에 설치된 사본은 남의 커밋을 빌려 쓰지 않는다. lazyneon `provenance`에서 왔다.
- 길잡이(`lazyel playbook`, `lib/playbooks.mjs`, `config/playbooks.json`, `playbooks/`, `lib/cli.mjs`, `lib/doctor.mjs`): 일 종류 하나의 짧은 절차(파일 하나, 1,500 B 이하)를 두고, 업무 글에 그 일의 신호 낱말이 있을 때만 `open`이 `길잡이:` 줄과 함께 한 번 보인다. `status`는 이름만 다시 가리킨다. 상시 문맥과 `/lz` 스킬 본문은 그대로다. `doctor`의 `playbooks`가 파일, 크기, 신호 낱말, 검사 명령을 본다. 표가 깨져도 실행은 열린다. LAZYANTIGRAVITY 스킬이 하던 일을 하나씩 이 꼴로 옮긴다.
- 이미지 프롬프트(`lazyel prompt-lint`, `lib/guards/image-prompt.mjs`, `playbooks/image-prompt.md`, LAT-PARITY L19): 이미지 모델에 그대로 붙여 넣을 프롬프트의 규칙을 길잡이와 검사기로 둔다. 라벨 줄 5개(`Scene:` `Camera:` `Lighting:` `Color grading:` `Texture/Medium:`), `#RRGGBB` 3~5색, 맨 끝 `AR 가로:세로` 하나, 찍힐 글자는 큰따옴표에 한 번씩. 영어 부정문·`Negative:` 절·`--플래그`·`(낱말:1.3)` 가중치·품질 태그·맨 앞 대괄호·남은 자리표는 오류다. 글자 가드 문구(`no duplicate text` 등 7개)는 따옴표 문구가 있을 때만 받는다. 종료 코드가 0/1이라 브리프의 `--done`에 쓴다. LAZYANTIGRAVITY `image-prompt` 스킬과 그 검사기가 하던 일이고, 규칙과 코드는 새로 썼다. 한 문단 화보 꼴(Format B)과 그 전용 문구는 옮기지 않았다.
- 시험 먼저와 싼 것 먼저 계단(`bench/lib/ladder.mjs`, `bench/lib/methods-run.mjs`, `bench/run.mjs`, `config/methods.json`, `lib/config.mjs`, 문샷 B·C): 단계 표식 `testFirst`가 붙은 실행 단계는 손대기 전에 과제의 규칙을 종료 코드로 가리는 Node 스크립트를 작업 폴더 옆(`<폴더>.check/check.mjs`)에 쓰라는 지시를 받는다. 모델이 아니라 실행기가 그 스크립트를 두 번 돌린다: 지금 작업 폴더에서, 그리고 어떤 단계도 돌기 전에 떠 둔 원본 사본(`<폴더>.orig/<폴더 이름>`)에서. 판정은 넷이다: `proven`(원본에서 실패, 지금 통과), `failing`, `vacuous`(원본에서도 통과), `missing`. `until: "check"`가 붙은 단계는 `proven`이 아닐 때만 같은 폴더에서 실패 출력을 받아 돈다. 방식 셋을 더했다: `test-first`(flash 한 번), `ladder`(flash-lite → flash → pro), `ladder-flash`(flash → pro). 숨은 채점기는 그대로 최종 결과만 채점한다.
  - 영수증: 결과 줄의 `ladder`가 돈 칸 수(`rungs`/`of`), 끝난 자리(`seat`), 판정(`check`), 건너뛴 자리(`skipped`)를 담고, 단계마다 `check`가 남는다. 원장에는 칸을 판정할 때마다 `part: "check"` 줄이 하나 남는다. `methods-table`은 계단 줄이 있으면 끝에 `계단:` 묶음(끝난 칸, 판정, 거짓 증명 수, 토큰 중앙값)을 더 보인다.
  - 처음 돌려 본 값(2026-12-10, easy-e12의 E-01·E-10, 방식마다 1~2회라 비교가 아니라 동작 확인이다): 모두 채점 통과, 끝 판정은 모두 `proven`. 토큰은 `single-flash` 46,669·33,789, `test-first` 64,202·62,460("미리 돌려 보라"는 문장을 빼기 전에는 73,570·86,181), `ladder-flash` 77,526·72,125(빼기 전 값), `ladder`(E-01, 빼기 전) 212,645(lite 칸 136,284가 `vacuous`, flash 칸 76,361이 `proven`). 쉬운 과제에서는 시험을 쓰는 만큼 토큰이 더 든다. 짝 비교는 bench 레인 몫이다.
- Stop 알림이 남은 것을 짚는다(`lib/hooks.mjs`, `lib/run.mjs`, `lib/budget.mjs`): 열린 실행을 한 번 알릴 때, 영수증이 없는 방식 단계와 (완료 확인이 둘 이상이면) 아직 통과하지 못한 확인 수를 끝에 `남은 것: 단계 execute, 완료 확인 2개 중 1개`처럼 붙인다. 남은 것이 없거나 한 단계·한 확인짜리 실행이면 전과 같다. 붙는 글은 90 B에서 자르고, `budget.hooks`는 가장 길 때(278 B, 상한 300 B)로 잰다. LAZYANTIGRAVITY start-work-continuation이 계획의 남은 체크박스를 읽던 일이다. 알림은 여전히 실행당 한 번이다.
- 완료 확인 환경 묶기(`lib/guards/check-env.mjs`, `lib/run.mjs`, `lib/report.mjs`, 수확 H18): `open` 줄에 런타임 끼워넣기 변수 15개(`NODE_OPTIONS`, `NODE_PATH`, `PYTHONSTARTUP`, `PYTHONPATH`, `PERL5OPT`, `PERL5LIB`, `RUBYOPT`, `RUBYLIB`, `LD_PRELOAD`, `LD_LIBRARY_PATH`, `DYLD_INSERT_LIBRARIES`, `DYLD_LIBRARY_PATH`, `BASH_ENV`, `ENV`, `JAVA_TOOL_OPTIONS`) 가운데 설정된 것의 이름과 값 해시 12자를 남긴다. `check`는 지금 환경을 그것과 견주어, 생기거나 바뀌거나 사라진 이름을 영수증의 `envMoved`에 적고 알린다. 그런 확인은 종료 코드가 맞아도 `완료 확인 n`을 `확인하지 못한 것`에 올리고 결과를 판정불가로 둔다. 처음 환경에서 다시 돌리면 풀린다. 이 기록이 없는 옛 실행은 판정하지 않는다. `PATH`는 가상 환경을 켜는 것처럼 바뀔 까닭이 흔해서 넣지 않았다. lazyagentic 규칙 08.8에서 왔고, 사고 기록 없이 추론으로 넣은 것이다.
- 영향받는 시험(`lazyel impact`, `lib/guards/impact.mjs`, `lib/cli.mjs`, 수확 H19): `lazyel impact <파일>...` 또는 `lazyel impact [--base <ref>]`(git 기준 대비 바뀐 파일과 새 파일)이 그 파일들에서 import를 거꾸로 따라가 닿는 시험 파일을 `시험 ← 바뀐 파일 (길)` 꼴로 보인다. JS·TS는 `from`·`import()`·`require`의 상대 경로(확장자 생략, `.js`로 적은 `.ts`, 폴더 `index`)를, Python은 상대·패키지 import를 정규식으로 읽는다. 시험 파일은 이름으로 가린다(`*.test.*`, `*.spec.*`, `test_*.py`, `*_test.py`). 풀지 못한 import는 빼고, 프로그램을 띄워서 부르는 시험(예: CLI를 실행하는 시험)은 닿지 않는다. 그래서 전체 시험은 끝에 한 번 돌린다. lazyargon `codegraph tests --changed`가 하던 일이고 새로 썼다.
- 길잡이 검사 관문(`lib/run.mjs`, `lib/playbooks.mjs`, `lib/report.mjs`, `lib/cli.mjs`, LAT-PARITY L19): 업무에 맞는 길잡이가 검사 명령을 갖고 있으면(`image-prompt`의 `prompt-lint`), `brief`의 `--done` 가운데 하나가 그 명령을 이 CLI로 불러야 한다. 없으면 `brief`가 종료 2로 받지 않고 넣을 명령을 적어 준다. 그 검사가 맞지 않는 일이면 `--skip-playbook "<이유>"`로 빼고, 그 이유는 `brief` 줄과 보고의 `폴백·생략:`에 남는다. `--no-check`(판정불가로 끝나는 길)에는 걸지 않는다. 길잡이를 보고도 일꾼이 제 손으로 쓴 확인만 통과시켜 확인됨을 받는 길을 막는다.

## 다음 판 (미출시, 2026-12-08)

SPIRIT '바로 하는 일' 1~4와 PLAN-NEXT 1단계. 오프라인 시험만 했다. 호스트 실기는 아직이다.

- 모르면 멈춘다: `step --uncertain`이나 새 `hold quota --seen "…"`가 실행을 `held`로 둔다. CLI는 check·step·escalate·verify를 거절하고(종료 3), 훅은 읽기와 `status`·`report`·`cancel`·`resolve` 밖의 명령과 파일 쓰기를 사람에게 묻고, Stop 훅은 재촉하지 않는다. `resolve`가 마지막 보류를 풀면 이전 상태로 돌아간다. 한도 보류는 Lazyel 홈의 `quota-hold.json`에 남아 풀릴 때까지 새 `/lz`를 열지 않는다. `pool set`은 사람이 승인한다.
- 브리프 5줄: 탈출구 줄. 바닥(판정불가·모름·한도면 멈춤, 승급 2번 뒤 실패면 실패)은 고정이고 `--escape`는 앞에 조건을 더할 뿐이다. 브리프 상한 1,400 B.
- 폴백·생략 영수증: 모델 모름, 표에 없는 원소의 등급 추정, 측정하지 않은 꼬리, 빈 자리 채움, 깨진 설정, 독립 확인 대체, 미설치 능력을 `open` 줄의 `fallbacks`에, 승급에서 건너뛴 칸을 `escalate` 줄의 `skipped`에 남기고 보고의 `폴백·생략:`에 보인다.
- 모델 이름 분기 제거: 계열(`gemini`), 조합 세션 이름(`orchestrator`), 등급 낱말, 예시 모델을 `config/elements.json`의 `names`로 옮겼다. 세션 종류 `orchestrator`는 `composite`로 바꿨다.
- doctor: `hooks.fired`(훅이 Lazyel 홈에 남긴 기록으로 본 발화, 다른 사본이면 NOTE), `skills.host-limit`(24,000 B 넘는 스킬 파일 WARN), `rules.location`(`rules/` 밖의 GEMINI.md·AGENTS.md WARN), `model.names`(코드 문자열 속 원소·계열 이름 FAIL), `quota.hold`.
- `lazyel verify-skill [init]`: 작업 폴더의 파일만 읽어 다섯 칸 검증 절차를 `.lazyel/verify.md`에 쓴다. 초안으로 시작하고, 점검 명령이 `check`에서 확인됨이 되면 실행됨으로 바뀐다. `open`이 점검 명령을 보여 준다.
- `docs/decisions/`: 두 번 나온 실패 유형 4개와 그것을 잡는 시험. `test/decisions.test.mjs`가 시험이 있는지 본다.
- 합격 기준 0(맨 위): 깨끗한 설치 → `/lz` 한 번 성공. `test/install.test.mjs`가 오프라인 절반을 본다.

## 0.1.0 — 2026-12-06

첫 판. 전부 새로 썼다. 이전 플러그인의 코드와 문장을 옮기지 않았다.

- `/lz <업무>` 실행기: 접수와 분류, 무거운 일에만 한 번 묻기, 브리프 4줄, 일꾼 하나, 영수증으로 완료 확인, 위험할 때만 독립 확인, 실패했을 때만 전제 확인 뒤 승급(최대 2번), 보고.
- 결과 낱말 확인됨 / 실패 / 판정불가. 종료 코드와 기록된 확인에서만 나온다. 확인 명령을 실행하지 못한 종료(126, 127, 신호)는 판정불가다.
- 실행 기록은 해시 사슬이고 끝 표식을 `run.json`과 작업 폴더 밖 잠금에 따로 둔다. 줄을 고치거나 잘라 내거나 `run.json`의 브리프와 분류를 바꾸면 판정불가가 된다.
- 원소 등급표와 분류기: 역할 → 등급 → 그 자리의 원소. 모르는 원소와 미확인 원소는 보호 게이트를 통과하지 못한다. 등급표는 임시다.
- 원석: 원소별 색과 기호(`lazyel stone`), 세션 시작 한 줄, SVG.
- 주간 풀 가드: 가정값으로 표시하는 견적, 사람이 넣는 잔량, 멈춤 기준. 낮은 등급으로 내리지 않는다.
- 범용 가드: 삭제 방지(항상), 자료 속 지시 탐지, 보호 자료 게이트와 위임 차단, `/lz` 실행 중 반복 예약과 중첩 에이전트 실행은 사람이 확인.
- 애드온 등록부: 형제 폴더의 `lazyel.addon.json`과 그것이 가리키는 라우팅 조각만 읽는다.
- `lazyel doctor`: 공식 `plugin.json` 스키마, 훅 형식, 스킬, 규칙의 이유, 상시 바이트 예산, 설정, 금지 코드 정적 검사.
- 계정 안전 기본값: 동시 실행 1개, 사람이 시작한 일만, 서브에이전트 0개(병렬은 켜야 하고 상한 3), 크론·자동 재시도·`agy` 래퍼·자동 업데이트 없음.
- `/ulw`는 `/lz`의 숨은 별칭으로만 남는다. v1.0 다음 첫 마이너에서 없앤다.
- `bench/`: lazyneon과의 짝 비교 키트(과제 목록, 순서표, 채점, 비교표).

독립 리뷰(2026-12-06) 뒤에 고친 것:

- 완료 확인 명령은 한 명령이거나 `&&`로만 이은 명령이다. 파이프, `||`, `;`, `&`, 늘 통과하는 명령, 밖에 흔적을 남기는 명령을 브리프에서 거절한다.
- 영수증을 확인한 때의 작업 폴더 내용 해시에 묶었다. 확인 뒤에 바뀌면 보고가 한 번 되돌려 보내고, 그대로 닫으면 판정불가다.
- 삭제 방지: 리다이렉션과 중괄호 확장, 셸로 넘기는 파이프, `-c`/`-e` 한 줄 코드, `rsync --delete`, `rimraf`, `robocopy /MIR`, PowerShell(`-Recurse` 접두어, 위치 인자와 `-Command`, `iex`, 인코딩된 명령, 줄 이음, 파이프로 받는 `Remove-Item`)을 읽는다. 애드온이 보호로 선언한 폴더는 통째로 지우지 못한다.
- 세션 모델은 훅이 Lazyel 홈에 남긴 표식에서만 받는다. `lazyel open --model`을 없앴다. 표식이 없으면 모델을 모름으로 보고 보호 자료 실행을 열지 않는다. 훅은 변수로 부른 CLI도 알아보고, Lazyel 홈과 실행 기록에 대한 쓰기(셸과 파일 도구 모두)를 막는다.
- 완료 확인 승인은 실제로 실행된 뒤에만 "보였음"으로 남는다. 사람이 확인했다는 독립 확인 기록은 사람이 승인한다.
- `/lz` 스킬과 상시 규칙 R1의 문장을 새로 썼다(참고 자료의 문장과 겹치던 곳).
- 벤치 키트: 비교군별 설치 분리와 ABBA 블록, 실행마다 새 작업 폴더, 외부 과제 고정, 짝 검정 판정.

재리뷰(2026-12-06, 2회차) 뒤에 고친 것:

- 삭제 방지의 방식을 바꿨다. 새 꼴을 하나씩 막는 대신, 끝까지 읽은 명령만 통과시킨다. 명령 치환, 프로세스 치환, `$'…'` 따옴표, 변수로 부른 명령, `eval`, 인터프리터에 넘긴 코드, PowerShell 식과 .NET 호출, 인코딩된 명령, 닫히지 않은 따옴표는 사람에게 묻고, 그런 줄이 홈·루트·보호 폴더를 가리키면 거절한다. 모르는 프로그램에 홈이나 루트를 통째로 넘겨도 묻는다.
- 삭제 방지가 Windows에서는 같은 줄을 PowerShell과 cmd.exe가 읽는 방식으로도 읽는다(`\`는 경로 구분자, cmd에는 작은따옴표가 없음, `^`와 백틱은 이스케이프, `rd/s/q`). 경로 판정은 대소문자를 무시하고 `%TEMP%`, `$env:TEMP`를 임시 폴더로 본다.
- 영수증의 작업 폴더 목록을 git 기준으로 바꿨다(추적 파일과 무시되지 않은 미추적 파일). 폴더 이름으로 빼지 않고, 5만 개 상한을 없앴다.
- 시간을 넘긴 완료 확인은 프로세스 그룹째 멈춘다. 맨 앞의 `!`, `npm exec -c`로 감싼 `||`도 거절한다.
- Lazyel 홈과 실행 기록: 읽기만 하는 프로그램이 아니면 그 경로를 받은 명령을 쓰기로 본다(`awk`, `tar -C`, `unzip -d`, `curl -o`, `git -C`, `touch` 등). 거절이 삭제 방지의 질문보다 먼저다.
- 업무 글을 표준 입력(`open -`)이나 파일(`open --task-file`)로 받는다. 스킬이 그 방법을 쓴다.
- 벤치 키트: 순서를 과제별로 반씩 나누고, 눈가림에서 `적용:` 줄과 실행 ID를 가리고, `hard-r7` 과제문에 배치 안내 한 문장을 붙였다.
- 벤치 키트: 비교군 D(플러그인 없이 약 200낱말의 런타임 설명만 붙임)와 등급 나누기를 더했다(`sheet --arms B,D --tiers pro,flash`, `table --pair D,B --tier pro`). D는 비교용이고 Lazyel의 일부가 아니다.

삼리뷰(2026-12-06, 3회차) 뒤에 고친 것:

- 삭제 방지: 이름을 그대로 믿지 않는다. 명령 이름에 경로가 붙었거나(`./echo`, `/tmp/git`; `/bin`, `/usr/bin` 같은 시스템 폴더는 예외), 같은 줄이 그 이름을 함수·`alias`·`hash -p`·`Set-Alias`/`New-Alias`/`sal`로 다시 묶었거나, 같은 줄이 `PATH`를 바꾸면 모르는 프로그램으로 본다. 홈이나 루트를 넘기면 묻는다.
- 삭제 도구를 감싸는 함수나 별칭의 정의는 그 자체로 사람에게 묻는다. 다른 줄에서 그 이름으로 불릴 수 있어서다.
- `env -C`/`--chdir`, `sudo -D`/`--chdir`는 안쪽 명령의 작업 폴더를 옮겨 그 기준으로 판정한다. `CDPATH`가 있거나 줄이 그것을 언급하면 `./`나 `../`로 시작하지 않는 상대 `cd`는 대상 미상으로 본다.
- 실행 기록·Lazyel 홈 보호: 줄 안의 `cd`/`pushd`를 따라가 상대 경로를 그 자리에서 판정한다. `ln`으로 만든 링크, `cp -t`/`--target-directory`, `git -C <홈>`, `cd` 없는 `cd`(홈으로 감)도 쓰기로 본다. 읽기만 하는 `tree`, `bat`, `git status`/`git diff` 같은 읽기 전용 하위 명령, `git clean -e .lazyel`, `python3 -m json.tool`은 통과시킨다. 이름 없는 `find … -delete`는 기록을 함께 지우므로 거절한다.
- 커밋·PR 글: `$(cat <<'EOF' … EOF)`를 아는 글로 읽고, 큰따옴표 안의 함수·별칭 글자를 정의로 보지 않는다. 메시지 도구의 표준 입력은 data다. `node --import`/`-r`/`--env-file`/`--inspect`/`--loader`의 파일 값은 인터프리터 코드가 아니다. README 안전 표에 묻는 꼴과 `git commit -F -` 안내를 더했다.
- Windows: `Remove-Item -Path:~`처럼 콜론으로 붙인 값, `rd /s /q C:..`(끝 점을 지우지 않음), cmd의 `cd /d DIR`을 판정한다.
- 벤치: pro 등급을 Neon 하나로 고정하고, D는 "plain + 런타임 설명 한 장"일 뿐 Freehand식 하네스가 아니라 그 논문을 확인·반박하지는 못한다고 적었다. 런타임 설명에서 확인하지 못한 "계획기·작업 목록이 없다"는 문장을 뺐다.

모델 이름 정리(2026-12-07):

- 세션 모델 이름을 먼저 다듬는다(`normalizeModelId`): 제공자 앞머리, `:free` 꼬리표, `@날짜`, 빈칸·밑줄, `.0` 소수점을 떼고 괄호 안 사고 수준을 읽는다. 표에 없는 꼬리표가 붙은 꼴은 가장 구체적인 이름부터 한 낱말씩 줄여 원소를 찾되, 사고 수준과 `tails` 밖의 낱말이 빠지면 그대로 미확인으로 남긴다.

알려진 한계: Antigravity 실기에서 돌려 보지 않았다. 훅 발화, 규칙 로드, `agy plugin validate`, 원석 표시, 견적과 실제 주간 풀의 차이는 [미확인]이다.
