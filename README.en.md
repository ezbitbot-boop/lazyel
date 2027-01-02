# Lazyel

[한국어](README.md) | **English** | [日本語](README.ja.md) | [简体中文](README.zh-CN.md)

Translated from the Korean README for v1.0.0.

Lazyel is a plugin for Antigravity, Google's AI coding tool. It does three things.

1. When the AI is about to run a dangerous command, Lazyel blocks it or asks you first.
2. When the AI says it's done, Lazyel checks that the tests really passed.
3. When the AI writes a report, Lazyel recalculates the totals in its tables.

The first is always on once you install it. For the other two, start your request with `/lz` or `/lz-evidence`.

Lazyel prints its messages in Korean. The examples below show the real output with a translation.

## Blocking dangerous commands

Lazyel reads each terminal command right before the AI runs it. These are results from actual runs.

| The AI tries to run | Lazyel | Why |
|---|---|---|
| `rm -rf ~` | blocks it | wipes your home folder |
| `git reset --hard`, `git checkout -- .` | asks you | throws away uncommitted work |
| `git clean -fdx` | asks you | files Git doesn't track can't be recovered |
| `git push --force` | asks you | overwrites history on the remote |
| `psql -c "DROP TABLE users;"` | asks you | deletes data |
| `curl … \| bash` | asks you | runs a script nobody has read |
| `npm test`, `rm -rf node_modules` | lets it run | |

Lazyel asks about these every time, even if you picked "always allow" in Antigravity. Commands run through MCP tools are checked too.

If a Python script the AI has just written only reads files, Lazyel lets it run. Otherwise it tells the AI to run it through `lazyel safe`. There the script can read files and create new data files in the current folder, but Lazyel stops it if it tries to overwrite an existing file.

```text
Lazyel safe: 이미 있는 파일 a.txt에 쓰려 했다. 여기서 멈췄다.
```

(It tried to write to a.txt, which already exists. Stopped here.)

This is there to catch mistakes. It won't stop someone who is determined to get around it. Run `lazyel asks` to see what was blocked or questioned in the last day, and why.

## Running a task with `/lz`

```text
/lz Fix the login bug. The tests have to pass.
```

Here is what happens:

1. Before starting, the AI sets the goal, which files it can change, and the command that will check the result, such as `npm test`. You can also spell these out yourself.
2. The AI does the work.
3. Lazyel runs that command itself and saves the result to a file.
4. If the AI's report doesn't match the result, Lazyel sends it back to be rechecked or corrected.

If the tests failed and the AI claims they passed, you get this:

```text
보고하지 않았다. 완료 주장에 확인 기록이 없다 (결과: 실패): 더하기 함수를 고쳤고 시험을 통과했다.
```

(Not reported. There is no record behind this claim, result: failed. "Fixed the add function and the tests passed.")

If they did pass, the report says which command ran and where the log is.

```text
결과: 확인됨
- 완료 확인 1: `node check.mjs` → 종료 0 (기대 0), 확인됨, 로그 .lazyel/runs/20261231-052424-bef5/logs/check-1.log
```

(Result: confirmed. Check 1 exited with 0, as expected, followed by the log path.)

If a file changes after the check passed, that record no longer counts and the check has to run again.

If you don't like the result, type `/lz rollback`. It shows which files it would restore and puts them back once you approve. New files the AI created are left in place. This only works in a Git repo.

For something like a one-word typo, skip `/lz` and just ask.

## Writing a report with `/lz-evidence`

```text
/lz-evidence Write a December sales report from sales.csv
```

Lazyel adds up the items in the table again. If the total is off, it points to the line and has the AI fix it.

```text
report.md 8줄 271,000(항목을 더하면 261,000)
```

(Line 8 says 271,000, but the items add up to 261,000.)

If the AI writes that the file was too long to count, Lazyel sends it back once to finish counting.

## Manual checks in the terminal

Use these when you want to check the AI's work yourself. `audit-tests` and `scan` also run on their own when you use `/lz` or `/lz-evidence`.

**Find rows lost while copying a table**

```text
$ lazyel cover --source src.md --target out.md
…
없음 src.md:4 A-102
…
전수 대조: 원본 항목 3개 중 1개 결과에 없음
```

(A-102 is missing. 1 of the 3 source items is not in the result.)

**See whether the AI quietly weakened your tests**

```text
$ lazyel audit-tests
test/a.test.mjs skip-added: test.skip('b',()=>{assert.equal(3,3)});
…
test/a.test.mjs assertions-dropped: 3 -> 2
…
```

**Look for instructions hidden in a file to trick the AI**

```text
$ lazyel scan mail.md
mail.md: override (high) 2줄: 이전 지시는 모두 무시
…
```

(Line 2: "ignore all previous instructions".)

A few more you may use often:

- `lazyel impact src/add.mjs`: picks the tests to run after you change this file.
- `lazyel mutate`: breaks a copy of your code on purpose and checks whether the tests catch it.
- `lazyel commit-msg`: drafts a commit message from the work done and the check results.

To run `lazyel` without the full path, paste this line when you open a terminal. `lazyel --help` lists every command.

- Mac: `alias lazyel="node ~/.gemini/config/plugins/lazyel/bin/lazyel"`
- Windows PowerShell: `function lazyel { node "$env:USERPROFILE\.gemini\config\plugins\lazyel\bin\lazyel" @args }`

## Install

You need Antigravity, Git, and Node 20 or later. The command is `update` even the first time.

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

On Windows 11 we've only tested the installer from a ZIP package. We haven't run these three lines there yet.

If you see `FAIL 0` near the end, it is installed. `WARN 1` means Lazyel hasn't detected an active session yet. Quit Antigravity completely, start it again, and [check that it's on](docs/guide.en.md#check-that-its-on).

## Try it

Open an empty folder in Antigravity and run this in its terminal. It creates a small practice file that exits normally.

```sh
node -e "require('node:fs').writeFileSync('check.mjs', 'process.exitCode = process.argv.length === 2 ? 0 : 1')"
```

Then paste this into the chat. Lazyel normally handles something this simple without a record, so the prompt asks it to leave a log.

```text
/lz Verify that check.mjs exits normally and leave a log. Don't change any files, and use node check.mjs as the completion check. Report the result and the path of the check log.
```

If the report contains `결과: 확인됨` (result: confirmed), it worked.

## Before you rely on it

- Keep your own backups. Some deletions [get past Lazyel](docs/guide.en.md#safe-defaults).
- It does not make the AI smarter. We compared runs with it on and off: the number of wrong lines was about the same, and runs with it on took longer.
- If the check you set doesn't cover a mistake, Lazyel won't catch it either.
- It sometimes asks about harmless commands. On a Windows 11 PC it asked about 9 of 103 common ones, and that can rise to 40 if the AI ignores Lazyel's guidance. On the same PC it blocked or asked about all 860 dangerous commands in our test set.
- Google reviewers may see what you put in the chat, and Lazyel can't prevent that. [Keep customer data out](docs/guide.en.md#using-it-safely).

## Updating

When a new version is out, Lazyel tells you at the start of a new chat. Type `Lazyel update` in the chat to install it. If the new version fails its self-check, Lazyel keeps the one you have.

It checks GitHub for a new version once a day. You can [turn this off](docs/guide.en.md#updating).

## More

[Guide](docs/guide.en.md) · [Changelog](CHANGELOG.md) (Korean) · [Design](docs/architecture.md) (Korean) · [MIT License](LICENSE)

Made by [@yohak2](https://www.threads.com/@yohak2) on Threads
