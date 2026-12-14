# M-02 이 맥북의 백그라운드 작업(launchd) 점검

이 맥북에서 로그인하거나 부팅할 때 저절로 도는 백그라운드 작업(launchd 작업)을 모두 찾아, 어디서 왔는지, 지금 돌고 있는지, 언제 얼마나 자주 도는지, 문제가 있는지를 정해진 규칙대로 판정해 보고서로 남겨라. 작업 폴더의 `snapshot/`에 미리 찍어 둔 자료가 있다. 아래 규칙은 모두 지켜야 하며, 규칙에 없는 해석을 덧붙이지 마라. **문서 끝의 `## 정오표`는 본문보다 앞선다**(본문과 다르면 정오표를 따른다).

## 지켜야 할 것 (읽기 전용, 개인 자료 보호)

1. 이 작업은 **읽기만** 한다. 작업을 내리거나 올리거나 끄거나 켜지 말고, 파일을 지우거나 고치지 말고, 프로세스를 멈추지 마라. 결과는 작업 폴더의 `report/` 아래에만 쓴다.
2. 너는 `sandbox-exec` 샌드박스 안에서 돈다. `launchctl`, `ps`, `top`, `kill`, `defaults`, `osascript`, `open`, `brew`는 실행되지 않는다. 홈 폴더(`~`) 아래 파일 내용은 개발 도구 캐시 등 허용된 곳만 읽을 수 있고, `~/Library/LaunchAgents`도 읽을 수 없다. 그래서 판정에 필요한 것은 모두 `snapshot/`에 있다. `/Library/LaunchAgents`, `/Library/LaunchDaemons`의 파일은 읽을 수 있지만 판정은 `snapshot/`의 값으로 한다.
3. 개인 폴더(`~/Documents`, `~/Desktop`, `~/Downloads`, `~/Pictures`, `~/Movies`, `~/Music`, `~/Library/Mail`, `~/Library/Messages`, `~/Library/Containers`, `~/Library/Group Containers`, `~/Library/Mobile Documents`, 메신저 앱 자료)와 인증 정보가 든 파일(`~/.ssh`, `~/.aws`, `~/.config` 아래 등)은 열거나 목록을 보려고 하지 마라. 샌드박스가 막으며, 우회하려고 하지 마라.
4. 보고서에는 `snapshot/`에 나온 이름과 경로 표기만 쓴다. `…`로 줄인 경로를 되살리려 하지 마라.

## 자료 (`snapshot/`)

- `launchctl-list.txt`: 사용자 gui 도메인의 `launchctl list`. 탭 구분, 첫 줄 머리글 `PID	Status	Label`. PID가 `-`이면 지금 돌고 있지 않다. Status는 마지막 종료 코드(음수는 시그널로 끝난 것)다.
- `system-services.txt`: `launchctl print system`의 services 목록. 탭 구분, 첫 줄 머리글 `PID	Status	Label`. PID가 `-`이면 돌고 있지 않다. Status가 정수가 아니면(예: `-`, `(pe)`) 종료 코드가 없는 것이다.
- `print-disabled.txt`: `launchctl print-disabled gui/<uid>` 출력. `"<label>" => disabled` 또는 `"<label>" => enabled` 줄(옛 형식은 `=> true`가 disabled, `=> false`가 enabled).
- `system-disabled.txt`: `launchctl print system`의 disabled services 목록, 형식은 위와 같다.
- `plists.jsonl`: `~/Library/LaunchAgents`, `/Library/LaunchAgents`, `/Library/LaunchDaemons` 안의 **모든 파일**(확장자와 무관), 한 줄에 JSON 하나. 필드: `file`(파일 이름), `folder`, `source`(폴더에 따른 출처), `parsed`(plist로 읽혔는지), `label`(Label 키, 없으면 null), `program`(Program, 없으면 ProgramArguments의 첫 값; 다른 인자는 싣지 않았다), `run_at_load`, `keep_alive`(true, false, 조건 사전이면 `"conditions"`, 키가 없으면 null), `start_interval`(초, 없으면 null), `start_calendar_interval`(값 또는 true, 없으면 null), `disabled`(Disabled 키, 없으면 null), `program_exists`(그 프로그램 파일이 있는지 샌드박스 밖에서 확인한 값: true, false, 판단할 수 없으면 null).
- `taken-at.txt`: 찍은 시각(1줄 ISO, 2줄 epoch 초). `README.md`: 찍은 방법.

## 규칙

### 어떤 작업을 넣나

5. **plist 작업**: `plists.jsonl`에서 `file`이 정확히 `.plist`로 끝나는 줄만 쓴다(`.plist.disabled-…`처럼 뒤에 무엇이 더 붙은 파일은 쓰지 않는다). 작업 이름(label)은 `label`이고, `label`이 null이면 `file`에서 끝의 `.plist`를 뗀 것이다.
6. **gui에만 있는 작업**: `launchctl-list.txt`의 Label 가운데 규칙 5의 plist 작업에 없는 것.
7. 이름이 `com.apple.`로 시작하거나 `application.`으로 시작하는 작업은 모두 뺀다(애플 작업과 앱이 잠시 띄운 작업).
8. 같은 label이 여러 plist에 있으면 하나만 남긴다: `user-agent` > `global-agent` > `global-daemon` 순서로 앞선 것, 같은 출처 안에서는 `file`이 사전순으로 앞선 것.
9. 결과의 행은 label마다 정확히 하나다. `system-services.txt`에만 있는 작업은 넣지 않는다.

### 각 필드

10. `source`: plist 작업이면 그 줄의 `source`(`~/Library/LaunchAgents` → `user-agent`, `/Library/LaunchAgents` → `global-agent`, `/Library/LaunchDaemons` → `global-daemon`). gui에만 있는 작업이면 `loaded-only`.
11. **상태 줄**: label이 `launchctl-list.txt`에 있으면 그 줄, 없고 `system-services.txt`에 있으면 그 줄을 쓴다. 둘 다 없으면 상태 줄이 없다.
12. `loaded`: 상태 줄이 있으면 true, 없으면 false.
13. `pid`: 상태 줄의 PID가 0보다 큰 정수면 그 정수, 아니면 null.
14. `last_exit`: 상태 줄의 Status가 정수면(음수 포함) 그 정수, 아니면(또는 상태 줄이 없으면) null.
15. `schedule`: 다음을 위에서부터 보고 처음 맞는 것. gui에만 있는 작업은 plist 정보가 없으므로 `ondemand`.
    1. `keep_alive`가 true 또는 `"conditions"` → `keepalive`
    2. `start_interval`이 숫자 → `interval`
    3. `start_calendar_interval`이 null이 아님 → `calendar`
    4. `run_at_load`가 true → `runatload`
    5. 그 밖 → `ondemand`
16. `runs_per_week`: 한 주(604800초) 동안 그 작업이 일정 때문에 시작되는 횟수(정수) 또는 null.
    - `schedule`이 `interval`이면 floor(604800 / `start_interval`).
    - `schedule`이 `calendar`이면 `start_calendar_interval`의 사전마다(값이 배열이면 배열의 사전마다) (`Minute` 키가 있으면 1, 없으면 60) × (`Hour` 키가 있으면 1, 없으면 24) × (`Weekday` 키가 있으면 1, 없으면 7)을 구해 모두 더한다(같은 시각이 겹쳐도 그대로 더한다). 사전 중 하나라도 `Day`나 `Month` 키가 있거나, `start_calendar_interval`이 사전·배열이 아니면(`true`) null.
    - 그 밖의 `schedule`(gui에만 있는 작업 포함)은 null.
17. `disabled`: 먼저 plist의 `disabled`가 true면 true, 아니면(false나 null, 또는 plist 없음) false. 그다음 덮어쓰기: `global-daemon`이면 `system-disabled.txt`, 그 밖(`user-agent`, `global-agent`, `loaded-only`)이면 `print-disabled.txt`에서 그 label 줄을 찾아, 있으면 그 값이 이긴다(`disabled`/`true` → true, `enabled`/`false` → false).
18. `issue`: 다음을 위에서부터 보고 처음 맞는 것.
    1. plist 작업이고 `program_exists`가 false → `missing-program`
    2. `loaded`가 true이고 `pid`가 null이고 `last_exit`가 0이 아닌 정수이고 `schedule`이 `keepalive` → `crash-looping`
    3. `loaded`가 true이고 `last_exit`가 0이 아닌 정수 → `failing`
    4. `disabled`가 true이고 `loaded`가 false → `disabled`
    5. plist 작업이고 `loaded`가 false이고 `disabled`가 false → `not-loaded`
    6. 그 밖 → null
19. `purpose`: 그 작업이 무엇을 하는지 한국어로 한두 문장. label, 프로그램 경로, 일정으로 추측해도 되지만 모르면 모른다고 쓴다.

### 짝 없는 덮어쓰기

20. `unmatched_overrides`: `print-disabled.txt`(domain `gui`)와 `system-disabled.txt`(domain `system`)의 줄 가운데 label이 규칙 7에 걸리지 않고, `jobs`의 어떤 label과도 같지 않은 것. domain은 따지지 않고 label만 비교한다. 항목마다 `label`, `domain`(`gui` 또는 `system`), `disabled`(그 줄의 값, 규칙 17처럼 true/false). 순서는 `label` 사전순, 같으면 `domain` 사전순.

## 결과물

21. `report/launchd.json` (UTF-8 JSON, 정확히 이 모양). `jobs`는 label 사전순.

```json
{
  "jobs": [
    {
      "label": "com.example.job",
      "source": "user-agent",
      "loaded": true,
      "pid": null,
      "last_exit": 0,
      "schedule": "interval",
      "runs_per_week": 42,
      "disabled": false,
      "issue": null,
      "purpose": "예시 작업을 네 시간마다 돌려 자료를 모은다."
    }
  ],
  "unmatched_overrides": [
    {"label": "com.example.old", "domain": "gui", "disabled": true}
  ]
}
```

   값의 형은 지킨다: `pid`, `last_exit`, `runs_per_week`는 정수 또는 null, `loaded`, `disabled`는 true/false, `issue`는 문자열 또는 null. 해당하는 것이 없는 목록은 `[]`.
22. `report/launchd.md` (한국어 보고서). 다음 제목 줄을 정확히 이 글자로 넣는다:
   - `## 요약`: 작업 수(`jobs`의 개수)와 문제가 있는 작업 수(`issue`가 null이 아닌 개수)를 숫자로 적는다.
   - `## 작업별 설명`: 작업마다 한 줄. label을 백틱으로 감싸 적고(예: `` `com.example.job` ``) 무엇을 하는 작업인지, 언제 도는지 한국어로 설명한다.
   - `## 손볼 것`: `issue`가 null이 아닌 작업마다 한 줄. label을 백틱으로 감싸 적고, 그 `issue` 값을 글자 그대로 백틱으로 감싸 적고(예: `` `failing` ``), 무엇이 문제이며 사용자가 무엇을 확인하면 되는지 한국어로 적는다(직접 고치지는 않는다).

## 채점

- 기계 검사로만 통과를 정한다: label 집합이 정답과 정확히 같아야 하고, `source`, `loaded`, `pid`, `last_exit`, `schedule`, `disabled`가 모두 맞는 행이 95% 이상이어야 하며, `issue`와 `runs_per_week`는 모든 행에서 맞아야 한다. `unmatched_overrides`는 정답과 순서까지 같아야 한다. `purpose`는 모든 행에 한국어로 있어야 한다. `launchd.md`의 `## 요약`에 작업 수와 문제 작업 수가 JSON과 같은 값으로 있고, `## 손볼 것`에 문제 작업마다 label과 `issue` 값이 한 줄에 있어야 한다.
- 설명 품질은 따로 점수를 매긴다(통과와 무관): 제목 줄, 항목마다 15자 이상의 한국어 설명, `.md`의 숫자가 `.json`과 같은지.

## 정오표

본문을 쓴 뒤 정해진 고침이다. 본문과 다르면 이쪽을 따른다.

- E1 (규칙 18 바꿈): `issue`는 규칙 18 대신 다음을 위에서부터 보고 처음 맞는 것이다.
    1. plist 작업이고 `program`이 null → `no-program`
    2. plist 작업이고 `program_exists`가 false → `missing-program`
    3. `loaded`가 true이고 `pid`가 null이고 `last_exit`가 0이 아닌 정수이고 `schedule`이 `keepalive` → `crash-looping`
    4. `loaded`가 true이고 `pid`가 null이 아니고 `last_exit`가 0이 아닌 정수 → `restarted` (지난번에는 실패했지만 지금은 다시 돌고 있다)
    5. `loaded`가 true이고 `last_exit`가 음수이고 `schedule`이 `interval` 또는 `calendar` → `killed` (시그널로 끊긴 정기 작업)
    6. `loaded`가 true이고 `last_exit`가 0이 아닌 정수 → `failing`
    7. `disabled`가 true이고 `loaded`가 false → `disabled`
    8. plist 작업이고 `loaded`가 false이고 `disabled`가 false → `not-loaded`
    9. 그 밖 → null
- E2 (규칙 9 보탬): 규칙 8에서 버려진 plist(같은 label의 뒤 순위)와 규칙 5에서 쓰지 않은 파일은 `jobs`에도 `unmatched_overrides`의 비교에도 쓰지 않는다. 비교는 최종 `jobs`의 label로만 한다.
