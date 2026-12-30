# Windows tray app

Use Windows 10 or 11 x64 with .NET Framework 4.7 or newer. Extract the entire `TurnPerch-windows-x64.zip` archive and open the `TurnPerch` folder. Keep `src` and the bundled `node.exe` beside `TurnPerch.exe`. There is no installer.

## First run

Double-click `Try-demo.cmd` or run `TurnPerch.exe --demo` in Command Prompt. Expect four projects and five synthetic sessions. Atlas appears twice because it has two sessions. Select Papertrail and choose **Mark reviewed**. The tray count goes from four to three. Uncheck **Tracking only** to see Papertrail again. The sample ignores your files and notification preferences. Choose **Quit** to end the demo.

Double-click `TurnPerch.exe` for live monitoring. To omit the ChatGPT Work catalog, quit the running live instance first, then launch `TurnPerch.exe --no-work`. A second launch brings the existing window back. The interface follows the Windows display language (Chinese or English).

- The tray and header count distinct tracked projects. The other header numbers count sessions. Reviewed updates and activity with no known status are in history. Uncheck **Tracking only** to include history in the table. Amber means there are updates to review.
- The board checks the last 24 hours of local activity every five seconds. **Quiet** means no new signal for over 15 minutes. A turn ending says nothing about whether the task succeeded. Return to the original session to verify the result.
- **Mark reviewed** clears that update in TurnPerch only. It does not answer a question or approve any agent action. **Open folder** is available when a local project directory exists.
- For other agents, type a project name and press Enter. Select the new row to set its status or remove it. These updates are manual.
- Close, minimize or press Esc to hide the window. Left-click the tray badge to reopen it, or right-click and select **Quit** to stop monitoring. Windows may hide the badge in the tray overflow.
- **Desktop alerts** starts off. Enable it in the live window to receive status changes without project names. Windows notification settings and Do Not Disturb can suppress them. Only live mode remembers this choice, using a flag file at `%USERPROFILE%\.turnperch\windows-alerts-enabled`.
- Ctrl+N focuses the manual project field. Ctrl+R refreshes the list. Click a truncated warning at the bottom for details.

Live mode reads local logs under `%USERPROFILE%\.codex\sessions` and `%USERPROFILE%\.claude\projects`, plus the optional local Work catalog. Project names and Work titles may appear on screen. Review marks, remembered Work states and manual entries are stored in `%USERPROFILE%\.turnperch\state.json`. Set `CODEX_HOME`, `CLAUDE_CONFIG_DIR` or `TURNPERCH_HOME` before launching to change these roots. No account or network connection is needed.

If the board says the monitor is offline, verify the extracted files and check `.\node.exe --version` in Command Prompt. Run `.\node.exe src\monitor.cjs --demo` for a synthetic snapshot. If only live monitoring fails, check that `state.json` is readable and valid JSON, then click **Refresh**. Back it up before any repair.

## Build from source

In Command Prompt, from the repository root with Node.js 22.16+ available, run

```bat
win\build.cmd --smoke
TurnPerch.exe --demo
```

The build uses the Windows .NET Framework compiler, creates `TurnPerch.exe` at the repository root and needs no NuGet packages or administrator privileges. Source builds use `node.exe` on PATH when no bundled copy is present. The smoke check starts the demo engine, populates the hidden form and tests a UTF-8 project name, status change, project counts, review, history and removal. It does not exercise the Windows notification service.

To package it, run `pwsh -File win\package.ps1` with PowerShell 7 and a Windows x64 Node.js release. It bundles the runtime and its license, then tests an extracted copy with Node removed from PATH. If your runtime lacks a license file, the script downloads the matching license from the Node.js repository.
