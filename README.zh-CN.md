# Lazyel

[한국어](README.md) | [English](README.en.md) | [日本語](README.ja.md) | **简体中文**

译自韩文版 README（v1.1.1）。

Lazyel 是 Google 的 AI 编程工具 Antigravity 的插件，主要做三件事。

1. AI 要执行危险命令时，拦下来，或者先问你。
2. AI 说“做完了”时，核实检查是不是真的通过了。
3. AI 写的报告里有表格时，把合计重新算一遍。

第 1 项装好后一直生效。要用第 2、3 项，就在任务前面加上 `/lz` 或 `/lz-evidence`。

Lazyel 的提示是韩文。下面的例子都是真实输出，并附上译文。

## 拦住危险命令

AI 在终端执行命令之前，Lazyel 会先看一遍。下表是实际试过的结果。

| AI 想执行的命令 | Lazyel | 原因 |
|---|---|---|
| `rm -rf ~` | 拦下 | 会删掉整个主目录 |
| `git reset --hard`、`git checkout -- .` | 用了 `/lz` 就先问你，否则做好副本再执行 | 没提交的工作会丢失 |
| `git clean -fdx` | 用了 `/lz` 就先问你，否则做好副本再执行 | 不在 Git 里的文件删了就找不回来 |
| `git push --force` | 先问你 | 会覆盖远程仓库的历史 |
| `psql -c "DROP TABLE users;"` | 先问你 | 会删掉数据 |
| `curl … \| bash` | 先问你 | 下载的脚本看都没看就直接执行 |
| `scp 名单.xlsx 服务器:`、`curl -T 名单.xlsx …` | 先问你 | 文件会传到别的电脑 |
| `npm test`、`rm -rf node_modules` | 放行 | |

就算你在 Antigravity 里选了“始终允许”，像上表那样明显无法恢复、或明显会发到外面的命令，还是每次都问。通过 MCP 工具执行的命令也会检查。

AI 刚写好的 Python 脚本如果只是读文件，就直接放行。否则 Lazyel 会让 AI 改用 `lazyel safe` 来运行。这样脚本只能读文件，以及在当前文件夹里新建数据文件，一旦要覆盖已有文件，就会当场停下。

```text
Lazyel safe: 이미 있는 파일 a.txt에 쓰려 했다. 여기서 멈췄다.
```

（脚本想写入已经存在的文件 a.txt，到这里停下了。）

这是用来防失误的，存心要绕过去的话拦不住。最近一天拦了什么、问了什么，可以用 `lazyel asks` 查看。

## 少问一些，也能退回去：`/lz undo`

从 1.1.0 起，在 Mac 和 Windows 上，像 `node -e`、`python3 -c`、`eval` 这样 Lazyel 无法读完整的命令，大多不再询问。它会先给项目做一份副本，再让命令只在 Antigravity 的沙箱里运行。像 Turbo 这样没有沙箱时，如果读出代码只用常见的数据处理库、只写项目里面，就先做副本再直接运行（从 1.1.1 起，仅限没有用 `/lz` 的对话）。会删除内容、调用其他程序、使用 Lazyel 不认识的库、访问网络或项目之外的，照旧询问。这时没有沙箱保护，按数据文件里写的路径写到外面的代码，或故意隐藏行为的代码，拦不住。Linux 上还没有验证过，所以是关闭的。

没有输入 `/lz` 的对话里，只有无法恢复的删除和把文件发到外面才会拦下或询问。在项目里删掉的东西，只要能用副本找回来就不问。`scp`、`curl -T`、`vercel --prod` 这类常见的发送和部署，就算选了“始终允许”也每次都问。也有不会询问的途径，请看[指南](docs/guide.zh-CN.md#输入与不输入-lz-的区别)。普通的 `git push` 不问。要动 Lazyel 自己的设置和记录时，始终拦下或询问。

只要输入过一次 `/lz`，这次对话到最后都会仔细询问。只输入 `/lz undo` 不算。遮盖个人信息只要打开了，不管有没有 `/lz` 都一直有效。

如果命令弄坏了文件，在聊天框里这样输入。第一行列出改了什么，并带上编号。第二行退回到那个编号的命令执行之前。你亲自输入第二行就算批准，Lazyel 不会再问一遍。

```text
/lz undo
/lz undo 20270101-125148-5665 --yes
```

- 之后做的提交也会消失。如果退错了，这一步也可以再退回来。
- 项目外的文件、`node_modules`，以及工具生成的大型 `build`、`dist` 文件夹，不在副本里。所以命令要改项目外的东西时，照旧先问你。
- 刚改过的大文件（超过 32 MB）可能不在副本里。缺了哪些文件、退回后会丢什么，列表里都会写出名字，请先看一遍。
- 项目非常大时，副本可能来不及做好。没有副本就运行的命令，会连同原因列在 `/lz undo` 列表的最上面。
- 被删的文件只能找回内容，日期和 Finder 标签回不来。
- 副本放在这台电脑的 `~/.lazyel/undo`，保留 7 天。`.env` 和客户信息也原样在里面，没有遮盖。
- 要关闭，就在 `~/.lazyel/config.json` 里写 `{"lz": {"sandbox": "off"}}`。这样不做副本，照旧询问。

## 交代任务：`/lz`

```text
/lz 修一下登录的 bug，测试也要通过
```

这样交代之后，会按下面的顺序进行。

1. 动手之前，AI 先定好目标、可以改动的范围，以及用来确认完成的命令（比如 `npm test`）。你也可以自己定好写进去。
2. AI 干活。
3. Lazyel 亲自运行那条命令，把结果存成文件。
4. 如果报告和结果对不上，就退回给 AI，让它重新检查，或者照实改写。

测试没过，AI 却说过了，就会看到这个：

```text
보고하지 않았다. 완료 주장에 확인 기록이 없다 (결과: 실패): 더하기 함수를 고쳤고 시험을 통과했다.
```

（未报告。声称已完成，但没有检查记录，结果：失败。“修好了加法函数，测试也通过了。”）

如果真的通过了，报告里会写明运行了哪条命令、日志在哪里。

```text
결과: 확인됨
- 완료 확인 1: `node check.mjs` → 종료 0 (기대 0), 확인됨, 로그 .lazyel/runs/20261231-052424-bef5/logs/check-1.log
```

（结果：已确认。完成检查 1 的退出码是 0，与预期一致，后面是日志路径。）

检查通过之后又改了文件，那条记录就作废，要重新检查。

对结果不满意，就输入 `/lz rollback`。它会先列出要还原的文件，你亲自输入其中给出的 `--yes` 那一行后，再恢复到交代任务之前的状态。AI 新建的文件不会删除，会留在原处。只能在 Git 仓库里用。

只是改个错别字的话，不加 `/lz` 直接说更快。

## 让 AI 写报告：`/lz-evidence`

```text
/lz-evidence 用 sales.csv 写一份 12 月的销售报告
```

Lazyel 会把表里的各项重新加一遍，和合计对不上就指出是第几行，让 AI 改正。

```text
report.md 8줄 271,000(항목을 더하면 261,000)
```

（report.md 第 8 行写的是 271,000，但各项加起来是 261,000。）

如果 AI 写“文件太长，没能数完”，会退回一次，让它数到底。

## 遮盖个人信息

一开始是关闭的。要打开，请自己在终端里输入下面这行。如果提示找不到命令，先粘贴[准备用的那一行](#自己在终端里检查)。

```text
lazyel mask mode mask
```

要关闭，就输入：

```text
lazyel mask mode off
```

打开后，常见写法的电话号码、韩国居民登记号、邮箱、账号、地址、密码等，会换成 `[전화-1]`（电话 1）这样的标记再给 AI 看。AI 写项目文件时用了这个标记，Lazyel 会在文件里放回真实的值。如果你在聊天框里直接输入这类内容，会在送到 AI 之前停下。

- 它不会自动认出人名。请把要遮盖的名字写进 `~/.lazyel/mask-words.txt`，每行一个。
- 图片、PDF 和附件遮盖不了。旁边没有说明是什么号码的纯数字，以及没见过的格式，也会漏掉。就算打开了，也尽量不要放客户信息。
- 标记和真实值的对照表放在这台电脑的 `~/.lazyel/mask`，最后一次使用 7 天后删除。
- 如果 AI 把标记写得稍有不同（`전화-1`），或者标记原样留在了文件里，会通知 AI 改正。

详情见[指南](docs/guide.zh-CN.md#遮盖个人信息)。

## 自己在终端里检查

想亲自检查 AI 做的事时可以用这些命令。用 `/lz` 或 `/lz-evidence` 交代任务时，`audit-tests` 和 `scan` 也会自动运行。

**找出抄表格时漏掉的行**

```text
$ lazyel cover --source src.md --target out.md
…
없음 src.md:4 A-102
…
전수 대조: 원본 항목 3개 중 1개 결과에 없음
```

（缺少 A-102。原表 3 项中有 1 项不在结果里。）

**看看 AI 有没有悄悄删减测试**

```text
$ lazyel audit-tests
test/a.test.mjs skip-added: test.skip('b',()=>{assert.equal(3,3)});
…
test/a.test.mjs assertions-dropped: 3 -> 2
…
```

**看看收到的文字里有没有藏着骗 AI 的指令**

```text
$ lazyel scan mail.md
mail.md: override (high) 2줄: 이전 지시는 모두 무시
…
```

（第 2 行：“忽略之前的所有指令”。）

另外几个常用命令：

- `lazyel impact src/add.mjs`：改了这个文件后，挑出该跑的测试。
- `lazyel mutate`：故意弄坏一份代码副本，看测试能不能发现。
- `lazyel commit-msg`：根据做过的事和检查结果起草提交说明。

想直接输入 `lazyel` 来用，请在打开终端后先粘贴下面这一行。全部命令见 `lazyel --help`。

- Mac：`alias lazyel="node ~/.gemini/config/plugins/lazyel/bin/lazyel"`
- Windows PowerShell：`function lazyel { node "$env:USERPROFILE\.gemini\config\plugins\lazyel\bin\lazyel" @args }`

## 安装

需要 Antigravity、Git 和 Node 20 或更高版本。第一次安装用的命令也是 `update`。

Mac：

```sh
git clone https://github.com/ezbitbot-boop/lazyel.git && cd lazyel
node bin/lazyel update --from .
node ~/.gemini/config/plugins/lazyel/bin/lazyel doctor
```

Windows PowerShell：

```powershell
git clone https://github.com/ezbitbot-boop/lazyel.git; Set-Location lazyel
node bin/lazyel update --from .
node "$env:USERPROFILE\.gemini\config\plugins\lazyel\bin\lazyel" doctor
```

在 Windows 11 上，我们试过用 ZIP 包里的安装文件安装，还没有原样运行过上面这三行。

结尾处出现 `FAIL 0` 就说明装好了。`WARN 1` 表示还没确认插件已经生效。请完全退出 Antigravity 再重新打开，然后[确认是否生效](docs/guide.zh-CN.md#确认是否生效)。

## 试一试

用 Antigravity 打开一个空文件夹，在终端里运行下面这一行，会生成一个练习用的小文件 `check.mjs`。

```sh
node -e "require('node:fs').writeFileSync('check.mjs', 'process.exitCode = process.argv.length === 2 ? 0 : 1')"
```

然后把下面这段话粘贴到聊天框。这么简单的事平时会直接处理，不留记录，所以练习时要明确让它留下日志。Lazyel 只能识别韩文和英文的这种要求，请直接粘贴英文原文。

```text
/lz Verify that check.mjs exits normally and leave a log. Don't change any files, and use node check.mjs as the completion check. Report the result and the path of the check log.
```

（确认 check.mjs 能正常退出，并留下日志。不要改动任何文件，用 node check.mjs 作为完成检查。报告结果和检查日志的路径。）

报告里有 `결과: 확인됨`（结果：已确认）就成功了。

## 使用前须知

- 请自己另做备份。有些删除操作 [Lazyel 会漏掉](docs/guide.zh-CN.md#安全默认值)。
- 它不会让 AI 变聪明。Lazyel 只是核实做过的事，并因此多花一些时间。
- 你定的检查查不到的错误，Lazyel 也不会知道。
- 没问题的命令，它偶尔也会问。1.0.0 在一台 Windows 11 电脑上试了 103 条常用命令，有 9 条会问。如果 AI 不听 Lazyel 的提示，最多会增加到 40 条。1.1.0 改得问得更少，但还没有在那台电脑上重新测过。在同一台电脑上，为测试收集的 860 条危险命令全部被拦下或先询问。
- AI 看到的内容，Google 的审核人员也可能看到。[遮盖个人信息](#遮盖个人信息)一开始是关闭的。打开后，文件和命令结果里的电话号码、邮箱等，会在 AI 看到之前换成标记。但没登记的人名、少见的格式、图片、PDF 和你自己附上的文件，仍可能原样发出去。绝对不能外传的东西，[不要放进来](docs/guide.zh-CN.md#安全使用)。

## 更新

有新版本时，Lazyel 会在你用 `/lz` 交代任务的对话里告诉你。在聊天框里输入 `Lazyel update`，就会换成新版本。写 `please update lazyel` 也可以，但不要加别的话。如果新版本没通过自检，就继续用现在的版本。

它每天去 GitHub 看一次有没有新版本，[也可以关掉](docs/guide.zh-CN.md#更新)。

## 更多

[使用指南](docs/guide.zh-CN.md) · [更新日志](CHANGELOG.md)（韩语） · [设计](docs/architecture.md)（韩语） · [MIT 许可证](LICENSE)

作者：Threads [@yohak2](https://www.threads.com/@yohak2)
