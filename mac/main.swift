import Cocoa

if CommandLine.arguments.contains("--smoke") {
    guard (try? smoke()) == true else { exit(1) }
    print("Antigravity ID matching, Work project links, Codex links and Terminal selection checks passed. Bundled monitor passed: 4 projects / 6 sessions, then 3 projects after review and 4 after undo.")
    exit(0)
}

let app=NSApplication.shared
let controller=App()
app.delegate=controller
app.setActivationPolicy(.accessory)
app.run()
