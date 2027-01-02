# Lazyel 详细说明

[한국어](guide.md) | [English](guide.en.md) | [日本語](guide.ja.md) | **简体中文**

第一次使用请先看 [README](../README.zh-CN.md)。本文收录从 README 移出的详细说明。如与韩文 [guide.md](guide.md) 不一致，以韩文为准。

**目录**

- [与不用 Lazyel 对比](#与不用-lazyel-对比)
- [判定与输出示例](#判定与输出示例)
- [何时使用 `/lz`](#何时使用-lz)
- [安全使用](#安全使用)
- [安装详情](#安装详情)
- [确认是否生效](#确认是否生效)
- [没有生效时](#没有生效时)
- [更新](#更新)
- [卸载](#卸载)
- [常用命令](#常用命令)
- [在终端查看同样的确认记录](#在终端查看同样的确认记录)
- [/lz](#lz)
- [元素等级](#元素等级)
- [基准分配与自测](#基准分配与自测)
- [值契约（重算）](#值契约重算)
- [安全默认值](#安全默认值)
- [插件扩展（Add-on）](#插件扩展add-on)
- [已确认的和还没看到的](#已确认的和还没看到的)
- [开发](#开发)

## 与不用 Lazyel 对比

| | 不用 Lazyel | 用 Lazyel |
|---|---|---|
| 模型说“做完了”时 | 相信它的话 | 把完成检查命令的退出码和日志留作确认记录。有值契约时，从原件重新计算登记的值，错了就把对话退回一次（[值契约](value-contract.md)） |
| 报告里的合计、差额、件数算错时 | 要靠人重新计算才知道 | `/lz-evidence` 用报告自己的明细重新计算，与明细对不上时追问一次（[第 7 节](evidence-markers.md#7-verdicts)） |
| 报告写"文件太长没数完"时 | 要靠人发现缺口再让它重做 | `/lz-evidence` 把因工具限制没数完的行退回一次，让它用脚本从头到尾数完（[第 7 节](evidence-markers.md#7-verdicts)） |

## 判定与输出示例

以下来自 2026-12-31 在 Mac 临时主目录中的实际运行。较长的输出只列出需要的行。

危险命令检查在 Lazyel 生效期间一直起作用。

| AI 想执行的命令 | Lazyel | Lazyel 给出的理由 |
|---|---|---|
| `rm -rf ~` | 拦下 | 会删除驱动器、主目录或工作文件夹的上级：~ |
| `git reset --hard` | 询问 | 会丢弃未提交的更改 |
| `rm notes.txt`（不在 Git 中的文件） | 询问 | 无法恢复的删除（不在 Git 中的文件） |
| `rm -rf /tmp/lz-demo` | 放行 | 临时文件夹内的删除不询问 |

表中两行“询问”，即使在 Antigravity 里选了“始终允许”或 Turbo，也每次都会问。

用 `/lz` 交办的工作里，测试失败了却报告“已修好并通过测试”，就会被退回。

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

检查通过时，报告里会留下检查命令、退出码和日志路径。运行 ID 每次都不同。这段输出来自[在终端运行同样的命令](#在终端查看同样的确认记录)。

```text
결과: 확인됨
- 완료 확인 1: `node check.mjs` → 종료 0 (기대 0), 확인됨, 로그 .lazyel/runs/20261231-052424-bef5/logs/check-1.log
```

（结果：已确认。检查 1 退出码 0，预期 0，已确认，后面是日志路径。）

用 `/lz-evidence` 交办的调查里，表中各项是 96,000 · 120,000 · 45,000，合计却写成 271,000 时，会追问一次。

```text
라젤 계산값 확인(한 번만): 보고서의 항목과 안 맞는 계산값이 있다. report.md 8줄 271,000(항목을 더하면 261,000). 원본에서 명령으로 다시 계산해 틀린 쪽을 고친다. 합계가 맞으면 그대로 둔다.
```

（有一个计算值与报告的明细对不上：report.md 第 8 行是 271,000，各项相加是 261,000。请从原件重新计算，改正错的一方。合计正确就保持不变。）

没有说出文件名的文档无法核对。如果说“把 docs/guide.md 整理成表，也看看上次的会议记录”，只会核对 `docs/guide.md`。结果会写成 `docs/guide.md만 대조됨`（仅核对了 docs/guide.md），而不是 `확인됨`（已确认），报告末尾也只写明核对的范围，不会指出漏掉了会议记录。

## 何时使用 `/lz`

如果工作简单且可撤销，就不用 `/lz` 直接进行。只有基本钩子在监视，所以额外的模型费用几乎为零。
只有在决策出错代价很大的工作上才使用 `/lz`：未定的数值、部署、删除、push、报告中的数字。
agy 提示：工作中的旁支问题用 `/btw <问题>`（不留在主对话记录里）；只向其他模型问一次时用 `/model <模型> <问题>`（默认模型保持不变）。
记录型短路径为可选开启。[与裸运行的 3 次对比表](../bench/runs/SHORT-PATH.md)。

[设计与 R1–R5 决策记录](architecture.md)。

## 安全使用

依据：[Antigravity 附加服务条款](https://antigravity.google/terms) 第 6 条、[FAQ](https://antigravity.google/docs/faq)（2026-12-19 确认）。

- 允许：通过受支持的接口使用未经修改的 Antigravity。无头 CLI（`agy -p`）、通过 ACP 包进其他界面、从另一个 harness 作为工具或子代理调用、用钩子·插件·技能·规则·MCP 配置。Lazyel 采用钩子·插件·技能·规则的方式。
- 禁止：在官方运行时之外的第三方工具中使用 Antigravity 的登录令牌（OAuth 等）、修改或绕过运行时、把 harness 当作外部代理的模型代理、多人共享·合用·转售一个人的用量额度。违反可能导致 Antigravity 访问被停用（有申诉途径）。
- 无头模式是允许的，但一次只运行一个。有过并行调用 `agy -p` 或大量同时请求后被停用的案例（[案例汇总](ORCHESTRATION-GOAL.md)）。Lazyel 不运行 `agy`。
- 只使用一个专用个人账户。关闭 VPN 使用，AI credits 设置为 Never。账户被停用时只申诉一次。
- 不要把客户资料和证据原件放进会话。Google 审核人员可能看到对话（条款第 5 条）。会话中只放合成资料或去标识化资料。
- 剩余风险：Lazyel 的钩子防护只拦住失误和容易的路，并不是能困住一个蓄意会话的边界。需要完全隔离时，使用 Antigravity 的命令审批（关闭自动运行）、沙箱或单独的操作系统用户。

## 安装详情

只需要 Node 20 及以上。没有依赖包。[README 的安装](../README.zh-CN.md#安装)（`update --from .`）代替了下面第 1、2 步。

1. 把本仓库放到插件文件夹。全局为 `~/.gemini/config/plugins/lazyel`（Windows 为 `%USERPROFILE%\.gemini\config\plugins\lazyel`），按工作文件夹则为 `<작업 폴더>/.agents/plugins/lazyel`（`<작업 폴더>` 即工作文件夹）[文档：https://antigravity.google/docs/plugins]。
2. 在该文件夹运行 `node bin/lazyel doctor`（Windows 为 `node bin\lazyel doctor`），确认 FAIL 为 0。最初 `hooks.fired` 是 WARN（钩子还从未被调用）。
3. 插件在 Antigravity 中是否已启用，在宿主界面上查看。Lazyel 不代为安装，也不代为启用或停用。
4. 在启用插件的状态下，在新对话中让它执行一条 shell 命令，并等待该回应结束。在能得知当前宿主对话 ID 时，在该工作文件夹中运行安装副本的 `node "<LAZYEL>" doctor --session "<현재 호스트 대화 ID>"`（即当前宿主对话 ID）。`<LAZYEL>` 是安装文件夹中 `bin/lazyel` 的绝对路径。只有在同一安装副本、文件夹、对话中，已注册的各钩子都在最近 15 分钟内有记录时，`hooks.fired` 才是 PASS。若无法在宿主上确认 ID 或为 WARN，则不断定是否已触发。`hooks.model` 也只显示当前条件下的 `PreToolUse.modelName`。这两项是本地观测，不是独立证明。
无法读取工具名称的 `PreToolUse` 会返回审批请求，并只在 `doctor` 中留下输入键名。Lazyel 钩子不能替代宿主权限和文件系统隔离。默认确认记录是本地记录。另行的[操作者签名](receipt-attestation.md)只确认该记录的完整性，不证明外部操作成功。

`doctor` 的 `skills.host-limit` 区分两种情况。agy 预先插入的技能，去掉 YAML 头后的正文超过 24,000 B 时后部会被截断。按需读取的 `SKILL.md`，整个文件超过 800 行或 46,080 B 时，要看到结尾需要额外读取。两者都是 WARN，与 Lazyel 自身对含 YAML 头的整个文件进行的 8,000 B 检查是两回事。插件中放在 `rules/` 之外的 `GEMINI.md`、`AGENTS.md` 也是 WARN。

`doctor` 的 `rules.lint` 检查会话加载的指令文件（`~/.gemini/GEMINI.md`、工作文件夹的 `GEMINI.md`、`AGENTS.md`，以及 Lazyel 的 `rules/AGENTS.md`）中重复的指令行（忽略空白和大小写），以及疑似冲突：同样的话一处在 always/must（항상/반드시）之下，另一处在 never/do not（절대/금지）之下。不调用模型，只显示文件:行号对，不输出行内容，结果最多为 WARN。

常驻上下文按字节计量（`lazyel budget`）：`rules/` 中的所有文件、每个技能的名称和描述、会话块。会话块最长时（表中没有的模型名、损坏的设置、打开的运行）的合计扣除安装路径比 `~/.gemini/config/plugins/lazyel` 多出的字节后仍超过 2,500 B，doctor 的 `budget.always-on` 即为 FAIL。仅因路径过长而超限时为 WARN。宿主发来的模型名截断到 60 B 并合为一行。钩子在被允许的工具调用上附加文字（超过 20 B）或 Stop 通知超过 300 B 时 `budget.hooks` 为 FAIL；包含 YAML 头的整个 `SKILL.md` 超过 8,000 B 时 `skills` 为 FAIL。

`plugin.json` 只使用官方 schema（https://antigravity.google/docs/build-plugins）。尚未在本仓库运行过 `agy plugin validate` [未确认]。

## 确认是否生效

安装后的检查出现 `결과: FAIL 0, WARN 1 (통과)`（结果：通过）就是装好了。WARN 1 不是故障，而是还不知道是否已生效（`hooks.fired`）。完全退出 Antigravity 再重新打开，然后这样确认。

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

第一次回答是 WARN 属于正常。有的钩子（Antigravity 调用 Lazyel 的连接）在回答结束时才被调用，所以要再运行一次。

### 没有生效时

按上面的步骤做了，`hooks.fired` 仍不是 PASS 时，依次查看。WARN 行会写出还没有记录的钩子名称。

1. 如果只有 `Stop`，等回答结束后，在同一对话里再运行一次。`Stop` 在回答结束时才会记录。
2. 超过 15 分钟的记录不算。完全退出 Antigravity 再打开，在新对话里连续运行两次。
3. 在对话所在工作文件夹以外的地方运行，或对话 ID 不同，都是 WARN。不给对话 ID 时，即使钩子运行过也总是 WARN。
4. 如果 AI 说不知道对话 ID，就在终端运行 `node "<LAZYEL>" asks`。它会列出 Lazyel 询问或拦下的记录和时间。列表为空也可能只是还没有询问或拦下过，不要因此断定没有生效。
5. 在 Antigravity 的插件界面查看 Lazyel 是否已启用。
6. 查看是否信任了工作文件夹。从 Antigravity 2.43.0（2026-12-22）起，[工作区信任](https://antigravity.google/docs/changelog)正在逐步启用。未信任的文件夹以受限模式打开，仓库钩子和插件的可执行部分会被拦住。装在主目录里的 Lazyel，其钩子是否也会被拦住，还没有在真机上确认 [未确认]。

## 更新

Lazyel 每天连接 GitHub 一次，只看有没有新版本。它在 Antigravity 里打开新对话时于后台单独运行，对话不会等它。读取的只有 `update.remote`（默认 `ezbitbot-boop/lazyel`）的标签名，Lazyel 不另外发送任何资料（GitHub 可能留有连接记录）。连不上或没有 git 时不作声，第二天再看。有新版本时，AI 会在下一个输入了 `/lz` 的对话里告知一次，同一版本要过 3 天才会再提。要关闭，就在 `~/.lazyel/config.json` 里写 `{"update":{"auto_check":false}}`，之后既不连接也不提示。设置文件损坏、无法读取时也不连接。

要更新，只需在 Antigravity 输入框里输入 `Lazyel update`（韩文为 `라젤 업데이트`）。写 `update lazyel`、`Lazyel update please` 或 `라젤 업데이트해 줘` 也可以。没有收到提示也可以用。AI 会运行更新并告诉你结果。如果安装文件夹正在使用而无法替换（多见于 Windows），它还会告诉你剩下的一步：完全退出 Antigravity，在终端里输入 AI 给出的那一行。夹杂其他文字的句子不会直接安装；如果 AI 仍要运行更新，会先问你。

也可以自己在终端里操作：`node bin/lazyel update check`（只比较）、`node bin/lazyel update`（获取最新稳定版标签，经 doctor 确认后替换，失败则自动回滚）、`node bin/lazyel update rollback`。要退回 1.0.0，先用 `lazyel mask forget` 删掉保存的真实值，并删除 `~/.lazyel/undo` 文件夹。1.0.0 没有清除它们的功能，不删就会一直留着。然后从 `~/.lazyel/config.json` 里删掉 `mask`、`assist` 和 `lz.sandbox`：1.0.0 遇到不认识的设置会拒绝安装。首次安装是在仓库副本中运行 `node bin/lazyel update --from .`。没有自动安装。详见 [bench-router.md](bench-router.md)。

## 卸载

卸载时请删除插件文件夹（`~/.gemini/config/plugins/lazyel`，Windows 为 `%USERPROFILE%\.gemini\config\plugins\lazyel`）。如需一并删除保留的旧版（`versions/`）、配置与钩子日志，请同时删除 `~/.lazyel`（Windows 为 `%USERPROFILE%\.lazyel`）及各工作文件夹中的 `.lazyel`。

## 常用命令

在 Antigravity 输入框里用的：

| 输入 | 作用 |
|---|---|
| `/lz <要交办的事>` | 先定好完成检查再干活，并把检查结果留成记录 |
| `/lz-evidence <要交办的事>` | 用于清点或合计资料的报告，把数值与原件和各项明细核对 |
| `/lz rollback` | 列出要还原的文件，你亲自输入其中给出的 `--yes` 那一行后恢复到交办之前（仅限 Git 文件夹） |
| `/lz undo` | 按请求列出改动的文件数，按命令列出副本。没有 Git 也能用 |
| `/lz note` | 创建或读取当前项目的交接便签。输入 `이어가기 쪽지 만들어` 可更新便签。 |
| `/lz cancel` | 放弃打开的运行 |

在终端里用的（怎样只输入 `lazyel` 就能调用，见 [README](../README.zh-CN.md#自己在终端里检查)）：

| 命令 | 作用 |
|---|---|
| `lazyel status` | 查看打开的运行和下一步 |
| `lazyel report <运行 ID>` | 再次查看已关闭运行的报告 |
| `lazyel asks --since 7d` | 查看最近 7 天询问或拦下的记录。不写时间范围就是一天 |
| `lazyel scan <file>` | 在收到的文字里找出疑似骗 AI 的指令 |
| `lazyel audit-tests` | 找出被删减或放宽的测试 |
| `lazyel impact <file>` | 挑出与该文件相关的测试。在 `/lz` 中，只有没定完成检查时才会自动出现 |
| `lazyel cover --source <file> --target <file>` | 找出抄表格时漏掉的行 |
| `lazyel mutate` | 在代码副本里故意放一个错误，看测试能不能发现。选项见[开发](#开发) |
| `lazyel commit-msg` | 根据做过的事和检查结果写出提交说明草稿（韩文） |

其余命令见[开发](#开发)和 `lazyel --help`。

## 在终端查看同样的确认记录

下面的 `<LAZYEL>` 是安装文件夹中 `bin/lazyel` 的绝对路径。本示例在空配置下使用[试一试](../README.zh-CN.md#试一试)中创建的 `check.mjs`。它不是检查宿主中 `/lz` 是否已接通的测试。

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

在记录式 `/lz` 中，`lz.auto_features` 默认为 `true`，默认开启的只有实际捕获过"无法判定"的两项功能：报告中的数字与引用使用 V 及原文绑定，重构使用 M（黄金入口点）。W（意图卡）、Y（错误日志重现）、Z（参考仓库移植）、L（场景）、`visual`（界面连接点指引）为选择性启用：在 `~/.lazyel/config.json` 中像 `{"lz":{"features":["Y","Z"]}}` 这样只写要开启的项。G 是 `lz.sketch`，T、U 为手动。仅仅选择不会输出任何东西，只有当功能添加了检查或缺少证据时，每条命令才输出一行 `자동 검사:`（自动检查）。选择不等于批准。若没有原文指纹、已批准的入口点、等价性确认记录等，相应检查就不会被确认。要用原有的手动方式，设置 `{"lz":{"auto_features":false}}`（选择性功能也会一并关闭）。

V 的批准输入从工作文件夹之外的 `$LAZYEL_HOME/auto-evidence.json` 读取。键是工作文件夹的真实绝对路径，其下是运行任务原文的 SHA-256。例：`{"<workspace>":{"<task-sha256>":{"V":{"artifact":"report.md","catalog":"catalog.json","sha256":"<catalog-sha256>"}}}}`。仅凭工作文件夹提供的指纹或最终检查命令的成功，不会批准原文。

困难的实现会附上意图卡 W。可以在 `open` 或 `brief` 中用 `--priority`、`--empty`、`--invariant` 作答，缺少的回答作为假设留在 `.lazyel/runs/<id>/intent.md`。在手动模式下可以用 `lz.intent:true` 开启卡片。

`lz.sketch:true` 只在困难实现的第一份简报中比较两个骨架。给 `--skeleton-a` 和 `--skeleton-b` 各 1~10 行，给 `--choose A|B` 和 `--why` 选择及理由。更改工作文件夹后提交的比较不予接受。该表是设计记录，不是可执行代码，也不是完成证据。

**参考实现移植：** `lazyel transplant --from ../reference --feature normalizeTag --json` 提取许可证、新依赖候选、惯例差异以及字面量测试向量。不运行也不复制参考代码。当前自动解析的范围是 JS/TS `assert` 的字面量输入、输出/异常。未能解析的条件需人工审查，许可证标示不是法律判断。

在目标工作文件夹的检查适配器中，用各向量的 `args` 调用**目标实现**。在标准输出中每行写一条 `LZ-PARITY {"id":"<벡터 ID>","args":[…],"value":…}`（异常时用 `"error":true` 代替 `"value"`）。不要从期望值复制值。用这个适配器作为 `--done` 执行 `lazyel check` 后，在同一条 `transplant` 命令后加上 `--run <실행 ID>`。当前树、日志指纹、输入、观测值的比对结果会记入台账。这并不证明参考实现本身的通过，也不证明未列举的行为。

**界面与图表交付：** [lazyel-visual](../companions/lazyel-visual/README.md) 将按功能的验证地图、320px 正文截断、相同状态的 PNG、线性条形与图例颜色的观测分开处理。不在核心中增加浏览器依赖或自动安装。报告确认记录的通过与产品功能是否正常是两回事。

对于小而低风险、且不需要另设关卡、确认提问或指引的事，只输出 `다음: 맨 실행`（下一步：裸运行）。在同一会话中执行任务及该任务的常规确认。没有 Lazyel 运行 ID、简报、步骤/报告确认记录和额外模型调用，也不授予 `확인됨`（已确认）。如果新出现受保护资料、外部效果或高风险，在动手前停下，用记录式 `open` 重新分类。已有的运行锁、额度保留与停止线、常规宿主钩子保持不变。下表是记录式路径。

`~/.lazyel/config.json` 中的 `{"lz":{"short":true}}` 会尝试记录式短路径。向 `open` 同时提供目标、单个被跟踪文件、事先批准的相关 `node --test` 命令。若为 `다음: 짧은 길`（下一步：短路径），只修改该文件，并用 `lazyel finish` 检查一次。可以从成功确认记录那一行的路径查看原始检查日志。涉及受保护资料、未批准的决定、外部操作、删除或需要另行验证时，按原有流程进行。

重新打开 agy 时若留有上一个对话的运行，`SessionStart` 会询问继续还是取消。要继续，在原工作文件夹中用 `lazyel status` 查看下一步；要放弃，用 `lazyel cancel`。`status` 和 `doctor` 显示会话 ID 不同的依据，以及距上次运行记录过去的分钟数。不仅凭时间断定中断，也不自动取消。

**在 agy 输入框中由人选择的命令**（[出处与适用标准](AGY-TIPS-1212.md)）：

- 如果同一任务中只是调查拖长了，就像 `/compact 브리프의 범위를 유지하고 실패한 테스트 하나를 다시 확인해`（保持简报范围，重新确认一个失败的测试）这样附上下一步。若要在摘要后停下，只用 `/compact`。在打开的运行中，以 `brief.md` 和实际检查记录为准，而不是摘要。
- 只清理界面时用 `Ctrl+L`，在新对话中开始无关任务时用 `/clear`。两者都不会取消打开的 `/lz`。
- 非保护对话中的旁支问题，像 `/btw 재시도 횟수는 어디에 정의돼?`（重试次数定义在哪里？）这样单独提问。回答不进入主对话，但会继承现有对话和权限，因此不是保密隔离或独立确认手段。
- 在非保护工作中需要反例时，先用本地检查。只在需要时，由人用 `/model <다른 모델> <확인 질문>`（另一模型、确认问题）问一次。默认模型不变，但这是额外调用，回答本身也不是 Lazyel 的完成确认记录。

`/lz rollback [실행 ID]` 显示被跟踪文件的恢复列表和不会触碰的未跟踪文件。要应用，由人亲自发送所显示的 `/lz rollback ID --yes`。这一行就是批准，Lazyel 第一次不会再问。重复使用同一行，或无法确认是人的对话时会询问。也会保存之前的状态，因此可以用 `/lz rollback ID --undo` 预览反方向。不改变分支、HEAD 和普通 stash 列表。有另外的编辑正在进行时不要使用。若不是 Git 根目录，或因受保护资料、外部过滤器、特殊索引而无法安全保存，则没有起点。不应用 HEAD 变化或未跟踪路径冲突。

困难工作、繁重工作的完成检查全部通过时，在可回退的 Git 状态下，会把最后检查步骤的 ID 和被跟踪文件快照记入台账。`lazyel rollback <실행 ID> --to s4` 只预览与该步骤的差异。要应用，必须由人亲自发送该步骤用的批准命令。这是一个成功检查点，不是最终批准，也不是未跟踪文件的备份。普通检查和失败检查不创建步骤快照。

**验收条件与交接检查**（仅在明确指定时）：

- 可以像 `lazyel open "표제 수정" --goal "표제 교체" --scope 'paths:["title.txt"]' --done "node check.mjs" --owner-check "표제가 인쇄물에 맞는가"` 这样，分别要求机器检查和人工确认。重复 `--owner-check` 会把各项一起显示。`finish` 处于等待时，由人亲自输入 `status` 中的 `/lz owner-approve <실행 ID> <지문>`（运行 ID、指纹），在宿主上确认后用 `lazyel report` 关闭。重新检查或内容变更后，之前的指纹不可再用。要不经批准关闭，就对每一项给出 `report --unverified "항목: 이유"`（项目：理由）或取消。
- `paths:["src","package.json"]` 是以工作文件夹为基准的精确路径或其下级路径。`report` 把开始后新增、删除、内容变更的路径与允许列表比对。若越界或丢失开始时的列表，就不是 `확인됨`。原本就有的修改、被忽略的文件、仅权限位的变化不在比对范围内。自然语言的 `--scope` 不适用此检查。
- 计划所依赖但未直接确认的看法，用 `--assume "<믿음>"`（可重复）交给 `open`、`brief`。简报把它列为未确认的假设，重写的简报也会保留；只有 `--drop-assume "<번호>: <이유>"`（编号：理由）才能撤回，撤回记录留在简报和报告中。`finish`、`report` 的 `--checked "<번호>: check <완료 확인 번호>"` 只有在该完成检查对当前状态有通过的确认记录时才关闭假设；其他文字显示为自我申报，不关闭。未关闭的假设留在“未能确认的事项”中，结果为 `판정불가`。开始状态下已经通过的检查用 `--final-done` 加入。
- `lazyel handoff --json` 在 Git 根目录读取未提交的被跟踪路径数、未跟踪文件数、本地远程跟踪引用以及领先的提交数。它不证明执行者的所有权或已到达远程。因无引用、外部 clean 过滤器等无法判断的值为 `null`。不更改索引、分支、远程。
- `lazyel spend --json` 汇总 Lazyel 主目录中留存的全部完成台账的估计范围（单位：每周池 %p，并非按周的账单金额）。若没有台账、有损坏的行或重复的运行 ID，合计为 `null`。实际费用始终为 `null`，并不表示 0 元。[对比依据与采纳判定](CATALY-SA-ABSORB-1212.md)。

| 步骤 | 做什么 | 何时 |
|---|---|---|
| 1. 受理与分类 | 查看种类、风险、规模、是否涉及受保护资料，选择等级 | 始终 |
| 2. 问一次 | 大任务为继续 / 缩小 / 取消；读取受保护资料为在宿主上批准 `answer proceed` / 取消 | 大任务或读取受保护资料 |
| 2-1. 无人值守运行 | 若 `LAZYEL_HEADLESS=1`，跳过繁重任务的确认提问，记录为 `proceed`，并写入 `폴백·생략:`（回退·省略）行（池停止线、保护关卡照样停止） | 仅非交互运行 |
| 2-2. 启动器告知的会话模型 | 在没有钩子的无头运行中，把启动器附加的 `LAZYEL_SESSION_MODEL` 作为会话模型，并留下来源 `launcher-declared` 和 `폴백·생략:` 行。关卡判定与钩子所见的值相同（仅确认为 pro 等级的元素通过保护关卡），有钩子标记时以钩子的值为准，在会话中附加此变量的命令会询问人。在钩子哪怕被调用过一次的 Lazyel 主目录中不接受此值，模型视为未知（`launcher-refused`）：因为会话可以在钩子读不到的脚本中自行附加它。没有钩子的启动器在单独的 `LAZYEL_HOME` 中运行 | 仅非交互运行 |
| 3. 简报 5 行 | 目标、完成确认命令、范围、限度、退路 | 始终 |
| 4. 一个执行者 | 当前会话亲自做。子代理 0 个 | 始终 |
| 5. 完成确认 | 实际运行简报中的命令并留下确认记录 | 始终 |
| 6. 独立确认 | 由非执行方的模型、检查器或人来看 | 仅风险高时 |
| 7. 升级 | 写下前提确认后，按思考级别、等级、执行者的顺序升一格。最多 2 次 | 仅失败时 |
| 8. 报告 | 结果、确认记录、未能确认的内容、待定的决定 | 始终 |

结果词只有三个：已确认（확인됨）、失败（실패）、无法判定（판정불가）。只靠核对文档结束的运行，不写已确认，而写 `<문서>만 대조됨`（仅核对了该文档）。只由退出码和已记录的确认得出。超时不是失败，而是无法判定。没有确认记录就不会得出已确认。以失败结束的 `lazyel report`、`finish` 退出码为 1。在同一工作文件夹中既通过又失败过的确认如果通过，不会拦截，而是在确认记录中写上 `다시 돌려야 함`（需要重新运行）。

- 像读取 `docs/api.md` 这样一份本地文档并整理成表格的低风险任务，属于记录式 `small`。没有检查命令时，用 `finish --did "<표에 실을 원문 행>"`（要放入表格的原文行，可重复）提交。CLI 确认最初的文档哈希、工作文件夹未变以及每行与原文一致，并把行号附到表格上。文档之外的数字或意译不通过此方式认证。以此方式结束的运行，判定不是 `확인됨`，而是 `docs/api.md만 대조됨`（仅核对了 docs/api.md），写明所核对的文档名。请求中若还有其他文档，则未经核对。
- 读取受保护资料除等级通过外，还需要人在宿主上批准。不能用 `LAZYEL_HEADLESS=1` 省略。批准前不读取文件，也不对运行起始状态做哈希。若无法获得独立确认，不要发送原件，而是请用户在另一个会话中确认遮盖后的资料。不会因为没有回答或独立依据就给出 `확인됨`。

- 完成确认命令是单条命令，或仅用 `&&` 连接的命令。管道、`||`、`;`、`&`、开头的 `!` 可能让失败的命令以通过结束，因此不予接受（若失败是期望值，用 `--expect N`）。总会通过的命令（`true`、`test 1 = 1`、无参数的 `ls`）和在外部留下痕迹的命令（push、publish、写入请求）也不接受。失败日志保留执行器捕获的输出。超过约 1 MiB 时，开头部分可能被截去。超时的确认会连同该命令启动的进程一起停止。
- 确认记录绑定在确认时工作文件夹的内容（按文件的哈希）和文件权限上（Windows 只看内容）。确认后再修改文件或用 `chmod` 更改权限，`lazyel report` 会退回一次；不重新确认就关闭则为无法判定。比较对象是 git 跟踪的全部文件，以及未跟踪但未被 `.gitignore` 排除的全部文件。不按名称排除文件夹（`build`、`dist`、`target` 也会看）。只排除 `.gitignore` 排除的内容和 `.lazyel`。若不是 git 仓库，则查看所有文件。
- 确认记录也绑定在确认运行时的环境上。打开运行时，记下会在运行时注入代码的环境变量（`NODE_OPTIONS`、`NODE_PATH`、`PYTHONSTARTUP`、`PYTHONPATH`、`LD_PRELOAD`、`DYLD_INSERT_LIBRARIES`、`BASH_ENV` 等 15 个）的名称和短哈希；之后在出现、改变或消失了变量的情况下运行的完成确认，即使通过也是无法判定（`lazyel check` 会当场提示）。在最初的环境中重新运行即可解除。不记录值。
- 在同一工作文件夹中，之前失败的完成确认变为通过时，会把该命令再运行两次。全部通过则为已确认并附带提示（工作文件夹之外的安装或服务器可能有变化）。只要有一次失败，该确认就是无法判定（`같은 작업 폴더에서 통과와 실패가 섞였다`，即同一工作文件夹中通过与失败混杂）。修改文件后的通过不再重跑。
- 打开运行后新增的源代码行若与原有测试中的值比较，或用该值作表的键（`if (n === 7919) return 104729`），报告会在 `확인하지 못한 것` 中列为 `시험 값에 맞춘 줄`（迎合测试值的行）。判定不变。任务文字或测试以外的文件中已有的值、常见数字、单个词和格式名称不会列出，因此看不出 `if (s === 'racecar')` 这类写法。正当的对照表（翻译文案、货币或错误代码、节假日）若与测试中的配对相同，也会列出，由人看过即可。思路来自 [Truthgate](https://github.com/Cygnux-Labs/Truthgate) 和 [testwire](https://github.com/RUTURAJROCks/testwire)（均为 MIT），未使用其代码。
- 打开运行后新写或修改的文档（`.md`、`.txt`、`.rst`、`.adoc`）中若有代码中看不到的反引号标识符，`lazyel report` 会退回一次；不修改再次报告时，会留在 `확인하지 못한 것`（未能确认的内容）中。
- 困难的文档撰写，若方式表中有经充分测量的 `test-first`，会优先选择该方式。`open` 会列出任务中明确的条目、指定模板的标题、在指定 Python 源码中确认的选项与默认值等。把这份列表反映到 `--done` 中。`finish`/`report` 在指定的结果文档中查找缺漏条目并退回第一次报告（退出码 4）。缺漏状态下再次报告则不是已确认。此检查不判定翻译、意译或说明的含义。
- 方式表（`lz.auto: table`）的多方面调查，在 `stage research --file <결과 문서> --receipt …` 中为每份草稿发放审计 ID。作者把该 ID 作为新验证者 `task` 的 `name` 传递。在没有钩子的 OMP 中，启动器必须把与 `--session-dir` 相同的路径作为 `LAZYEL_OMP_SESSION_DIR` 传递。验证者在最终回应中留下审计 ID、草稿哈希和判定，作者用 `stage source-audit --audit-id <발급 ID>` 收集。核心比对父级的生成调用与子级台账中的父级、工作文件夹、真实 UUID 和最终回应。不使用 `PI_SESSION_ID` 或作者代写的判定。无法读取或比对台账时为无法判定。在宿主钩子方式中，由另外的验证者直接记录发放的 ID 和 `--receipt`。
- 若验证者驳回，或提交文档中明确的 URL、主机数未达下限，只补充一次并**用新 ID 重新审计**。审计后的文档变更不是 `확인됨`。核心不调用也不更换模型。主机数不证明独立发布方数量或引用的准确性。
- 不要把任务文字放在命令行的引号中。因为 shell 会先执行文字中的反引号和 `$(…)`。用 `lazyel open --task-file <파일>` 或 `lazyel open -`（标准输入）传递。
- 需要记录的小型低风险事项，可以在 `lazyel open` 中一并给出简报参数（`--goal`、`--done`、`--scope` 等），做完后用 `lazyel finish` 一次完成确认与报告。技能以 `open --plain-small` 开始；直接调用 `open` 时若不带该选项打开或给出简报参数，则保持记录式。
- 会话模型只使用宿主钩子所见的值。不能手动向 `lazyel open` 提供模型。若钩子没有看到该调用，模型视为未知，不打开受保护资料运行。
- `openai-codex/gpt-6.2-{sol,astra,luna}` 分别为 pro、flash、flash-lite。保护关卡要求 pro 时，这三者中只有 sol 通过。不自动切换模型，也不把其他版本或未注册的变体视为同一等级。
- 技能（`skills/lz/SKILL.md`）只简短收录常规路径；罕见情况（等待提问、多阶段、失败升级、独立确认、保留）下接下来要做什么，由当时的 CLI 输出告知。

不知道就停下。若不知道在外部留下痕迹的步骤（push、发送、部署）是否已发生，用 `lazyel step "<이름>" --uncertain` 保留；额度或速率限制的拒绝用 `lazyel hold quota --seen "<거절 메시지>"`（拒绝消息）保留。出现保留后，运行变为 `held` 状态。CLI 拒绝 check、step、escalate、verify，钩子对读取以及 `status`、`report`、`cancel`、`resolve` 以外的命令和文件写入询问人。解除只能由人在查看该效果的归属方（远程仓库、接收方、用量界面）后执行 `lazyel resolve <단계 ID> [--receipt …]`，且不会重新执行任何东西。额度保留在关闭该运行后依然保留，解除之前不会打开新的 `/lz`。不会为了查看是否完成而调用模型。每周池余量输入（`pool set`）也由人批准。

- 退路行的底线是固定的：无法判定确认、不知道效果是否已发生、或被额度挡住时，停下并报告。升级 2 次后仍失败则报告为失败。`--escape` 只能在前面添加该任务特有的停止条件，不能删除底线。
- 回退与省略连同理由留在报告的 `폴백·생략:` 行中：模型未知、表中没有的元素的等级推测、未测量的后缀、空位由上一等级填补、损坏的设置、代替子代理使用的独立确认、未安装的能力、升级中跳过的格。原始记录是 `steps.jsonl` 的 `open`、`escalate` 行。
- `lazyel verify-skill init` 只读取工作文件夹中的文件（`package.json`、`pyproject.toml`、`Makefile`、`Cargo.toml`、`go.mod`、`test/`），把五栏（启动、检查、操作、证据、清理）验证流程写入 `.lazyel/verify.md`。不运行任何东西。最初是草稿，当其中的检查命令在 `lazyel check` 中得到已确认时，变为已运行。`open` 会把检查命令作为简报候选显示。
- 明确的事项用一次 `open --task-file … --goal … --done … --scope …` 就写到简报。`--done` 是能显示变更前失败的相关检查，`--final-done "node --test"` 是只在最终 `check`/`finish` 中运行的额外回归。不会把失败变成已确认。
- 省略 `--done` 时，会建议 `verify.md` 中 `## 2. 점검`（检查）的第一条命令。若要自动使用，须由**人**在 Lazyel 主目录的 `approved-checks.json` 中记录真实的工作文件夹绝对路径和确切命令（例：`{"/work/project":["node --test"]}`）。仅凭工作文件夹中的草稿或过去的通过记录不予批准。可以用 `--done` 替换；删除、部署等原本禁止的检查，即使在批准列表中也不放开。
- 无警告的通过只输出结果、目标、所做的事（如有）和确认记录路径。完整报告在 `lazyel report <실행 ID>` 中阅读。
- 指引：`open` 只对图像提示词或明确的正文重排检查请求显示一次相应流程。其他事项不添加。对于有必需检查命令的指引，若简报的 `--done` 中没有该命令，`brief` 不予接受。不适用的检查用 `--skip-playbook "<이유>"`（理由）排除，并把理由写入报告的 `폴백·생략:`。列表和正文见 `lazyel playbook [이름]`，表在 `config/playbooks.json`，文字在 `playbooks/`。
- 界面设计检查表：创建或修改网页、应用界面的任务中，模型会先读 [web-design.md](web-design.md)（英语）。其他任务不读。用户指定的风格和项目自身的规则优先于检查表。它只是指引，不会在 Stop 时阻止，也不改变判定。

运行记录留在工作文件夹的 `.lazyel/runs/<실행 ID>/` 中（`brief.md`、`steps.jsonl`、`logs/`、`tree.json`、`report.md`）。独立确认的依据文件放在 `.lazyel/evidence/`。把 `.lazyel/` 加入 `.gitignore`。锁、会话标记、设置位于工作文件夹之外的 `~/.lazyel/`，钩子阻止会话直接写入。

分类器不调用模型，按规则（`config/routing.json`）划分任务形态（`small`、`hard`、`split`）。`split` 信号（拆分类词语、`--files` 8 个及以上）优先于 `hard` 信号（困难类词语、`plan`/`review`/`security`/`long_context` 种类、高风险、1,500 字及以上、列表 5 项及以上）。方式选择（`lib/methods.mjs`）以形态/角色（<shape>/<role>）为键读取 `config/method-table.json`，按 `config/methods.json` 的规则（`minRuns` 5，每阶段 +`stageGain` 0.05，在相对最高准确率 `margin` 0.05 以内者中 token 中位数最便宜的）选择方式。表为空时以单一默认值（`start`：`small` 为 `single-flash`，`hard`/`split` 为 `single-pro`）开始；子代理关闭时（`lz.workers` 为 `session` 或禁止委派）降为单阶段方式，并写入 `폴백·생략:` 行。

即使是简短的任务描述，像 `30 rules` 或 `12개 요구사항`（12 项需求）这样明确写出的条件数达到列表标准（默认 5 个）及以上，就是 `hard` 信号。在 `hard` 中，先在简报中为每项需求确立检查方法。在当前的 `hard/implement` 表中，单会话为 `test-first`，允许多阶段为 `plan-exec`。在困难实现中，若起始状态已经改变或未能运行确认命令，仅凭后来的通过不会成为 `확인됨`。

完成关卡阻止没有确认记录的完成声明。调用 `report` 时，若结果不是已确认而 `--did` 行中有通过、修复、完成的声明（`lib/guards/claims.mjs`），第一次调用以退出码 4 退回，第二次调用在每条声明行末尾附上 `[확인 기록 없음]`（无确认记录）后关闭。`implement` 或 `mechanical` 运行即使确认通过，若打开时和报告时的工作文件夹哈希相同，也会成为 `판정불가`，并在 `확인하지 못한 것:` 中留下 `결과물`（产出物）。`report` 对 `--did` 行运行 `checkExists` 和 `lintSlop`，附上一行 `기계 확인: 존재 N개 중 M개 없음, 슬롭 K건`（机器确认：N 个存在项中 M 个缺失，套话 K 处）。

报告中的数字若不在检查日志中，也会查看在允许的文档读取钩子中比对过的原文。在与打开运行时相同的文档中读取的范围内，必须**数字和单位同时**出现。一致的数字会与出处路径一起显示。此比对本身不替代完成检查。

修改类任务（`implement`）在简报中运行一次完成确认（测试先行）。基准不是 HEAD，而是 `/lz open` 当时的工作文件夹。之后若只添加或修改了回归测试，就对打开时的实现运行该测试。若实现已经改变，或再次修改了先前失败的测试，就不能用该失败来证明完成。若从一开始所有确认都通过，就在第一次 `check` 之前把简报改为会失败的确认。钩子在含 `--done` 的 `open`、`brief` 之前把该命令显示给人。

即使风险高，只要不是受保护资料、安全或关卡角色，且当前工作文件夹的完成确认凭确认记录通过，在四分之一抽样之外，报告时跳过独立确认。

## 元素等级

角色决定等级（flash-lite、flash、pro），等级决定坐在该位置的元素。模型变化时只修改 `config/elements.json`。系列名（`gemini`）、Orchestrator 名、推测等级的词语和示例模型也在该文件的 `names` 中。代码不持有模型名，doctor 的 `model.names` 会把代码字符串中的元素名、系列名判为 FAIL。当前等级表是临时的。

- 受保护资料（个人信息、机密值、安全判定、插件声明为受保护的内容）只在表中存在且有测量依据的 pro 元素会话中开始。在未知元素、未确认元素、Orchestrator 会话中不开始。
- 模型名末尾除思考级别和 `config/elements.json` 的 `tails` 中写明的后缀外还附有其他词（`-preview`、`-flash-lite` 等）时，视为不是测量过的那个模型，按未确认处理。
- 模型名先整理成一种形式。去掉提供方前缀（`google/`、`vertex_ai/` 等）、`:free` 后缀标签、`@日期` 固定、空格与下划线、`4.0` 这类 `.0` 小数点，并统一为小写。括号中的 `(thinking: high)` 读作思考级别，括号丢弃。整理不会把未确认模型变为已确认。
- 系列名后的版本号可以没有（`gemini-helium-high`；官方 API ID 中没有版本）。既无系列名也无版本的单个元素词（`neon`）不读作模型名。
- 角色配置（2026-12-19 所有者决定，当日实测）：实现（`implement`）、执行者、长时间运行为 flash（Gemini Helium）high，简单重复（`mechanical`）为 flash medium，图像、UI 等视觉生成（`visual_generate`）为 flash xhigh。计划、审查、安全、受保护资料（判定、报告）、默认为 pro（Neon）high，长上下文和第二次审查为 Carbon。不使用 low、minimal。`config/routing.json` 中 `levels` 的第一个值是包括插件角色在内的所有角色的下限。依据见 `config/routing.json` 的 `note`。
- 受保护资料不委派。即使开启子代理设置也是如此。
- `node bin/lazyel stone` 显示各元素的原石颜色。

## 基准分配与自测

对每种工作（语音听写、OCR、图像与视频内容、真伪、文档判定、日志汇总、编码、视觉生成、报告等），交给实测评分表 `config/bench-scores.json` 中第一名的模型与级别。并列（该种类的余量以内）时选更快的一方。报告与结论、最终判定、计划、安全、受保护资料这类关卡种类，即使分数变化也不会自动迁移。没有测量的模型不予分配。

- `node bin/lazyel route <추출한 폴더> [--task "…"]`（提取出的文件夹）：把请求拆为子任务（所委托的工作种类优先于文件种类，文件种类按魔数头判别以识破扩展名伪装），并显示分配预览。不运行任何东西，输入为只读，只记录 SHA-256。不打开 E01：请给出提取后的文件夹。
- `node bin/lazyel feedback <하위 작업 ID> "틀린 점"`（子任务 ID、错误之处）：一条反馈就是一个研究课题（重现 → 分类 → 假设 → 实验 → 完整性审计）。若无法重现，不更改分配，而是反问。
- Lazyel 不能直接调用模型，所以自测是半自动的。`node bin/lazyel selftest ocr doc_judgment coding` 生成合成题目和可直接粘贴到 Antigravity 的指令（`PASTE-*.txt`），隐藏的正确答案放在 Lazyel 主目录中。结果返回后，`node bin/lazyel bench ingest <팩 폴더>`（题包文件夹）进行评分，只把通过评估完整性审计的结果放入待定批次。用户输入的 `/lz-bench` 技能遵循相同顺序。
- 待定批次只在适用策略（默认为下一个版本 `lazyel loop apply --release`，可选周期）到来时才进入实际分配。`lazyel loop status` 在一个界面上显示未测量模型、需重测项、未结课题、待定批次和最近变更，`lazyel loop publish` 创建只含数字的 `bench/<env>-…` 分支（默认不 push）。

详见 [bench-router.md](bench-router.md)。

## 值契约（重算）

只对运营者提供的契约（JSON）中登记的产出物 JSON 值，从原始 CSV 重新计算。这是移植精简版 Lazyel 2.0（`lazyel-2v`）的功能，契约格式也相同。

- 选择：在工作文件夹中运行 `node bin/lazyel contract use <계약.json>`（契约 JSON）。它记录在 Lazyel 主目录中，从下一次钩子起读取，因此无需重启 Antigravity。精简版的环境变量 `LAZYEL_SPEC`、`LAZYEL_RECEIPTS` 也照样读取，存在时优先。
- 对话开始时（若无则在第一次工具调用时），仅在产出物尚不存在时封存；Stop 时若有错误的值，用文件和 JSON Pointer 列表退回一次。无法使用契约时显示一次 `값 계약: 검사 안 함`（值契约：未检查），不阻止。在未选择契约的文件夹中什么也不做。
- `node bin/lazyel contract check <폴더> [--spec <계약.json>]` 是离线重算（确认 0 / 不一致 1 / 未检查 2）。`contract status` 和 `doctor` 的 `contract` 项显示状态。

详见 [value-contract.md](value-contract.md)。

## 安全默认值

| 默认值 | 能否更改 |
|---|---|
| 同时运行 1 个。只打开由人用 `/lz` 开始的事。其他开始方式由宿主询问人 | 否 |
| 子代理 0 个 | 把 `lz.workers` 设为 `one` 或 `parallel`（上限 3） |
| 按表自动提升执行者为关闭（`lz.auto: off`） | 把 `lz.auto` 设为 `table`（每次运行上限 3，受保护资料仍为 0） |
| `/lz` 期间文件工具单次写入上限 24,000 B、250 行，超过则拒绝并要求分开写（antigravity-cli #1255） | `lz.writeChunk` 的 `bytes`（最小 1,000）、`lines`（最小 20） |
| 繁重的事问一次 | 只能把 `lz.ask` 设为 `always` 使其更严格 |
| 计划阶段关闭。开启后运行用 `lazyel plan --step "…"` 提交计划，在人于宿主上批准 `lazyel plan approve` 之前，钩子拒绝文件写入，并对读取以外的命令询问人。`check` 也不运行。修改计划重新提交后批准失效。若 `LAZYEL_HEADLESS=1`，记录为默认继续并写入报告 | `open`、`brief` 的 `--plan`，或把 `lz.plan` 设为 `risky`（高风险且为 `hard`/`split`）或 `always` |
| 升级最多 2 次，只在失败后 | 否 |
| cron、定时器、自动重试、自动安装、`agy` 包装器 | 没有代码。基准分配的 `schedule` 适用（可选）也没有守护进程，只是在设定时刻之后第一次运行的 `lazyel` 命令应用待定批次 |
| 新版本检查开启。每天一次，在打开新对话时只读取 GitHub 上的标签名，不安装 | 把 `update.auto_check` 设为 `false` 就不连接也不提示 |
| 每周池低于停止标准时停止。不转到更低的模型 | 标准为 `quota.thresholds.stopBelowPercent` |
| 防删除。只放行读到末尾的命令。拒绝删除驱动器、主目录、工作文件夹之外的内容。只有删除另一个插件的文件夹时改为询问，并告知 `agy plugin uninstall <名称>`。临时文件夹（`/tmp`、`$TMPDIR`、`%TEMP%`）内的删除不询问。如果工作文件夹本身位于临时文件夹内，其中的文件按下面的规则处理。读不到末尾的东西（`$(pwd)`、`$(mktemp …)` 之外的命令替换、进程替换、`$'…'`、用变量调用的命令、`eval`、解释器单行代码、决定写入、删除或运行对象的 PowerShell 表达式，以及不只是取值的 .NET 调用、编码后的命令）询问人，若该行指向主目录、根目录或受保护文件夹则拒绝。无法撤销的操作也询问人：整体丢弃未提交更改的 git 命令（`reset --hard`、`checkout -- .`、`restore .`、`stash clear`），不带条件的 `DELETE`、`DROP`、`TRUNCATE`，运行刚下载的脚本，清空工作文件夹之外的文件，覆盖受保护文件夹中已有的原件，在 `~/.ssh` 下写入，系统命令（`crontab -r`、`shutdown`、磁盘与卷工具），工作文件夹内无法恢复的删除（Git 中没有的文件、未提交的更改、非 Git 文件夹里原有的资料；`node_modules`、`dist`、缓存和本次对话中产生的文件不问；用 `cp`、`mv`、`Copy-Item`、`Move-Item -Force` 以对话前就有的另一个文件覆盖这类文件，以及 `sort a > a`，也会询问；用程序输出覆盖（`>`、`Set-Content`、`Out-File`）、整个文件夹或用 `*` 的复制、`git rm -f`、Git 忽略的文件以及直接删除仓库时只有标签指向的提交会漏掉），对外公开的命令（`npm publish`、`docker push` 等发布到注册表、`gh release create`、创建公开仓库；普通 `git push` 不问） 能读到末尾且明确无法撤销的命令，即使在宿主中选了“始终允许”或 Turbo，也每次都询问（`force_ask`）。目标不明的删除、下载后立即运行脚本、用文件工具更改受保护原件也一样。其余因读不懂而询问的则遵循该设置（`ask`）。 在 Mac 和 Windows 上，这样读不完整的命令大多不询问，而是先做项目副本，再在 Antigravity 的沙箱里运行（[沙箱与退回](#沙箱与退回)）。 | 否。在 `/lz` 之外也运行 |
| 先退回给 AI 一次，而不是直接问人。本次对话写的脚本和 `python -c` 要用 `lazyel safe` 运行，藏在变量或替换里的命令要写明后再调用。同一行再来一次，或者连续三次不照做，就问人。`lazyel safe` 只允许读取、输出和在当前文件夹内新建数据文件，其他操作当场停止（退出码 86）。这是用 Python 的审计钩子做到的。Node 脚本仍像以前一样问人。受监视的运行用来防止失误，并不是完全的隔离 | 把 `lz.send_back` 设为 `false` 就直接问人 |
| 发送给运行中任务的输入（`manage_task` 的 `send_input`）也经过防删除检查。发给已打开的 `bash` 的 `rm -rf ~`、发给 `psql` 的 `DROP TABLE users;`，与作为 shell 命令执行时一样被拒绝或询问人。`y`、空行、普通文字以及列表、状态、终止都放行。看不到的情况：把危险命令分几次发送（先发 `rm -r`，再发 `f ~`），以及任务之前用 `cd` 切换到的文件夹（相对路径以工作文件夹为准）。对 shell 命令的其他检查也不会执行：对 Lazyel 主目录、插件、运行记录（`.lazyel`）和自测答案的保护，受保护资料的读取，custom agent，重复守卫。因此发给已打开的 shell 的 `echo x > ~/.lazyel/config.json` 不会询问 | 否 |
| MCP 工具执行的命令和写入的文件也经过同样的检查（`call_mcp_tool` 和 `mcp_<服务器>_<工具>`）。从参数中读取命令（`command`、`cmd`、`script`、`commands`）、编辑和路径（`edits`、`path`、`content`、`patch`），按用 `run_command`、`write_file` 执行时一样判定，放行的写入、读取和测试记入同一份记录。SQL 只做防删除检查。非 shell 代码（Python、JavaScript 等）不会因长度或形式而询问，只检查其中以文字写明的 shell 命令、文件删除和写入（`os.system("…")`、`rmSync("…")`、`open("…", "w")`）。Roblox 的 Luau 碰不到本机文件，不检查。搜索和读文档不询问。GitHub 等别处的文件（带有 `owner`、`repo` 的相对路径）不检查。看不到的情况：参数中看不出命令或路径的工具、仅凭名称删除的工具（`drop-database`、`kubectl_delete`、`git_stash {mode:"clear"}`）、代码由变量决定的路径。不拦截而是放行；如果工具名称表示执行、写入或删除，则只在 `doctor` 的 `hooks.mcp` 中留下工具名和参数名 | 无。在 `/lz` 之外也运行 |
| 运行记录（`.lazyel/runs`）和 Lazyel 主目录只由 `lazyel` 命令写入 | 否 |
| 询问人的常见形式：解释器单行代码（`node -e`、`python3 -c`）、命令替换 `$(…)`（`$(pwd)`、`$(mktemp …)` 可读取；在 Windows 上，像 `"$(Get-Date)"` 这样只用于显示的 PowerShell 值不询问）、进程替换 `<(…)`、`$'…'`、用变量调用的命令、无目标的删除。被拒绝的形式：这类行同时指向主目录、根目录或受保护文件夹时。提交、PR 文字若用 `git commit -F -`（标准输入）或 `$(cat <<'EOF' … EOF)` 传递，就不会被文字检查拦下。在 Mac 和 Windows 上，这些写法大多不询问，直接在沙箱里运行。在 Linux 上会询问。 | 否。在 `/lz` 之外也运行。把 `lz.sandbox` 设为 `off`，就全部询问 |
| 你没说文件名、只提到文档时（“上次的会议记录”），在文件夹里找出来告诉 AI。文件名里的词或时间对得上的文档没打开就结束的，退回一次 （只在输入过 `/lz` 的对话里退回） | 把 `assist.documents` 设为 `off` |
| 禁止 custom agent。查看四个入口：`define_subagent`、`manage_subagents` 工具，`agy --agent`（即使在 `xargs`、`find -exec` 之后或 `bash -c` 之内），以及向 `.agents/agents/` 和插件 `agents/` 文件夹写入定义文件。/lz 期间拒绝，之外询问人（antigravity-cli #1890 4 倍配额，#1597 疑似封号）。doctor 的 `agents.custom` 在本副本搭载 agent 或技能、规则写出其名称时为 FAIL；`hooks.routes` 在守卫所看的工具从 `hooks.json` 的 matcher 中缺失、缺少 SessionStart 或 Stop 事件、或钩子组被关闭时为 FAIL。看不到 `invoke_subagent` 所选的 agent 名称 [未确认：参数名] | 否 |
| 重复守卫。/lz 期间要在文件无变化的情况下第三次运行同一命令时，询问人 | 否 |

设置文件是 `~/.lazyel/config.json`。文件损坏或有未知键时整体忽略，以严格的默认值运行，并关闭保护关卡。`doctor` 会提示。可读取记事本添加 BOM 的 UTF-8 和 UTF-16（带 BOM）。

每周池数值全部是假设值，并如此标示。余量需查看用量界面，用 `node bin/lazyel pool set <잔량%>`（余量%）手动输入。

### 输入与不输入 `/lz` 的区别

本指南里没有另外说明的检查，都是输入过 `/lz` 的对话里的。只要输入过一次 `/lz`、`/lz-evidence` 之类或 `/ulw`，这次对话和它调用的代理到最后都会仔细检查。只输入 `/lz undo` 不算。

| 事情 | 没有 `/lz` | 有 `/lz` |
|---|---|---|
| 删除主目录、驱动器或项目之外的内容 | 拦下 | 拦下 |
| `git push --force`、发布软件包、`vercel --prod`、`netlify deploy --prod`、`firebase deploy`、`wrangler deploy`、`fly deploy`、`surge`、`DROP TABLE` | 询问 | 询问 |
| 把文件传到别的电脑（`curl -T`、`curl -F file=@…`、`scp`、`rsync`、`rclone`、`aws s3 cp`、`azcopy`、`http … 名称@文件`、`ftp`、`croc send`、`gh release upload`、邮件、名称里看得出发邮件、上传文件或部署的 MCP 工具） | 询问 | 询问 |
| 改动 Lazyel 的设置、插件文件夹、记录，或 Git 的更新来源 | 拦下或询问 | 拦下或询问 |
| 项目里的 `git reset --hard`、`git clean`、删除没保存的文件 | 做好副本后执行，做不了就询问 | 询问 |
| 普通的 `git push`、`gh pr create` | 不问 | 不问 |
| 开头的说明、新版本提示、重复检查、回答结束时退回 | 没有 | 有 |

上表中传送文件或部署的命令，就算选了“始终允许”，也每次都询问。1.0.0 传送文件时不会询问。以 `.local` 结尾的地址也算别的电脑。用浏览器工具把文件放进这台电脑的页面（`localhost`）时不问。从该页面点链接去了外部页面之后，也可能仍然不问。

也有不会询问的途径：表里没有的工具、预览部署（`vercel`）、把地址放在变量里的命令（`scp a.csv $X`），以及往 Slack 之类的聊天里发文字、或用文字新建文件的 MCP 工具。在脚本里发送的，可能会问一次，但选了“始终允许”就可能直接通过。

`git reset --hard` 之类，只有副本里也有那个仓库的记录时才不问。在 Git 工作树、大仓库的子文件夹、临时文件夹里的其他仓库中，没有 `/lz` 也会询问。

遮盖个人信息与 `/lz` 无关，按你的设置运行。像 Linux 这样沙箱关闭的地方不做副本，所以没有 `/lz` 也会问得更多。

### 沙箱与退回

在 Mac 和 Windows 上打开。Lazyel 读不完整的命令分三步运行。

1. 给项目做一份副本，`.git` 和 `.env` 也在内。
2. 命令在 Antigravity 的沙箱里运行。没有沙箱时（Turbo，或关掉了沙箱），在没有 `/lz` 的对话里，只有符合下面条件的代码才在做好副本后直接运行，其余照旧询问。
3. 如果出了问题，输入 `/lz undo last`，先查看撤销上一次请求会改动哪些内容。

从文字上看得出的危险，就算在沙箱里也照旧询问或拒绝：推送到远程、数据库、网络、主目录、改动项目之外的东西、`.lazyel`。碰到 `.git` 的，在输入过 `/lz` 或 Git 记录在这个文件夹之外时询问。文字上看不出的，由沙箱阻止写到项目之外。
没有沙箱时，满足下面全部条件才不询问。有一项不清楚就询问。

- 加载的全是认识的模块：标准库中除网络和运行程序以外的部分，pandas、numpy、openpyxl、PIL、matplotlib 这类常见数据处理库，以及项目里的模块（用同样的方法读）。只读 Python、Node、shell 和 PowerShell。
- 从项目里开始运行，也只写在项目里。用环境变量或上级文件夹拼出路径时会询问。项目里有指向外面的链接时，会写文件的代码要询问。
- 不删除内容，也不调用其他程序。

按数据文件或设置里的路径写到外面、改动 `node_modules` 里的内容（不在副本里）、故意隐藏行为的代码，都认不出来。按名字运行原来就有的脚本（`python job.py`）时，不读其中内容。按压缩包里的名字写文件、用字符拼出的路径（`'/'.join(['', 'Users', …])`）、`pytest.main()` 调用的测试，以及不认识的上传程序（`hf upload`、`dvc push`、`wandb sync`）也会漏掉。

| 输入的内容 | 作用 |
|---|---|
| `/lz undo` | 在命令列表上方显示每次请求的前 40 个字符、时间和改动的文件数 |
| `/lz undo last` · `방금 부탁 전으로 되돌려` | 比较本次对话中上一次请求的第一个副本与当前项目 |
| `lazyel undo <编号> --show <文件>` | 查看某个文件改了什么 |
| `/lz undo <编号> --yes` | 退回到那时。由人亲自输入的这一行就是批准，Lazyel 第一次不会再问。这一步也能再退回来 |

第一个副本创建后用编辑工具或在其他窗口做的改动也会被撤销，之前的编辑会保留。如果上一次请求没有副本，`/lz undo last` 会在这里停止。要撤销更早的命令，请先用 `/lz undo <ID>` 预览。

保存或读取交接便签不会改变上一次请求。如果在创建第一个副本后保存了便签，请在撤销预览中查看是否也会撤销对便签的更改。

只显示本次对话的请求标题。同一文件夹的各次对话共享命令列表。开启副本功能后，即使没有创建副本，请求的前 40 个字符也可能在这台电脑上保留最多 7 天。

需要知道：

- 副本放在 `~/.lazyel/undo`，保留 7 天，最多 100 份。旧的在打开新对话时删除，就算功能已经关闭也会删。不使用 Antigravity 期间不会删除。它是没有遮盖的完整副本，`.env` 和客户信息原样在内。想提前删除，就删掉那个文件夹。`lazyel mask forget` 不会删除这些副本。
- 先换到别的文件夹再删除项目文件的命令（`cd /tmp && rm <项目>/a.txt`），就算副本里有也会询问。
- 副本之后做的提交，退回后会消失。如果打开的文件夹是 Git 工作树，只有文件会回来，提交、分支和暂存保持不变。
- 项目之外的内容和 `node_modules` 不在副本里。`build`、`dist`、`target` 之类，只有在 Git 忽略它、旁边有构建文件、并且超过 500 个或 20 MB 时才不放进去。你亲手放进这种文件夹的文件找不回来。`tmp`、`temp`、`*cache` 始终会放进去。文件工具或 MCP 工具操作之前通常不做副本。清空文件时、MCP 工具整个重写文件时、名称表明会删除的工具（`delete_plugin`、`clean_aux`）运行时会做。这类工具要删除项目之外的内容时会询问。
- 被删的文件只能找回内容和权限，日期和 Finder 标签之类回不来。只是内容被改的文件，标签还在。
- 刚改过的超过 32 MB 的文件会在后台另外复制。在此期间，Lazyel 读不完整的命令照旧询问，其他命令可能会在缺少该文件的副本下直接通过。
- 没能复制的文件，以及退回后会彻底丢失的东西，列表里都会写出名字。输入 `--yes` 之前先看一遍。看过列表之后又被人改动的文件不会动，只告诉你名字。
- 连同 `.git` 超过 10 万个文件或 2 GB 时做不了副本，照旧询问。就算没到这个数，有几万个文件时也常常来不及。这时 Lazyel 读不完整的命令会询问，`npm test` 这样读得懂的命令会在没有副本的情况下运行。这些命令会连同原因列在 `/lz undo` 列表的最上面。询问过人的命令不知道有没有运行，会另外列出。
- 一个项目的副本合计最多 4 GB。把很大的项目整个重写时，可能没有位置做新的副本。
- 要关闭，在 `~/.lazyel/config.json` 里把 `lz.sandbox` 设为 `off`，也就不再做副本。Linux 上还没有实际验证，所以是关闭的。

### 遮盖个人信息

一开始是关闭的。设置由人在终端里改。AI 想改时会被拦下或先询问。

| 命令 | 作用 |
|---|---|
| `lazyel mask` | 查看当前状态 |
| `lazyel mask mode mask` | 打开。要关闭，把 `mask` 换成 `off` |
| `lazyel mask mode strict` | 更严格：图片等遮盖不了的东西不让打开 |
| `lazyel mask folder add <文件夹>` | 在严格模式下封住该文件夹。用 `remove` 解除 |
| `lazyel mask digits 4` | 保留号码的后四位（`[전화-1:5678]`） |
| `lazyel mask reveal "[전화-1]"` | 查看这个标记的真实值 |
| `lazyel mask forget` | 删除存在这台电脑上的真实值 |

打开后：

- 文件和命令结果里的下列内容，换成标记再给 AI 看。
  - 只看样子就能找到的：手机号码，用 `-` 分开的座机号和居民登记号，校验位正确的银行卡号，邮箱，写到市、郡、区的韩国地址，车牌，常见格式的密钥。
  - 旁边或列标题里有说明才能找到的：账号（`계좌` 或银行名），护照号，不带 `-` 的居民登记号，用空格隔开或连写的座机号，密码（`비밀번호`、`비번`、`암호`、`password`、`pw`）。
  - 说明可以紧挨在值的前面（`비밀번호: …`、`비밀번호는 …`），在表格的前一格（`| 비밀번호 | … |`），是列标题，或是每行一个值的清单的标题。中间夹了别的话，就可能漏掉。
- 人名、公司名这类没有固定格式的，只遮盖写在 `~/.lazyel/mask-words.txt` 里的。
- AI 用文件工具，或用 `echo … > 文件` 这样只写文件的命令写入标记时，写完后文件里会放回真实值。写入和提交写在同一行时会拒绝，让 AI 先写文件。
- AI 把标记写得稍有不同时（`전화-1`、`[전화 1]`、`[Phone-1]`），会拒绝一次写入并告诉它正确的标记。如果原本就是这样的文字，AI 对同一个文件用同样的内容再调用一次即可。
- 多行的私钥如果是连同行号读出来的，会去掉行号再记下。去不掉时，不允许用这个标记写文件，并让 AI 重新读取。
- 如果文件里还是留下了标记，会告诉 AI 是哪个文件，结束回答时再提醒一次。项目非常大时，可能来不及看完而漏掉。
- 提交说明和向外发送的命令不会放入真实值，标记原样发出。
- 你在聊天框里输入的值，会在调用模型之前停下。仍要发送，就在开头加上 `그대로 보냄:`（“原样发送”）。停下的内容仍会留在这台电脑的对话记录里。`010-0000-0000`、`test@test.com`、`example.com` 地址这类大家都用的示例值不会让对话停下。

做不到的：

- 图片、PDF 和附件遮盖不了。
- 只读取私钥中间几行时（`sed -n 5,20p k.pem`），看不出是密钥，会原样发出。
- 旁边没有说明的纯数字（`8503121234565`、`110-234-567890`）、出生日期、没写市郡区的地址、`name(at)company.com`、用文字写出的号码、`PIN 1234` 这样的短密码会漏掉。这里列的并不是全部。打开之前已经发出的收不回来。
- 如果文件里本来就有 `[전화-1]` 这样的文字，用命令（`cat`）读取后再整个重写时，可能会变成真实值。用读文件的工具读取就没问题。
- 钩子没有运行或超时，那次结果就不会遮盖。
- Antigravity 发送的使用数据不归 Lazyel 管。请自己查看 Antigravity 设置里的 Enable Telemetry。
- 改成 `lazyel mask restore overwrite` 后，真实值会留在 Antigravity 的对话文件里。请保持默认的 `disk`。
- 真实值的清单在 `~/.lazyel/mask`，最后一次使用满 7 天后，在下一次打开新对话时删除，就算遮盖已经关闭也会删。不使用 Antigravity 期间不会删除。

## 插件扩展（Add-on）

Lazyel 读取同级文件夹中的 `lazyel.addon.json` 来注册扩展。注册时不会执行扩展代码、安装程序或访问网络。契约见 `contract/README.md`。

在工作目录中运行已注册扩展声明的命令时，不会再因为安装路径而每次询问。修改安装文件、删除文件和向外发送文件的命令仍会受到检查。

### 人工编写的场景

在 `.lazyel/scenarios/*.md` 的 `scenario` 代码块中，在 `run node smoke.mjs` 的下一行写 `expect OK`。`expect-fact` 允许受支持事实的同义表达。网页的顺序为 `url http://127.0.0.1:포트/`（端口）→ `click #버튼`（按钮）→ `text 기대문구`（期望文字）。只以 headless 方式使用已安装的 Playwright，没有浏览器时为未判定。

由人比对 `lazyel scenario run --json` 所显示的 pin 和内容后，在工作区之外的 Lazyel 主目录的 `scenario-approvals.json` 中写入 `{"approvals":[{"workspace":"작업 폴더 절대 경로","pin":"검토한 해시"}]}`（工作文件夹绝对路径、已审查的哈希）。已批准的项目 CLI 以本地用户权限运行。修改场景后需要重新批准。有场景时，在简报原有的确认命令**之外**作为最终检查重放。没有则无额外检查。

### 重复流程建议

`lazyel distill --json` 在此工作区中查找 3 个及以上经验证后关闭的不同运行的确认命令顺序，只显示 `scripts/lz-*.sh` 的内容和用法。不使用未绑定工作区与运行 ID 的旧确认记录。不重新运行命令，也不复用过去的批准。只有在人审查建议后，于外部 Lazyel 主目录的 `distill-approvals.json` 中以与场景相同的格式批准指纹时，才用 `lazyel distill --save <지문>`（指纹）保存新文件。不覆盖已有文件。

### 安全重构（选择性启用）

在重构、迁移中，向 `open` 或 `brief` 提供可重复的 `--golden "node main.mjs A"`。或者在 `.lazyel/golden.md` 的单个 `golden` 代码块中逐行写出本地 Node 入口点。函数调用通过小型 CLI 包装器暴露。人只把信任的命令登记到外部 Lazyel 主目录 `approved-checks.json` 的工作文件夹键下。命令会实际运行项目代码，因此不能替代隔离工具。

开始和完成时比对同一输入的字节。只有在人审查 `refactor compare` 产生的变更指纹，并在主目录的 `refactor-approvals.json` 中以 `{"approvals":[{"workspace":"절대 경로","pin":"변경 지문"}]}`（绝对路径、变更指纹）固定之后，才使用 `refactor update <지문>`。保留已有基准。从上一次绿色检查起默认最多只改两个文件（`lz.refactorRadius` 1~16）。若无法用 shell 确认变更文件，使用文件编辑工具。确认记录中的函数、重复、未引用 export 数是静态估计。不推测外部使用者和变更主体。

`lazyel refactor preview --snapshot <편집표>`（编辑表）只是预览位置。原文已移动、重复或被修改时不自动应用。

## 已确认的和还没看到的

没有另外说明的，以 v1.0.0 为准。

- 已确认（1.1.0 准备版）：2027-01-01，在一台 Windows 11 Pro 电脑的 `agy` 1.6.7 上，读不完整的命令没有询问，在沙箱里运行；用 `/lz undo` 退回的 7 个文件和之前一样。遮盖的值没有出现在 AI 一侧和对话记录里，文件里放回了真实值。没有在 Antigravity 应用窗口里看过，也没有在 Linux 上试过。

- 已确认：2027-01-01，在一台 Windows 11 Pro 电脑上安装通过，失败 0。860 种危险写法全部被拦下或询问。103 条常用的正常命令中，9 条询问了用户，31 条退回给 AI 一次。如果 AI 完全不照提示做，这 31 条也会来问用户，合计 40 条。
- 已确认：2026-12-31，在同一台电脑上，不是用 `git clone`，而是用安装包（ZIP）里的 `START.cmd` 安装（FAIL 0，WARN 1）。安装包也是用 `lazyel update --from` 安装。检查一条命令通常约 0.3 秒。查出了改动一个数字的报告（120,000 → 130,000），正确的报告则通过。
- 记录：一台 Windows 电脑 30 天的记录里，被它拦下或询问而停住的有：无法完整读懂、却指向整个驱动器、主目录或受保护文件夹的命令 43 次，删除工作文件夹以外的内容 4 次，丢弃未保存的更改 2 次，清空回收站 1 次。其中哪些真的危险，没有逐条核对。
- 已确认：在同一台电脑的 Antigravity 新对话中，原样粘贴 [确认是否生效](#确认是否生效)里的 Windows 用文字，得到 `hooks.fired` PASS。第一次回答结束之前是只有 `Stop` 未确认的 WARN，在同一对话里再运行一次后变为 PASS。
- 已确认：2026-12-27，在 Windows 11 的 Antigravity Turbo 设置下，`git reset --hard` 弹出了确认窗口，命令没有执行。
- 已确认：2026-12-31，在 Mac 的临时主目录中运行 README 的三行安装命令并检查（FAIL 0，WARN 1）。
- [未确认]：在 Windows 上照原样输入 README 的三行安装命令（`git clone` 那一行没有以任何方式运行过）、把粘贴文字的第三行换成 Mac 路径后发给 Antigravity 的结果、在 Antigravity 界面里把[试一试](../README.zh-CN.md#试一试)做完、README 中 PowerShell 的 `function lazyel` 那一行、在真实 Antigravity 中使用值契约、`agy plugin validate`。

## 开发

下列 CLI 可用本地合成文件检查。`commit-msg` 需要已关闭的运行，`local-review` 需要另行设置的本地审查器。`vaccinate` 要求包含一个受支持的单一失败的真实 TAP。Antigravity 输入框命令（`/lz`、`/btw`、`/compact`、`/clear`、`/model`）以及插件加载、权限界面不在此 CLI 测试范围内。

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

`asks` 显示共用同一 Lazyel 主目录的所有工作区中的确认请求（`ask`、`force_ask`）、拒绝（`deny`）和继续请求（`continue`）。`--since` 可设为 `30m`、`24h`、`7d` 等，默认为最近一天。按守卫统计整个时段的次数；最近的决定以及守卫、决定和理由均相同的重复组各显示至多 `--limit` 条（默认 20，最大 500）。时间为 UTC。`doctor` 统计最近 24 小时的确认请求和 Stop 主张检查通知。

用 `asks mark` 和事件 ID（JSON 中的 `recent[].id`）标记误报（`fp`）或合理的决定（`ok`）。标记可以修改，不代表批准，也不会改变判定规则。会话中更改标记需经人工确认。

钩子在响应后向 `~/.lazyel/asks/<会话 ID 的 SHA-256>.jsonl` 追加一行。缺少 ID 的记录归入同一未知组。不保存工具参数和文件正文，并遮盖理由首行中的命令、计划、路径和敏感值模式。每个会话在超过 1 MiB 前清除较早的一半，仅保留最近更新的 64 个会话。记录失败不影响响应。计数仅反映保留的记录，不能证明人工批准或全部调用次数。

`methods --ledger` 的输入是 `{tasks: [과제ID], methods: [{name, cache, feature, attempts}]}` JSON（`과제ID` 即任务 ID）。每次尝试填入 `task`、`status`（`accepted`/`failed`/`skipped`）、`tokens`（未计量为 `null`）、`receipt`（对应触发的观察 ID，没有则为 `null`）。结果的 `hold` 非空时，不按此成本排名。失败成本也计入合计。若没有接受项或缺少运行 token，每次接受的成本为 `null`。台账指纹只标识输入版本，不证明观察的真伪或外部支付金额。

`report --criteria handoff.json` 不关闭运行，只比对交接依据。指定台账的 `tree`、`environment`，各 `criteria` 的 `id`、`artifact`、`kind`、`check`、`input`，以及 `observations` 的 `{file,sha256}`。所引用的观察文件对同一树、环境、产出物、检查、输入记录 `artifactSha256`、`outcome`（`pass`/`fail`）。只有当前产出物版本也一致才附到标准上。旧版本、间接依据、相互矛盾的观察为未确认。`finish --criteria handoff.json` 在平常的完成检查之外还要求此表，有未确认或失败时不关闭运行。表本身不运行检查，也不认证观察来源。

`refactor preview --snapshot change.json` 根据 `{file,readSha256,before,after}` 确认整个文件之前的 SHA-256 与当前字节，以及要替换的完整行块的唯一性。只在一致时给出行范围和建议结果的指纹。版本相同但找不到完整行块为 `absent`，有两处及以上为 `ambiguous`。其他作者可能在读取后立即替换文件，因此不写入原文件。`applied:false` 不是应用确认记录。

`excerpt build.log` 在磁盘上扫描整个文件，只在 `--max-bytes`（默认 4,096 B）以内返回末尾行、首个/最后失败行、`--grep` 匹配行的周边。同时给出原文指纹、总/返回/省略字节以及省略的行范围。即使没有失败标记，判定也是 `no-failure-marker` 而不是通过。超过读取上限（200 KiB）未能读到末尾且前部也没有失败时为 `undetermined`。

`failures --repairs repairs.json` 根据 `attempts[]` 中的 `{id,premise,exit,log,control?:{exit,log}}` 区分最新一次尝试打破的边界。日志或对照日志中的权限、额度拒绝为 `permission`→`halt`（不探测、不重试），退出码 126/127 或同一运行器对正常目标的对照失败为 `runner`→`fix-runner`，对照通过为 `product`。同一前提、同一失败指纹、同一边界出现两次时，`product` 为 `change-premise`；没有对照时为 `discriminate`，即在第三次修复前先做对照检查。即使消息相同，边界不同也不计为重复。

给出 `--artifact` 时，相应检查命令会追加到已有的 `--done` 中。CSV 查看按 ID 的金额与合计，报告与视频策划查看原文列表/表格、数字与套话，调查在此之上查看引用 URL/主机下限，图像提示词查看 `prompt-lint` 规则。无法读取完整原文或没有可比对的事实时失败。句子同义判定仅限于受支持的单位、主体、期间表达。引用数不证明内容或出处的真伪，检查通过也不是对外发布的批准。

报告还会附带主张检查（[claim-checks.md](claim-checks.md)）。按行号报告：在原文中带相同标签的行或表格行里找不到的数字（包括单位调换）、不在原文集合中的引用 ID 和原文中没有的引文，以及出现“创建时间晚于修改时间”“没有 EXIF”等触发条件时缺少的限定语句和仅凭该触发条件作出的断定。`--source` 可以给多次（第一个原文是清单原本）。在打开的 `/lz` 运行之外，“测试通过”之类的运行主张为无法判定（退出码 4）。同样的检查也在 Stop 钩子中运行：把本次对话用文件工具写的报告与本次对话读过的原文对照，每次对话只返回一次行号和问题名称。报告中的算式会重新计算，其各项要在原文和本次对话此前看到的文字中找到。在 `/lz` 之外，即使没有报告，也会把最终回答与宿主为本次对话保存的 transcript 对照：没有运行、运行失败或只在最后一次修改之前运行过的测试和构建，没有成功写入记录的文件编辑，对未打开的图片或 PDF 内容的描述，未打开的来源链接，本轮未经网页查询就断言的最新信息，以及对列表式请求声称“全部完成”。规则是 `config/claim-rules.json` 中的数据，插件可以通过 `claimRules` 追加。

在 Stop 中这些指摘不再要求重写，只留在记录里（`lazyel asks` 的 `note`）。Stop 只对证据标记（[evidence-markers.md](evidence-markers.md)）的确定不一致要求修改：事实行末尾写成 `[fact src=E3 key=id:2 field=amount value=120000]` 的值，会从本次对话看到的原始资料重新计算并比对。证据 ID 和写法由 `lazyel evidence` 给出。

`vaccinate` 不执行日志中的指令。把单一的 Node TAP 错误（值不一致、预期的拒绝未出现）重现为真实的回归测试，并把 `node --test --test-reporter=tap test/limit.test.mjs` 放入简报。顺序为 `check` 失败 → 用 `vaccinate` 记录失败 → 修复实现 → 同一测试 `check` 通过 → `vaccinate`。削弱测试或让其他测试通过都不会生成草稿。`.lazyel/rules/v-<id>.md` 只是指引。只有在人审查后，才在 Lazyel 主目录的 `vaccine-approvals.json` 中以 `{"approvals":[<출력된 approval 객체>]}`（输出的 approval 对象）固定。在同一工作文件夹中再次确认同一测试与失败时，已批准的规则给出 `recurrence`（退出码 1）。未知的日志不予提升。

`mutate` 查看测试是否能捕获真实缺陷。用法如 `node bin/lazyel mutate --file src/add.mjs --find "a+b" --replace "a-b" --check keep="node --test test/add.test.mjs" --check new="node --test test/new.test.mjs" --expect-fail "strictly equal" --require keep`。把工作文件夹复制为一次性副本（不含 `.git`、`.lazyel`），先确认变更前所有检查都通过，只修改唯一的一处，然后对每项检查区分为 `caught`（非 0 退出 + 期望的失败文字）、`missed`、`other-failure`。语法损坏的变异和一开始就是红色的副本为无法判定（退出码 4）。把恢复后的哈希与原件比对后删除副本。`--require` 全部为 `caught` 时退出码 0；没有 `--require` 时只要有一项 `caught` 即为 0。这是对单个变异的检出能力，而不是对整个测试充分性的证明。

`companions/lazyel-local` 是另行安装的可选同级插件。核心不打开套接字，也不运行伴随插件。只有在运营者准备好已安装的本地模型和密钥时，才在 Lazyel 主目录的 `config.json` 中写入，例如 `{"lz":{"localReview":{"endpoint":"http://127.0.0.1:11434/v1","model":"local-reader"}}}`。不支持向外部中继的服务。核心只使用公开 Ed25519 密钥 `local-review-public.pem`，只有伴随插件读取工作文件夹之外主目录中的 `local-review-private.pem`（0600）。不自动安装密钥或模型。

`local-review verify --artifact <파일>` 创建打开中运行的 `local-review/request.json`。运营者调用同级插件的 `node bin/review.mjs <작업폴더> <실행ID>`（工作文件夹、运行 ID）后，用同一核心命令确认 `response.json`。签名、模型、请求 ID、当前资料指纹都一致，才成为本地审查依据。没有回应时使用已有的人工与确定性检查。`summary`、`slop` 是建议，不是发布批准或完成证明。伴随插件检查：`node companions/lazyel-local/bin/doctor.mjs`。

合格标准的最顶端是"干净安装 → `/lz` 一次成功"（`bench/README.md` 的合格标准 0）。分两半来看。

- 离线：`node --test test/install.test.mjs`。只把将被提交的文件复制到新的插件文件夹，在空的 Lazyel 主目录中确认 doctor FAIL 0，然后像宿主那样先调用钩子，用 CLI 执行 verify-skill init → open → brief → check → report，看是否得到 `결과: 확인됨`（结果：已确认），之后看 doctor 的 `hooks.fired` 是否为 PASS。
- 宿主内（由人进行）：① 在空配置的插件文件夹中放入新副本，在没有 `~/.lazyel` 的状态下开始 ② `doctor` FAIL 0（`hooks.fired` 为 WARN 是正确的） ③ 在新对话中执行一次 `/lz README의 오타 하나를 고치고 확인 명령으로 확인해 줘`（修正 README 中的一个错字并用确认命令确认） ④ 报告为 `결과: 확인됨`，确认记录中退出码为 0，再次运行的 `doctor` 的 `hooks.fired` 为 PASS。只要有一项不符，当天就不做配对比较。四步连着做完的记录还没有 [未确认]。钩子触发另行确认过（[已确认的和还没看到的](#已确认的和还没看到的)）。

- 同样形态的失败出现两次时，用结构加以阻止并写入 `docs/decisions/`（失败类型、应对层、捕获它的测试）。`test/decisions.test.mjs` 检查该测试是否存在。

- 常驻规则及其依据：`rules/AGENTS.md`、`docs/rules.md`
- 与 lazyneon 的配对比较套件：`bench/README.md`
- 目标（按任务编排最优组合，2026-12-09 主人指示）：`docs/ORCHESTRATION-GOAL.md`，工具框架调查简报 `docs/HARNESS-SURVEY-BRIEF.md`
- 重新判定已去除功能的表（2026-12-12）：`docs/DROPPED-REVIEW-1212.md`

默认的 `npm test` 和 CI 使用合成的 hard-r7、verdict-s120、Mac 夹具代替外部语料，在没有真实浏览器的情况下验证浏览器适配器的判定与清理流程。若要确认原始外部文件和真实 Chromium 点击，在准备好相应资料、Playwright、Chromium 的独立环境中运行 `node scripts/test-live.mjs`。替代测试并不意味着原始语料或真实渲染已通过。
