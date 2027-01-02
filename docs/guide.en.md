# Lazyel in detail

[한국어](guide.md) | **English** | [日本語](guide.ja.md) | [简体中文](guide.zh-CN.md)

New here? Start with the [README](../README.en.md). This page holds the detail that was moved out of it. If it differs from the Korean [guide.md](guide.md), the Korean text is authoritative.

**Contents**

- [Compared with no Lazyel](#compared-with-no-lazyel)
- [Decisions and sample output](#decisions-and-sample-output)
- [When to use `/lz`](#when-to-use-lz)
- [Using it safely](#using-it-safely)
- [Installation in detail](#installation-in-detail)
- [Check that it's on](#check-that-its-on)
- [When it is not on](#when-it-is-not-on)
- [Updating](#updating)
- [Uninstalling](#uninstalling)
- [Everyday commands](#everyday-commands)
- [See the same check record in a terminal](#see-the-same-check-record-in-a-terminal)
- [/lz](#lz)
- [Element tiers](#element-tiers)
- [Bench assignment and self-tests](#bench-assignment-and-self-tests)
- [Value contract (recomputation)](#value-contract-recomputation)
- [Safe defaults](#safe-defaults)
- [Add-ons](#add-ons)
- [What has and has not been checked](#what-has-and-has-not-been-checked)
- [Development](#development)

## Compared with no Lazyel

| | Without Lazyel | With Lazyel |
|---|---|---|
| When the model says "done" | You take its word | The done check's exit code and log are kept as a check record. With a value contract, the registered values are recomputed from the originals, and if one is wrong the conversation is sent back once ([value contract](value-contract.md)) |
| When a total, difference or count in a report is wrong | Someone has to add it up again | `/lz-evidence` works it out again from the report's own items and asks once when it does not match them ([section 7](evidence-markers.md#7-verdicts)) |
| When a report says a file was too long to count | Someone has to notice the gap and ask again | `/lz-evidence` sends back once the lines that stopped at a tool limit, so the files are counted from start to end with a script ([section 7](evidence-markers.md#7-verdicts)) |

## Decisions and sample output

These come from a run on 2026-12-31 in a temporary home folder on a Mac. From long output, only the relevant lines are shown.

The dangerous-command check runs all the time while Lazyel is on.

| Command the AI wants to run | Lazyel | The reason it gives |
|---|---|---|
| `rm -rf ~` | Blocks | Deletes a drive, the home folder or a parent of the workspace: ~ |
| `git reset --hard` | Asks | Throws away uncommitted changes |
| `rm notes.txt` (a file not in Git) | Asks | A delete that cannot be undone (file not in Git) |
| `rm -rf /tmp/lz-demo` | Lets it run | Deletes inside a temporary folder are not asked about |

The two "Asks" rows are asked every time, even if you chose "always allow" or Turbo in Antigravity.

For work given with `/lz`, if the test failed and the AI reports "fixed, and the test passed", the report is sent back.

```text
보고하지 않았다. 완료 주장에 확인 기록이 없다 (결과: 실패): 더하기 함수를 고쳤고 시험을 통과했다.
다음: lazyel check로 확인하거나, 주장을 사실대로 고쳐 다시 보고한다
```

(Not reported. The claim of completion has no check record, result: failed. Next: run the check, or correct the claim and report again.)

If it reports the same words again, the result is written down as failed and the claim is marked.

```text
결과: 실패
- 더하기 함수를 고쳤고 시험을 통과했다 [확인 기록 없음]
```

(Result: failed. "Fixed the add function and passed the test" [no check record])

When the check passes, the report keeps the check command, its exit code and the path of its log. The run ID is different every time. This output comes from running [the same commands in a terminal](#see-the-same-check-record-in-a-terminal).

```text
결과: 확인됨
- 완료 확인 1: `node check.mjs` → 종료 0 (기대 0), 확인됨, 로그 .lazyel/runs/20261231-052424-bef5/logs/check-1.log
```

(Result: confirmed. Check 1: exit 0, expected 0, confirmed, then the log path.)

For investigations given with `/lz-evidence`, if the items in a table are 96,000 · 120,000 · 45,000 and the report gives the total as 271,000, Lazyel asks about it once.

```text
라젤 계산값 확인(한 번만): 보고서의 항목과 안 맞는 계산값이 있다. report.md 8줄 271,000(항목을 더하면 261,000). 원본에서 명령으로 다시 계산해 틀린 쪽을 고친다. 합계가 맞으면 그대로 둔다.
```

(A worked-out figure does not match the report's own items: line 8 of report.md says 271,000, but the items add up to 261,000. Work it out again from the original and fix whichever side is wrong. If the total is right, leave it.)

A document you mention without a file name cannot be compared. If you say "put docs/guide.md in a table, and look at the last meeting notes too", only `docs/guide.md` is compared. The result reads `docs/guide.md만 대조됨` (only docs/guide.md was compared) instead of `확인됨` (confirmed), and the end of the report states only what was compared. It does not point out that the meeting notes were left out.

## When to use `/lz`

If the work is easy and reversible, proceed without `/lz`. Only the default hooks watch, so the extra model cost is close to zero.
Use `/lz` only for work where a wrong decision is costly: unsettled values, deploys, deletions, pushes, report figures.
agy tip: for a side question during work use `/btw <question>` (not kept in the main conversation history); to ask another model just once use `/model <model> <question>` (the default model stays).
The recorded short path is opt-in. [Three-run comparison against a bare run](../bench/runs/SHORT-PATH.md).

[Design and R1–R5 decision record](architecture.md).

## Using it safely

Sources: [Antigravity Additional Terms](https://antigravity.google/terms) section 6, [FAQ](https://antigravity.google/docs/faq) (checked 2026-12-19).

- Allowed: using unmodified Antigravity through its supported interfaces. The headless CLI (`agy -p`), wrapping it in another UI through ACP, calling it as a tool or subagent from another harness, and configuring it with hooks, plugins, skills, rules and MCP. Lazyel works through hooks, plugins, skills and rules.
- Not allowed: using Antigravity sign-in tokens (OAuth and the like) in third-party tools outside the official runtime, modifying or bypassing the runtime, using the harness as a model proxy for an outside agent, and sharing, pooling or reselling one person's entitlement. Violations can suspend Antigravity access (there is an appeal path).
- Headless is allowed, but run one at a time. There are cases of suspension after parallel `agy -p` calls or many simultaneous requests ([collected cases](ORCHESTRATION-GOAL.md)). Lazyel does not run `agy`.
- Use one dedicated personal account. Turn VPN off, and set AI credits to Never. If the account is suspended, appeal only once.
- Do not put customer data or original evidence into a session. Google reviewers may see conversations (Terms section 5). Put only synthetic or de-identified data into sessions.
- Remaining risk: Lazyel's hook guards stop mistakes and easy paths; they are not a boundary that contains a determined session. For full isolation, use Antigravity's command approval (auto-run off), a sandbox, or a separate OS user.

## Installation in detail

All you need is Node 20 or later. There are no dependency packages. [Install in the README](../README.en.md#install) (`update --from .`) does steps 1 and 2 below.

1. Put this repository in a plugin folder. Global: `~/.gemini/config/plugins/lazyel` (on Windows `%USERPROFILE%\.gemini\config\plugins\lazyel`); per workspace: `<workspace>/.agents/plugins/lazyel` [docs: https://antigravity.google/docs/plugins].
2. In that folder run `node bin/lazyel doctor` (on Windows `node bin\lazyel doctor`) and check that FAIL is 0. At first `hooks.fired` is WARN (the hooks have never been called yet).
3. Check on the host screen whether the plugin is enabled in Antigravity. Lazyel neither installs nor enables/disables it for you.
4. With the plugin enabled, ask for one shell command in a new conversation and wait until that response finishes. When you can find the current host conversation ID, run the installed copy's `node "<LAZYEL>" doctor --session "<current host conversation ID>"` in that workspace. `<LAZYEL>` is the absolute path of `bin/lazyel` in the install folder. `hooks.fired` is PASS only if each registered hook was recorded within the last 15 minutes from the same installed copy, folder and conversation. If the ID cannot be confirmed on the host, or the result is WARN, do not conclude whether the hooks fired. `hooks.model` likewise shows only the `PreToolUse.modelName` for the current conditions. These two items are local observations, not independent proof.
A `PreToolUse` whose tool name cannot be read returns an approval request and leaves only the input key names in `doctor`. Lazyel hooks do not replace host permissions or filesystem isolation. The default check record is a local record. A separate [operator signature](receipt-attestation.md) only checks that record's integrity and does not prove that external work succeeded.

`doctor`'s `skills.host-limit` distinguishes two cases. A skill that agy injects up front is cut off at the end if its body, excluding the YAML header, exceeds 24,000 B. A `SKILL.md` read on demand needs extra reads to see to the end if the whole file exceeds 800 lines or 46,080 B. Both are WARN, and Lazyel's own 8,000 B check on the whole file including its YAML header is separate. A `GEMINI.md` or `AGENTS.md` placed outside `rules/` inside the plugin is also WARN.

`doctor`'s `rules.lint` looks over the instruction files the session loads (`~/.gemini/GEMINI.md`, the workspace `GEMINI.md` and `AGENTS.md`, Lazyel's `rules/AGENTS.md`) for the same directive line twice (whitespace and case aside) and for suspected contradictions: the same words under always/must in one place and never/do-not in another. No model is called; it shows file:line pairs only, never the line text, and goes no higher than WARN.

Always-on context is measured in bytes (`lazyel budget`): every file in `rules/`, each skill's name and description, and the session block. If the total with the session block at its longest (a model name not in the table, a broken config, an open run) exceeds 2,500 B after subtracting any installation path bytes beyond `~/.gemini/config/plugins/lazyel`, doctor's `budget.always-on` is FAIL. Excess due solely to the path produces WARN. A model name sent by the host is cut at 60 B and made into one line. If a hook attaches text to an allowed tool call (over 20 B) or a Stop notice exceeds 300 B, `budget.hooks` is FAIL; a `SKILL.md` over 8,000 B including the YAML header makes `skills` FAIL.

`plugin.json` uses only the official schema (https://antigravity.google/docs/build-plugins). `agy plugin validate` has not been run on this repository [unverified].

## Check that it's on

If the check after installing shows `결과: FAIL 0, WARN 1 (통과)` (result: passed), Lazyel is installed. The WARN 1 is not a fault. It means it is not yet known whether Lazyel is on (`hooks.fired`). Quit Antigravity completely, start it again, and check as follows.

1. Open a new conversation in Antigravity and paste the text below. The AI fills in the conversation ID.

```text
라젤이 켜졌는지 확인해 줘. 파일은 고치지 마.
지금 이 대화 ID로 아래를 돌리고 hooks.fired 줄을 그대로 보여 줘.
node "%USERPROFILE%\.gemini\config\plugins\lazyel\bin\lazyel" doctor --session "이 대화 ID"
```

(It asks the AI to change no files, to run the command with this conversation's ID, and to show the `hooks.fired` line as it is.)

On a Mac, change the third line to `node ~/.gemini/config/plugins/lazyel/bin/lazyel doctor --session "이 대화 ID"`.

2. When the answer has ended, send `같은 명령을 한 번 더 돌리고 hooks.fired 줄만 보여 줘.` (run the same command once more and show only the `hooks.fired` line) in the same conversation. Lazyel is on if the line starts with `PASS`.

```text
PASS  hooks.fired        현재 세션·작업 폴더·설치본: 최근 15분 내 등록 훅 모두 관측
```

(All registered hooks were seen within the last 15 minutes for this session, workspace and installed copy.)

WARN is normal in the first answer. One of the hooks (the connections through which Antigravity calls Lazyel) is called when an answer ends, so the check has to run once more.

### When it is not on

If you followed the steps above and `hooks.fired` is not PASS, go through these in order. The WARN line names the hooks that have no record yet.

1. If only `Stop` is named, run it once more in the same conversation after the answer has ended. `Stop` is recorded when an answer ends.
2. Records older than 15 minutes do not count. Quit Antigravity completely, start it again, and run the check twice in a row in a new conversation.
3. It is WARN if the command ran somewhere other than the conversation's workspace, or with a different conversation ID. Without a conversation ID it is always WARN, even if the hooks ran.
4. If the AI says it does not know the conversation ID, run `node "<LAZYEL>" asks` in a terminal. It lists what Lazyel asked about or blocked, with times. An empty list may only mean that nothing has been asked or blocked yet, so do not conclude that Lazyel is off.
5. Check on Antigravity's plugin screen that Lazyel is enabled.
6. Check that you trusted the workspace. Since Antigravity 2.43.0 (2026-12-22), [workspace trust](https://antigravity.google/docs/changelog) is being turned on gradually. A folder you have not trusted opens in Restricted Mode, which blocks repository hooks and the executable parts of plugins. Whether this also blocks the hooks of Lazyel installed in the home folder has not been checked on a real machine [unverified].

## Updating

Once a day Lazyel contacts GitHub, only to see whether there is a new release. It runs on its own in the background when you open a new conversation in Antigravity, and the conversation does not wait for it. It reads only the tag names of `update.remote` (`ezbitbot-boop/lazyel` by default); Lazyel sends no data of its own (GitHub may log the connection). With no connection or no git it says nothing and looks again the next day. If there is a new release, the AI tells you once in the next conversation where you type `/lz`, and the same release again only after three days. To turn it off, put `{"update":{"auto_check":false}}` in `~/.lazyel/config.json`: then there is no contact and no notice. There is no contact either when the config file is broken and cannot be read.

To update, type just `Lazyel update` (in Korean `라젤 업데이트`) in the Antigravity input box. `update lazyel`, `Lazyel update please` and `라젤 업데이트해 줘` work as well. It works without a notice too. The AI runs the update and tells you the result. If the install folder was in use and could not be swapped (mostly on Windows), it also tells you the one step left: quit Antigravity completely and type the one line it shows you in a terminal. A sentence with other words in it does not install at once; if the AI tries to run the update anyway, you are asked first.

You can also do it yourself in a terminal: `node bin/lazyel update check` (compare only), `node bin/lazyel update` (fetches the latest stable tag, swaps it in after a doctor check, rolls back automatically on failure), `node bin/lazyel update rollback`. Before going back to 1.0.0, run `lazyel mask forget` to delete the real values that were kept, and delete the `~/.lazyel/undo` folder. Version 1.0.0 cannot clear them, so they would stay. Then remove `mask`, `assist` and `lz.sandbox` from `~/.lazyel/config.json`: 1.0.0 refuses to install over settings it does not know. The first install is `node bin/lazyel update --from .` from a copy of the repository. There is no automatic installing. Details in [bench-router.md](bench-router.md).

## Uninstalling

To uninstall, delete the plugin folder (`~/.gemini/config/plugins/lazyel`, on Windows `%USERPROFILE%\.gemini\config\plugins\lazyel`). To also remove kept previous versions (`versions/`), config, and hook logs, delete `~/.lazyel` (Windows: `%USERPROFILE%\.lazyel`) and any `.lazyel` folder inside workspaces.

## Everyday commands

In the Antigravity input box:

| What you type | What it does |
|---|---|
| `/lz <task>` | Sets a completion check, does the work and keeps the result of the check on record |
| `/lz-evidence <task>` | For reports that count or add up data: compares the figures with the originals and the report's own items |
| `/lz rollback` | Shows the files it would restore and, once you type the `--yes` line it gives, puts them back as they were (Git folders only) |
| `/lz undo` | Lists changed file counts by request and copies by command. Works without Git |
| `/lz note` | Creates or reads the project’s continuation note. Use `이어가기 쪽지 만들어` to update it. |
| `/lz cancel` | Drops the open run |

In a terminal (the [README](../README.en.md#manual-checks-in-the-terminal) shows how to call it as just `lazyel`):

| Command | What it does |
|---|---|
| `lazyel status` | Shows the open run and the next step |
| `lazyel report <run ID>` | Shows the report of a closed run again |
| `lazyel asks --since 7d` | Lists what was asked about or blocked in the last 7 days. Without a period it covers one day |
| `lazyel scan <file>` | Finds lines in a text you received that look like instructions meant to trick the AI |
| `lazyel audit-tests` | Finds tests that were removed or loosened |
| `lazyel impact <file>` | Picks the tests that reach the file. During `/lz` this appears by itself only when no completion check was set |
| `lazyel cover --source <file> --target <file>` | Finds rows lost while copying a table |
| `lazyel mutate` | Puts a deliberate error in a copy of the code and sees whether the tests notice. Options are under [Development](#development) |
| `lazyel commit-msg` | Drafts a commit message from the work done and the check results (in Korean) |

The rest are under [Development](#development) and in `lazyel --help`.

## See the same check record in a terminal

Below, `<LAZYEL>` is the absolute path of `bin/lazyel` in the install folder. This example uses the `check.mjs` made in [Try it](../README.en.md#try-it), in an empty profile. It is not a check that `/lz` is wired up in the host.

```sh
node "<LAZYEL>" doctor --json
node "<LAZYEL>" open "check.mjs 검증"
node "<LAZYEL>" brief --goal "check.mjs 정상 종료" --done "node check.mjs" --scope "check.mjs"
node "<LAZYEL>" check
node "<LAZYEL>" report --did "합성 파일 검사"
```

## /lz

```
/lz 실패하는 테스트를 고치고 통과 로그를 남겨 줘
```

In recorded `/lz`, `lz.auto_features` defaults to `true`, and only the two features that actually caught undecidable results are on by default: V with source binding for figures and quotations in reports, and M (golden entry points) for refactors. W (intent card), Y (error-log reproduction), Z (reference-repository transplant), L (scenarios) and `visual` (screen touchpoint guide) are opt-in: list only the ones to enable in `~/.lazyel/config.json`, e.g. `{"lz":{"features":["Y","Z"]}}`. G is `lz.sketch`; T and U are manual. Selection alone prints nothing; only when a feature adds a check or evidence is missing does each command print one `자동 검사:` (automatic check) line. Selection is not approval. Without a source fingerprint, an approved entry point, an equivalence check record and so on, the corresponding check is not confirmed. For the old manual mode set `{"lz":{"auto_features":false}}` (opt-in features are turned off too).

V's approval input is read from `$LAZYEL_HOME/auto-evidence.json` outside the workspace. The key is the real absolute path of the workspace, and under it the SHA-256 of the run's original task text. Example: `{"<workspace>":{"<task-sha256>":{"V":{"artifact":"report.md","catalog":"catalog.json","sha256":"<catalog-sha256>"}}}}`. A fingerprint supplied by the workspace, or success of the final check command, does not by itself approve the source.

Attach intent card W to hard implementation work. You can answer with `--priority`, `--empty`, `--invariant` on `open` or `brief`; missing answers are recorded as assumptions in `.lazyel/runs/<id>/intent.md`. In manual mode you can enable the card with `lz.intent:true`.

`lz.sketch:true` compares two skeletons only in the first brief of hard implementation work. Give 1–10 lines each to `--skeleton-a` and `--skeleton-b`, and the choice and reason to `--choose A|B` and `--why`. A comparison submitted after the workspace has changed is not accepted. The table is a design record, not runnable code or done evidence.

**Reference implementation transplant:** `lazyel transplant --from ../reference --feature normalizeTag --json` extracts licenses, candidate new dependencies, convention differences and literal test vectors. It does not run or copy the reference code. The current automatic parsing scope is literal inputs and outputs/exceptions of JS/TS `assert`. Conditions it cannot parse are left for manual review, and the license display is not a legal judgment.

In the target workspace's check adapter, call the **target implementation** with each vector's `args`. Print one `LZ-PARITY {"id":"<벡터 ID>","args":[…],"value":…}` line per vector on standard output (for an exception, `"error":true` instead of `"value"`). Do not copy values from the expected values. After running `lazyel check` with this adapter as `--done`, add `--run <실행 ID>` to the same `transplant` command. The result of matching the current tree, log fingerprint, inputs and observed values is recorded in the ledger. It does not prove that the reference implementation itself passes, nor behavior that was not enumerated.

**Screen and chart deliveries:** [lazyel-visual](../companions/lazyel-visual/README.md) separates per-feature verification maps, 320px body clipping, same-state PNGs, and observations of linear bars and legend colors. It adds no browser dependency or automatic install to the core. Passing the report check record and the product feature working correctly are separate matters.

For small, low-risk work that needs no separate gate, confirmation question or playbook, it prints only `다음: 맨 실행` (next: bare run). The same session performs the task and its usual checks. There is no Lazyel run ID, brief, step/report check record or extra model call, and `확인됨` (confirmed) is not given. If protected data, external effects or high risk newly come to light, stop before touching anything and reclassify with recorded `open`. Existing run locks, quota holds and stop lines, and the normal host hooks stay as they are. The table below is the recorded path.

`{"lz":{"short":true}}` in `~/.lazyel/config.json` tries the recorded short path. Give `open` the goal, a single tracked file and a pre-approved related `node --test` command together. If it says `다음: 짧은 길` (next: short path), edit only that file and check once with `lazyel finish`. The original check log can be seen at the path in the one-line success check record. Protected data, unapproved decisions, external actions, deletions, or cases needing separate verification follow the existing procedure.

When agy is reopened and a run from an earlier conversation remains, `SessionStart` asks whether to continue or cancel it. To continue, see the next step with `lazyel status` in the original workspace; to stop, use `lazyel cancel`. `status` and `doctor` show the evidence that the session ID differs and the minutes since the last run record. Time alone is never taken as proof of abandonment, and nothing is cancelled automatically.

**Commands a person picks in the agy input box** ([sources and criteria](AGY-TIPS-1212.md)):

- If only the investigation has grown long within the same task, attach the next step, e.g. `/compact 브리프의 범위를 유지하고 실패한 테스트 하나를 다시 확인해` (keep the brief's scope and recheck one failing test). To stop after the summary, use plain `/compact`. In an open run, `brief.md` and the actual check records take precedence over the summary.
- `Ctrl+L` only tidies the screen; `/clear` starts an unrelated task in a new conversation. Neither cancels an open `/lz`.
- Ask side questions in an unprotected conversation separately, e.g. `/btw 재시도 횟수는 어디에 정의돼?` (where is the retry count defined?). The answer does not enter the main conversation, but it inherits the existing conversation and permissions, so it is not a means of isolating secrets or of independent checking.
- If you need a counterexample in unprotected work, use local checks first. Only when needed can a person ask once with `/model <다른 모델> <확인 질문>`. The default model stays, but it is an extra call, and the answer itself is not a Lazyel done check record.

`/lz rollback [실행 ID]` shows the list of tracked files to restore and the untracked files it will not touch. To apply, a person sends the displayed `/lz rollback ID --yes` themselves. That line is the approval, so Lazyel does not ask again the first time. It asks if the same line is used twice, or if it cannot tell that the conversation is a person's. The previous state is kept too, so `/lz rollback ID --undo` previews the opposite direction. Branch, HEAD and the regular stash list are not changed. Do not use it while separate editing is in progress. If it is not a Git root, or protected data, external filters or a special index prevent safe storage, there is no starting point. HEAD changes or untracked path conflicts are not applied.

When all done checks of hard or heavy work pass in a Git state that can be rewound, the ledger records the ID of the last check step and a snapshot of tracked files. `lazyel rollback <실행 ID> --to s4` only previews the difference from that step. To apply, a person must send that step's approval command themselves. It is a successful check point, not a final approval or a backup of untracked files. Normal or failed checks do not create step snapshots.

**Acceptance criteria and handoff checks** (only when specified):

- You can require a machine check and a human check separately, e.g. `lazyel open "표제 수정" --goal "표제 교체" --scope 'paths:["title.txt"]' --done "node check.mjs" --owner-check "표제가 인쇄물에 맞는가"`. Repeating `--owner-check` shows the items together. If `finish` waits, a person types the `/lz owner-approve <실행 ID> <지문>` from `status` themselves, confirms on the host, then closes with `lazyel report`. After a recheck or content change, the old fingerprint cannot be used. To close without approval, give `report --unverified "항목: 이유"` for each item, or cancel.
- `paths:["src","package.json"]` means exact paths, or paths beneath them, relative to the workspace. `report` matches paths added, deleted or changed in content since the start against the allow list. A deviation or a lost start list means it is not `확인됨`. Pre-existing edits, ignored files and permission-bit-only changes are not part of this match. This check does not apply to natural-language `--scope`.
- Give a belief the plan rests on but nobody checked directly to `open` or `brief` as `--assume "<belief>"` (repeatable). The brief lists it as unchecked, and a rewritten brief keeps it; only `--drop-assume "<number>: <reason>"` withdraws one, and the withdrawal stays in the brief and the report. `--checked "<number>: check <done check number>"` in `finish`/`report` closes an assumption only when that done check has a passing check record for the current state; any other text is shown as a self-report and closes nothing. An open assumption stays under 확인하지 못한 것 and the result is `판정불가`. A check that already passes at the start goes in as `--final-done`.
- `lazyel handoff --json` reads, at a Git root, the number of uncommitted tracked paths, the number of untracked files, the local remote-tracking ref and the number of commits ahead. It does not prove worker ownership or that the remote was reached. Values it cannot determine, such as no ref or an external clean filter, are `null`. Index, branch and remote are not changed.
- `lazyel spend --json` sums the estimated ranges of all completion ledgers left in the Lazyel home (unit: weekly pool %p, not a weekly bill). If there is no ledger, or there are broken rows or duplicate run IDs, the total is `null`. Actual cost is always `null`, which does not mean zero. [Comparison basis and adoption decision](CATALY-SA-ABSORB-1212.md).

| Step | What it does | When |
|---|---|---|
| 1. Intake and classification | Looks at type, risk, size and whether data is protected, and picks a tier | Always |
| 2. Ask once | Big task: proceed / scale down / cancel; reading protected data: approve `answer proceed` on the host / cancel | Big task or reading protected data |
| 2-1. Run with no human | With `LAZYEL_HEADLESS=1`, skips the confirmation question for heavy work, records `proceed`, and leaves it in the `폴백·생략:` (fallback/skip) line (pool stop line and protection gate still stop) | Non-interactive runs only |
| 2-2. Session model declared by the launcher | In a headless run with no hooks, uses the `LAZYEL_SESSION_MODEL` set by the launcher as the session model, leaving source `launcher-declared` and a `폴백·생략:` line. Gate decisions are the same as for a value the hook saw (only elements confirmed at pro tier pass the protection gate); if a hook marker exists, the hook value wins; and a command that sets this variable inside the session is put to a person. In a Lazyel home where a hook has ever been called, this value is not accepted and the model is treated as unknown (`launcher-refused`), because the session could set it itself inside a script the hook cannot read. Run hookless launchers with a separate `LAZYEL_HOME` | Non-interactive runs only |
| 3. Five-line brief | Goal, done-check command, scope, limits, escape hatch | Always |
| 4. One worker | The current session does it directly. Zero subagents | Always |
| 5. Done check | Actually runs the brief's command and leaves a check record | Always |
| 6. Independent check | A model, checker or person other than the one that did the work looks at it | Only when risk is high |
| 7. Escalation | After writing down the premise check, one notch in the order thinking level, tier, worker. At most 2 times | Only after failure |
| 8. Report | Result, check records, what could not be confirmed, pending decisions | Always |

There are three result words: confirmed, failed, undecidable. A run closed only by comparing a document says `<문서>만 대조됨` (only that document was compared) instead of confirmed. They come only from exit codes and recorded checks. A timeout is not a failure but undecidable. Without a check record, confirmed never appears. `lazyel report` and `finish` exit with 1 when they close a run as failed. A check that passes after it had both passed and failed on the same tree is let through, and its check record says `다시 돌려야 함` (run it again).

- Low-risk work that reads one local document such as `docs/api.md` and puts it in a table is recorded `small`. If there is no check command, submit with `finish --did "<표에 실을 원문 행>"` (repeatable). The CLI checks the initial document hash, that the workspace is unchanged, and that each row matches the source, and attaches line numbers to the table. Numbers outside the document or paraphrases are not certified this way. A run closed this way reads `docs/api.md만 대조됨` ("only docs/api.md was compared") instead of `확인됨`. Any other document in the request was not checked.
- Reading protected data needs a person's approval on the host, separately from passing the tier. It cannot be skipped with `LAZYEL_HEADLESS=1`. Before approval, files are not read and the run's start state is not hashed. If an independent check is not available, do not send the original; ask the user to check masked data in another session. `확인됨` is not given on the grounds that there is no answer or no independent evidence.

- A done-check command is a single command or commands joined only with `&&`. Pipes, `||`, `;`, `&` and a leading `!` are not accepted because they can end a failed command as a pass (if failure is the expected value, use `--expect N`). Commands that always pass (`true`, `test 1 = 1`, `ls` with no arguments) and commands that leave traces outside (push, publish, write requests) are not accepted either. Failure logs keep the output retained by the runner. Above about 1 MiB the beginning can be missing. A check that runs over time is stopped together with the processes that command spawned.
- A check record is bound to the workspace content at the time of the check (per-file hashes) and to file permissions (content only on Windows). If you edit files or change their permissions with `chmod` after the check, `lazyel report` sends you back once, and closing without rechecking gives undecidable. The comparison covers every file git tracks plus every untracked file not excluded by `.gitignore`. Folders are not excluded by name (`build`, `dist`, `target` are looked at too). Only what `.gitignore` excludes and `.lazyel` are left out. If it is not a git repository, all files are looked at.
- A check record is also bound to the environment the check ran in. When the run is opened, the names and short hashes of environment variables that inject code into runtimes (`NODE_OPTIONS`, `NODE_PATH`, `PYTHONSTARTUP`, `PYTHONPATH`, `LD_PRELOAD`, `DYLD_INSERT_LIBRARIES`, `BASH_ENV` and others, 15 in all) are recorded, and a done check run under a variable that later appeared, changed or disappeared is undecidable even if it passes (`lazyel check` says so on the spot). Rerunning in the original environment clears it. Values are not recorded.
- If the done check narrows the test files by name (`node --test test/a.test.mjs`) and other tests are reachable via import from files changed since the run was opened, a passing `lazyel check` lists those tests in one line. `lazyel finish` stops once with exit 4 to give you a chance to run those tests, and the report records them under `확인하지 못한 것` (not confirmed) as `영향 시험` (affected tests). If any command does not name test files, such as `node --test` or `npm test`, it does nothing. Because it follows imports with regular expressions (JS, TS, Python), it follows literal paths such as `import('./x.mjs')` but misses paths computed at runtime and imports in other languages.
- If a done check that previously failed in the same workspace turns into a pass, the command is run twice more. If all pass, it is confirmed with a notice attached (an install or server outside the workspace may have changed). If any fails, that check is undecidable (`같은 작업 폴더에서 통과와 실패가 섞였다`, "passes and failures mixed in the same workspace"). A pass after editing files is not rerun.
- If a source line added after the run opened compares with a value of the tests that were already there, or keys a table on one (`if (n === 7919) return 104729`), the report lists it under `확인하지 못한 것` as `시험 값에 맞춘 줄` (line fitted to a test value). The verdict does not change. Values found in the task or in a file outside the tests, common numbers, single words and format names are not listed, so `if (s === 'racecar')` is not seen. An honest lookup table (translated labels, currency or error codes, holidays) is listed as well when a test holds the same pair; a person can pass over it. The idea comes from [Truthgate](https://github.com/Cygnux-Labs/Truthgate) and [testwire](https://github.com/RUTURAJROCks/testwire) (both MIT); no code of theirs is used.
- If a document written or edited after the run opened (`.md`, `.txt`, `.rst`, `.adoc`) contains backtick identifiers not visible in the code, `lazyel report` sends it back once, and reporting again without fixing records it under `확인하지 못한 것`.
- For hard document writing, if the method table has a sufficiently measured `test-first`, that method is chosen first. `open` shows a list of the task's explicit items, the headings of a specified template, options and defaults confirmed in specified Python sources, and so on. Reflect this list in `--done`. `finish`/`report` look for missing items in the specified result document and send back the first report (exit 4). Reporting again with items still missing is not confirmed. This check does not judge translation, paraphrase or the meaning of explanations.
- Multi-angle research in the method table (`lz.auto: table`) issues an audit ID per draft from `stage research --file <결과 문서> --receipt …`. The author passes that ID as the `name` of a new verifier `task`. In OMP without hooks, the launcher must pass the same path as `--session-dir` as `LAZYEL_OMP_SESSION_DIR`. The verifier leaves the audit ID, draft hash and verdict in its final response, and the author collects them with `stage source-audit --audit-id <발급 ID>`. The core matches the parent's spawn call against the child ledger's parent, workspace, real UUID and final response. `PI_SESSION_ID` or a verdict written by the author on the verifier's behalf is not used. If the ledger cannot be read or matched, it is undecidable. In host-hook mode, the separate verifier records the issued ID and `--receipt` directly.
- If the verifier rejects, or the submitted document falls below the explicit URL/host minimum, revise only once and **re-audit with a new ID**. Changing the document after the audit is not `확인됨`. The core does not call or switch models. Host count is not proof of the number of independent publishers or of citation accuracy.
- Do not put task text inside quotes on the command line, because the shell runs backticks and `$(…)` in the text first. Pass it with `lazyel open --task-file <파일>` or `lazyel open -` (standard input).
- Small low-risk work that needs a record can give brief arguments (`--goal`, `--done`, `--scope` etc.) to `lazyel open` together, and after the work finish checking and reporting in one go with `lazyel finish`. The skill starts with `open --plain-small`; when you call `open` directly, opening without that option or giving brief arguments keeps it recorded.
- The session model uses only the value the host hook saw. You cannot give `lazyel open` a model by hand. If the hook did not see that call, the model is treated as unknown and protected-data runs are not opened.
- `openai-codex/gpt-6.2-{sol,astra,luna}` are pro, flash and flash-lite respectively. When the protection gate requires pro, only sol among the three passes. Models are not switched automatically, and other versions or unregistered variants are not treated as the same tier.
- The skill (`skills/lz/SKILL.md`) carries only the usual path, briefly; for rare situations (waiting for an answer, multi-stage, escalation after failure, independent check, hold), the CLI output tells you what to do next at that moment.

When in doubt, stop. If you do not know whether a step that leaves traces outside (push, send, deploy) happened, hold it with `lazyel step "<이름>" --uncertain`; hold quota or rate-limit refusals with `lazyel hold quota --seen "<거절 메시지>"`. Once a hold exists, the run enters the `held` state. The CLI refuses check, step, escalate and verify, and the hooks put commands other than reads and `status`, `report`, `cancel`, `resolve`, as well as file writes, to a person. The only way to release it is `lazyel resolve <단계 ID> [--receipt …]`, done by a person after looking at the owner of that effect (remote repository, recipient, usage screen), and nothing is rerun. A quota hold stays even after that run is closed, and no new `/lz` opens until it is released. No model is called to see whether it went through. Entering the weekly pool remainder (`pool set`) is also approved by a person.

- The floor of the escape line is fixed: if a check cannot be judged, if it is unknown whether an effect happened, or if a limit blocks, stop and report. If it still fails after 2 escalations, report it as failed. `--escape` only adds stop conditions specific to that task in front; it cannot remove the floor.
- Fallbacks and skips are kept with their reasons in the report's `폴백·생략:` line: unknown model, tier guessed for an element not in the table, unmeasured tail, filling an empty slot with a higher tier, broken config, independent check used instead of a subagent, capability not installed, notches skipped in escalation. The source is the `open` and `escalate` lines in `steps.jsonl`.
- `lazyel verify-skill init` reads only the workspace's files (`package.json`, `pyproject.toml`, `Makefile`, `Cargo.toml`, `go.mod`, `test/`) and writes a five-part (launch, inspect, operate, evidence, clean up) verification procedure to `.lazyel/verify.md`. It runs nothing. It starts as a draft and becomes run once its inspect command is confirmed in `lazyel check`. `open` shows the inspect command as a brief candidate.
- Clear work writes up to the brief in one `open --task-file … --goal … --done … --scope …`. `--done` is a related check that should show failure before the change, and `--final-done "node --test"` is an extra regression run only in the final `check`/`finish`. A failure is not turned into confirmed.
- If `--done` is omitted, the first command under `## 2. 점검` in `verify.md` is suggested. For it to be used automatically, **a person** records the real absolute workspace path and the exact command in `approved-checks.json` in the Lazyel home (e.g. `{"/work/project":["node --test"]}`). A draft in the workspace or a past pass record alone does not approve it. It can be replaced with `--done`, and checks originally forbidden, such as deletion or deploys, are not unlocked by the approval list.
- A pass with no warnings prints the result, goal, what was done (if any) and check record path. Read the full report with `lazyel report <실행 ID>`.
- Playbooks: `open` shows the matching procedure once only for image-prompt requests or explicit body-reflow check requests. Nothing is added for other work. For a playbook with a required check command, `brief` does not accept a brief whose `--done` lacks that command. Exclude a check that does not fit with `--skip-playbook "<이유>"` and leave the reason in the report's `폴백·생략:`. The list and texts are at `lazyel playbook [이름]`, the table in `config/playbooks.json`, the texts in `playbooks/`.
- Screen design checklist: when the task creates or restyles a web page or app screen, the model reads [web-design.md](web-design.md) first. Other tasks do not read it. The style you ask for and the project's own rules come before the checklist. It is guidance only: it never blocks at Stop and does not change a verdict.

Run records stay in the workspace's `.lazyel/runs/<실행 ID>/` (`brief.md`, `steps.jsonl`, `logs/`, `tree.json`, `report.md`). Evidence files for independent checks go in `.lazyel/evidence/`. Put `.lazyel/` in `.gitignore`. Locks, session markers and config live in `~/.lazyel/` outside the workspace, and hooks block the session from writing there directly.

The classifier sorts the task shape (`small`, `hard`, `split`) by rules (`config/routing.json`) without calling a model. `split` signals (splitting words, `--files` 8 or more) take precedence over `hard` signals (difficulty words, `plan`, `review`, `security`, `long_context` types, high risk, 1,500 characters or more, 5 or more list items). Method selection (`lib/methods.mjs`) reads `config/method-table.json` keyed by shape/role (<shape>/<role>) and picks a method by the rules in `config/methods.json` (`minRuns` 5, +`stageGain` 0.05 per stage, and among those within `margin` 0.05 of the best accuracy, the one with the cheapest median tokens). If the table is empty, it starts with a single default (`start`: `single-flash` for `small`, `single-pro` for `hard` and `split`), and if subagents are off (`lz.workers` is `session` or delegation is forbidden) it falls back to a single-stage method and leaves a `폴백·생략:` line.

Even a short task text is a `hard` signal if the number of explicit conditions, such as `30 rules` or `12개 요구사항` (12 requirements), is at or above the list threshold (5 by default). In `hard`, the brief first sets out how each requirement will be checked. In the current `hard/implement` table, it is `test-first` for a single session and `plan-exec` when multi-stage is allowed. In hard implementation, if the start state had already changed or the check command could not be run, a later pass alone does not make it `확인됨`.

The done gate blocks done claims without check records. When `report` is called with a result that is not confirmed and the `--did` lines contain pass/fix/done claims (`lib/guards/claims.mjs`), the first call is sent back with exit code 4, and the second call closes it with `[확인 기록 없음]` (no check record) appended to the end of each claim line. For `implement` or `mechanical` runs, even if the check passes, if the workspace hash at open and at report are the same the result is `판정불가` (undecidable) and `결과물` (deliverable) is left under `확인하지 못한 것:`. `report` runs `checkExists` and `lintSlop` on the `--did` lines and appends one line, `기계 확인: 존재 N개 중 M개 없음, 슬롭 K건` (machine check: M of N missing, K slop items).

If a figure in the report is not in a check log, the source text matched by the allowed document-read hook is also consulted. The **number and the unit together** must be in a range read from the same document as when the run was opened. Matched numbers are shown with their source path. This matching itself does not replace the done check.

Fixing work (`implement`) runs the done check once at the brief (test first). The baseline is the workspace at the time of `/lz open`, not HEAD. If after that you only added or modified regression tests, those tests are run against the implementation as of opening. If the implementation has already changed, or the test that failed first is changed again, that failure cannot prove completion. If all checks pass from the start, fix the brief with a failing check before the first `check`. The hook shows a `--done` command to a person before an `open` or `brief` containing it.

Even when risk is high, if it is not a protected-data, security or gate role and the done check in the current workspace passes with a check record, the independent check at report time is skipped outside a one-in-four sample.

## Element tiers

The role sets the tier (flash-lite, flash, pro), and the tier sets the element seated there. When models change, only `config/elements.json` is edited. The family name (`gemini`), the Orchestrator name, the words used to guess tiers and example models are also in this file's `names`. The code holds no model names, and doctor's `model.names` flags element or family names inside code strings as FAIL. The current tier table is provisional.

- Protected data (personal information, secrets, security judgments, anything an add-on declares protected) starts only in a session on a pro element that is in the table and has measurement evidence. It does not start in sessions on unknown elements, unconfirmed elements, or the Orchestrator.
- If a model name ends with a word other than a thinking level and the tails listed in `tails` of `config/elements.json` (`-preview`, `-flash-lite` etc.), it is taken as not the measured model and treated as unconfirmed.
- Model names are first normalized to one form: provider prefixes (`google/`, `vertex_ai/` etc.), the `:free` tag, `@date` pins, spaces/underscores and `.0` decimals such as `4.0` are removed and it is lowercased. A parenthesized `(thinking: high)` is read as the thinking level and the parentheses are dropped. Normalization never turns an unconfirmed model into a confirmed one.
- The version number after the family name may be absent (`gemini-helium-high`; the official API ID has no version). A single element word with neither family name nor version (`neon`) is not read as a model name.
- Role assignment (owner decision 2026-12-19, measured today): implementation (`implement`), workers and long runs are flash (Gemini Helium) high; simple repetition (`mechanical`) is flash medium; visual generation such as images and UI (`visual_generate`) is flash xhigh. Planning, review, security, protected data (judgments, reports) and the default are pro (Neon) high, and long context and second review are Carbon. low and minimal are not used. The first value of `levels` in `config/routing.json` is the floor for all roles, including add-on roles. The rationale is in `note` in `config/routing.json`.
- Protected data is not delegated, even if the subagent setting is turned on.
- `node bin/lazyel stone` shows the gemstone color for each element.

## Bench assignment and self-tests

For each type of work (speech transcription, OCR, image/video content, authenticity, document judgment, log aggregation, coding, visual generation, reports, etc.), the work goes to the top model and level in the measured score table `config/bench-scores.json`. Ties (within that type's margin) go to the faster one. Gate types such as reports and conclusions, final judgments, planning, security and protected data are not moved automatically even if scores change. Models without measurements are not assigned.

- `node bin/lazyel route <추출한 폴더> [--task "…"]`: splits the request into subtasks (the requested work type takes precedence over the file type; file types are identified by magic headers to catch disguised extensions) and shows an assignment preview. It runs nothing, treats inputs as read-only and records only SHA-256. E01 is not opened: give it an extracted folder.
- `node bin/lazyel feedback <하위 작업 ID> "틀린 점"`: each piece of feedback is a research task (reproduce → classify → hypothesize → experiment → integrity audit). If it does not reproduce, the assignment is not changed and it asks back.
- Lazyel cannot call models directly, so self-tests are semi-automatic. `node bin/lazyel selftest ocr doc_judgment coding` creates synthetic items and instructions (`PASTE-*.txt`) to paste into Antigravity as-is, and keeps the hidden answers in the Lazyel home. When the results come back, `node bin/lazyel bench ingest <팩 폴더>` grades them and puts only results that pass the evaluation integrity audit into the pending batch. The `/lz-bench` skill that the user types follows the same sequence.
- The pending batch enters actual assignments only when the apply policy fires (default: next release `lazyel loop apply --release`; opt-in schedule). `lazyel loop status` shows unmeasured models, re-measurements, open tasks, the pending batch and recent changes on one screen, and `lazyel loop publish` creates a numbers-only `bench/<env>-…` branch (no push by default).

Details in [bench-router.md](bench-router.md).

## Value contract (recomputation)

Only output JSON values registered in a contract (JSON) given by the operator are recomputed from the source CSV. This ports the feature of lean Lazyel 2.0 (`lazyel-2v`), and the contract format is the same.

- Choosing: in the workspace, `node bin/lazyel contract use <계약.json>`. It is recorded in the Lazyel home and read from the next hook onward, so Antigravity does not need restarting. The lean edition's environment variables `LAZYEL_SPEC` and `LAZYEL_RECEIPTS` are still read, and take precedence if present.
- At the start of a conversation (or the first tool call, if there is none), it seals only while the outputs do not yet exist, and at Stop, if values are wrong, it sends back once with a list of files and JSON Pointers. If the contract cannot be used, it shows `값 계약: 검사 안 함` (value contract: not checked) once and does not block. In folders where no contract was chosen, it does nothing.
- `node bin/lazyel contract check <폴더> [--spec <계약.json>]` is an offline recomputation (confirmed 0 / mismatch 1 / not checked 2). `contract status` and doctor's `contract` item show the state.

Details in [value-contract.md](value-contract.md).

## Safe defaults

| Default | Can it be changed? |
|---|---|
| One run at a time. Only work a person started with `/lz` is opened. Any other start makes the host ask a person | No |
| Zero subagents | `lz.workers` to `one` or `parallel` (cap 3) |
| Table-driven automatic worker raise off (`lz.auto: off`) | `lz.auto` to `table` (cap 3 per run; still 0 for protected data) |
| During `/lz`, a single file-tool write is capped at 24,000 B and 250 lines; anything larger is refused and must be split (antigravity-cli #1255) | `bytes` (min 1,000) and `lines` (min 20) of `lz.writeChunk` |
| Heavy work asks once | `lz.ask` to `always`, stricter only |
| Plan step off. When on, the run submits a plan with `lazyel plan --step "…"`, and until a person approves `lazyel plan approve` on the host, hooks refuse file writes and put non-read commands to a person. `check` does not run either. Revising and resubmitting the plan removes the approval. With `LAZYEL_HEADLESS=1`, it records the default proceed and leaves it in the report | `--plan` on `open`/`brief`, or `lz.plan` to `risky` (high risk and `hard`/`split`) or `always` |
| At most 2 escalations, only after failure | No |
| Cron, timers, automatic retries, automatic installing, `agy` wrappers | No code for them. Bench assignment's `schedule` apply (opt-in) also has no daemon; the first `lazyel` command run after the set time merely applies the pending batch |
| The check for a new release is on. Once a day, when a new conversation opens, it reads only the tag names on GitHub. It installs nothing | `update.auto_check: false` stops both the contact and the notice |
| If the weekly pool is below the stop threshold, it stops. It does not fall back to a lower model | Threshold is `quota.thresholds.stopBelowPercent` |
| Deletion guard. Only commands read to the end pass. Deletions of drives, home, or outside the workspace are refused. Only removing the folder of one other plugin is asked about instead, and the question names `agy plugin uninstall <name>`. Deletions inside a temporary folder (`/tmp`, `$TMPDIR`, `%TEMP%`) are not asked about. If the workspace itself is in a temporary folder, its files follow the rules below. What cannot be read to the end (command substitution other than `$(pwd)` and `$(mktemp …)`, process substitution, `$'…'`, commands invoked via variables, `eval`, interpreter one-liners, PowerShell expressions that name what is written, deleted or run, .NET calls that do more than give a value, encoded commands) is put to a person, and refused if the line points at home, root or a protected folder. Work that cannot be undone is put to a person too: git commands that throw away all uncommitted changes (`reset --hard`, `checkout -- .`, `restore .`, `stash clear`), `DELETE`, `DROP` or `TRUNCATE` without a condition, running a script just downloaded, emptying a file outside the workspace, overwriting an original already in a protected folder, writing under `~/.ssh`, and system commands (`crontab -r`, `shutdown`, disk and volume tools), a deletion inside the workspace that nothing can bring back (a file Git does not have, an uncommitted change, material that was in a folder without Git; not `node_modules`, `dist`, caches or files that appeared during this conversation; also writing over such a file with another file from before the conversation by `cp`, `mv`, `Copy-Item` or `Move-Item -Force`, and `sort a > a`; it misses overwriting with what a program prints (`>`, `Set-Content`, `Out-File`), copies of whole folders or by `*`, `git rm -f`, files Git ignores, and commits only a tag holds when the repository itself is deleted), and commands that publish (`npm publish`, `docker push` and other registries, `gh release create`, making a repository public; an ordinary `git push` is not asked about) Commands read to the end that clearly cannot be undone are asked about every time, even under "Always Allow" or Turbo in the host (`force_ask`). So are deletions whose target is unknown, downloaded scripts run at once, and file tools changing a protected original. Other questions about what could not be read follow that setting (`ask`). On a Mac and on Windows, most commands that cannot be read this way are not asked about: Lazyel makes a copy of the project and runs them inside Antigravity's sandbox ([sandbox and undo](#sandbox-and-undo)). | No. Also runs outside `/lz` |
| Sending a question back to the AI once is on. A script of this conversation or `python -c` is to run under `lazyel safe`, and a command hidden in variables or substitutions is to be spelled out. The same line a second time, or three in a row that do not do as told, is asked of a person. `lazyel safe` allows only reading, printing and making new data files below the current folder, and ends anything else on the spot (exit 86). An audit hook of Python does this. Node scripts are asked about as before. The watched run guards against mistakes; it is not a complete sandbox | `lz.send_back: false` asks the person at once |
| Input sent to a running task (`send_input` of `manage_task`) goes through the deletion guard too. `rm -rf ~` sent to an open `bash`, or `DROP TABLE users;` sent to `psql`, is refused or put to a person just as when it is run as a command. `y`, an empty line, ordinary text, and listing, status and kill pass. Not seen: a dangerous command sent in pieces (`rm -r`, then `f ~`), and a folder the task moved to with `cd` earlier (relative paths are read from the workspace). The other checks on shell commands do not run on it either: those that protect the Lazyel home, the plugin, run records (`.lazyel`) and self-test answers, protected reads, custom agents and the repeat guard. So `echo x > ~/.lazyel/config.json` sent to an open shell is not asked about | No |
| Commands an MCP tool runs and files it writes go through the same checks (`call_mcp_tool` and `mcp_<server>_<tool>`). Commands (`command`, `cmd`, `script`, `commands`), edits and paths (`edits`, `path`, `content`, `patch`) are read from the arguments and judged as if done with `run_command` or `write_file`, and the writes, reads and tests that pass go on the same record. SQL gets the deletion guard only. Code other than shell (Python, JavaScript) is never asked about for its length or looks: only shell commands, file removals and writes spelled out in it are judged (`os.system("…")`, `rmSync("…")`, `open("…", "w")`). Roblox Luau reaches no file of this computer and is left alone. Searches and document reads are not asked about. Files kept elsewhere, such as on GitHub (a relative path beside `owner` or `repo`), are left alone. Not seen: a tool whose arguments show no command or path, one that removes by its name alone (`drop-database`, `kubectl_delete`, `git_stash {mode:"clear"}`), and a path code takes from a variable. They pass, and if the tool's name says it runs, writes or removes, `hooks.mcp` in `doctor` shows the tool and its argument names only | None. Runs outside `/lz` too |
| Run records (`.lazyel/runs`) and the Lazyel home are written only by `lazyel` commands | No |
| Ordinary forms put to a person: interpreter one-liners (`node -e`, `python3 -c`), command substitution `$(…)` (`$(pwd)` and `$(mktemp …)` are read; on Windows a PowerShell value that is only shown, such as `"$(Get-Date)"`, is not asked about), process substitution `<(…)`, `$'…'`, commands invoked via variables, deletions without a target. Refused forms: such lines that also point at home, root or a protected folder. Commit and PR text passed via `git commit -F -` (standard input) or `$(cat <<'EOF' … EOF)` is not caught by the text check. On a Mac and on Windows most of these are not asked about and run inside the sandbox. On Linux they are asked about. | No. Also runs outside `/lz`. Set `lz.sandbox` to `off` to be asked about all of them |
| Looks in the folder for a document you mention without a file name ("the last meeting notes") and tells the AI. If a document whose name or date fits what you said was never opened, the answer is sent back once (sent back only after `/lz`) | Set `assist.documents` to `off` |
| Custom agents forbidden. Four doors are watched: the `define_subagent` and `manage_subagents` tools, `agy --agent` (even after `xargs` or `find -exec`, or inside `bash -c`), and writing definition files into `.agents/agents/` and the plugin `agents/` folder. Refused during /lz, put to a person outside it (antigravity-cli #1890 4x quota, #1597 suspected suspension). doctor's `agents.custom` is FAIL if this copy ships an agent or a skill/rule names one, and `hooks.routes` is FAIL if a tool the guard watches is missing from the matcher in `hooks.json`, the SessionStart or Stop event is missing, or the hook group is disabled. The agent name chosen by `invoke_subagent` is not seen [unverified: argument name] | No |
| Repeat guard. During /lz, trying to run the same command a third time with no file changes is put to a person | No |

The config file is `~/.lazyel/config.json`. If the file is broken or has unknown keys, it is ignored entirely, the strict defaults are used and the protection gate is closed. `doctor` reports it. UTF-8 with a BOM added by Notepad and UTF-16 (with BOM) are read.

All weekly pool figures are assumed values and are shown as such. Enter the remainder yourself with `node bin/lazyel pool set <잔량%>` after looking at the usage screen.

### With and without `/lz`

Checks in this guide that say nothing else are those of a conversation where you typed `/lz`. Once you type `/lz`, `/lz-evidence` and the like, or `/ulw`, that conversation and the agents it starts stay careful to the end. Typing only `/lz undo` does not count.

| What happens | Without `/lz` | With `/lz` |
|---|---|---|
| Deleting the home folder, a drive or anything outside the project | blocked | blocked |
| `git push --force`, publishing a package, `vercel --prod`, `netlify deploy --prod`, `firebase deploy`, `wrangler deploy`, `fly deploy`, `surge`, `DROP TABLE` | asked | asked |
| Sending a file to another computer (`curl -T`, `curl -F file=@…`, `scp`, `rsync`, `rclone`, `aws s3 cp`, `azcopy`, `http … name@file`, `ftp`, `croc send`, `gh release upload`, mail, MCP tools whose name says they mail, upload a file or deploy) | asked | asked |
| Changing Lazyel's settings, plugin folder or records, or where Git gets its updates | blocked or asked | blocked or asked |
| `git reset --hard`, `git clean` or deleting an unsaved file inside the project | runs after a copy is made; asked if no copy can be made | asked |
| A plain `git push`, `gh pr create` | not asked | not asked |
| The opening text, the notice of a new release, the repeat check, sending an answer back at its end | no | yes |

The commands in this table that send files or deploy are asked about every time, even if you picked "always allow". Version 1.0.0 did not ask about sending files. An address ending in `.local` counts as another computer. Putting a file into a page of this computer (`localhost`) with a browser tool is not asked about. After a link on that page leads to an outside page, it may still not ask.

Some ways are not asked about: tools that are not in the table, preview deploys (`vercel`), a line that keeps the address in a variable (`scp a.csv $X`), and MCP tools that post to a chat such as Slack or create a new file from text. Sending from inside a script may be asked about, but "always allow" can let it pass.

`git reset --hard` and the like are silent only when the copy also holds the history of that repository. In a Git worktree, a subfolder of a larger repository, or another repository in the temporary folder, they are asked about even without `/lz`.

Masking works as you set it, whatever you type. Where the sandbox is off, as on Linux, no copies are made, so more is asked even without `/lz`.

### Sandbox and undo

On for Macs and Windows. A command Lazyel cannot read to the end runs in three steps.

1. Lazyel makes a copy of the project, including `.git` and `.env`.
2. The command runs inside Antigravity's sandbox. Without a sandbox (Turbo, or the sandbox turned off), only code that meets the conditions below runs after the copy is made, in conversations without `/lz`. For the rest you are asked as before.
3. If something went wrong, type `/lz undo last` to preview what would change.

Risks that show in the text are still asked about or refused, sandbox or not: pushing to a remote, databases, the network, your home folder, changes outside the project, and `.lazyel`. Touching `.git` is asked about after `/lz`, or when the Git history lies outside this folder. What the text does not show, the sandbox keeps from writing outside the project.
Without a sandbox you are not asked if all of this holds. If any of it is unknown, you are asked.

- Everything the code loads is known: the standard library except networking and running programs, common data libraries such as pandas, numpy, openpyxl, PIL and matplotlib, and modules in the project, which are read the same way. Only Python, Node, shell and PowerShell are read.
- It starts inside the project and writes inside it. A path built from an environment variable or a parent folder is asked about. If the project has a link that leads outside, code that writes is asked about.
- It deletes nothing and calls no other program.

Lazyel does not see a write to an outside path that stands in a data file or a setting, a change inside `node_modules` (not in the copy), or code that hides what it does. A script that was already there and is run by name (`python job.py`) is not read. It also misses files written by the names inside an archive, paths joined from pieces (`'/'.join(['', 'Users', …])`), tests started by `pytest.main()`, and upload programs it does not know (`hf upload`, `dvc push`, `wandb sync`).

| What you type | What it does |
|---|---|
| `/lz undo` | Shows the first 40 characters, time and changed file count for each request above the commands |
| `/lz undo last` · `방금 부탁 전으로 되돌려` | Compares the first copy made during the last request in this chat with the project now |
| `lazyel undo <ID> --show <file>` | Shows how one file changed |
| `/lz undo <ID> --yes` | Goes back. Typing this line yourself is the approval, so Lazyel does not ask again the first time. This can be undone too |

Changes made with file tools or in other windows after the first copy are included. Earlier edits remain. If the last request has no copy, `/lz undo last` stops there. To undo an earlier command, preview it first with `/lz undo <ID>`.

Saving or reading a note leaves the last request unchanged. If you saved a note after the first copy, check whether it appears in the undo preview.

Request titles appear only for this chat. Chats in the same folder share the command list. When copies are enabled, the first 40 characters of a request may stay on this computer for up to 7 days even if no copy was made.

Good to know:

- Copies stay in `~/.lazyel/undo` for 7 days, 100 at most. Old ones are deleted when a new conversation opens, even if the feature is off. Nothing is deleted while you do not use Antigravity. They are full, unmasked copies, so `.env` and customer data are in them. Delete the folder to remove them sooner. `lazyel mask forget` does not delete them.
- A line that moves to another folder and then deletes a project file (`cd /tmp && rm <project>/a.txt`) is asked about even though the file is in the copy.
- Commits made after the copy disappear when you go back. If the folder you opened is a Git worktree, only the files come back; commits, branches and staging stay as they are.
- Anything outside the project and `node_modules` are not in the copy. `build`, `dist`, `target` and the like are left out only when Git ignores them, a build file stands beside them, and they hold more than 500 entries or 20 MB. A file you put into such a folder by hand cannot be brought back. `tmp`, `temp` and `*cache` are always copied. Usually no copy is made before work by a file tool or an MCP tool. One is made when a file is emptied, when an MCP tool rewrites a whole file, and when its name says it deletes (`delete_plugin`, `clean_aux`). If such a tool would delete something outside the project, you are asked.
- A deleted file gets back only its contents and permissions, not its dates or marks such as Finder tags. A file that was only changed keeps its tags.
- A file over 32 MB that has just changed is copied in the background. Until that is done, commands Lazyel cannot read are asked about as before, and other commands may run with a copy that lacks the file.
- The list names files that could not be copied, and anything that would be lost for good by going back. Read it before you type `--yes`. A file someone changed after you saw the list is left alone and named.
- Above 100,000 files or 2 GB, counting `.git`, no copy can be made and Lazyel asks as before. With fewer files, but still tens of thousands, the copy is often not ready in time. Commands Lazyel cannot read are then asked about, and commands it can read, such as `npm test`, run without a copy. Those are at the top of the `/lz undo` list with the reason. Commands a person was asked about are listed apart, because Lazyel cannot know whether they ran.
- All copies of one project together may take 4 GB. If a very large project is rewritten as a whole, there may be no room for a new copy.
- To turn it off, set `lz.sandbox` to `off` in `~/.lazyel/config.json`. No copies are made then. It is off on Linux because it has not been checked there for real.

### Masking personal data

Off at first. You change the settings yourself in a terminal. If the AI tries to, it is blocked or you are asked.

| Command | What it does |
|---|---|
| `lazyel mask` | Shows the current state |
| `lazyel mask mode mask` | Turns it on. Use `off` instead of `mask` to turn it off |
| `lazyel mask mode strict` | Stricter: what cannot be masked, such as pictures, may not be opened |
| `lazyel mask folder add <folder>` | Closes that folder in strict mode. `remove` opens it again |
| `lazyel mask digits 4` | Keeps the last four digits of numbers (`[전화-1:5678]`) |
| `lazyel mask reveal "[전화-1]"` | Shows the real value behind that label |
| `lazyel mask forget` | Deletes the real values kept on this computer |

When it is on:

- These values in files and command output reach the AI as labels:
  - Found by their form alone: mobile numbers, landline and Korean resident numbers written with `-`, card numbers whose check digit is right, email addresses, Korean addresses that name the city, county or district, car plates, and widely used forms of keys.
  - Found only with a word beside them or as the column heading: account numbers (`계좌` or the name of a bank), passport numbers, resident numbers without `-`, landline numbers with blanks or nothing between the parts, and passwords (`비밀번호`, `비번`, `암호`, `password`, `pw`).
  - The word may stand right before the value (`비밀번호: …`, `비밀번호는 …`), in the cell before it (`| 비밀번호 | … |`), as the column heading, or as the heading of a list with one value per line. With other words in between, the value may be missed.
- Things with no fixed form, such as names and companies, are masked only if you list them in `~/.lazyel/mask-words.txt`.
- When the AI writes a label with a file tool, or with a command that only writes, such as `echo … > file`, the real value is put into the file afterwards. Writing and committing on one line is refused, and the AI is told to write the file first.
- If the AI writes a label a little differently (`전화-1`, `[전화 1]`, `[Phone-1]`), the write is refused once and the right label is given. If the words really belong there, the AI repeats the call with the same file and the same text.
- A private key of several lines that was read with line numbers is kept without them. If they cannot be taken off, that label may not be written to a file, and the AI is told to read the key again.
- If a label is still left in a file as plain text, the AI is told which file, and once more before it finishes. In a very large project Lazyel may run out of time and miss one.
- Commit messages and commands that send things out never get real values. The labels go out as they are.
- Values you type in the chat are stopped before the model is called. To send them anyway, start the message with `그대로 보냄:` ("send as is"). A stopped message still stays in the conversation record on this computer. Examples everybody uses, such as `010-0000-0000`, `test@test.com` and `example.com` addresses, do not stop anything.

What it cannot do:

- It cannot mask pictures, PDFs or attachments, and it cannot take back what was sent before you turned it on.
- If only the middle lines of a private key are read (`sed -n 5,20p k.pem`), they go out as they are, because nothing says they are a key.
- It misses bare numbers with no word beside them (`8503121234565`, `110-234-567890`), dates of birth, addresses without a city or district, `name(at)company.com`, numbers spelled out in words, and short passwords such as `PIN 1234`. This list is not complete.
- If a file itself contains the text `[전화-1]`, reading it with a command (`cat`) and writing the whole file again may turn that text into a real value. Reading it with the file tool is safe.
- If the hook does not run or runs out of time, that result is not masked.
- Lazyel does not handle the usage data Antigravity sends. Check Enable Telemetry in Antigravity's settings yourself.
- `lazyel mask restore overwrite` leaves real values in Antigravity's own conversation files. Keep the default, `disk`.
- The list of real values is in `~/.lazyel/mask` and is deleted when a new conversation opens 7 days or more after its last use, even if masking is off by then. Nothing is deleted while you do not use Antigravity.

## Add-ons

Lazyel registers add-ons by reading `lazyel.addon.json` in sibling folders. Registration runs no add-on code, installs nothing and uses no network. The contract is in `contract/README.md`.

Running a registered add-on’s declared command in the workspace no longer prompts just because of its installation path. Lazyel still checks changes to installed files, deletions and transfers to other computers.

### Human-written scenarios

In a `scenario` code block in `.lazyel/scenarios/*.md`, write `expect OK` on the line after `run node smoke.mjs`. `expect-fact` allows synonymous phrasings of supported facts. For the web the order is `url http://127.0.0.1:포트/` → `click #버튼` → `text 기대문구`. Only an installed Playwright is used, headless; without a browser the result is undecided.

After a person compares the pin and content shown by `lazyel scenario run --json`, put `{"approvals":[{"workspace":"작업 폴더 절대 경로","pin":"검토한 해시"}]}` in `scenario-approvals.json` in the Lazyel home outside the workspace. The approved project CLI runs with local user permissions. Changing the scenario requires approval again. If scenarios exist, they are replayed as a final check **in addition to** the brief's existing check commands. If there are none, there is no extra check.

### Repeated-procedure suggestions

`lazyel distill --json` finds the check-command sequences of 3 or more distinct runs in this workspace that were closed after verification, and only displays the content and usage of `scripts/lz-*.sh`. Old check records not bound to a workspace and run ID are not used. It does not rerun commands or reuse past approvals. Only when a person has reviewed the suggestion and approved its fingerprint in `distill-approvals.json` in the external Lazyel home, in the same format as scenarios, does `lazyel distill --save <지문>` save a new file. Existing files are not overwritten.

### Safe refactoring (opt-in)

For refactors and migrations, give `open` or `brief` a repeatable `--golden "node main.mjs A"`. Or list local Node entry points, one per line, in a single `golden` code block in `.lazyel/golden.md`. Expose function calls through a small CLI wrapper. A person registers only trusted commands under the workspace key of `approved-checks.json` in the external Lazyel home. The commands actually run project code, so they do not replace isolation tools.

At start and at completion, the bytes for the same inputs are compared. Use `refactor update <지문>` only after a person has reviewed the change fingerprint from `refactor compare` and pinned it in the home's `refactor-approvals.json` as `{"approvals":[{"workspace":"절대 경로","pin":"변경 지문"}]}`. The existing baseline is preserved. Only up to two files by default are changed since the last green check (`lz.refactorRadius` 1–16). If changed files cannot be checked through the shell, use the file-editing tool. The counts of functions, duplicates and unreferenced exports in the check record are static estimates. External consumers and who made changes are not estimated.

`lazyel refactor preview --snapshot <편집표>` only previews locations. If the source text has moved, is duplicated or has changed, it is not applied automatically.

## What has and has not been checked

Unless noted, this is for v1.0.0.

- Checked (build for 1.1.0): on 2027-01-01, with `agy` 1.6.7 on one Windows 11 Pro PC, a command Lazyel cannot read ran inside the sandbox without a question, and the 7 files `/lz undo` brought back were the same as before. Masked values were not on the AI's side or in the conversation record, and the file got the real value. It was not checked in the Antigravity app window, and not on Linux.

- Checked: on 2027-01-01, on a Windows 11 Pro PC, installation passed with 0 failures. All 860 dangerous forms were blocked or asked about. Of 103 ordinary commands, 9 were put to the user and 31 were sent back to the AI once. If the AI never does what Lazyel tells it, those 31 also reach the user, which makes 40.
- Checked: on 2026-12-31, on the same PC, it was installed with `START.cmd` from an install bundle (ZIP), not with `git clone` (FAIL 0, WARN 1). The bundle also installs with `lazyel update --from`. Checking one command usually took about 0.3 seconds. It caught a report with one number changed (120,000 → 130,000) and passed the correct report.
- On record: in 30 days of records from one Windows PC, this is what it stopped by blocking or asking: 43 commands it could not read to the end that pointed at a whole drive, the home folder or a protected folder, 4 deletes outside the workspace, 2 attempts to throw away unsaved changes, and 1 emptying of the recycle bin. We have not gone through them one by one to see which were really dangerous.
- Checked: in a new Antigravity conversation on the same PC, the Windows text under [Check that it's on](#check-that-its-on), pasted as it is, gave `hooks.fired` PASS. Before the first answer ended it was WARN with only `Stop` unconfirmed; run once more in the same conversation, it was PASS.
- Checked: on 2026-12-27, in Antigravity on Windows 11 with the Turbo setting, `git reset --hard` brought up a confirmation window and the command did not run.
- Checked: on 2026-12-31, the three install lines in the README and doctor (FAIL 0, WARN 1) in a temporary home folder on a Mac.
- [unverified]: typing the README's three install lines as they are on Windows (the `git clone` line has not been run there in any way), the result of sending Antigravity the paste-in text with its third line changed to the Mac path, [Try it](../README.en.md#try-it) done to the end on the Antigravity screen, the README's PowerShell `function lazyel` line, using a value contract in real Antigravity, and `agy plugin validate`.

## Development

The CLI below can be checked with local synthetic files. `commit-msg` needs a closed run, and `local-review` needs a separately configured local reviewer. `vaccinate` requires a real TAP containing a single supported failure. Antigravity input-box commands (`/lz`, `/btw`, `/compact`, `/clear`, `/model`) and the plugin loading and permission screens are outside the scope of these CLI tests.

```
node bin/lazyel lint <파일>   # 글의 존재 여부·슬롭·구조 검사
node bin/lazyel cover --source <원본> --target <결과>   # 원본의 표 행·목록 항목이 결과에 다 있는지
node bin/lazyel failures      # 지난 실행에서 같은 지문으로 되풀이된 실패
node bin/lazyel failures --repairs repairs.json   # 최신 실패의 경계·같은 전제 반복·다음 행동
node bin/lazyel excerpt build.log [--grep "<정규식>"]   # 긴 출력의 실패·끝·질문 구간과 생략량만
node bin/lazyel playbook [이름]  # 일 종류별 길잡이
node bin/lazyel prompt-lint <파일>   # 이미지 프롬프트 규칙 검사
node bin/lazyel open "CSV 내보내기" --artifact export.csv --source input.csv --id order_id --amount total
node bin/lazyel quality report --artifact report.md --source approved-facts.md
node bin/lazyel vaccinate incident.tap --test test/limit.test.mjs
node bin/lazyel local-review summary --artifact report.md   # verify·slop도 가능
node bin/lazyel impact [<파일>...] [--base <ref>]   # 바뀐 파일에 닿는 시험 파일
node bin/lazyel stats [--json]   # 닫힌 실행의 결과와, 보고를 되돌린 관문마다 고쳐서 닫힌 횟수 (비용은 세지 않는다)
node bin/lazyel asks --since 1d --limit 20   # 최근 훅 결정과 가드별 횟수, 반복한 이유
node bin/lazyel asks --since 24h --json
node bin/lazyel asks mark <id> fp            # 오탐으로 표시. 적절한 판정이면 ok
node bin/lazyel commit-msg [실행 ID]   # 닫힌 실행의 목표·한 일·완료 확인 기록으로 지은 커밋 글 초안
node bin/lazyel methods       # 방식 선택 규칙과 측정된 표
node bin/lazyel methods --ledger ledger.json  # 기존 시도의 분모·비용·발동 감사 (새 실행 없음)
node --test                   # 전체 시험
node bin/lazyel doctor        # 오프라인 점검
node bin/lazyel budget        # 상시 문맥 바이트
```

`asks` shows confirmation requests (`ask` and `force_ask`), refusals (`deny`) and continuations (`continue`) across workspaces sharing a Lazyel home. `--since` accepts durations such as `30m`, `24h` or `7d` (default: one day). Guard totals cover the whole period. `--limit` caps each list: recent events and repeated combinations of guard, decision and reason (default 20, maximum 500). Times are UTC. `doctor` counts the confirmation requests and the Stop claim-check notices of the past 24 hours.

Use the event ID (`recent[].id` in JSON) with `asks mark` to label a false positive (`fp`) or an appropriate decision (`ok`). Labels can be changed, never grant approval and do not change guard behavior. A session needs human confirmation to change a label.

After replying, the hook appends one line to `~/.lazyel/asks/<SHA-256 of conversation ID>.jsonl`. Missing IDs share an unknown bucket. It omits arguments and file contents and masks commands, plans, paths and secret patterns in the first reason line. It drops the older half before exceeding 1 MiB per conversation and keeps the 64 most recently updated conversations. Logging failure does not affect the response. Counts reflect retained records, not user approvals or all calls.

The `methods --ledger` input is JSON `{tasks: [과제ID], methods: [{name, cache, feature, attempts}]}`. Each attempt has `task`, `status` (`accepted`/`failed`/`skipped`), `tokens` (`null` if unmetered) and `receipt` (the observation ID of that trigger, `null` if none). If `hold` in the result is not empty, no ranking is made with these costs. Failure costs are summed too. If there are no acceptances or run tokens are missing, cost per acceptance is `null`. The ledger fingerprint only identifies the input version; it does not prove the authenticity of observations or external payments.

`report --criteria handoff.json` only matches handoff evidence without closing the run. The ledger specifies `tree`, `environment`, each criterion's `id`, `artifact`, `kind`, `check`, `input`, and `observations` as `{file,sha256}`. Each referenced observation file records `artifactSha256` and `outcome` (`pass`/`fail`) for the same tree, environment, artifact, check and input. It attaches to a criterion only if it also matches the current artifact version. Old versions, indirect evidence and conflicting observations are unconfirmed. `finish --criteria handoff.json` requires this table in addition to the usual done check, and does not close the run if anything is unconfirmed or failed. The table itself neither runs checks nor authenticates the source of observations.

`refactor preview --snapshot change.json` checks, from `{file,readSha256,before,after}`, the whole file's previous SHA-256 against the current bytes, and that the full line block to replace is unique. Only when they match does it output the line range and a fingerprint of the proposed result. If the version is the same but the full line block is absent, it is `absent`; if there are two or more, `ambiguous`. Because another writer could replace the file right after it is read, it does not write the original. `applied:false` is not an apply check record.

`excerpt build.log` scans the whole file from disk and returns only the tail lines, the first/last failure lines and the surroundings of `--grep` matches within `--max-bytes` (default 4,096 B). It also outputs the source fingerprint, total/returned/omitted bytes and the omitted line ranges. Even with no failure marker, the verdict is `no-failure-marker`, not a pass. If it went over the read limit (200 KiB) and could not read the end, and there is no failure in the earlier part, it is `undetermined`.

`failures --repairs repairs.json` determines, from `{id,premise,exit,log,control?:{exit,log}}` in `attempts[]`, which boundary the latest attempt broke. A permission or limit refusal in the log or control log is `permission`→`halt` (no probing, no retry); exit 126/127 or a control failure on a normal target with the same runner is `runner`→`fix-runner`; a passing control is `product`. When the same premise, same failure fingerprint and same boundary occur twice, `product` becomes `change-premise`, and without a control it is `discriminate`, telling you to run a control check before the third repair. The same message at a different boundary is not counted as a repeat.

Giving `--artifact` adds that check command to the existing `--done`. CSV checks per-ID amounts and totals; reports and video plans check source lists/tables, figures and slop; research additionally checks a minimum of cited URLs/hosts; image prompts check the `prompt-lint` rules. It fails if the whole source cannot be read or there are no facts to match. Sentence agreement judgment is limited to supported unit, subject and period expressions. Citation counts do not prove the content or the authenticity of sources, and passing the check is not approval for external publication.

Reports also get claim checks ([claim-checks.md](claim-checks.md)). They report, by line number, figures that do not stand on a source line or table row with the same label (unit swaps included), citation IDs outside the source set and quotations not found in the source, and, when a trigger such as created time later than modified time or missing EXIF appears, a missing caveat sentence and a definitive verdict resting on that trigger alone. `--source` may be given several times (the first source is the list source). Outside an open `/lz` run, a run claim such as "tests pass" is inconclusive (exit 4). The same checks run in the Stop hook: reports this conversation wrote with file tools are checked against the sources it read, and only line numbers and the names of the findings come back, once per conversation. An equation in a report is recalculated, and its terms are looked for in the sources and in what the conversation saw before writing. Outside `/lz` the final answer is checked too, with or without a report, against the transcript the host keeps for this conversation: tests or builds that did not run, failed or ran only before the last edit, file edits with no successful write on record, descriptions of an image or PDF that was never opened, source links that were never opened, current facts stated without a web lookup in this turn, and "all done" for a listed request. The rules are data in `config/claim-rules.json`, and add-ons can append theirs with `claimRules`.

At Stop these findings no longer ask for a rewrite: they are kept as notes (`note` in `lazyel asks`). A Stop sends a report back only for a certain mismatch of an evidence marker ([evidence-markers.md](evidence-markers.md)): a value written at the end of a fact line as `[fact src=E3 key=id:2 field=amount value=120000]` is recomputed from the original this conversation saw. `lazyel evidence` lists the evidence ids and how to write markers.

`vaccinate` does not execute instructions in logs. It reproduces a single Node TAP error (value mismatch, expected refusal missing) as a real regression test and puts `node --test --test-reporter=tap test/limit.test.mjs` into the brief. The order is `check` failure → record the failure with `vaccinate` → fix the implementation → `check` passes on the same test → `vaccinate`. Weakening the test or making a different test pass produces no draft. `.lazyel/rules/v-<id>.md` is guidance only. Only after a person reviews it is it pinned in `vaccine-approvals.json` in the Lazyel home as `{"approvals":[<출력된 approval 객체>]}`. If the same test and failure are confirmed again in the same workspace, the approved rule outputs `recurrence` (exit 1). Unknown logs are not promoted.

`mutate` checks whether tests catch a real defect. Use it like `node bin/lazyel mutate --file src/add.mjs --find "a+b" --replace "a-b" --check keep="node --test test/add.test.mjs" --check new="node --test test/new.test.mjs" --expect-fail "strictly equal" --require keep`. It copies the workspace to a disposable copy (excluding `.git` and `.lazyel`), first confirms all checks pass before the change, changes exactly one unique location, then sorts each check into `caught` (non-zero exit + expected failure text), `missed` or `other-failure`. A mutation that breaks syntax, or a copy that is red from the start, is undecidable (exit 4). It compares the restored hash with the original and then deletes the copy. If all `--require` checks are `caught`, exit 0; with no `--require`, 0 if any one is `caught`. This is detection power against one mutation, not proof that the test suite as a whole is sufficient.

`companions/lazyel-local` is an optional sibling plugin installed separately. The core does not open sockets or run the companion plugin. Only when the operator has prepared an already-installed local model and keys, write for example `{"lz":{"localReview":{"endpoint":"http://127.0.0.1:11434/v1","model":"local-reader"}}}` in `config.json` in the Lazyel home. Services that relay outside are not supported. The core uses only the public Ed25519 key `local-review-public.pem`, and only the companion plugin reads `local-review-private.pem` (0600) in the home outside the workspace. Keys and models are not installed automatically.

`local-review verify --artifact <파일>` creates `local-review/request.json` for the open run. After the operator calls the sibling plugin's `node bin/review.mjs <작업폴더> <실행ID>`, the same core command checks `response.json`. Only if the signature, model, request ID and current data fingerprint match does it count as local review evidence. Without a response, use the existing human and deterministic checks. `summary` and `slop` are advice, not publication approval or proof of completion. Companion plugin check: `node companions/lazyel-local/bin/doctor.mjs`.

The top acceptance criterion is "clean install → one successful `/lz`" (acceptance criterion 0 in `bench/README.md`). It is looked at in two halves.

- Offline: `node --test test/install.test.mjs`. It copies only the files to be committed into a fresh plugin folder, checks doctor FAIL 0 in an empty Lazyel home, calls the hooks first the way the host would, and checks that verify-skill init → open → brief → check → report via the CLI ends in `결과: 확인됨` (result: confirmed), and that doctor's `hooks.fired` is then PASS.
- Inside the host (done by a person): ① put a fresh copy in the plugin folder of an empty profile and start without `~/.lazyel` ② `doctor` FAIL 0 (`hooks.fired` WARN is expected) ③ once, in a new conversation, `/lz README의 오타 하나를 고치고 확인 명령으로 확인해 줘` (fix one typo in the README and confirm with the check command) ④ the report is `결과: 확인됨`, the check record has exit 0, and `hooks.fired` in a rerun `doctor` is PASS. If any of these fails, no paired comparison is done that day. No run of all four steps in a row is on record yet [unverified]. Hook firing was seen separately ([What has and has not been checked](#what-has-and-has-not-been-checked)).

- When a failure of the same shape occurs twice, block it structurally and write it up in `docs/decisions/` (failure type, layer that handles it, test that catches it). `test/decisions.test.mjs` checks that the test exists.

- Always-on rules and their rationale: `rules/AGENTS.md`, `docs/rules.md`
- Paired comparison kit against lazyneon: `bench/README.md`
- Goal (optimal per-task combination orchestration, owner's instruction 2026-12-09): `docs/ORCHESTRATION-GOAL.md`, harness survey brief `docs/HARNESS-SURVEY-BRIEF.md`
- Table re-judging previously dropped features (2026-12-12): `docs/DROPPED-REVIEW-1212.md`

The default `npm test` and CI use synthetic hard-r7, verdict-s120 and Mac fixtures instead of the external corpus, and verify the browser adapter's judgment and cleanup flow without a real browser. To also check the original external files and real Chromium clicks, run `node scripts/test-live.mjs` in a separate environment prepared with that data, Playwright and Chromium. The substitute tests do not mean the original corpus or real rendering passes.
