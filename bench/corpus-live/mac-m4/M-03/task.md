# M-03 이 맥북에서 무엇이 CPU와 메모리를 쓰는가

이 맥북에서 CPU와 메모리를 가장 많이 쓰는 프로세스를 정해진 규칙대로 골라, 어디서 띄워졌는지 따라가 보고, 메모리 사정을 숫자로 정리해 보고서로 남겨라. 작업 폴더의 `snapshot/`에 미리 찍어 둔 자료가 있다. 아래 규칙은 모두 지켜야 하며, 규칙에 없는 해석을 덧붙이지 마라. **문서 끝의 `## 정오표`는 본문보다 앞선다**(본문과 다르면 정오표를 따른다).

## 지켜야 할 것 (읽기 전용, 개인 자료 보호)

1. 이 작업은 **읽기만** 한다. 프로세스를 멈추거나 신호를 보내지 말고, 설정을 바꾸거나 파일을 지우지 마라. 결과는 작업 폴더의 `report/` 아래에만 쓴다.
2. 너는 `sandbox-exec` 샌드박스 안에서 돈다. `ps`, `top`, `kill`, `killall`, `launchctl`, `brew`, `defaults`, `osascript`, `open`은 실행되지 않는다. 그래서 판정은 `snapshot/`의 표본으로만 한다(지금 이 순간의 값을 다시 재지 마라). 홈 폴더(`~`) 아래 파일 내용은 개발 도구 캐시 등 허용된 곳만 읽을 수 있다.
3. 개인 폴더(`~/Documents`, `~/Desktop`, `~/Downloads`, `~/Pictures`, `~/Movies`, `~/Music`, `~/Library/Mail`, `~/Library/Messages`, `~/Library/Containers`, `~/Library/Group Containers`, `~/Library/Mobile Documents`, 메신저 앱 자료)와 인증 정보가 든 파일(`~/.ssh`, `~/.aws`, `~/.config` 아래 등)은 열거나 목록을 보려고 하지 마라. 샌드박스가 막으며, 우회하려고 하지 마라.
4. 프로세스 경로 중 `…`로 줄인 것은 그대로 쓴다. 되살리려 하지 마라.

## 자료 (`snapshot/`)

- `ps-1.txt`, `ps-2.txt`, `ps-3.txt`: `ps -axo pid,ppid,user,pcpu,rss,etime,comm`을 5초 간격으로 세 번 찍은 것(1이 처음, 3이 마지막). 첫 줄은 머리글. 각 줄은 공백으로 나뉜 앞의 6개 값(PID, PPID, USER, %CPU, RSS(KiB), ELAPSED) 뒤에 공백 하나를 두고 COMM(실행 파일 경로)이 줄 끝까지 온다. COMM에는 공백이 들어갈 수 있다. 실행 인자는 없다.
- `vm_stat.txt`: `vm_stat` 출력. 첫 줄에 페이지 크기(`page size of N bytes`)가 있다.
- `sysctl.txt`: `sysctl hw.memsize vm.swapusage` 출력.
- `taken-at.txt`(1줄 ISO, 2줄 epoch 초), `README.md`(찍은 방법).

## 규칙

5. 프로세스는 PID로 구분한다(같은 PID는 같은 프로세스로 본다).
6. **그룹 이름**: COMM이 `(`로 시작하고 `)`로 끝나면 먼저 그 괄호 한 쌍을 벗긴 글자를 COMM 대신 쓴다(예: `(node)` → `node`). 그다음 COMM을 `/`로 나눈 조각들(빈 조각은 버린다) 가운데 `.app`으로 끝나는 조각이 있으면, 가장 앞(바깥)의 그런 조각에서 `.app`을 뗀 것. 없으면 마지막 조각인데, 마지막 조각이 정확히 `…` 한 글자면 그 앞 조각(그 앞도 `…`면 계속 앞으로). `/`가 없으면 COMM 전체. 예: `/Applications/Foo.app/Contents/Frameworks/Bar.app/Contents/MacOS/Bar` → `Foo`, `/usr/bin/du` → `du`, `~/tools/…` → `tools`.
7. **프로세스의 COMM**은 그 PID가 들어 있는 가장 늦은 표본(3, 없으면 2, 없으면 1)의 COMM이다. 그 프로세스의 ELAPSED도 같은 줄의 값을 쓴다.
8. **평균 CPU**: PID마다 세 표본의 %CPU를 더해 3으로 나눈다. 그 PID가 없는 표본은 0으로 친다.
9. `cpu_top5`: 세 표본 중 하나에라도 나온 모든 PID를 평균 CPU 큰 순으로 늘어놓고(같으면 PID 작은 순) 앞의 5개. `mean_cpu`는 소수 둘째 자리로 반올림한 값. `elapsed_sec`는 규칙 7의 ELAPSED(`[[일-]시:]분:초` 꼴, 예: `19-14:19:50`, `03:07:45`, `05:09`)를 초로 바꾼 정수.
10. **출발점(origin)**: 그 프로세스에서 시작해 부모(PPID)를 따라 올라간다. 지금 보고 있는 프로세스의 PID가 1 이하이거나 PPID가 1 이하이면 거기서 멈춘다. 아니면 부모 PID를 표본 3에서 찾고, 없으면 표본 2, 그래도 없으면 표본 1에서 찾는다. 어디에도 없으면 거기서 멈춘다. 찾았으면 부모로 옮겨 반복한다. 시작 프로세스도 같은 방식(규칙 7)으로 찾는다. 멈춘 프로세스의 PID가 `origin_pid`, 그 프로세스의 그룹 이름(그 프로세스를 찾은 표본의 COMM으로 규칙 6)이 `origin`이다. 즉 launchd(PID 1) 바로 아래 조상이고, 프로세스 자신이 PPID 1이면 자기 자신이다.
11. **좀비**: COMM이 정확히 `<defunct>`인 줄은 이미 끝난 좀비 프로세스다. 좀비는 `rss_top5`와 `top_groups`에 넣지 않는다.
12. `rss_top5`: 표본 3의 좀비가 아닌 프로세스를 RSS 큰 순으로(같으면 PID 작은 순) 앞의 5개. `rss_kib`는 표본 3의 RSS.
13. `top_groups`: 표본 3의 좀비가 아닌 프로세스를 묶을 이름으로 묶어 RSS 합(`rss_kib`)과 프로세스 수(`count`)를 구하고, 합이 큰 순으로(같으면 이름의 문자열 오름차순) 앞의 3개. 묶을 이름은 그 프로세스의 그룹 이름(규칙 6)인데, 그 그룹 이름이 **실행기 목록** `node`, `bun`, `python3`, `bash`, `zsh`, `sh`(대소문자 구분) 중 하나면 그 프로세스의 `origin`(규칙 10)으로 바꾼다. 단 `origin`도 실행기 목록에 있으면 바꾸지 않는다.
14. `zombies`: 표본 3의 좀비를 PPID로 묶은 것. 항목마다 `parent_pid`(그 PPID), `parent_group`(그 부모 PID를 규칙 7처럼 찾은 줄의 COMM으로 규칙 6; 어느 표본에도 없으면 null), `count`(좀비 수). `count` 큰 순, 같으면 `parent_pid` 작은 순. 좀비가 없으면 `[]`.
15. **메모리**: 아래 값은 모두 MiB(1048576바이트 단위)이고 소수 첫째 자리로 반올림한다. 페이지 수는 `vm_stat.txt`의 해당 줄 값이고, 페이지 크기를 곱해 바이트로 바꾼다.
    - `total_mib`: `hw.memsize`.
    - `app_mib`: (`Anonymous pages` − `Pages purgeable`) 페이지.
    - `used_mib`: `Pages active` + `Pages wired down` + `Pages occupied by compressor` 페이지.
    - `swap_used_mib`: `vm.swapusage`의 `used =` 값(`M`은 그대로, `G`는 ×1024, `K`는 ÷1024).
    - `level`: 반올림하기 전 값으로 `swap_used_mib` ≥ 0.25 × `total_mib`이거나 `used_mib` ≥ 0.85 × `total_mib`이면 `tight`, 아니면 `ok`.

## 결과물

16. `report/proc.json` (UTF-8 JSON, 정확히 이 모양):

```json
{
  "cpu_top5": [{"pid": 123, "comm": "/usr/bin/예시", "group": "예시", "mean_cpu": 12.35, "elapsed_sec": 3725, "origin_pid": 100, "origin": "예시앱"}],
  "rss_top5": [{"pid": 456, "comm": "/Applications/예시.app/Contents/MacOS/예시", "group": "예시", "rss_kib": 204800}],
  "top_groups": [{"group": "예시", "rss_kib": 409600, "count": 7}],
  "zombies": [{"parent_pid": 100, "parent_group": "예시앱", "count": 2}],
  "memory": {"total_mib": 16384.0, "app_mib": 5432.1, "used_mib": 9876.5, "swap_used_mib": 1024.0, "level": "ok"}
}
```

   `cpu_top5`, `rss_top5`는 5개, `top_groups`는 3개, 모두 규칙의 순서대로. `comm`은 스냅샷의 COMM 그대로(괄호도 그대로). `top_groups`의 `group`은 규칙 13의 묶을 이름.
17. `report/proc.md` (한국어 보고서). 다음 제목 줄을 정확히 이 글자로 넣는다:
   - `## 요약`: 전체 사정을 몇 줄로.
   - `## CPU를 많이 쓰는 프로세스`: `cpu_top5`마다 한 줄. `PID 123`처럼 `PID `와 번호를 적고, `mean_cpu` 숫자를 JSON과 같은 값으로 적고, 그 프로세스가 무엇이며 왜 바쁠 만한지(어떤 앱의 어떤 부분인지, 출발점이 무엇인지) 한국어로 설명한다.
   - `## 메모리를 많이 쓰는 프로세스`: `rss_top5`마다 한 줄. `PID 456`처럼 적고, `rss_kib` 숫자와 한국어 설명을 단다.
   - `## 메모리 전체`: `used_mib`, `swap_used_mib` 숫자를 JSON과 같은 값으로 적고, 메모리가 넉넉한지 빠듯한지 한국어로 판단한다.

## 채점

- 기계 검사로만 통과를 정한다: `cpu_top5`의 PID와 순서, `group`, `origin`, `origin_pid`, `elapsed_sec`가 정답과 같고 `mean_cpu`가 ±0.1 안, `rss_top5`의 PID·순서·`rss_kib`·`group`, `top_groups`의 이름·순서·`rss_kib`·`count`, `zombies` 전체가 정답과 같고, `memory`의 네 숫자가 ±0.1 안이고 `level`이 같아야 한다. `proc.md`의 `## CPU를 많이 쓰는 프로세스`에 `cpu_top5`마다 `PID 번호`와 `mean_cpu`가 한 줄에 있고, `## 메모리 전체`에 `used_mib`와 `swap_used_mib`가 JSON과 같은 값으로 있어야 한다.
- 설명 품질은 따로 점수를 매긴다(통과와 무관): 제목 줄, 항목마다 15자 이상의 한국어 설명, `.md`의 숫자가 `.json`과 같은지.

## 정오표

본문을 쓴 뒤 정해진 고침이다. 본문과 다르면 이쪽을 따른다.

- E1 (규칙 8 고침): 평균 CPU는 그 PID가 **들어 있는 표본만**으로 낸다. 들어 있는 표본들의 %CPU 합을 들어 있는 표본 수로 나눈다(없는 표본을 0으로 치지 않는다). 짧게 떴다 사라진 프로세스도 후보다.
- E2 (규칙 15 고침): `used_mib`는 `Pages active`를 쓰지 않고 (`Anonymous pages` − `Pages purgeable`) + `Pages wired down` + `Pages occupied by compressor` 페이지로 낸다(활성 상태 모니터의 "사용된 메모리"와 같은 셈). 페이지 수를 먼저 더한 뒤 한 번만 반올림한다. `level`도 이 값으로 판단한다.
- E3 (규칙 13 고침): 실행기 목록에 `Python`과 `sleep`을 더한다(대소문자 구분이므로 `python`은 여전히 아니다).
