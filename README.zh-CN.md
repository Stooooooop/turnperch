# <img src="docs/logo.svg" width="32" alt=""> TurnPerch

**每个会话一只小鸟。** 同一目录里两场 Codex 任务，哪场还在跑？Claude Code 是不是在等你回答？从 macOS 菜单栏或 Windows 托盘看一眼就知道。

**[在线试用 6 只小鸟][demo]** · [下载 Mac 版][mac] · [下载 Windows 版][win] · [English](README.md)

<a href="https://stooooooop.github.io/turnperch/?lang=zh"><img src="docs/assets/cover.jpg" width="49%" alt="TurnPerch 封面"></a> <a href="https://stooooooop.github.io/turnperch/?lang=zh"><img src="docs/assets/demo.svg" width="49%" alt="六个会话中一条移至历史，待回答请求继续保留"></a>

### 30 秒试用

1. 打开[在线示例][demo]。六场会话均为虚构数据，网页不会读取本机记录。
2. 点 Atlas 项目里的 **CX02** 和 **CX04**。两场都是 Codex 会话，CX02 在终端建立文档索引，CX04 在桌面客户端测试账单功能。**CL01** 在等你回答。
3. 把 Papertrail 的结果标为已读，6 只小鸟变成 5 只。10 秒内点「撤销已读」即可恢复。点 CL01 的「知道了」会消除本次提醒，请求仍保留。TurnPerch 不会代答或批准操作。

也可以打开 [Antigravity 客户端与终端示例](https://stooooooop.github.io/turnperch/try/?lang=zh&sample=ag)，比较模拟会话。网页无法切换真实客户端或终端标签页。

## 安装桌面版

[v0.5.1 预览版][release]内置 Node.js，无需注册 TurnPerch 账号、填写 API 密钥或修改智能体的 hooks。监测需要你使用的工具能写入[支持的本机记录](#查看监控来源)。

| 系统 | 文件 | 首次使用 |
| --- | --- | --- |
| Apple 芯片，macOS 14 及以上 | [TurnPerch-macOS-arm64.zip][mac] | 解压后将 TurnPerch.app 拖到「应用程序」并打开，点击菜单栏小鸟。 |
| Windows 10/11 x64，.NET Framework 4.7 及以上 | [TurnPerch-windows-x64.zip][win] | 完整解压。双击 TurnPerch.exe 监测本机，或双击 Try-demo.cmd 看示例。保留同目录的 node.exe 和 src。[详细说明](win/README.md) |
| 近期版本的浏览器 | [TurnPerch-demo.zip][sample] | 解压后打开 index.html 即可离线试用示例。 |

**首次打开前请留意。** Mac 预览版采用本地临时签名，尚未经过 Apple 公证。Windows 版未签名。系统可能会阻止首次启动。请保留系统安全保护。若来源无法核实，或系统提示存在恶意软件或文件损坏，请停止安装，改用[在线示例][demo]。也可审阅源码后[在本机构建](#从源码运行)。

在下载目录里核对 ZIP 与 [SHA256SUMS.txt][sums] 的校验值。Mac 执行 `shasum -a 256 TurnPerch-macOS-arm64.zip`，Windows PowerShell 执行 `Get-FileHash .\TurnPerch-windows-x64.zip -Algorithm SHA256`。校验值一致仅能确认文件内容一致。

**只试用桌面示例。** 正常启动时，选择监控来源前就可能开始读取本机日志。若希望跳过真实记录，Mac 请先退出已有实例，在终端执行 `open -a TurnPerch --args --demo`。Windows 请打开 `Try-demo.cmd`。退出示例并正常启动即可监测本机。两端均可用 `--no-work` 启动，跳过实验性的 ChatGPT Work 目录。

## 看自己的项目

1. 在「监控来源」保留想跟踪的客户端、终端和插件，在 Mac 上点「完成」，在 Windows 上点「确认选择」。在同一目录的终端和客户端里各开一场独立会话，分别执行一个任务。记录写入后，等约 5 秒看两个不同编号。两个窗口打开同一场会话只显示一只鸟。若没有小鸟，先看「历史」，再点「监控来源 → 重新检测」。
2. 在 Mac 面板点「运行中」「等你处理」「已中断」或「新结果」可筛选，再点一次返回全部跟踪会话。菜单栏先显示跟踪会话数，有待处理请求时用 `!` 标出数量，否则用 `•` 显示其他更新数。Windows 托盘徽标按跟踪项目计数。
3. 运行中或等待中的会话有明确起点时，面板显示持续时间。起点不明或信号过旧时，显示距最后一次信号的时长。重启任务前请先核实原会话。
4. 系统提醒默认关闭，在 Mac「设置」或 Windows「桌面提醒」开启。同一批更新按授权请求、提问、中断、结果的顺序优先提醒，只显示编号和状态等信息，隐藏会话标题。关闭面板后仍在后台运行，右键菜单栏或托盘图标选择「退出」即可停止。

### 回到原会话

在 Mac 上，**右键点小鸟**查看 TurnPerch 内的详情，**左键点实时小鸟**尝试打开原会话。支持定位的会话也可在详情中点「打开项目会话」「打开会话」或「定位终端」。

| 来源 | 点击后的行为 |
| --- | --- |
| Mac 上的 ChatGPT Work 项目会话 | 由已安装的 ChatGPT 客户端打开 `https://chatgpt.com/g/<项目ID>/c/<会话ID>`。项目 ID 缺失或无效时，小鸟会打开会话详情。点「复制标题」可回到客户端查找。 |
| Mac 上的本地 Codex 桌面会话 | 用 `codex://threads/<会话ID>` 在桌面客户端中打开。 |
| Mac 上的 Antigravity 桌面会话 | 打开客户端并在「系统设置 → 隐私与安全性 → 辅助功能」允许 TurnPerch。按会话 ID 查找。若能确认项目 ID 和折叠状态，会先展开该项目。切换后再次核对前台窗口及会话 ID。侧栏隐藏或未加载该会话时，可先在客户端显示对应项目。 |
| Apple「终端」里的 Codex 或 Claude Code | 点击时根据本机会话记录，用 `lsof` 核对活动进程的终端设备（TTY），仅在能唯一验证本机标签页时切换。macOS 可能询问「自动化」权限，拒绝后仍可监控。 |
| Apple「终端」里的 Antigravity CLI（agy，实验性） | 客户端与多个真实终端会话同时运行时的跳转仍待验证。需能唯一核实进程、会话锁和终端标签页。仅有共享服务、命令行已退出或目标不唯一时显示详情。如能看到「复制恢复命令」，可复制含会话 ID 的命令，按需自行执行。 |
| Windows、IDE、其他终端或无法确认目标的会话 | 在 TurnPerch 面板选中对应记录。可用「复制标题」回原应用搜索，或在目录可用时点「打开目录」。不会按项目名猜测窗口。 |

仅监测无需「辅助功能」或「自动化」权限。若升级后无法跳转，请核对新版本的相关权限。请核对客户端实际打开的项目和会话。macOS 接受链接后，客户端仍可能无法加载聊天。

### 调整桌面小鸟

Mac 打开「设置」，Windows 使用主面板。拖动圆点移动浮条，每页最多 8 只，点箭头翻页。点「×」隐藏小鸟，从菜单栏或托盘重新打开。实时模式会记住显示偏好。

Mac 可在「设置 → 试用 6 只」体验示例，此时真实监测与已开启的提醒仍会继续。点「返回实时」退出。可给任务起别名，方便区分相似会话。

- Mac「极简」或 Windows「简洁视图」只在浮条显示新请求、中断和待查看结果。主面板保留完整列表。
- Mac 开启「贴边」后浮条停靠在屏幕下沿。Windows 勾选「靠边自动收起」，再拖到屏幕边缘。移开指针后浮条会收起，悬停在标签上即可展开。动画可单独关闭。
- Mac「隐私」或 Windows「隐私模式」隐藏 TurnPerch 内的项目名、标题、别名和自定义位置名称，保留编号、智能体和状态。该设置不影响文件选择器、其他应用、本机文件、剪贴板或 JSON 导出。Mac 左键点小鸟仍可能打开原应用。

### 恢复小鸟

「标为已读」将结果移入历史。误点后，**10 秒内点「撤销已读」**。之后可在 Mac 打开「历史」，或在 Windows 取消勾选「仅跟踪中」，选中会话后点「恢复跟踪」。小鸟保留原编号和别名。恢复只有「近期活动」的会话时，小鸟显示时钟，运行中数量不会增加。点「放回历史」即可收起。

自动来源可恢复最近 24 小时内仍可见的会话。恢复只改变本机跟踪记录，不会重跑任务或重发通知。等待中的请求点「知道了」可消除本次提醒，点「恢复提醒」可撤销。关闭极简视图即可看到已知晓的小鸟。

### 查看监控来源

首次打开时，保留想跟踪的客户端、终端和 IDE，在 Mac 上点「完成」，在 Windows 上点「确认选择」。每次勾选都会立即生效并保存在本机。关闭某个智能体的总开关会保留分项选择。展开应用还可以取消勾选「来源未知」以及将来可能安装的渠道。多个渠道共用一个数据库时，程序需要读取其中的元数据来区分来源，只跟踪勾选项。OpenCode 无法区分来源时统一归到「共享记录」。

在实时面板或 Mac「设置」里点 **监控来源**。Windows 也可以从托盘菜单进入，或在主面板按 **Ctrl+M**。程序每 5 秒检查一次本机记录。来源页面统计过去 24 小时的会话，包含历史记录，因此数字可能比正在跟踪的会话多。

- **终端、桌面端、IDE、来源未知** 表示能从本机记录识别出的会话来源。缺少可靠标记时仍显示会话，来源标为未知。在编辑器内置终端启动的命令行工具也可能标为终端。
- **本机应用与插件** 会列出从常见安装目录、命令搜索路径、VS Code 和 Cursor 插件目录发现的工具。检测不会启动这些工具。装了应用也可能没有可读记录，没检测到安装位置也能跟踪兼容的日志。目前不支持 Cursor 自带聊天和 Gemini CLI。
- 点 **重新检测** 可立即刷新应用和会话。如果没找到数据，可以先在对应工具里发起新一轮任务。使用自定义位置时，选中对应来源，在 Mac 点 **添加位置**，在 Windows 点 **添加目录** 或 **添加数据库**。

| 监控来源 | 自动检查的位置 | 可手动添加的位置 |
| --- | --- | --- |
| Codex | `~/.codex/sessions` | Codex 根目录、`sessions` 或含可识别 JSONL 会话日志的目录 |
| Claude Code | `~/.claude/projects` 和可用的 Claude 桌面端 `claude-code-sessions` | Claude 根目录、`projects`、含可识别 JSONL 会话日志的目录或 `claude-code-sessions` |
| Antigravity 和 agy | `~/.gemini/antigravity/` 和 `~/.gemini/antigravity-cli/` | 仅支持自动检测 |
| OpenCode | `~/.local/share/opencode/opencode.db` | 含 `opencode.db` 的目录，或兼容的 `.db`、`.sqlite`、`.sqlite3` 文件 |
| ChatGPT Work（实验性） | `~/.codex/sqlite/codex.db` | Codex 根目录、`sqlite` 或 `codex.db` |

请选择智能体存放记录的位置，通常与代码项目目录不同。所有来源合计可添加 16 个自定义位置。移除位置会保留原文件。暂停或关闭某种来源会停止读取该来源的所有位置。带 `--no-work` 启动时，本次运行期间 Work 保持关闭。

### 看懂会话状态

| 状态 | 如何判断下一步 |
| --- | --- |
| 等你处理 | 识别到提问或审批信号，先回原会话确认。 |
| 本轮结束 | 智能体报告一轮结束。检查答复、文件改动和测试结果后再判断是否完成。 |
| 已中断 | 查看取消、错误或额度限制。 |
| 运行中 | 最近有效信号表明正在工作。进程意外退出时可能没有结束事件。 |
| 暂无动静 | 日志来源超过 15 分钟未见有效活动，或 Claude 在重试中失去会话信号。长命令仍可能在运行，重启前先核实。 |
| 查看更新、近期活动 | Work 的实验性判断。发现未读标记或运行信号消失时提示查看，只有活动时间的条目放入历史。 |

项目按跟踪中的工作目录去重。同一仓库的不同工作树可能分别计数，同名目录会增加短后缀。Work 项目 ID、手动填写的名称与本机目录分开计数。其他数字按会话统计。每个会话仅显示最近一次观测状态，新一轮可能覆盖上一轮结果。

## 本地数据与限制

- Windows 的 `~` 指用户主目录。程序可读取兼容的 JSONL 和 Zstandard 日志。可在启动前设置 `CODEX_HOME`、`CLAUDE_CONFIG_DIR`、`XDG_DATA_HOME` 或 `OPENCODE_DB` 更改默认位置。设置 `CLAUDE_CONFIG_DIR` 后会跳过 Claude 桌面端的自动查找，仍可手动添加该目录。双击启动时可能无法继承终端环境变量。
- Antigravity 只读查询 `conversation_summaries.db` 和 `conversations/<会话ID>.db` 的元数据，核对来源、会话和最后一步，排除已知的子会话、重复镜像。不会读取消息正文。仅有空闲标记时保留为近期记录，最后一步确认为已完成的模型回复且步数一致时，才显示「本轮结束」。本机记录缺失或版本不兼容时可能漏报。
- 同一个 UUID 的大小写写法共用一只小鸟。先选取最新记录，再按渠道开关显示。只关闭一个渠道时仍会比对索引以排除旧副本。关闭整个 Antigravity 来源会停止读取。索引或步骤库暂时不可用时，已确认的同一轮状态最多保留 45 秒，期间显示「待确认」并暂停跳转。
- 点击 agy 小鸟时，根据 `presence/<会话ID>.lock` 两次核对写入进程，并反查进程关联的会话和终端设备上的 agy 进程。命令行已退出、仅有共享服务持锁或无法唯一定位时，在面板选中对应会话。在详情中选择「复制恢复命令」可得到 `agy --conversation <会话ID>`，命令包含本机会话标识，需自行在终端执行。隐私模式隐藏此按钮。只做监控无需「辅助功能」或「自动化」权限。
- 默认尝试只读打开 Codex 根目录下的 `sqlite/codex.db` 和 `.codex-global-state.sqlite`。Work 功能依赖可能变化的本地表结构。用 `--no-work` 可跳过这两处数据。监控时无需访问 ChatGPT 网页。
- Mac 版仅在你主动打开 Work 会话时，将项目和会话 ID 交给 ChatGPT 客户端。这个私人链接不会授予他人访问权限。客户端可能联网加载会话。面板、常规诊断和本地自测输出均不显示这两个原始 ID。
- 使用可用的 Codex 会话名称索引、版本化状态库中的名称、Claude 标题与运行标记。OpenCode 只读常见的 v1 和 v2 SQLite 数据表，数据库可能未记录客户端类型。纯内存审批事件可能无法识别。
- 记录在本机解析。程序不联网、不上传会话、不修改 Agent 配置。面板和 JSON 导出可能含目录名、短会话号、手动名称、本机别名及智能体生成的会话标题，分享前请脱敏。
- `~/.turnperch/sources.json` 以明文保存首次选择完成状态、关闭的来源和渠道，以及自定义位置的**完整路径**，请勿分享该文件。实时面板和 `--watch` 输出可能包含目录或数据库文件名，诊断报告会把自定义位置名称替换为短标识。
- 实时模式在 `~/.turnperch/state.json` 保存已读标记、近期会话的跟踪选择、经哈希处理的标识、时间、Work 状态和手动条目。稳定编号按工具与会话标识分配。编号及别名在会话离开扫描范围且最后活动超过 31 天后清理。手动名称和别名以明文保存在本机。可通过 `TURNPERCH_HOME` 改目录。退出后再备份或移走文件，移走后已读标记和手动条目将重置。桌面端另存显示和提醒偏好。
- 默认每 5 秒检查一次，回看 24 小时。每次扫描在每个日志位置最多检查最近 150 份日志，每份上限 96 MiB，解压后上限 192 MiB。每个数据库最多读取 100 条 Work 或 150 条 OpenCode 记录。Antigravity 每轮最多处理 150 条去重后的会话。普通 JSONL 只处理以换行结束的完整记录。子智能体、纯云端任务、部分审批和新格式可能漏报，可用手动跟踪补充。

## 从源码运行

准备 Git 和 Node.js 22.16 以上的 22.x 或 24.x。核心无第三方 npm 依赖。测试和示例使用合成数据。

```sh
npm test
npm run demo
```

**Mac** 需要 Xcode 命令行工具和官方 Node.js 发行版。若许可证单独安装，用 `NODE_LICENSE` 指向该版本的 LICENSE。

```sh
bash mac/build.sh
open dist/TurnPerch.app
```

**Windows** 在命令提示符运行

```bat
win\build.cmd --smoke
TurnPerch.exe
```

**命令行** 也能在 Linux 使用。

```sh
node src/monitor.cjs --demo
node src/monitor.cjs --diagnose
node src/monitor.cjs --no-work --hours 48 --quiet 30 > board.json
node src/monitor.cjs --watch --no-work
```

**单独使用 `--diagnose`** 可检查一次本机识别情况。输出的 JSON 包含检测到的客户端、读取状态、按来源统计的会话数、位置短标签和警告，省略会话列表、标题、别名、原始会话 ID 和绝对路径。分享前请检查工具名称和统计数字。诊断模式不能与 `--watch` 或 `--demo` 同时使用。

第三条命令在当前目录导出真实快照，第四条持续输出 JSON 行，按 Ctrl+C 结束。`--hours` 可设 1–720 小时，`--quiet` 可设 1–1440 分钟。单次快照只读取已有标记。避免多个实时实例同时写同一个状态文件。

### 常见问题

- **此聊天在这台电脑上不可用**　从 ChatGPT 左栏打开对应项目，按标题查找，核对当前账号和项目。客户端收到链接后，仍可能无法加载该会话。
- **面板空白**　先查看历史和「监控来源」，启动一轮本地任务后点「重新检测」。如有警告，检查日志格式和读取权限。WSL 或远程机的日志可能不在本机可读范围。
- **监控已暂停**　无法读取 `sources.json` 时会暂停所有自动来源。检查文件权限或恢复有效备份后，点「重新检测」。
- **监控离线**　重新完整解压后先测试示例。只有实时模式失败时，退出、备份并移走损坏的状态文件，再重新启动。单独的 Work 警告不影响日志来源。
- **没有提醒**　首次扫描不弹通知。检查面板提醒开关和系统设置，两次检查之间一闪而过的状态可能漏掉。
- **数字不对**　先比对目录和会话编号。可[用虚构项目反馈](https://github.com/Stooooooop/turnperch/issues/new?template=feedback.md)，提供预期值和实际值。

[贡献指南](CONTRIBUTING.md) · [MIT 许可证](LICENSE) · 独立项目，与 OpenAI、Anthropic 无隶属关系。

[release]: https://github.com/Stooooooop/turnperch/releases/tag/v0.5.1
[mac]: https://github.com/Stooooooop/turnperch/releases/download/v0.5.1/TurnPerch-macOS-arm64.zip
[win]: https://github.com/Stooooooop/turnperch/releases/download/v0.5.1/TurnPerch-windows-x64.zip
[sample]: https://github.com/Stooooooop/turnperch/releases/download/v0.5.1/TurnPerch-demo.zip
[sums]: https://github.com/Stooooooop/turnperch/releases/download/v0.5.1/SHA256SUMS.txt
[demo]: https://stooooooop.github.io/turnperch/?lang=zh
