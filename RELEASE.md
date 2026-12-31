## TurnPerch v0.5.1 preview

Two sessions in the same project get separate birds. Check local Codex, Claude Code, Antigravity, OpenCode and experimental ChatGPT Work activity from the Mac menu bar or Windows tray.

**[Try six fictional sessions online](https://stooooooop.github.io/turnperch/?lang=en)** · [中文说明](https://github.com/Stooooooop/turnperch/blob/v0.5.1/README.zh-CN.md) · [Full guide](https://github.com/Stooooooop/turnperch/blob/v0.5.1/README.md)

[Explore the simulated Antigravity desktop and CLI example](https://stooooooop.github.io/turnperch/try/?lang=en&sample=ag). This sample does not test live switching on your computer.

### Get started

| Platform | What to download | First run |
| --- | --- | --- |
| Apple silicon, macOS 14+ | [TurnPerch-macOS-arm64.zip](https://github.com/Stooooooop/turnperch/releases/download/v0.5.1/TurnPerch-macOS-arm64.zip) | Unzip, move TurnPerch.app to Applications and open it. Look for the menu bar bird. |
| Windows 10/11 x64, .NET Framework 4.7+ | [TurnPerch-windows-x64.zip](https://github.com/Stooooooop/turnperch/releases/download/v0.5.1/TurnPerch-windows-x64.zip) | Extract the full folder and run TurnPerch.exe. Use Try-demo.cmd for a sample. |
| Offline browser sample | [TurnPerch-demo.zip](https://github.com/Stooooooop/turnperch/releases/download/v0.5.1/TurnPerch-demo.zip) | Extract and open index.html. No local agent records are read. |

**Preview signing.** The Mac build uses an ad hoc signature and has no Apple notarization. The Windows build is unsigned. Your system may block first launch. Keep security protections enabled. If the origin is uncertain or you see a warning about malware or damage, stop and use the online sample. [Verify your ZIP](https://github.com/Stooooooop/turnperch/blob/v0.5.1/README.md#install) against [SHA256SUMS.txt](https://github.com/Stooooooop/turnperch/releases/download/v0.5.1/SHA256SUMS.txt).

The desktop packages include Node.js. TurnPerch needs no account, API key or agent hooks. Normal startup may read local records before you finish choosing sources. To skip those records, use the browser demo or launch with `--demo`.

1. In **Sources**, keep the channels you use and click **Done**. Choices take effect immediately.
2. Run a task in each of two separate local sessions. Look for two bird codes after the next five-second scan. If the board stays empty, check **History** and **Sources → Scan again**. Cloud-only activity and unsupported formats can be missed.
3. On Mac, right-click a bird for details. Left-click a live bird to try opening the original session. Windows and uncertain matches open the corresponding board entry. Monitoring alone needs neither Accessibility nor Automation.

### What's new

- **Separate sessions.** Automatic detection distinguishes supported desktop, terminal and IDE records. Mirrored Antigravity records with the same conversation ID share a bird even if letter case differs. A newer disabled record suppresses older copies.
- **Safer switching on Mac.** For Antigravity, leave the client running and allow Accessibility to select a matching sidebar link. TurnPerch can expand a verified project and checks the foreground conversation after switching. If the client hides the link, reveal the sidebar and retry.
- **Terminal matching.** Apple Terminal may ask for Automation access. Codex and Claude Code need a unique live tab. Antigravity CLI (agy) matching is experimental and also needs a verifiable conversation lock. If a shared server or multiple tabs prevent a unique match, inspect details. **Copy resume command**, when available outside Privacy mode, copies the command without executing it.
- **Recovery.** During short Antigravity database outages, the last verified state may remain visible for up to 45 seconds. Switching is paused while rechecking. Review a result, undo within 10 seconds or restore tracking later in History while the record is still available. No task reruns.
- **Project chats.** Work opens a project and conversation link in the installed ChatGPT app. Confirm that the client loaded the expected chat. Missing project IDs open details. Use `--no-work` to skip this experimental source.

TurnPerch processes records locally. Opening another app may trigger that app's network access. Keep titles, paths, exports and session IDs private. [Report a problem with a fictional example](https://github.com/Stooooooop/turnperch/issues/new?template=feedback.md).
