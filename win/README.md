# TurnPerch 0.5.1 · Windows tray and desktop birds

This unsigned build is a preview. [Build from this checkout](#build-from-source) on Windows 10 or 11 x64 with .NET Framework 4.7 or newer. Download [TurnPerch-windows-x64.zip](https://github.com/Stooooooop/turnperch/releases/download/v0.5.1/TurnPerch-windows-x64.zip), extract the entire archive and open the `TurnPerch` folder. Keep `src` and the bundled `node.exe` beside `TurnPerch.exe`. There is no installer.

## First run

Open **TurnPerch.exe** for live monitoring. It looks for supported local records immediately. No agent configuration is required when the files are in their normal locations. Windows follows the system display language. English and Chinese are available.

Open one terminal session and one desktop session in the same project. When each writes a supported local record, the board should show two bird codes. **Channel** identifies Terminal, Desktop or IDE where the record includes a client identifier. Unknown means there is no reliable client marker. The same conversation found twice by its ID within one agent still has only one bird.

## Check the automatic sources

On first launch, review the detected desktop, terminal and IDE channels. The checkboxes apply immediately. Choose **Confirm selection** on first launch. On later visits choose **Done**. Choose **Sources** on the board or tray menu, or press **Ctrl+M** in the live window. The button counts enabled readers with a detected location out of all enabled readers. The panel shows whether each reader found sessions, found an empty location, encountered a problem, found no location or is disabled. Its 24-hour totals include history. Running counts active sessions, and the remaining columns group the totals by channel. Readable local sessions can still appear even when the client itself isn't detected. An installed app or extension doesn't guarantee it writes supported records.

For a custom installation, select the reader and choose **Add folder**. Work and OpenCode also offer **Add database**.

| Reader | Recognized locations |
| --- | --- |
| Codex | Codex home, `sessions`, or a folder with JSONL logs |
| Claude Code | Claude home, `projects`, a folder with JSONL logs, or `claude-code-sessions` |
| ChatGPT Work | Codex home, `sqlite`, or `codex.db` |
| Antigravity / agy | Automatic locations only, under `%USERPROFILE%\.gemini\antigravity` and `%USERPROFILE%\.gemini\antigravity-cli` |
| OpenCode | The folder containing `opencode.db`, or a `.db`, `.sqlite` or `.sqlite3` file |

**Remove location** forgets a manually added location and leaves its files untouched. Use **Disable source** or **Enable source** for the whole reader. A launch with `--no-work` overrides the Work switch. **Scan again** refreshes client detection and the session list. Paths and disabled readers are stored locally in `%USERPROFILE%\.turnperch\sources.json` unless `TURNPERCH_HOME` overrides the directory. Keep this settings file private. The monitor only returns short location labels to the panel.

## Try a fictional example

Double-click `Try-demo.cmd` or run `TurnPerch.exe --demo` in Command Prompt. The demo uses four projects and six synthetic sessions. Atlas has one terminal Codex bird, one desktop Codex bird and one Claude Code bird. Hover over the two teal birds for Atlas to compare their tasks. Click either bird to select the corresponding session on the TurnPerch board. Press **F2** to give it a local name. Only that bird changes.

Turn on **Attention only**. The wire shows the waiting Claude Code session and the finished Papertrail turn. Choose **Acknowledge** on the Claude Code session. The bird leaves the compact wire, but the request stays on the board with a muted label. Turn **Attention only** off and all six birds return. Select Papertrail and choose **Mark reviewed**. The tray count drops from four projects to three, and five birds remain. Press **Ctrl+Z** to bring back the same bird. Mark Papertrail reviewed again and try restoring it from history below. The demo ignores your files and saved preferences. Select **Quit** to end it.

## Undo a review or restore tracking

- **Undo** appears for 10 seconds after a review or acknowledgement. Click the button with the bird code or press **Ctrl+Z** in the board. When the manual project field has focus, Ctrl+Z edits the text as usual. The shortcut applies only to the last update while it is still available.
- To restore an older session, uncheck **Tracking only**, select its row and choose **Restore tracking**. Browsing history changes the list alone. Once you restore tracking, the board selects the session and the wire jumps to its bird when it matches the current display settings.
- A restored **Recent** session still has an unknown outcome. It counts as tracked without increasing **Running**. Choose **Move to history** to put it back.
- **Restore reminder** clears an acknowledgement on a waiting session. The original request stays visible throughout. All these controls change local tracking only.

## Live monitoring

Double-click `TurnPerch.exe`. To omit the ChatGPT Work catalog, quit the running live instance first, then launch `TurnPerch.exe --no-work`. A second launch brings the existing window back.

- Each bird displays a stable code and a short title. **Rename bird** or F2 sets a local alias. Clear it to restore the original title. The colors identify Antigravity (gold), Codex (teal), Claude Code (orange), OpenCode (purple), ChatGPT Work (blue) and manual entries (mint).
- A green dot means running, a question mark means input is needed, an exclamation mark means approval is needed, a check means the turn ended and a cross means interrupted. Hover for the exact status. The **Time** column shows elapsed time for an active state with a known start. **Last** shows how long ago a signal arrived when the start is unknown. **Stale** warns that an old signal may no longer reflect the session.
- Clicking a bird selects its exact session on the TurnPerch board. Windows cannot reliably identify the external window or tab from these records. Use **Copy title** to search for the original title in the agent, even if the bird has an alias. **Open folder** opens the local project directory when available. Answer questions, grant permission or verify results in the original agent.
- The tray counts tracked projects. Amber means at least one session needs input or review. The board counts unacknowledged requests and finished turns separately. Acknowledged requests stay visible in the full list without counting as new. Uncheck **Tracking only** to include reviewed and recent-only history in the list.
- The board checks the last 24 hours of local activity every five seconds. **Quiet** means no new signal for over 15 minutes or an interrupted Claude retry without a final result. A turn ending does not confirm that the task succeeded. Some OpenCode builds store limited activity data and may show only a recent session.
- **Mark reviewed** clears a local update. **Acknowledge** keeps unanswered requests visible. For other agents, type a project name and press Enter. Select the new row to set its status or remove it manually.
- Close, minimize or press Esc to hide the board. The wire remains visible. Left-click the tray badge to reopen the board, or right-click and select **Quit** to stop monitoring. Windows may hide the badge in the tray overflow.
- **Desktop alerts** starts off. Enable it in the live window to receive updates with the bird code and status. When several changes arrive together, approval requests come first, followed by questions and interruptions. Windows notification settings and Do Not Disturb can suppress alerts.
- Ctrl+N focuses the manual project field. Ctrl+R refreshes the list. Click a truncated warning at the bottom for details.

### Display and privacy

- **Birds** shows or hides the wire. Drag the six dots to move it. Use the arrows to page through groups of up to eight birds. Turn **Motion** off to stop animation.
- **Attention only** limits the wire to unacknowledged requests, interruptions and updates awaiting review. It hides automatically when none remain. The board, tray count and monitoring stay active.
- **Auto-hide at edges** folds the wire into a count tab when you drag it to a screen edge and move the pointer away for 1.5 seconds. Hover over the tab to expand it. Drag the wire away from the edge to keep it open.
- **Hide names** masks project names, session titles, nicknames and custom source labels on the board and wire. Codes, agent names, channels and statuses remain visible. Copying titles, renaming and opening folders are disabled in this mode. File pickers, other applications and the clipboard are outside its scope. It does not change the local records or exported JSON.

Live mode reads local logs and title metadata under `%USERPROFILE%\.codex` and `%USERPROFILE%\.claude`, the optional Work catalog and OpenCode's SQLite database (by default `%USERPROFILE%\.local\share\opencode\opencode.db`). Review marks, bird codes, aliases, remembered Work states and manual entries are stored in `%USERPROFILE%\.turnperch\state.json`. Live mode remembers display and notification preferences in `windows-*` files in this directory. Set `CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `OPENCODE_DB` or `TURNPERCH_HOME` before launching to change these locations. No account or network connection is needed.

If the board says the monitor is offline, verify the extracted files and check `.\node.exe --version` in Command Prompt. Run `.\node.exe src\monitor.cjs --demo` for a synthetic snapshot. If only live monitoring fails, check that `state.json` is readable and valid JSON, then click **Refresh**. Back it up before any repair.

## Build from source

In Command Prompt, from the repository root with Node.js 22.16+ available, run

```bat
win\build.cmd --smoke
TurnPerch.exe --demo
```

The build uses the Windows .NET Framework compiler, creates `TurnPerch.exe` at the repository root and needs no NuGet packages or administrator privileges. Source builds use `node.exe` on PATH when no bundled copy is present. The smoke check starts the demo engine, populates the hidden form and tests a UTF-8 project name, status changes, project counts, quick undo, history restoration, removal and independent aliases. It checks alert priority, acknowledged requests, time labels, privacy, compact mode, edge folding and click targets for 21 parallel Codex sessions across pages. A hidden Sources window checks simulated channel counts, protected automatic locations and source controls. The smoke check does not exercise the Windows notification service, clipboard or physical mouse.

To package it, run `pwsh -File win\package.ps1` with PowerShell 7 and a Windows x64 Node.js release. It bundles the runtime and its license, then tests an extracted copy with Node removed from PATH. If your runtime lacks a license file, the script downloads the matching license from the Node.js repository.
