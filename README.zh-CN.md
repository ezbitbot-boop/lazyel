# Lazyel

[한국어](README.md) | [English](README.en.md) | [日本語](README.ja.md) | **简体中文**

> 本文是 [README.md](README.md) 的译本（基准版本 0.3.3，2026-12-31 在提交 25ab4f2 之上重写的版本）。如有不一致，以韩文 README.md 为准。Lazyel 的输出是韩文，这里原样列出。

把活儿交给 AI 编程工具 Antigravity，它说“都做完了”，打开一看却没做好。有时它还会把没保存的工作弄丢。

Lazyel 就是为了减少这种事而装在 Antigravity 上的插件。

像整个删除文件夹这样的危险命令，执行前会被拦下或先问你。用 `/lz` 交办的工作，只有事先定好的检查通过了，才会写上 `확인됨`（已确认）。

## 这些时候它会站出来

**AI 要把整个主目录删掉时。** 执行前就拦下。对会丢掉未保存工作的 `git reset --hard`，它会停下来问你。

```text
Lazyel 삭제 방지: 드라이브, 홈, 작업 폴더의 상위를 지운다: ~
```

（删除防护：会删除驱动器、主目录或工作文件夹的上级：~）

**没做好却说做好了时。** 用 `/lz` 交办的工作，测试失败了却报告“通过了”，就会被退回。

```text
보고하지 않았다. 완료 주장에 확인 기록이 없다 (결과: 실패): 더하기 함수를 고쳤고 시험을 통과했다.
```

（没有报告。完成声明没有确认记录，结果：失败：“修好了加法函数并通过测试”。）

**报告里的合计算错时。** 用 `/lz-evidence` 交办的报告，它会把表里的数字重新加一遍，对不上就指出是第几行并追问。

```text
report.md 8줄 271,000(항목을 더하면 261,000)
```

（report.md 第 8 行是 271,000，各项相加是 261,000。）

**在真实的 Windows 11 电脑上确认（2026-12-31，提交 `3679872`）**

- 安装通过，失败 0（用另外收到的安装包里的 `START.cmd` 安装）。一起运行的 158 个小测试也通过了。
- 281 种危险写法全部被拦下或询问。15 条常用的正常命令全部放行，每次通常约 0.3 秒。
- 查出了改动一个数字的报告（120,000 → 130,000），正确的报告则通过。

## 能做什么

| 遇到这种事 → 它这样帮你 | 怎么用 |
|---|---|
| **拦下** | **开着就自动生效** |
| 要把主目录或整个驱动器删掉 → 拦下（也有[会漏掉的形式](docs/guide.zh-CN.md#安全默认值)） | |
| 要弄丢未保存的工作、数据库资料或 Git 修改记录 → 停下来问你 | |
| 要直接运行从网上取来的脚本 → 停下来问你 | |
| **交办工作** | **在 Antigravity 输入框** |
| 担心 AI 敷衍了事 → 让它在开始前定好完成检查，并把结果留成记录 | `/lz <要交办的事>` |
| 要清点资料写报告 → 重新计算合计；如果说“太长没数完”，会退回一次让它接着数 | `/lz-evidence <要交办的事>` |
| 不满意它改的内容 → 列出要还原的文件，你批准后恢复到交办之前（仅限 Git 文件夹） | `/lz rollback` |
| **提醒** | **用 `/lz` 或 `/lz-evidence` 交办时自动进行；想单独查看时在终端里** |
| 收到的文字里有没有藏着骗 AI 的指令 → 指出可疑的行 | `lazyel scan <file>` |
| AI 是不是悄悄删减测试才通过的 → 找出少掉的检查 | `lazyel audit-tests` |
| 改了这个文件该跑哪些测试 → 只挑出相关的测试（只有没定完成检查时才自动进行） | `lazyel impact <file>` |
| **自己检查** | **安装后在终端里（先做表格下方的一行准备）** |
| 抄表格时有没有漏行 → 找出漏掉的行 | `lazyel cover --source <file> --target <file>` |
| 这个测试真能发现故障吗 → 在代码副本里故意放一个错误，看测试能不能发现 | [`lazyel mutate`](docs/guide.zh-CN.md#开发) |
| 懒得写提交说明 → 根据做过的事和检查结果写出草稿（韩文） | `lazyel commit-msg` |

刚开始只要知道 `/lz` 就够了。简单、可以撤销的事，像平时一样说就行。

只有用“自己检查”时，才需要在每次新开终端窗口后先粘贴一行。全部 57 个命令见 `lazyel --help`。

- Mac：`alias lazyel="node ~/.gemini/config/plugins/lazyel/bin/lazyel"`
- Windows PowerShell：`function lazyel { node "$env:USERPROFILE\.gemini\config\plugins\lazyel\bin\lazyel" @args }`

## 安装

先装好 Antigravity、Git 和 Node 20 或更高版本，再依次输入三行命令：获取、安装（第一次也用 `update`）、检查（`doctor`）。

Mac 终端：

```sh
git clone https://github.com/ezbitbot-boop/lazyel.git && cd lazyel
node bin/lazyel update --from .
node ~/.gemini/config/plugins/lazyel/bin/lazyel doctor
```

Windows PowerShell（还没有在真实电脑上照原样输入这三行的记录 [未确认]）：

```powershell
git clone https://github.com/ezbitbot-boop/lazyel.git; Set-Location lazyel
node bin/lazyel update --from .
node "$env:USERPROFILE\.gemini\config\plugins\lazyel\bin\lazyel" doctor
```

出现 `결과: FAIL 0, WARN 1 (통과)`（结果：通过）就是装好了。WARN 1 不是故障，而是还不知道是否已生效（`hooks.fired`），下面马上确认。现在完全退出 Antigravity，再重新打开。

## 看是否已生效

1. 在 Antigravity 里打开新对话，粘贴下面的文字。对话 ID 由 AI 填写。

```text
라젤이 켜졌는지 확인해 줘. 파일은 고치지 마.
지금 이 대화 ID로 아래를 돌리고 hooks.fired 줄을 그대로 보여 줘.
node "%USERPROFILE%\.gemini\config\plugins\lazyel\bin\lazyel" doctor --session "이 대화 ID"
```

（这段话请 AI 不改文件，用本对话的 ID 运行命令，并原样显示 `hooks.fired` 那一行。）

在 Mac 上，把第三行换成 `node ~/.gemini/config/plugins/lazyel/bin/lazyel doctor --session "이 대화 ID"`。

2. 回答结束后，在同一对话里发送 `같은 명령을 한 번 더 돌리고 hooks.fired 줄만 보여 줘.`（把同一命令再运行一次，只显示 `hooks.fired` 那一行）。行首是 `PASS` 就是已生效。

```text
PASS  hooks.fired        현재 세션·작업 폴더·설치본: 최근 15분 내 등록 훅 모두 관측
```

（在当前会话、工作文件夹和安装副本中，最近 15 分钟内观察到了所有已注册的钩子。）

第一次回答是 WARN 属于正常。有的钩子（Antigravity 调用 Lazyel 的连接）在回答结束时才被调用，所以要再运行一次。第二次仍是 WARN，或 AI 不知道 ID 时，见[没有生效时](docs/guide.zh-CN.md#没有生效时)。

## 第一次试用

1. 新建一个空文件夹，用 Antigravity 打开，并在该文件夹的终端里创建练习文件。

```sh
node -e "require('node:fs').writeFileSync('check.mjs', 'process.exitCode = process.argv.length === 2 ? 0 : 1')"
```

2. 在 Antigravity 输入框发送下面的内容。它要求做一次带记录（留下检查记录）的练习：不改文件，只确认 `check.mjs` 能否正常退出。

```text
/lz 기록형으로 연습해 줘. 목표는 check.mjs가 정상 종료하는지 확인하는 거야. 파일을 고치지 말고 완료 검사는 node check.mjs로 해. 확인 기록과 검사 로그 경로를 보고해.
```

3. 报告里有 `결과: 확인됨`（结果：已确认）和 `종료 0 (기대 0)`（退出码 0，预期 0）就可以了。

## 做不到的事

- **不能让 AI 变聪明。** 对比开启和关闭时的回答，错误行数差不多，开启时花的时间更长。
- **拦不住有意绕开的做法。** 也有[会漏掉的删除](docs/guide.zh-CN.md#安全默认值)，重要资料请另行备份。
- **定好的检查看不到的错误，它不知道。** 像“也看看上次的会议记录”这样没有说出文件名的文档，也无法核对。
- **现在偶尔还会问。** 103 种常见的无害 Windows 命令里，它会询问 8 种（在模拟 Windows 的 Mac 上测得，并假定 AI 按 Lazyel 的提示重新调用）。另有 32 种不问人，而是退回给 AI 一次：刚写好的脚本用 `lazyel safe` 运行，只能读取和新建数据文件；藏在变量里的命令要写明后再调用。受监视的运行用来防止失误，并不是完全的隔离。如果 AI 不按提示做，最多会询问 40 种。还没有在真实 Windows 上测过。上一版在真实电脑上询问了 69 种。
  - 在一台 Windows 电脑 30 天的记录里，被它拦下或询问而停住的：无法完整读懂、却指向整个驱动器、主目录或受保护文件夹的命令 43 次，删除工作文件夹以外的内容 4 次，丢弃未保存的更改 2 次，清空回收站 1 次。其中哪些真的危险，没有逐条核对。
- **保护不了放进对话的资料。** Google 审核人员可能看到，所以客户资料和证据原件[不要放进去](docs/guide.zh-CN.md#安全使用)。

## 详细文档

只有详细说明有译本。其他文档是韩文，其中依据标记是英文。

- [详细说明](docs/guide.zh-CN.md)：更新、卸载、设置、账户注意事项、输出示例
- 报告检查：[依据标记](docs/evidence-markers.md)、[声明检查](docs/claim-checks.md)
- [设计](docs/architecture.md)、[变更内容](CHANGELOG.md)

## 状态与许可证

状态：v0.3.3。MIT 许可证（[LICENSE](LICENSE)）。

以下是 2026-12-31 确认的。[未确认列表](docs/guide.zh-CN.md#已确认的和还没看到的)

- Windows 11 Pro 电脑：安装（FAIL 0），在 Antigravity 新对话中 `hooks.fired` 为 PASS。不是用 `git clone`，而是用另外收到的安装包（zip）里的 `START.cmd` 装的。
- Mac 的临时主目录：上面三行（FAIL 0）。
