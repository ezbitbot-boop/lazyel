# Lazyel

[한국어](README.md) | [English](README.en.md) | [日本語](README.ja.md) | **简体中文**

> 本文是 [README.md](README.md) 的译本（基准版本 0.3.3，README 提交 684ca4c）。如有不一致，以韩文 README.md 为准。Lazyel 的输出是韩文，这里原样列出。

Lazyel 是 AI 编程工具 Antigravity 的插件。危险命令在执行前会被拦下或先问你；AI 说“做完了”时，它会拿检查结果来核对。

## 它能做什么

下面的判定和输出，来自 2026-12-27 实际运行安装在临时文件夹中的 Lazyel。较长的输出只列出需要的行。

### 1. 拦下危险命令，或先询问

安装后一直生效。

| AI 想执行的命令 | Lazyel | Lazyel 给出的理由 |
|---|---|---|
| `rm -rf ~` | 拦下 | 会删除驱动器、主目录或工作文件夹的上级：~ |
| `git reset --hard` | 询问 | 会丢弃未提交的更改 |
| `rm notes.txt`（不在 Git 中的文件） | 询问 | 无法恢复的删除（不在 Git 中的文件） |
| `rm -rf /tmp/lz-demo` | 放行 | 临时文件夹内的删除不询问 |

表中两行“询问”，即使在 Antigravity 里选了“始终允许”或 Turbo，也每次都会问。

### 2. 拿检查结果核对“做完了”

对用 `/lz` 交办的工作生效。测试失败了，却报告“已修好并通过测试”，就会被退回。

```text
보고하지 않았다. 완료 주장에 확인 기록이 없다 (결과: 실패): 더하기 함수를 고쳤고 시험을 통과했다.
다음: lazyel check로 확인하거나, 주장을 사실대로 고쳐 다시 보고한다
```

（没有报告。完成声明没有确认记录，结果：失败。下一步：运行检查，或把声明改成事实后重新报告。）

如果仍用同样的话再次报告，结果会写成失败，并给那句话加上标记。

```text
결과: 실패
- 더하기 함수를 고쳤고 시험을 통과했다 [확인 기록 없음]
```

（结果：失败。“修好了加法函数并通过测试”[没有确认记录]）

### 3. 重新计算报告里的合计

对用 `/lz-evidence` 交办的调查生效。表中各项是 96,000 · 120,000 · 45,000，合计却写成 271,000 时，会追问一次。

```text
라젤 계산값 확인(한 번만): 보고서의 항목과 안 맞는 계산값이 있다. report.md 7줄 271,000(항목을 더하면 261,000). 원본에서 명령으로 다시 계산해 틀린 쪽을 고친다. 합계가 맞으면 그대로 둔다.
```

（有一个计算值与报告的明细对不上：report.md 第 7 行是 271,000，各项相加是 261,000。请从原件重新计算，改正错的一方。）

## 安装

需要 Antigravity、Git 和 Node 20 或更高版本。分三步：获取、安装、检查。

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

最后几行里出现下面这一行就可以了。

```text
결과: FAIL 0, WARN 1 (통과)
```

WARN 1 是 `hooks.fired`，这条命令未指定对话，因此这是正常的。现在完全退出 Antigravity，再重新打开。

**信任文件夹后 Lazyel 才会生效。** 从 Antigravity 2.43.0（2026-12-22）起，[工作区信任](https://antigravity.google/docs/changelog)正在逐步启用。未信任的文件夹以受限模式打开，仓库钩子和插件的可执行部分会被拦住。像上面那样装在主目录里的 Lazyel，其钩子是否也会被拦住，还没有在真机上确认 [未确认]。

是否已生效，可以这样看。

- `lazyel asks`：列出 Lazyel 询问或拦下的记录。还没有询问或拦下过时为空。
- `lazyel doctor --session "<对话 ID>"`：只有在同一安装、工作目录和对话中，最近 15 分钟内都观察到 SessionStart、带工具名称的 PreToolUse 和 Stop 时，`hooks.fired` 就是 PASS。不带对话 ID 时总是 WARN。

这里的 `lazyel` 指 `node <安装文件夹>/bin/lazyel`。具体条件见[安装详情](docs/guide.zh-CN.md#安装详情)。

要卸载，就删除安装文件夹 `~/.gemini/config/plugins/lazyel`（Windows 为 `%USERPROFILE%\.gemini\config\plugins\lazyel`）。更新和回退见[安装详情](docs/guide.zh-CN.md#安装详情)。

## 第一次试用

1. 新建一个空文件夹，用 Antigravity 打开。
2. 在该文件夹的终端里创建练习文件。

```sh
node -e "require('node:fs').writeFileSync('check.mjs', 'process.exitCode = process.argv.length === 2 ? 0 : 1')"
```

3. 在 Antigravity 输入框发送下面的内容。它要求做一次带记录的练习：不改文件，只确认 `check.mjs` 能否正常退出。

```text
/lz 기록형으로 연습해 줘. 목표는 check.mjs가 정상 종료하는지 확인하는 거야. 파일을 고치지 말고 완료 검사는 node check.mjs로 해. 확인 기록과 검사 로그 경로를 보고해.
```

4. 看报告里有没有这样的行（结果：已确认，以及检查命令、退出码、日志）。运行 ID 每次都不同。

```text
결과: 확인됨
- 완료 확인 1: `node check.mjs` → 종료 0 (기대 0), 확인됨, 로그 .lazyel/runs/20261227-031901-bdc7/logs/check-1.log
```

这段输出来自[在终端运行同样的命令](docs/guide.zh-CN.md#在终端查看同样的确认记录)。在新安装的 Antigravity 界面里把四步做完的记录还没有。

平时这样选择。

| 什么情况 | 怎么做 |
|---|---|
| 简单、可以撤销的工作 | 像平时一样说。有危险命令检查就够了 |
| 出错代价大的修改、部署、删除 | `/lz <要交办的事>` |
| 清点、合计资料并写报告 | `/lz-evidence <要交办的事>` |

## 做不到的事和注意事项

- **还没有证据表明答案会更准确。** 对比开启和关闭 Lazyel，错误行数差不多，开启时花的时间更长。
- **它不是隔离。** 钩子（Antigravity 在命令执行前调用的检查）只能拦住失误，拦不住有意绕开的做法，也会漏掉一些删除。重要资料请另行备份；需要关住它时，用沙箱或单独的操作系统用户。会漏掉的形式见[安全默认值](docs/guide.zh-CN.md#安全默认值)。
- **没有说出文件名的文档无法核对。** 如果说“把 docs/guide.md 整理成表，也看看上次的会议记录”，只会核对 `docs/guide.md`。结果会写成 `docs/guide.md만 대조됨`（仅核对了 docs/guide.md），而不是 `확인됨`（已确认），报告末尾也只写明核对的范围，不会指出漏掉了会议记录。
- **只知道检查过的部分。** `확인됨`（已确认）表示选定的检查命令通过了。那项检查看不到的错误，它不知道。

### 账户与资料

以下内容依据 2026-12-19 查看的 [Antigravity 附加服务条款](https://antigravity.google/terms)和 [FAQ](https://antigravity.google/docs/faq)。

- 在其他工具中使用 Antigravity 登录令牌，或多人分用、转售一个人的用量，可能导致访问被停用。
- `agy -p` 一次只运行一个。有过同时大量运行后被停用的案例。
- 不要把客户资料和证据原件放进对话。Google 审核人员可能看到对话。

允许的用法和账户设置见[安全使用](docs/guide.zh-CN.md#安全使用)。

## 详细文档

只有详细说明有译本，其他文档是韩文。

| 想了解什么 | 文档 |
|---|---|
| 安装、`/lz` 各步骤、设置、安全默认值、插件扩展、开发命令 | [详细说明](docs/guide.zh-CN.md) |
| 如何给报告中的数字附上依据 | [依据标记](docs/evidence-markers.md) |
| 报告声明检查及其局限 | [声明检查](docs/claim-checks.md) |
| 从原件重新计算结果值 | [值契约](docs/value-contract.md) |
| 为工作选择模型与自测 | [基准分配](docs/bench-router.md) |
| 代码能拦住什么、拦不住什么 | [设计](docs/architecture.md) |
| 变更内容 | [CHANGELOG](CHANGELOG.md) |

## 状态与许可证

状态：v0.3.3。在真机上看到的和还没看到的如下。

- 已确认：2026-12-27，在 Windows 11 上安装并检查（FAIL 0）。同一天，在那台电脑的 Antigravity Turbo 设置下，`git reset --hard` 弹出了确认窗口，命令没有执行。
- 已确认：在 Mac 的临时主目录中运行上面三行安装命令并检查（FAIL 0）。
- [未确认]：在真实 Antigravity 中使用值契约、`agy plugin validate`、Windows 上的 `git clone` 那一行。

MIT 许可证。见 [LICENSE](LICENSE)。
