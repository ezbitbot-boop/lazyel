# Lazyel

[한국어](README.md) | **English** | [日本語](README.ja.md) | [简体中文](README.zh-CN.md)

> Translation of [README.md](README.md) for v0.3.3 (README commit 684ca4c). If they differ, the Korean README.md is authoritative. Lazyel itself speaks Korean, so its output is shown as it is.

Lazyel is a plugin for Antigravity, the AI coding tool. It blocks dangerous commands or asks you before they run, and when the AI says "done" it compares that with the check results.

## What it does

The decisions and output below come from running Lazyel on 2026-12-27, installed in a temporary folder. From long output, only the relevant lines are shown.

### 1. It blocks dangerous commands or asks first

This is always on once installed.

| Command the AI wants to run | Lazyel | The reason it gives |
|---|---|---|
| `rm -rf ~` | Blocks | Deletes a drive, the home folder or a parent of the workspace: ~ |
| `git reset --hard` | Asks | Throws away uncommitted changes |
| `rm notes.txt` (a file not in Git) | Asks | A delete that cannot be undone (file not in Git) |
| `rm -rf /tmp/lz-demo` | Lets it run | Deletes inside a temporary folder are not asked about |

The two "Asks" rows are asked every time, even if you chose "always allow" or Turbo in Antigravity.

### 2. It compares "done" with the check results

This runs for work given with `/lz`. If the test failed and the AI reports "fixed, and the test passed", the report is sent back.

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

### 3. It adds up the totals in a report again

This runs for investigations given with `/lz-evidence`. If the items in a table are 96,000 · 120,000 · 45,000 and the report gives the total as 271,000, Lazyel asks about it once.

```text
라젤 계산값 확인(한 번만): 보고서의 항목과 안 맞는 계산값이 있다. report.md 7줄 271,000(항목을 더하면 261,000). 원본에서 명령으로 다시 계산해 틀린 쪽을 고친다. 합계가 맞으면 그대로 둔다.
```

(A worked-out figure does not match the report's own items: line 7 of report.md says 271,000, but the items add up to 261,000. Work it out again from the original and fix whichever side is wrong.)

## Install

You need Antigravity, Git, and Node 20 or later. There are three steps: get it, install it, check it.

Mac:

```sh
git clone https://github.com/ezbitbot-boop/lazyel.git && cd lazyel
node bin/lazyel update --from .
node ~/.gemini/config/plugins/lazyel/bin/lazyel doctor
```

Windows PowerShell:

```powershell
git clone https://github.com/ezbitbot-boop/lazyel.git; Set-Location lazyel
node bin/lazyel update --from .
node "$env:USERPROFILE\.gemini\config\plugins\lazyel\bin\lazyel" doctor
```

You are done when the last lines include this.

```text
결과: FAIL 0, WARN 1 (통과)
```

The one WARN is `hooks.fired`. This is expected because this command does not specify a conversation. Now quit Antigravity completely and start it again.

**Lazyel works only in a folder you trust.** Since Antigravity 2.43.0 (2026-12-22), [workspace trust](https://antigravity.google/docs/changelog) is being turned on gradually. A folder you have not trusted opens in Restricted Mode, which blocks repository hooks and the executable parts of plugins. Whether this also blocks the hooks of Lazyel installed in the home folder, as above, has not been checked on a real machine [unverified].

There are two ways to see whether it is on.

- `lazyel asks`: lists what Lazyel asked about or blocked. It is empty if nothing has been asked or blocked yet.
- `lazyel doctor --session "<conversation ID>"`: `hooks.fired` is PASS only if SessionStart, PreToolUse with a named tool, and Stop were all observed within the last 15 minutes for that installation, workspace, and conversation. Without a conversation ID it is always WARN.

Here `lazyel` means `node <install folder>/bin/lazyel`. The exact conditions are in [Installation in detail](docs/guide.en.md#installation-in-detail).

To uninstall, delete the install folder `~/.gemini/config/plugins/lazyel` (Windows: `%USERPROFILE%\.gemini\config\plugins\lazyel`). Updating and rolling back are covered in [Installation in detail](docs/guide.en.md#installation-in-detail).

## First try

1. Make an empty folder and open it in Antigravity.
2. In a terminal in that folder, make a practice file.

```sh
node -e "require('node:fs').writeFileSync('check.mjs', 'process.exitCode = process.argv.length === 2 ? 0 : 1')"
```

3. Send this in the Antigravity input box. It asks for a recorded practice run that checks whether `check.mjs` exits normally, without editing files.

```text
/lz 기록형으로 연습해 줘. 목표는 check.mjs가 정상 종료하는지 확인하는 거야. 파일을 고치지 말고 완료 검사는 node check.mjs로 해. 확인 기록과 검사 로그 경로를 보고해.
```

4. Look for lines like these in the report ("Result: confirmed", then the check, its exit code and its log). The run ID is different every time.

```text
결과: 확인됨
- 완료 확인 1: `node check.mjs` → 종료 0 (기대 0), 확인됨, 로그 .lazyel/runs/20261227-031901-bdc7/logs/check-1.log
```

This output comes from running [the same commands in a terminal](docs/guide.en.md#see-the-same-check-record-in-a-terminal). There is no record yet of all four steps done to the end in a freshly installed Antigravity.

For everyday work, choose like this.

| When | Do this |
|---|---|
| The work is easy and can be undone | Just ask as usual. The dangerous-command check is enough |
| A mistake in an edit, deploy or delete would be costly | `/lz <task>` |
| You want a report that counts and adds up data | `/lz-evidence <task>` |

## What it cannot do, and what to watch for

- **There is no evidence yet that answers become more accurate.** Comparing Lazyel on and off, the number of wrong lines was about the same, and it took longer with Lazyel on.
- **It is not isolation.** Hooks (the checks Antigravity calls before a command) only stop mistakes. They do not stop a deliberate way around, and some deletes are missed. Back up important data separately, and use a sandbox or a separate OS user if you need containment. The forms it misses are listed in [Safe defaults](docs/guide.en.md#safe-defaults).
- **It cannot compare a document you mention without a file name.** If you say "put docs/guide.md in a table, and look at the last meeting notes too", only `docs/guide.md` is compared. The result reads `docs/guide.md만 대조됨` (only docs/guide.md was compared) instead of `확인됨` (confirmed), and the end of the report states only what was compared. It does not point out that the meeting notes were left out.
- **It knows only what was checked.** `확인됨` (confirmed) means the chosen check command passed. It does not know about mistakes that check does not look at.

### Account and data

From the [Antigravity Additional Terms](https://antigravity.google/terms) and [FAQ](https://antigravity.google/docs/faq), as checked on 2026-12-19.

- Using Antigravity sign-in tokens in other tools, or sharing or reselling one person's usage, can get access suspended.
- Run `agy -p` one at a time. There are cases of suspension after many runs at once.
- Do not put customer data or original evidence into a conversation. Google reviewers may see conversations.

Permitted uses and account settings are in [Using it safely](docs/guide.en.md#using-it-safely).

## More documents

Only the detailed guide is translated. The others are in Korean.

| What you want to know | Document |
|---|---|
| Installation, `/lz` steps, settings, safe defaults, add-ons, development commands | [Detailed guide](docs/guide.en.md) |
| How to attach evidence to figures in a report | [Evidence markers](docs/evidence-markers.md) |
| Report claim checks and their limits | [Claim checks](docs/claim-checks.md) |
| Recomputing result values from the originals | [Value contract](docs/value-contract.md) |
| Choosing a model for the work, and self-tests | [Bench assignment](docs/bench-router.md) |
| What the code stops and what it cannot | [Design](docs/architecture.md) |
| What changed | [CHANGELOG](CHANGELOG.md) |

## Status and license

Status: v0.3.3. This is what has and has not been seen on real machines.

- Checked: installation and doctor (FAIL 0) on Windows 11 on 2026-12-27. The same day, in Antigravity on that PC with the Turbo setting, `git reset --hard` brought up a confirmation window and the command did not run.
- Checked: the three install lines above and doctor (FAIL 0) on a Mac, in a temporary home folder.
- [unverified]: using a value contract in real Antigravity, `agy plugin validate`, and the `git clone` line on Windows.

MIT license. See [LICENSE](LICENSE).
