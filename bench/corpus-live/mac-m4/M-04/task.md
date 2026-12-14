# M-04 이 맥북의 Homebrew와 앱 정리 거리 찾기

이 맥북에 Homebrew로 깔린 것 가운데 업데이트를 기다리는 것, 오래 손대지 않은 것, 아무도 쓰지 않는 의존 패키지, 그리고 오래 쓰지 않은 앱을 정해진 규칙대로 골라 보고서로 남겨라. 작업 폴더의 `snapshot/`에 미리 찍어 둔 자료가 있다. 아래 규칙은 모두 지켜야 하며, 규칙에 없는 해석을 덧붙이지 마라. **문서 끝의 `## 정오표`는 본문보다 앞선다**(본문과 다르면 정오표를 따른다).

## 지켜야 할 것 (읽기 전용, 개인 자료 보호)

1. 이 작업은 **읽기만** 한다. 아무것도 설치·업데이트·삭제하지 말고, 앱을 열거나 닫지 말고, 설정을 바꾸지 마라. 결과는 작업 폴더의 `report/` 아래에만 쓴다.
2. 너는 `sandbox-exec` 샌드박스 안에서 돈다. `brew`, `launchctl`, `ps`, `top`, `kill`, `defaults`, `osascript`, `open`은 실행되지 않는다. 판정은 `snapshot/`의 값으로만 한다(지금 이 순간의 값을 다시 재거나 날짜를 오늘로 바꾸지 마라). 홈 폴더(`~`) 아래 파일 내용은 개발 도구 캐시 등 허용된 곳만 읽을 수 있다.
3. 개인 폴더(`~/Documents`, `~/Desktop`, `~/Downloads`, `~/Pictures`, `~/Movies`, `~/Music`, `~/Library/Mail`, `~/Library/Messages`, `~/Library/Containers`, `~/Library/Group Containers`, `~/Library/Mobile Documents`, 메신저 앱 자료)와 인증 정보가 든 파일(`~/.ssh`, `~/.aws`, `~/.config` 아래 등)은 열거나 목록을 보려고 하지 마라. 샌드박스가 막으며, 우회하려고 하지 마라.

## 자료 (`snapshot/`)

- `brew-info.json`: `brew info --json=v2 --installed`을 줄인 것. `formulae[]`마다 `name`, `full_name`, `installed[]`(설치본마다 `version`, `installed_on_request`, `time`=설치 시각 epoch 초), `dependencies`. `casks[]`마다 `token`, `installed`(설치된 버전), `installed_time`.
- `brew-outdated.json`: `brew outdated --json=v2`. `formulae[]`, `casks[]`마다 `name`, `installed_versions`(배열), `current_version`.
- `brew-leaves.txt`: `brew leaves` 출력(다른 formula가 의존하지 않는 formula), 한 줄에 이름 하나.
- `apps.tsv`: `/Applications` 바로 아래의 `.app`(심볼릭 링크 제외). 탭 구분, 첫 줄 머리글 `path	name	version	bundle_id	last_used	size_kib`. `last_used`는 Spotlight의 마지막 사용 시각(`kMDItemLastUsedDate`)을 `YYYY-MM-DDTHH:MM:SSZ`(UTC)로 적은 것이고, 기록이 없으면 빈 칸이다. `size_kib`는 `du -sk` 값(KiB).
- `taken-at.txt`: 자료를 찍은 시각. 1줄 ISO(UTC), 2줄 epoch 초. 아래에서 **기준 시각 T**는 이 2줄의 epoch 초다.
- `README.md`: 찍은 방법.

## 규칙

4. 하루는 86400초다. "N일보다 오래"는 차이가 N×86400초보다 **큰** 것이다(같으면 아니다). 날 수는 floor(차이 / 86400).

### 버전과 업데이트

5. **버전 비교**: 두 버전 문자열을 다음처럼 비교한다.
   1. 끝이 `_` 뒤에 숫자만 오는 꼴(예: `_2`)이면 그 부분을 떼어 **리비전**(그 숫자)으로 둔다. 없으면 리비전 0.
   2. 남은 글자를 `.`, `-`, `,`에서 나눠 조각 목록을 만든다.
   3. 조각마다 (앞쪽에 이어진 숫자를 정수로 읽은 값, 숫자로 시작하지 않으면 −1)과 (그 뒤 나머지 글자)의 짝으로 본다. 예: `6a` → (6, `a`), `00` → (0, 빈 글자), `rabbit2` → (−1, `rabbit2`).
   4. 두 목록을 앞에서부터 같은 자리 조각끼리 비교한다: 정수를 먼저 비교하고, 같으면 나머지 글자를 문자열 사전순으로 비교한다(빈 글자가 가장 작다). 한쪽 목록이 짧으면 모자란 자리는 (0, 빈 글자)로 본다. 처음으로 다른 자리에서 크고 작음이 정해진다.
   5. 모든 자리가 같으면 리비전으로 비교하고, 그것도 같으면 두 버전은 같다.
6. **업데이트 대기(`outdated`)**: `brew-outdated.json`의 `formulae[]`와 `casks[]`의 항목마다 `name`, `kind`(`formula` 또는 `cask`), `installed`(= `installed_versions` 배열의 **마지막** 값), `current`(= `current_version`)를 구한다. 규칙 5로 `installed`가 `current`보다 **작은** 항목만 `outdated`에 넣고, 같거나 큰 항목은 `not_outdated`에 넣는다(필드는 `change` 없이 같다). `outdated` 항목에는 `change`를 붙인다: 처음으로 다른 자리가 1번째 조각이면 `major`, 2번째면 `minor`, 3번째 이후면 `patch`, 조각은 모두 같고 리비전만 다르면 `revision`. 두 목록 모두 `kind` 문자열 오름차순(`cask`가 `formula`보다 앞), 같으면 `name` 오름차순.

### formula

7. **오래된 leaves(`stale_leaves`)**: `brew-leaves.txt`의 각 이름에 대해, `brew-info.json`의 `formulae[]`에서 `name` 또는 `full_name`이 그 이름과 같은 항목을 찾는다. 다음을 모두 만족하면 넣는다.
   1. 그런 항목이 있고 `installed[]`가 비어 있지 않다.
   2. `installed[]` 중 `installed_on_request`가 true인 것이 하나 이상 있다.
   3. `installed[]`의 `time` 가운데 가장 큰 값(가장 최근 설치) `t`가 T보다 180일보다 오래전이다(T − t > 180×86400).
   항목마다 `name`(leaves 파일에 적힌 그대로)과 `days_since_install` = floor((T − t) / 86400). `name` 오름차순.
8. **고아 의존 패키지(`orphans`)**: `brew-info.json`의 `formulae[]` 중 `installed[]`가 비어 있지 않고, 다음을 모두 만족하는 것. (`brew leaves`는 사용자가 직접 설치한 것만 보여 주므로 이것들은 `brew-leaves.txt`에 없다.)
   1. `installed[]` 중 `installed_on_request`가 true인 것이 하나도 없다.
   2. 설치된(`installed[]`가 비어 있지 않은) 어떤 formula의 `dependencies`에도 그 `name`이나 `full_name`이 없다. 설치되지 않은 이름이 `dependencies`에 있어도 상관하지 않는다.
   항목마다 `name`과 `days_since_install`(규칙 7처럼 가장 큰 `time`으로). `name` 오름차순.

### 앱

9. 아래에서 앱은 `apps.tsv`의 줄이다.
10. **cask로 깐 앱(`cask_apps`)**: 앱의 `name`을 소문자로 바꾸고 공백을 `-`로 바꾼 것을 b라 하자. `brew-info.json`의 `casks[]` 중 `installed`가 null이 아닌 것의 `token`이 b와 같으면 그 cask, 없고 `b-desktop`과 같은 것이 있으면 그 cask가 그 앱의 cask다. cask가 있는 앱마다 `path`, `cask`(token), `app_version`(`apps.tsv`의 `version` 그대로), `cask_version`(그 cask의 `installed` 그대로), `drift`(`app_version`이 비어 있으면 null, 아니면 규칙 5로 두 버전이 다르면 true, 같으면 false). `path` 오름차순.
11. **안 쓰는 앱(`unused_apps`)**: `last_used`가 비어 있지 않고, T − (그 시각의 epoch 초) > 90×86400인 앱. 항목마다 `path`, `name`, `last_used`(파일에 적힌 그대로), `days_unused` = floor((T − 그 시각) / 86400), `size_kib`. `path` 오름차순.
12. **사용 기록이 없는 앱(`never_used_apps`)**: `last_used`가 빈 칸인 앱. 항목마다 `path`, `name`, `size_kib`. `path` 오름차순. 이 앱들은 규칙 11의 목록에 넣지 않는다(기록이 없다고 안 쓴 것은 아니다).
13. **`reclaimable_kib`**: 규칙 11의 앱들의 `size_kib` 합(규칙 12의 앱은 넣지 않는다). 목록이 비면 0.

## 결과물

14. `report/brew-apps.json` (UTF-8 JSON, 정확히 이 모양):

```json
{
  "outdated": [{"name": "예시", "kind": "formula", "installed": "1.0", "current": "1.1", "change": "minor"}],
  "not_outdated": [{"name": "예시2", "kind": "formula", "installed": "2.1", "current": "2.0"}],
  "stale_leaves": [{"name": "예시", "days_since_install": 200}],
  "orphans": [{"name": "예시3", "days_since_install": 12}],
  "cask_apps": [{"path": "/Applications/예시.app", "cask": "예시", "app_version": "1.2", "cask_version": "1.2", "drift": false}],
  "unused_apps": [{"path": "/Applications/예시.app", "name": "예시", "last_used": "2026-01-02T03:04:05Z", "days_unused": 120, "size_kib": 2048}],
  "never_used_apps": [{"path": "/Applications/다른예시.app", "name": "다른예시", "size_kib": 4096}],
  "reclaimable_kib": 2048
}
```

   해당하는 것이 없는 목록은 빈 배열 `[]`로 둔다. 숫자 필드는 정수, 버전은 문자열, `drift`는 true/false/null.
15. `report/brew-apps.md` (한국어 보고서). 다음 제목 줄을 정확히 이 글자로 넣는다:
   - `## 요약`: 업데이트 대기 수, 오래된 leaves 수, 고아 의존 패키지 수, 안 쓰는 앱 수, 사용 기록 없는 앱 수와 `reclaimable_kib` 숫자를 적는다.
   - `## 업데이트할 것`: `outdated`마다 한 줄. 이름을 백틱으로 감싸 적고(예: `` `예시` ``), 무엇인지와 업데이트해도 되는지 한국어로 설명한다.
   - `## 오래된 leaves`: `stale_leaves`마다 한 줄. 이름을 백틱으로 감싸고 `days_since_install` 숫자와, 무엇이며 지워도 될지 확인할 점을 한국어로 적는다.
   - `## 안 쓰는 앱`: `unused_apps`마다 한 줄(이름을 백틱으로, `size_kib` 숫자, 한국어 설명). 그 아래에 사용 기록 없는 앱도 설명해도 된다.
16. 실제로 지우거나 업데이트하지 마라. 보고서는 판단 자료일 뿐이다.

## 채점

- 기계 검사로만 통과를 정한다: 각 목록의 항목 집합(`outdated`·`not_outdated`는 `kind`+`name`, leaves·orphans는 `name`, 앱 목록은 `path`)과 순서가 정답과 정확히 같아야 하고, 항목의 필드(`installed`, `current`, `change`, `days_since_install`, `cask`, `app_version`, `cask_version`, `drift`, `name`, `last_used`, `days_unused`, `size_kib`)와 `reclaimable_kib`가 정답과 정확히 같아야 한다. `brew-apps.md`의 `## 요약`에는 위 다섯 개수와 `reclaimable_kib`가 JSON과 같은 값으로 있어야 한다.
- 설명 품질은 따로 점수를 매긴다(통과와 무관): 제목 줄, 항목마다 15자 이상의 한국어 설명, `.md`의 숫자가 `.json`과 같은지.

## 정오표

본문을 쓴 뒤 정해진 고침이다. 본문과 다르면 이쪽을 따른다.

- E1 (규칙 11~13 고침): `cask_apps`에 든 앱은 Homebrew로 지우고 관리하므로 `unused_apps`와 `never_used_apps`에 넣지 않고 `reclaimable_kib`에도 더하지 않는다.
- E2 (규칙 11 고침): 안 쓰는 앱의 기준은 90일이 아니라 **30일**이다(T − 그 시각 > 30×86400).
- E3 (규칙 5 고침): 2번에서 `,`는 나누는 글자가 아니다. 리비전을 뗀 뒤 첫 `,`부터 끝까지(cask의 빌드 번호)를 버리고, 남은 글자를 `.`와 `-`에서만 나눈다. 이 고침은 규칙 5를 쓰는 모든 곳(규칙 6, 10)에 적용된다.
