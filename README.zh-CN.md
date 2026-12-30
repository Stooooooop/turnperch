# <img src="docs/logo.svg" width="32" alt=""> TurnPerch

同时开着几个 Codex 和 Claude Code 项目时，在 Mac 菜单栏或 Windows 托盘看一眼，就能知道哪些还在运行、哪些等你回复、哪些刚结束还没看。

**[打开中文交互示例](https://stooooooop.github.io/turnperch/?lang=zh)** · [安装桌面版](#安装桌面版) · [English](README.md) · [下载页][release]

<a href="https://stooooooop.github.io/turnperch/?lang=zh"><img src="docs/assets/cover.jpg" width="49%" alt="TurnPerch 封面"></a> <a href="https://stooooooop.github.io/turnperch/?lang=zh"><img src="docs/assets/demo.svg" width="49%" alt="依次确认两条更新，跟踪项目从四个变为三个"></a>

### 30 秒试用

打开示例，点击 **Papertrail → 标为已读**。跟踪项目从 4 变成 3，跟踪会话从 5 变成 4，运行中仍有 2 个，待查看从 2 变成 1。再把 Atlas 的问题标为已读，项目数仍是 3，因为 Atlas 还有另一场会话在运行。

[实际示例截图](https://github.com/Stooooooop/turnperch/releases/latest/download/TurnPerch.png) · [中文窄屏截图](https://github.com/Stooooooop/turnperch/releases/latest/download/TurnPerch-mobile.png) · [离线示例][sample]

网页版只使用虚构数据。桌面版的 Codex 和 Claude Code 会话用短编号区分，示例中的任务标题用于讲解。ChatGPT Work 可能显示真实标题。

## 安装桌面版

在 [Release 页面][release] 选择对应的压缩包。桌面包内含 Node.js，无需注册、填写 API 密钥或修改 Agent 的 hooks。

| 系统 | 文件 | 第一次打开 |
| --- | --- | --- |
| Apple 芯片，macOS 14 及以上 | [TurnPerch-macOS-arm64.zip][mac] | 解压后将 TurnPerch.app 拖到“应用程序”并打开，点击菜单栏的小鸟。 |
| Windows 10/11 x64，.NET Framework 4.7 及以上 | [TurnPerch-windows-x64.zip][win] | 完整解压。双击 Try-demo.cmd 看示例，双击 TurnPerch.exe 监测本机。保留同目录的 node.exe 和 src。[详细说明](win/README.md) |
| 任意近期浏览器 | [TurnPerch-demo.zip][sample] | 解压后打开 index.html。只能体验合成示例。 |

Mac 版本使用临时签名，未经过 Apple 公证。Windows 版本未签名。Mac 用 `shasum -a 256 文件名.zip`，Windows PowerShell 用 `Get-FileHash 文件名.zip`，与 [SHA256SUMS.txt][sums] 比对。若系统阻止打开，可审阅源码后[在本机构建](#从源码运行)。

Mac 只看示例时，请先退出已有实例，在终端执行 `open -a TurnPerch --args --demo`。退出示例并正常打开即可监测本机。两端均可用 `--no-work` 代替 `--demo`，只监测本地 Agent 日志。

## 看自己的项目

1. 在同一个目录启动两场本地 Codex 或 Claude Code 会话。写入可识别的日志后，面板会显示一个项目、两条会话。
2. 切换到另一个项目。第一场会话有问题等你回答时，会排在运行中的会话之前。Mac 菜单栏显示项目数，圆点后是待查看的会话数。Windows 托盘图标可能位于折叠区域。
3. 点一条会话看详情。存在本机目录时可点“打开目录”。回原来的智能体回答问题或验收结果。“标为已读”只清除本工具中这次更新的提醒，打开面板不会自动清除。
4. Mac 在“历史”查看已读会话，Windows 取消勾选“仅跟踪中”。新一轮活动可以让会话重新出现。其他平台可手动添加项目、自行更新状态，用完移除。
5. 系统提醒默认关闭，可在实时面板打开。关闭窗口后仍在后台运行，右键菜单栏或托盘图标选择“退出”即可停止。

| 状态 | 如何判断下一步 |
| --- | --- |
| 等你处理 | 识别到提问或审批信号，先回原会话确认。 |
| 本轮结束 | 智能体报告一轮结束。检查答复、文件改动和测试结果后再判断是否完成。 |
| 已中断 | 查看取消、错误或额度限制。 |
| 运行中 | 最近有效信号表明正在工作。进程意外退出时可能没有结束事件。 |
| 暂无动静 | 日志来源超过 15 分钟未见有效活动。长命令仍可能在运行，重启前先核实。 |
| 查看更新、近期活动 | Work 的实验性判断。发现未读标记或运行信号消失时提示查看，只有活动时间的条目放入历史。 |

项目按跟踪中的工作目录去重。同一仓库的不同工作树可能分别计数，同名目录会增加短后缀。Work 项目 ID、手动填写的名称与本机目录分开计数。其他数字按会话统计。每个会话仅显示最近一次观测状态，新一轮可能覆盖上一轮结果。

## 本地数据与限制

- 读取 `~/.codex/sessions`、`~/.claude/projects` 中支持的 JSONL 和 Zstandard 文件。可在启动前设置 `CODEX_HOME`、`CLAUDE_CONFIG_DIR`。Windows 的 `~` 指用户主目录，双击启动时可能无法继承终端环境变量。
- 默认尝试只读打开 Codex 根目录下的 `sqlite/codex.db` 和 `.codex-global-state.sqlite`。Work 功能依赖可能变化的本地表结构。用 `--no-work` 可跳过这两处数据。不会登录或读取 ChatGPT 网页。
- 记录在本机解析。程序不联网、不上传会话、不修改 Agent 配置。面板和 JSON 导出可能含目录名、短会话号、手动名称和 Work 标题，分享前请脱敏。
- 实时模式在 `~/.turnperch/state.json` 保存已读标记、经哈希处理的标识、时间、Work 状态和手动条目。手动名称以明文保存。可通过 `TURNPERCH_HOME` 改目录。退出后再备份或移走文件，移走后已读标记和手动条目将重置。桌面端另存提醒偏好。
- 默认每 5 秒检查一次，回看 24 小时。最多检查最近 150 份日志，每份上限 96 MiB，解压后上限 192 MiB，另读最多 100 条 Work 记录。普通 JSONL 只处理以换行结束的完整记录。子智能体、纯云端任务、部分审批和新格式可能漏报，可用手动跟踪补充。

## 从源码运行

准备 Git 和 Node.js 22.16 以上的 22.x 或 24.x。核心无第三方 npm 依赖。测试和示例使用合成数据。

```sh
git clone https://github.com/Stooooooop/turnperch.git
cd turnperch
npm test
npm run demo
```

**Mac** 需要 Xcode 命令行工具和官方 Node.js 发行版。若许可证单独安装，用 `NODE_LICENSE` 指向该版本的 LICENSE。

```sh
bash mac/build.sh
open dist/TurnPerch.app --args --demo
```

**Windows** 在命令提示符运行

```bat
win\build.cmd --smoke
TurnPerch.exe --demo
```

**命令行** 也能在 Linux 使用。第二条会在当前目录导出本机状态，第三条持续输出 JSON 行，按 Ctrl+C 结束。

```sh
node src/monitor.cjs --demo
node src/monitor.cjs --no-work --hours 48 --quiet 30 > board.json
node src/monitor.cjs --watch --no-work
```

`--hours` 可设 1–720 小时，`--quiet` 可设 1–1440 分钟。单次快照只读取已有标记。避免多个实时实例同时写同一个状态文件。

### 常见问题

- **面板空白**　先查看历史，启动一轮本地任务，检查日志目录与读取权限。WSL 或远程机的日志可能不在本机可读范围。
- **监控离线**　重新完整解压后先测试示例。只有实时模式失败时，退出、备份并移走损坏的状态文件，再重新启动。单独的 Work 警告不影响日志来源。
- **没有提醒**　首次扫描不弹通知。检查面板提醒开关和系统设置，两次检查之间一闪而过的状态可能漏掉。
- **数字不对**　先比对目录和会话编号。可[用虚构项目反馈](https://github.com/Stooooooop/turnperch/issues/new?template=feedback.md)，提供预期值和实际值。

[贡献指南](CONTRIBUTING.md) · [MIT 许可证](LICENSE) · 独立项目，与 OpenAI、Anthropic 无隶属关系。

[release]: https://github.com/Stooooooop/turnperch/releases/latest
[mac]: https://github.com/Stooooooop/turnperch/releases/latest/download/TurnPerch-macOS-arm64.zip
[win]: https://github.com/Stooooooop/turnperch/releases/latest/download/TurnPerch-windows-x64.zip
[sample]: https://github.com/Stooooooop/turnperch/releases/latest/download/TurnPerch-demo.zip
[sums]: https://github.com/Stooooooop/turnperch/releases/latest/download/SHA256SUMS.txt
