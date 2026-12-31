# Lazyel

[한국어](README.md) | **English** | [日本語](README.ja.md) | [简体中文](README.zh-CN.md)

> Translation of [README.md](README.md) for v0.3.3, as rewritten on 2026-12-31 on top of commit 25ab4f2. If they differ, the Korean README.md is authoritative. Lazyel itself speaks Korean, so its output is shown as it is.

You hand a job to Antigravity, the AI coding tool. It says "all done", and when you open the result, it isn't. Sometimes it throws away work you had not saved.

Lazyel is a plugin you add to Antigravity to cut down on that.

It blocks dangerous commands, such as deleting a whole folder tree, or asks you before they run. Work given with `/lz` is marked `확인됨` (confirmed) only when a check chosen in advance has passed.

## When it steps in

**When the AI is about to delete your whole home folder.** Lazyel blocks it before it runs. For `git reset --hard`, which throws away unsaved work, it stops and asks you.

```text
Lazyel 삭제 방지: 드라이브, 홈, 작업 폴더의 상위를 지운다: ~
```

(Delete guard: this deletes a drive, the home folder or a parent of the workspace: ~)

**When it says it is done and it is not.** For work given with `/lz`, if the test failed and the AI reports that it passed, the report is sent back.

```text
보고하지 않았다. 완료 주장에 확인 기록이 없다 (결과: 실패): 더하기 함수를 고쳤고 시험을 통과했다.
```

(Not reported. The claim of completion has no check record, result: failed: "Fixed the add function and passed the test".)

**When a total in a report is wrong.** For a report given with `/lz-evidence`, it adds up the numbers in the table again, and if they do not match, it names the line and asks.

```text
report.md 8줄 271,000(항목을 더하면 261,000)
```

(Line 8 of report.md says 271,000, but the items add up to 261,000.)

**Checked on a real Windows 11 PC (2026-12-31, commit `3679872`)**

- Installation passed with 0 failures (installed with `START.cmd` from a bundle received separately). A small set of 158 tests run along with it passed too.
- All 281 dangerous forms were blocked or asked about. All 15 everyday commands were let through, and each check usually took about 0.3 seconds.
- It caught a report with one number changed (120,000 → 130,000) and passed the correct report.

## What it can do

| When this happens → this is what you get | What you type |
|---|---|
| **Blocking** | **Works by itself while on** |
| The AI tries to delete your home folder or a whole drive → it is blocked (there are [forms it misses](docs/guide.en.md#safe-defaults)) | |
| It is about to lose unsaved work, database data or Git history → it stops and asks you | |
| It is about to run a script straight from the internet → it stops and asks you | |
| **Handing over work** | **In the Antigravity input box** |
| You worry the AI will cut corners → it has to set a completion check before starting, and the result is kept on record | `/lz <task>` |
| You need a report that counts up data → the totals are added up again, and "too long to count it all" is sent back once to be finished | `/lz-evidence <task>` |
| You do not like what it changed → it shows the files to restore and, once you approve, puts them back as they were (Git folders only) | `/lz rollback` |
| **Letting you know** | **By itself when you use `/lz` or `/lz-evidence`; in a terminal to look on your own** |
| Does a text you received hide instructions meant to trick the AI? → it points to the suspicious lines | `lazyel scan <file>` |
| Did the AI quietly trim the tests to make them pass? → it finds the checks that went missing | `lazyel audit-tests` |
| What should you run after changing this file? → it picks out just the tests that reach it (by itself only when no done check was set) | `lazyel impact <file>` |
| **Checking for yourself** | **In a terminal, after installing (set up with the line below the table)** |
| Did a row get lost when a table was copied? → it finds the missing rows | `lazyel cover --source <file> --target <file>` |
| Would this test even catch a fault? → it puts a deliberate error in a copy of the code and sees whether the test notices | [`lazyel mutate`](docs/guide.en.md#development) |
| Tired of writing commit messages? → it drafts one from what was done and the check results (in Korean) | `lazyel commit-msg` |

To begin with, `/lz` is all you need to know. For work that is easy and can be undone, just ask as usual.

Only for "Checking for yourself", paste one line first each time you open a terminal window. `lazyel --help` lists all 57 commands.

- Mac: `alias lazyel="node ~/.gemini/config/plugins/lazyel/bin/lazyel"`
- Windows PowerShell: `function lazyel { node "$env:USERPROFILE\.gemini\config\plugins\lazyel\bin\lazyel" @args }`

## Install

First install Antigravity, Git, and Node 20 or later. Then type the three lines in order: get it, install it (`update` the first time too), and check it (`doctor`).

Mac terminal:

```sh
git clone https://github.com/ezbitbot-boop/lazyel.git && cd lazyel
node bin/lazyel update --from .
node ~/.gemini/config/plugins/lazyel/bin/lazyel doctor
```

Windows PowerShell (there is no record yet of typing these three lines as they are on a real PC [unverified]):

```powershell
git clone https://github.com/ezbitbot-boop/lazyel.git; Set-Location lazyel
node bin/lazyel update --from .
node "$env:USERPROFILE\.gemini\config\plugins\lazyel\bin\lazyel" doctor
```

It is installed when you see `결과: FAIL 0, WARN 1 (통과)` (result: passed). The WARN 1 is not a fault. It means it is not yet known whether Lazyel is on (`hooks.fired`), which you check just below. Now quit Antigravity completely and start it again.

## See whether it is on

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

WARN is normal in the first answer. One of the hooks (the connections through which Antigravity calls Lazyel) is called when an answer ends, so the check has to run once more. If the second is also WARN, or the AI does not know the ID, see [When it is not on](docs/guide.en.md#when-it-is-not-on).

## First try

1. Make an empty folder, open it in Antigravity, and make a practice file in a terminal in that folder.

```sh
node -e "require('node:fs').writeFileSync('check.mjs', 'process.exitCode = process.argv.length === 2 ? 0 : 1')"
```

2. Send this in the Antigravity input box. It asks for a recorded practice run (one that leaves a check record) that checks whether `check.mjs` exits normally, without editing files.

```text
/lz 기록형으로 연습해 줘. 목표는 check.mjs가 정상 종료하는지 확인하는 거야. 파일을 고치지 말고 완료 검사는 node check.mjs로 해. 확인 기록과 검사 로그 경로를 보고해.
```

3. It worked if the report has `결과: 확인됨` (result: confirmed) and `종료 0 (기대 0)` (exit 0, expected 0).

## What it cannot do

- **It does not make the AI any smarter.** Comparing answers with Lazyel on and off, the number of wrong lines was about the same, and it took longer with it on.
- **It does not stop a deliberate way around.** There are also [deletes it misses](docs/guide.en.md#safe-defaults), so back up important data separately.
- **It does not know about mistakes the chosen check does not look at.** Nor can it compare a document you ask about without a file name, as in "look at the last meeting notes too".
- **It still asks now and then.** Of 103 common, harmless Windows commands it asks about 8 (measured on a Mac standing in for Windows, taking it that the AI does what Lazyel tells it). It sends 32 back to the AI once instead of asking you: a script the AI has just written runs under `lazyel safe`, which lets it only read and make new data files, and a command hidden in variables has to be spelled out. The watched run guards against mistakes; it is not a complete sandbox. If the AI ignores what it is told, it asks about up to 40. Not measured on real Windows yet. The version before asked about 69 on a real PC.
  - In 30 days of records from one Windows PC it stopped, by blocking or asking: 43 commands it could not read to the end that pointed at a whole drive, the home folder or a protected folder, 4 deletes outside the workspace, 2 attempts to throw away unsaved changes, and 1 emptying of the recycle bin. We have not gone through them one by one to see which were really dangerous.
- **It does not protect what you put into a conversation.** Google reviewers may see it, so [do not put in](docs/guide.en.md#using-it-safely) customer data or original evidence.

## More documents

Only the detailed guide is translated. The rest are in Korean, except the evidence markers, which are in English.

- [Detailed guide](docs/guide.en.md): updating, uninstalling, settings, account cautions, sample output
- Report checks: [evidence markers](docs/evidence-markers.md), [claim checks](docs/claim-checks.md)
- [Design](docs/architecture.md), [what changed](CHANGELOG.md)

## Status and license

Status: v0.3.3. MIT license ([LICENSE](LICENSE)).

Checked on 2026-12-31. [What is still unverified](docs/guide.en.md#what-has-and-has-not-been-checked)

- Windows 11 Pro PC: installation (FAIL 0), and `hooks.fired` PASS in a new Antigravity conversation. It was installed with `START.cmd` from a bundle (zip) received separately, not with `git clone`.
- Temporary home folder on a Mac: the three lines above (FAIL 0).
