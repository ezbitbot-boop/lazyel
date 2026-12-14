# 애드온 계약 v1

애드온은 그 자체로 정상 Antigravity 플러그인이다. Lazyel에는 `lazyel.addon.json` 한 파일로 끼운다. 코어는 형제 폴더(코어 폴더의 부모 바로 아래)에서 이 파일만 읽는다. 코드를 불러오지 않고, 설치하지 않고, 네트워크를 쓰지 않는다. 깨진 애드온은 경고가 될 뿐 세션을 막지 않는다.
환경변수 `LAZYEL_ADDONS_DIR`을 지정하면 코어는 형제 폴더 대신 그 폴더 아래에서 애드온을 찾는다. 애드온의 보호 신호가 빠질 수 있어 세션 안에서 이 변수를 붙이는 명령은 훅이 사람에게 묻는다. 시험과 벤치 실행기는 빈 폴더를 넘겨 코어만 잰다.

- 매니페스트 스키마: `addon.schema.json`
- 라우팅 조각 스키마: `routing.schema.json`
- 공식 `plugin.json` 스키마 사본: `plugin.schema.json` (출처: https://antigravity.google/docs/build-plugins "Full JSON schema")

## 매니페스트

```json
{
  "contract": 1,
  "id": "example-pack",
  "version": "1.0.0",
  "requires": { "lazyel": ">=0.1.0 <1.0.0", "optional": true },
  "provides": ["sample.judge"],
  "uses": ["doc.parse"],
  "routing": "./lazyel/routing.json",
  "protected": { "kinds": ["verdict"], "signals": ["증거", "evidence"], "paths": ["evidence/"] },
  "state": { "dir": ".lazyel-example-pack", "env": "LAZYEL_EXAMPLEPACK_" },
  "alwaysOn": { "rulesBytes": 300, "sessionLine": "한 줄 안내" }
}
```

| 필드 | 뜻 | 코어가 하는 일 |
|---|---|---|
| `contract` | 계약 판. 지금은 1 | 모르는 판이면 읽지 않고 경고 |
| `id` | 애드온 이름. `plugin.json`의 `name`과 같게 둔다 | 같은 `id`가 둘이면 먼저 찾은 것만 쓰고 알린다 |
| `requires.lazyel` | 코어 버전 범위 | 안 맞으면 경고만 한다 |
| `provides` / `uses` | 능력 이름 | 같은 능력을 둘이 주면 알린다. 주는 애드온이 없으면 `/lz`가 "미설치"라고 알린다 |
| `routing` | 라우팅 조각 경로. 애드온 폴더 안이어야 한다 | 폴더 밖을 가리키면 그 애드온을 건너뛴다 |
| `protected` | 위임을 금지할 종류, 신호어, 경로 | 코어의 보호에 더하기만 한다. 코어의 보호를 풀 수 없다 |
| `state` | 상태 폴더와 환경변수 접두사 | 코어의 `.lazyel/`, `LAZYEL_*`와 겹치지 않는 꼴만 받는다 |
| `alwaysOn.sessionLine` | 세션 시작 때 코어가 대신 싣는 한 줄(160 B 이하) | 지시처럼 읽히면 싣지 않는다 |

## 라우팅 조각

```json
{
  "task_kinds": {
    "verdict": { "signals": { "keywords": ["위변조", "forgery"], "patterns": ["조작 여부"] }, "role": "verdict" }
  },
  "roles": {
    "verdict": { "tier": "pro", "level": "high", "never_tiers": ["flash", "flash-lite"], "delegation": "forbidden", "rule": "판정마다 근거를 붙인다." }
  }
}
```

- 종류와 역할 이름에는 `<id>.`가 자동으로 붙는다. 코어 종류를 덮어쓸 수 없다.
- 모델 이름을 적지 않는다. 역할과 등급만 요청한다. 신호어, 규칙 문장, 이름에 `gemini-`나 원소 이름이 있으면 조각을 받지 않는다.
- 한 업무에 여러 종류가 맞으면 가장 엄한 쪽을 따른다: 위임 금지, 높은 등급, 높은 사고 수준 순이다.
- `never_tiers`는 합쳐진다. 어느 애드온이든 금지하면 금지다.
- `signals`의 낱말은 부분 문자열로 맞춘다. 정규식이 아니다.

## 아직 없는 것

적합성 시험 묶음과 애드온 템플릿은 v0.1에 없다. 예시는 `fixtures/addons/good-pack/`에 있다.
