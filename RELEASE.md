## TurnPerch 0.1.0

See which local Codex and Claude Code sessions need your attention, even when you switch projects. The [interactive sample](https://stooooooop.github.io/turnperch/) uses fictional sessions. Try marking Papertrail reviewed.

| Download | Start |
| --- | --- |
| **TurnPerch-macOS-arm64.zip** | Apple silicon, macOS 14+. Extract the archive and open TurnPerch.app. Look for the bird in the menu bar. |
| **TurnPerch-windows-x64.zip** | Windows 10/11 x64 with .NET Framework 4.7+. Extract the full folder and run TurnPerch.exe. |
| **TurnPerch-demo.zip** | Unzip and open index.html in your browser. Synthetic sessions only. |

Desktop packages include Node.js. The Mac app is ad-hoc signed and has no Apple notarization. The Windows app is unsigned. Check SHA256SUMS.txt against the downloaded file. If your system blocks the app, see the [source build](https://github.com/Stooooooop/turnperch#build-from-source).

Monitoring reads recent local records, including the experimental ChatGPT Work catalog where available. Launch with `--no-work` to exclude it. Use `--demo` for a sample without real logs. A quiet session may still be working. Review the actual result in the original agent.

[中文说明](https://github.com/Stooooooop/turnperch/blob/main/README.zh-CN.md) · [Report a mismatch with fictional names](https://github.com/Stooooooop/turnperch/issues/new?template=feedback.md)
