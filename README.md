# <img src="docs/logo.svg" width="32" alt=""> TurnPerch

**One bird per session.** Two Codex tasks can share a folder. See which one is running and whether Claude Code needs an answer. Check local activity from your Mac menu bar or Windows tray.

**[Try six sample sessions][demo]** · [Download for Mac][mac] · [Download for Windows][win] · [简体中文](README.zh-CN.md)

<a href="https://stooooooop.github.io/turnperch/?lang=en"><img src="docs/assets/cover.jpg" width="49%" alt="TurnPerch — Keep track of your agents"></a> <a href="https://stooooooop.github.io/turnperch/?lang=en"><img src="docs/assets/demo.svg" width="49%" alt="Review one of six sessions. The unanswered request stays visible."></a>

### Try it in 30 seconds

1. Open the [browser demo][demo]. All six sessions are fictional. The page cannot read your local sessions.
2. Click **CX02** and **CX04** in Atlas. Both are Codex sessions. CX02 indexes docs in a terminal. CX04 tests billing in the desktop app. **CL01** needs an answer.
3. Mark the Papertrail result reviewed. Six birds become five. Click **Undo** within ten seconds to bring it back. Click **Got it** on CL01 to silence its reminder. The request stays visible. TurnPerch never submits an answer or approves a request.

Try the [Antigravity desktop and CLI example](https://stooooooop.github.io/turnperch/try/?lang=en&sample=ag) to compare simulated sessions. The browser cannot switch your real client or terminal tabs.

## Install

The [v0.5.1 preview][release] bundles Node.js. You don't need a TurnPerch account, an API key or hooks. Use an existing agent that writes [supported local records](#check-monitoring-sources).

| Platform | Download | First run |
| --- | --- | --- |
| Apple silicon, macOS 14+ | [TurnPerch-macOS-arm64.zip][mac] | Unzip, move TurnPerch.app to Applications and open it. Click the bird in your menu bar. |
| Windows 10/11 x64, .NET Framework 4.7+ | [TurnPerch-windows-x64.zip][win] | Extract the entire folder. Run TurnPerch.exe for live monitoring or Try-demo.cmd for samples. Keep node.exe and src beside the app. [Windows guide](win/README.md) |
| Recent browser | [TurnPerch-demo.zip][sample] | Extract and open index.html for an offline sample. |

**Before opening the desktop app.** The Mac preview is ad hoc signed and has no Apple notarization. The Windows executable is unsigned. Your system may block the first launch. Keep system protections on. If you can't verify the source or see a warning about malware or damage, stop and use the [browser demo][demo]. You can also [review and build the source](#build-from-source).

Check the ZIP against [SHA256SUMS.txt][sums] in your download folder. On Mac run `shasum -a 256 TurnPerch-macOS-arm64.zip`. In PowerShell use `Get-FileHash .\TurnPerch-windows-x64.zip -Algorithm SHA256`. A match checks file integrity only.

**Sample-only desktop mode.** Normal startup may read local agent logs before you finish choosing sources. For a Mac demo that skips live records, quit any running copy, then use `open -a TurnPerch --args --demo`. On Windows use `Try-demo.cmd`. Quit the demo and launch normally to switch to live monitoring. Use `--no-work` to skip the experimental ChatGPT Work catalog.

## Use your own sessions

1. In **Sources**, keep the detected apps, terminals and extensions you want, then click **Done** on Mac or **Confirm selection** on Windows. Start a task in a terminal and another task in a separate desktop session in the same folder. Look for two bird codes after the next five-second scan. Two windows showing the same conversation share one bird. If you see none, check **History**, then **Sources → Scan again**.
2. On Mac, click **Running**, **Need you**, **Stopped** or **Results** to filter the board. Click again to see all tracked sessions. The menu bar shows the tracked count, then `!` for requests needing input or, if none are waiting, `•` for other updates. The Windows tray badge counts tracked projects.
3. For an active or waiting session with a known start, the board shows elapsed time. If the start is unknown or the signal is stale, check the time of the last signal. Confirm progress in the agent before restarting.
4. Alerts start off. Turn them on in **Settings** on Mac or with **Desktop alerts** on Windows. When several updates arrive together, approvals come first, then questions, interruptions and results. The alert shows a bird code and status without the session title. Closing the panel keeps monitoring active. Right-click the menu bar or tray icon and choose **Quit** to stop.

### Go back to a session

On Mac, **right-click a bird** to inspect details in TurnPerch. **Left-click** a live bird to try opening its original session. The same action appears as **Open project chat**, **Open session** or **Find tab** on eligible rows.

| Source | What happens |
| --- | --- |
| ChatGPT Work project on Mac | TurnPerch asks the installed ChatGPT app to open `https://chatgpt.com/g/<project-id>/c/<conversation-id>`. If the project ID is missing or invalid, the bird opens its details. Choose **Copy title** to find the chat manually. |
| Local Codex desktop session on Mac | TurnPerch opens `codex://threads/<thread-id>` in the desktop app. |
| Antigravity desktop on Mac | Allow TurnPerch under **System Settings → Privacy & Security → Accessibility** to enable switching. Then TurnPerch looks for the exact local conversation ID in the running app's window or sidebar. It can expand a collapsed project when its ID and disclosure button are verified, then checks the foreground window and conversation ID. Reveal the sidebar if the link is missing. |
| Codex or Claude Code in Apple Terminal | At click time TurnPerch uses local session evidence and `lsof` to match a live process to a TTY. It only selects a unique, verified Terminal tab. macOS may ask for Automation access. Declining leaves monitoring active. |
| Antigravity CLI (agy) in Apple Terminal, experimental | Simultaneous live CLI and desktop switching is still under evaluation. A click needs one verified process, session lock and matching tab. A shared server, exited process or ambiguous match opens details. When available, **Copy resume command** copies a command with your conversation ID. Run it yourself only if you want to resume. |
| Windows, IDEs, unsupported terminals or uncertain matches | TurnPerch selects the matching board row. Use **Copy title** to search in the agent or **Open folder** when available. It never guesses a window from the project name. |

Monitoring alone requires neither Accessibility nor Automation. If switching stops after an update, check permissions for the new app. Check that the expected project and conversation load. macOS can accept the link even if the client cannot load the chat.

### Set up the wire

Open **Settings** on Mac or use the Windows board. Drag the grip to move the wire, then use the arrows to page through groups of up to eight birds. Hide the wire with **×** and bring it back from the menu bar or tray. Live mode remembers display choices.

On Mac, **Settings → Try 6 birds** starts a sample without pausing live monitoring or alerts. Choose **Back to live** to exit. Give similar sessions a nickname to tell them apart.

- **Focus** on Mac or **Attention only** on Windows limits the wire to new requests, interruptions and results awaiting review. The full board stays available.
- **Edge** docks the Mac wire at the bottom. On Windows enable **Auto-hide at edges** and drag it to an edge. Move the pointer away to fold the wire, then hover over the tab to expand it. **Motion** controls animation separately.
- **Privacy** on Mac or **Hide names** on Windows masks project names, titles, nicknames and custom source labels in TurnPerch. Codes, agents and statuses remain visible. File pickers, other apps, local files, clipboard contents and JSON output are outside this display setting. On Mac a left-click can still open the original app.

### Bring a bird back

**Mark reviewed** moves a result to history. Choose **Undo** within 10 seconds, or open **History** on Mac or clear **Tracking only** on Windows and choose **Restore tracking**. The bird keeps its number and nickname. A restored **Recent** session shows a clock without increasing the running count. **Move to history** puts it back.

Restoring a session within the 24-hour scan window changes only local tracking. It never reruns work or replays notifications. For waiting requests, **Got it** silences the reminder. **Undo silence** restores it. Turn off Focus to see acknowledged birds.

### Check monitoring sources

On first launch, check the channels you want, then choose **Done**. The switches apply immediately and are saved on this computer. The main switch pauses a provider without resetting its channel choices. Expand a provider to review hidden channels, including unknown origins. Uncheck those you want to exclude even if installed later. If multiple channels share a database, TurnPerch reads it to classify sessions and keeps only selected channels. OpenCode records without a channel share one control.

Choose **Sources** on the live board or in Mac **Settings**. On Windows you can also use the tray menu or press **Ctrl+M** in the board. TurnPerch checks local records every five seconds. Source counts cover the last 24 hours, including history. The board highlights sessions that still need tracking.

- **Terminal, Desktop, IDE or Unknown** describes the channel for each session. TurnPerch uses the client's local records. Without a reliable marker the session stays visible as Unknown. A terminal running inside an editor can still produce a Terminal record.
- **Detected apps and extensions** lists installation hints from common app folders, executable search paths and known VS Code or Cursor extension folders. Discovery never launches these tools. An installed app may have no readable sessions. Logs can still work if the app is missing from this list. Cursor's built-in chat and Gemini CLI are unsupported.
- **Scan again** rechecks installations and records immediately. If a location is missing, start a new turn or select the source and add its local data location. Choose **Add location** on Mac, or **Add folder** or **Add database** on Windows.

| Source | Checked automatically | What you can add |
| --- | --- | --- |
| Codex | `~/.codex/sessions` | Codex home, `sessions` or a folder containing recognizable JSONL session logs |
| Claude Code | `~/.claude/projects` and Claude Desktop's `claude-code-sessions` when available | Claude home, `projects`, a folder containing recognizable JSONL session logs or `claude-code-sessions` |
| Antigravity and agy | `~/.gemini/antigravity/` and `~/.gemini/antigravity-cli/` | Automatic locations only |
| OpenCode | `~/.local/share/opencode/opencode.db` | A folder containing `opencode.db` or a compatible `.db`, `.sqlite` or `.sqlite3` file |
| ChatGPT Work (experimental) | `~/.codex/sqlite/codex.db` | Codex home, `sqlite` or `codex.db` |

Choose the agent's log location, which is usually separate from your code. You can add up to 16 extra locations across all sources. Removing one leaves the files intact. Pause or disable a source to stop reading **all** its locations. A launch with `--no-work` keeps Work off for that run.

### Read the signals

| Signal | What to check |
| --- | --- |
| Needs input | A supported question or approval request is pending. Acknowledgment keeps the request on the full board. |
| Turn ended | The agent reported a turn ending. Check the reply, diff and tests before treating the project as complete. |
| Interrupted | Look for a cancellation, error or limit in the original session. |
| Running | The latest supported event indicates activity. A process may have exited without writing a final event. |
| Quiet | No signal for over 15 minutes or a Claude session lost during a retry. A long command may still be working. |
| Check reply / Recent | Experimental Work signals. An unread flag or a transition out of activity calls for a check. Activity without a known outcome appears in history. |

The project total counts distinct **tracked** working directories. Worktrees can count separately. Two folders with the same name get short suffixes. Work project IDs and manually entered names are counted separately from directories. The other counters count sessions. Each session shows its latest observed state, so a new turn can supersede a previous result.

## What stays on this machine

- On Windows, `~` means your user profile. The app reads supported JSONL and Zstandard logs. `CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `XDG_DATA_HOME` and `OPENCODE_DB` can override the defaults. Setting `CLAUDE_CONFIG_DIR` skips automatic Claude Desktop discovery. You can still add that folder in Sources. A desktop launcher may not inherit your shell settings.
- Antigravity uses read-only metadata from `conversation_summaries.db` and `conversations/<id>.db`. TurnPerch checks the source, session ID and final step without loading message bodies. Mirrored entries and known child sessions are excluded. Idle alone is inconclusive. A completed planner response must match the latest step count. Missing or incompatible records can leave a session in history, or prevent detection entirely.
- UUID matching ignores case. The newest record wins before channel filtering. Turning off one channel still compares catalog metadata to reject outdated replicas. Turning off Antigravity stops all reads. When a catalog or step database is busy, a verified status can remain on screen for up to 45 seconds with a warning and navigation disabled.
- Clicking an agy bird checks the writer of `presence/<id>.lock` twice, the conversation files associated with its PID and the agy processes on its terminal device. An exited CLI, a shared server without a per-session terminal, and an ambiguous target open the matching board entry. Outside Privacy mode, **Copy resume command** copies `agy --conversation <id>` to your clipboard only on request. You decide whether to run it. Monitoring requires neither Accessibility nor Automation permission.
- When available, the experimental Work reader opens `sqlite/codex.db` and `.codex-global-state.sqlite` under the Codex root in read-only mode. Its local schema can change. Use `--no-work` to skip both. Monitoring requires no website access.
- On Mac, only an explicit request to open a Work chat passes its project and conversation IDs to ChatGPT. The private link grants no additional access. ChatGPT may use the network to load the conversation. The board, standard diagnostic output and local smoke test omit these raw IDs.
- Where available, the reader uses Codex name indexes and the versioned state database, Claude title records and local session markers. OpenCode supports common v1 and v2 SQLite tables. The database may omit the channel. In-memory approval dialogs may be invisible.
- Records are parsed locally. TurnPerch makes no network requests, sends no prompts and changes no agent configuration. The panel and JSON output can contain folder names, short session IDs, manual names, nicknames and session titles. Keep screenshots and exports private.
- `~/.turnperch/sources.json` stores the first-run choice, disabled sources and channels, and the **full paths** of extra locations in plain text. Keep it private. The live panel and `--watch` can show folder and database names. The diagnostic report replaces custom names with short identifiers.
- Live mode stores review marks, tracking choices for recent sessions, hashed IDs, timestamps, Work state and manual entries in `~/.turnperch/state.json`. Stable numbers are keyed by tool and session. After a session leaves the scan, its number and nickname expire 31 days after its last activity. Manual names and nicknames are plain text. Use `TURNPERCH_HOME` to change the state directory. Quit before backing up or moving the file. Removing it resets review marks and manual entries. The desktop apps remember display and alert preferences.
- The default poll is five seconds, looking back 24 hours. Each log location contributes up to 150 recent files per scan (96 MiB each, 192 MiB expanded). Each database contributes up to 100 Work entries or 150 OpenCode sessions. Antigravity is capped at 150 unique sessions per pass. Plain JSONL records need a terminating newline. Subagents, cloud-only tasks, some approvals and unsupported formats can be missed. Use a manual row when signals are unavailable.

## Build from source

Use Git and Node.js 22.16+ on the 22.x line or Node.js 24.x. The monitor has no npm dependencies. The tests and demo use synthetic data only.

```sh
npm test
npm run demo
```

**Mac** with Xcode Command Line Tools and the official Node.js distribution

```sh
bash mac/build.sh
open dist/TurnPerch.app
```

Set `NODE_LICENSE` to the corresponding Node.js LICENSE file if your distribution installs it separately.

**Windows** in Command Prompt

```bat
win\build.cmd --smoke
TurnPerch.exe
```

**CLI** from a checkout on either platform or Linux

```sh
node src/monitor.cjs --demo
node src/monitor.cjs --diagnose
node src/monitor.cjs --no-work --hours 48 --quiet 30 > board.json
node src/monitor.cjs --watch --no-work
```

Run **`--diagnose` alone** to check local detection once. The JSON includes detected clients, source status, counts by channel, short location labels and warnings. It omits session rows, titles, aliases, raw session IDs and absolute paths. Review the tool names and counts before sharing. The command rejects `--watch` and `--demo` in diagnostic mode.

The third command writes a real snapshot to your current directory. The fourth streams JSON lines until you press Ctrl+C. `--hours` accepts 1–720 and `--quiet` accepts 1–1440 minutes. A one-time snapshot reads existing marks without saving new ones. Avoid running two live writers against the same state file.

### Troubleshooting

- **Chat unavailable on this computer** — Open the project in the ChatGPT sidebar and search by title. Check the active account and project. An accepted link does not guarantee the client can load that conversation.
- **Empty board** — Check history and **Sources**, start a new local turn, then choose **Scan again**. Check read access and log formats if a warning appears. Running inside WSL or on a remote host may put logs outside the desktop app's reach.
- **Monitoring paused** — If TurnPerch cannot read `sources.json`, all automatic sources stay off. Check permissions or restore a valid copy, then choose **Scan again**.
- **Monitor offline** — Re-extract the full ZIP. Test demo mode first. If only live mode fails, back up a damaged state file and move it aside before restarting. A Work catalog warning alone should leave log detection usable.
- **Late or missing alerts** — The first scan is silent. Enable alerts and check OS notification settings. A quick state change between polls may be invisible.
- **Wrong count** — Compare directories and session IDs. [Report a fictional reproduction](https://github.com/Stooooooop/turnperch/issues/new?template=feedback.md) with the expected and observed counts.

[Contributing](CONTRIBUTING.md) · [MIT](LICENSE) · Independent project, unaffiliated with OpenAI or Anthropic.

[release]: https://github.com/Stooooooop/turnperch/releases/tag/v0.5.1
[mac]: https://github.com/Stooooooop/turnperch/releases/download/v0.5.1/TurnPerch-macOS-arm64.zip
[win]: https://github.com/Stooooooop/turnperch/releases/download/v0.5.1/TurnPerch-windows-x64.zip
[sample]: https://github.com/Stooooooop/turnperch/releases/download/v0.5.1/TurnPerch-demo.zip
[sums]: https://github.com/Stooooooop/turnperch/releases/download/v0.5.1/SHA256SUMS.txt
[demo]: https://stooooooop.github.io/turnperch/?lang=en
