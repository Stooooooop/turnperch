# <img src="docs/logo.svg" width="32" alt=""> TurnPerch

Working on several projects at once? See which Codex and Claude Code sessions are running, waiting for you or ready to review, from the macOS menu bar or Windows tray.

**[Try the interactive sample](https://stooooooop.github.io/turnperch/?lang=en)** · [Install](#install) · [简体中文](README.zh-CN.md) · [Release notes](RELEASE.md)

<a href="https://stooooooop.github.io/turnperch/?lang=en"><img src="docs/assets/cover.jpg" width="49%" alt="TurnPerch — Keep track of your agents"></a> <a href="https://stooooooop.github.io/turnperch/?lang=en"><img src="docs/assets/demo.svg" width="49%" alt="Review two updates in a five-session board. Four projects become three."></a>

### Try it in 30 seconds

[Open the sample](https://stooooooop.github.io/turnperch/?lang=en), select **Papertrail** and choose **Mark reviewed**. The numbers start at **4 projects, 5 sessions, 2 running, 2 to review**. You now have **3 projects, 4 sessions, 2 running, 1 to review**. Review the waiting Atlas row and Atlas stays on the board because its second session is still running.

[See the actual sample in Chrome](https://github.com/Stooooooop/turnperch/releases/latest/download/TurnPerch.png) · [Narrow screen](https://github.com/Stooooooop/turnperch/releases/latest/download/TurnPerch-mobile.png) · [Offline sample][sample]

The browser uses fictional data. In the desktop app, Codex and Claude Code rows use short session IDs in place of the fictional task titles. ChatGPT Work can show real titles.

## Install

Choose a ZIP in the [latest release][release]. No account, API key, agent hooks or separate Node.js installation are needed for these downloads.

| Platform | Download | First run |
| --- | --- | --- |
| Apple silicon, macOS 14+ | [TurnPerch-macOS-arm64.zip][mac] | Unzip, move TurnPerch.app to Applications and open it. Click the bird in your menu bar. |
| Windows 10/11 x64, .NET Framework 4.7+ | [TurnPerch-windows-x64.zip][win] | Extract the entire folder. Run Try-demo.cmd for a sample or TurnPerch.exe for live monitoring. Keep node.exe and src beside the app. [Windows guide](win/README.md) |
| Any recent browser | [TurnPerch-demo.zip][sample] | Extract and open index.html. This example cannot monitor your computer. |

The Mac app is ad-hoc signed without Apple notarization. The Windows executable is unsigned. Compare the archive with [SHA256SUMS.txt][sums] using `shasum -a 256 FILE.zip` on Mac or `Get-FileHash FILE.zip` in PowerShell. If your computer blocks the app, review the source and [build locally](#build-from-source).

**Try the Mac app without reading your sessions.** Quit any running copy, then use `open -a TurnPerch --args --demo`. Quit the demo from the bird menu and open the app normally to switch to live mode. For both platforms, launch with `--no-work` instead of `--demo` to monitor only agent logs.

## Use your own sessions

1. Start a local Codex or Claude Code task in a project directory. Open another session in the same directory. Within a few seconds of a supported log event, expect one tracked project with two rows.
2. Switch to another project. A new question in the first project stays above running work. The Mac menu bar shows the project count and, after the dot, the number of sessions to review. On Windows, look for the tray badge, sometimes in the overflow menu.
3. Select a row to see its status. **Open folder** opens an existing local directory. Return to the original agent to answer a question or verify its work. **Mark reviewed** acknowledges only that update in TurnPerch. Opening the panel alone leaves the count unchanged.
4. See reviewed sessions under **History** on Mac or uncheck **Tracking only** on Windows. The next observed turn can bring that session back. For unsupported agents, add a manual project, set its status yourself and remove it when finished.
5. Alerts are optional. Enable them in the live panel if you want a generic desktop alert for new changes. Closing the panel keeps the monitor running. Right-click the menu bar or tray icon and choose **Quit** to stop it.

### Read the signals

| Signal | What to check |
| --- | --- |
| Needs input | A supported question or approval request is pending. Check the agent before marking it reviewed. |
| Turn ended | The agent reported a turn ending. Check the reply, diff and tests before treating the project as complete. |
| Interrupted | Look for a cancellation, error or limit in the original session. |
| Running | The latest supported event indicates activity. A process may have exited without writing a final event. |
| Quiet | A running log has had no recognized update for over 15 minutes. A long command may still be working. |
| Check reply / Recent | Experimental Work signals. An unread flag or a transition out of activity calls for a check. Activity without a known outcome appears in history. |

The project total counts distinct **tracked** working directories. Worktrees can count separately. Two folders with the same name get short suffixes. Work project IDs and manually entered names are counted separately from directories. The other counters count sessions. Each session shows its latest observed state, so a new turn can supersede a previous result.

## What stays on this machine

- The app reads `~/.codex/sessions` and `~/.claude/projects`, including supported JSONL and Zstandard files. Set `CODEX_HOME` or `CLAUDE_CONFIG_DIR` before launching to change the roots. On Windows, `~` means your user profile. A desktop launcher may not inherit a terminal's environment.
- When available, the experimental Work reader opens `sqlite/codex.db` and `.codex-global-state.sqlite` under the Codex root in read-only mode. Its local schema can change. Use `--no-work` to skip both. This feature does not connect to the ChatGPT website.
- Records are parsed locally. TurnPerch makes no network requests, sends no prompts and changes no agent configuration. The panel and JSON output can contain folder names, short session IDs, manual names and Work titles. Keep screenshots and exports private.
- Live mode stores review marks, hashed IDs, timestamps, Work state and manual entries in `~/.turnperch/state.json`. Manual names are plain text. Use `TURNPERCH_HOME` to change the state directory. Quit before backing up or moving the file. Removing it resets review marks and manual entries. The desktop hosts also remember your alert preference.
- The default poll is five seconds, looking back 24 hours. Each scan considers up to 150 recent log files (96 MiB each, 192 MiB expanded) and up to 100 Work entries. Plain JSONL records need a terminating newline. Subagents, cloud-only tasks, some approvals and unsupported formats can be missed. Use a manual row when signals are unavailable.

## Build from source

Use Git and Node.js 22.16+ on the 22.x line or Node.js 24.x. The monitor has no npm dependencies. The tests and demo use synthetic data only.

```sh
git clone https://github.com/Stooooooop/turnperch.git
cd turnperch
npm test
npm run demo
```

**Mac** with Xcode Command Line Tools and the official Node.js distribution

```sh
bash mac/build.sh
open dist/TurnPerch.app --args --demo
```

Set `NODE_LICENSE` to the corresponding Node.js LICENSE file if your distribution installs it separately.

**Windows** in Command Prompt

```bat
win\build.cmd --smoke
TurnPerch.exe --demo
```

**CLI** from a checkout on either platform or Linux

```sh
node src/monitor.cjs --demo
node src/monitor.cjs --no-work --hours 48 --quiet 30 > board.json
node src/monitor.cjs --watch --no-work
```

The second command writes a real snapshot to your current directory. The third streams JSON lines until you press Ctrl+C. `--hours` accepts 1–720 and `--quiet` accepts 1–1440 minutes. A one-time snapshot reads existing marks without saving new ones. Avoid running two live writers against the same state file.

### Troubleshooting

- **Empty board** — Check history, start a new local turn and verify the configured directory and file permissions. Running inside WSL or on a remote host may put logs outside the desktop app's reach.
- **Monitor offline** — Re-extract the full ZIP. Test demo mode first. If only live mode fails, back up a damaged state file and move it aside before restarting. A Work catalog warning alone should leave log detection usable.
- **Late or missing alerts** — The first scan is silent. Enable alerts and check OS notification settings. A quick state change between polls may be invisible.
- **Wrong count** — Compare directories and session IDs. [Report a fictional reproduction](https://github.com/Stooooooop/turnperch/issues/new?template=feedback.md) with the expected and observed counts.

[Contributing](CONTRIBUTING.md) · [MIT](LICENSE) · Independent project, unaffiliated with OpenAI or Anthropic.

[release]: https://github.com/Stooooooop/turnperch/releases/latest
[mac]: https://github.com/Stooooooop/turnperch/releases/latest/download/TurnPerch-macOS-arm64.zip
[win]: https://github.com/Stooooooop/turnperch/releases/latest/download/TurnPerch-windows-x64.zip
[sample]: https://github.com/Stooooooop/turnperch/releases/latest/download/TurnPerch-demo.zip
[sums]: https://github.com/Stooooooop/turnperch/releases/latest/download/SHA256SUMS.txt
