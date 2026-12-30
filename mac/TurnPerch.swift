import Cocoa
import WebKit
import UserNotifications

// Exercise the bundled monitor and its line protocol without a window server.
func smoke() throws -> Bool {
    guard let root = Bundle.main.resourceURL else { return false }
    let process = Process(), input = Pipe(), output = Pipe()
    process.executableURL = root.appendingPathComponent("node")
    process.arguments = ["--no-warnings", root.appendingPathComponent("src/monitor.cjs").path, "--watch", "--demo"]
    process.environment = [:]
    process.standardInput = input
    process.standardOutput = output
    try process.run()
    try input.fileHandleForWriting.write(contentsOf: Data("{\"action\":\"ack\",\"id\":\"sample1\"}\n".utf8))
    try input.fileHandleForWriting.close()
    let lines = output.fileHandleForReading.readDataToEndOfFile().split(separator: 10)
    process.waitUntilExit()
    guard process.terminationStatus == 0, let first = lines.first, let last = lines.last,
          let before = try JSONSerialization.jsonObject(with: first) as? [String:Any],
          let after = try JSONSerialization.jsonObject(with: last) as? [String:Any] else { return false }
    return before["demo"] as? Bool == true && before["projects"] as? Int == 4
        && (before["rows"] as? [[String:Any]])?.count == 5 && after["projects"] as? Int == 3
}

if CommandLine.arguments.contains("--smoke") {
    guard (try? smoke()) == true else { exit(1) }
    print("Bundled monitor passed: 4 projects / 5 sessions, then 3 projects after review.")
    exit(0)
}

final class App: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate, UNUserNotificationCenterDelegate {
    let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    let panel = NSPanel(contentRect: NSRect(x:0,y:0,width:426,height:584), styleMask:[.titled,.closable,.fullSizeContentView,.resizable],backing:.buffered,defer:false)
    let engine = Process(), input = Pipe(), output = Pipe()
    let demo = CommandLine.arguments.contains("--demo") || Bundle.main.object(forInfoDictionaryKey:"TurnPerchDemo") as? Bool == true
    var enabled = UserDefaults.standard.bool(forKey:"alerts")
    var web: WKWebView!
    var pending = Data(), snapshot: [String:Any]?
    var ready=false, closing=false, failed=false
    let zh = Locale.preferredLanguages.first?.hasPrefix("zh") == true
    func applicationDidFinishLaunching(_ notification: Notification) {
        guard let root=Bundle.main.resourceURL, let button=item.button else {NSApp.terminate(nil);return}
        button.image=NSImage(systemSymbolName:"bird.fill",accessibilityDescription:"TurnPerch")
        button.title=" …"
        button.target=self
        button.action=#selector(toggle)
        button.sendAction(on:[.leftMouseUp,.rightMouseUp])
        panel.title="TurnPerch"
        panel.titleVisibility = .hidden
        panel.titlebarAppearsTransparent = true
        panel.isReleasedWhenClosed=false
        panel.level = .floating
        panel.isFloatingPanel=true
        panel.hidesOnDeactivate=false
        panel.isMovableByWindowBackground=true
        panel.collectionBehavior=[.canJoinAllSpaces,.fullScreenAuxiliary]
        panel.minSize=NSSize(width:360,height:370)
        panel.backgroundColor=NSColor(calibratedRed:0.985,green:0.993,blue:0.98,alpha:1)
        let config=WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.add(self,name:"turnperch")
        let area=panel.contentView!.bounds
        web=WKWebView(frame:NSRect(x:0,y:0,width:area.width,height:area.height-25),configuration:config)
        web.autoresizingMask=[.width,.height]
        web.navigationDelegate=self
        panel.contentView!.addSubview(web)
        let docs=root.appendingPathComponent("docs")
        web.loadFileURL(docs.appendingPathComponent("index.html"),allowingReadAccessTo:docs)
        UNUserNotificationCenter.current().delegate=self
        show()
        engine.executableURL=root.appendingPathComponent("node")
        engine.arguments=["--no-warnings",root.appendingPathComponent("src/monitor.cjs").path,"--watch"] + (demo ? ["--demo"] : CommandLine.arguments.filter{$0 == "--no-work"})
        var env=ProcessInfo.processInfo.environment
        for key in ["NODE_OPTIONS","NODE_PATH","NODE_EXTRA_CA_CERTS"] { env.removeValue(forKey:key) }
        engine.environment=env
        engine.standardInput=input
        engine.standardOutput=output
        output.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data=handle.availableData
            if data.isEmpty {handle.readabilityHandler=nil;return}
            DispatchQueue.main.async {self?.consume(data)}
        }
        engine.terminationHandler = { [weak self] _ in DispatchQueue.main.async {self?.offline()} }
        do {try engine.run()}catch{offline()}
    }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy)->Void) {
        decisionHandler(action.request.url?.isFileURL==true && action.navigationType == .other ? .allow:.cancel)
    }
    func offline(){
        if closing || failed{return}
        failed=true
        item.button?.title=" !"
        let alert=NSAlert()
        alert.messageText=zh ? "监控未运行":"Monitor is offline"
        alert.informativeText=zh ? "请确认应用包完整，检查 ~/.turnperch/state.json 是否可读，然后重新启动。":"Check the app bundle and ~/.turnperch/state.json, then relaunch."
        alert.runModal()
        NSApp.terminate(nil)
    }
    @objc func toggle(){
        if NSApp.currentEvent?.type == .rightMouseUp {
            let menu=NSMenu()
            menu.addItem(withTitle:zh ? "显示面板":"Show board",action:#selector(show),keyEquivalent:"").target=self
            menu.addItem(withTitle:zh ? "退出":"Quit",action:#selector(NSApplication.terminate(_:)),keyEquivalent:"q").target=NSApp
            item.menu=menu
            item.button?.performClick(nil)
            item.menu=nil
        }else if panel.isVisible {panel.orderOut(nil)} else {show()}
    }
    @objc func show(){
        let screen=item.button?.window?.screen ?? NSScreen.main
        if let bounds=screen?.visibleFrame {
            let x=item.button?.window?.frame.midX ?? bounds.maxX
            panel.setFrameTopLeftPoint(NSPoint(x:max(bounds.minX+4,min(bounds.maxX-panel.frame.width-4,x-panel.frame.width/2)),y:bounds.maxY-5))
        }
        NSApp.activate(ignoringOtherApps:true)
        panel.makeKeyAndOrderFront(nil)
        render()
    }
    func applicationShouldHandleReopen(_ sender:NSApplication,hasVisibleWindows flag:Bool)->Bool {show();return true}
    func consume(_ bytes:Data){
        pending.append(bytes)
        while let pos=pending.firstIndex(of:10) {
            let line=pending.prefix(upTo:pos)
            pending.removeSubrange(...pos)
            guard let d=(try? JSONSerialization.jsonObject(with:line)) as? [String:Any],let rows=d["rows"] as? [[String:Any]] else {continue}
            snapshot=d
            let n=d["projects"] as? Int ?? 0
            let count=rows.filter{["waiting","done","stopped","unread"].contains($0["state"] as? String ?? "") && $0["seen"] as? Bool != true}.count
            item.button?.title=" \(n)"+(count>0 ? " •\(count)":"")
            item.button?.toolTip=zh ? "\(n) 个跟踪项目，\(count) 个会话待查看":"\(n) projects, \(count) sessions to review"
            if let alerts=d["alerts"] as? [[String:Any]],!alerts.isEmpty,enabled && !demo {
                let content=UNMutableNotificationContent()
                content.title="TurnPerch"
                content.body=zh ? "有 \(alerts.count) 个新状态需要查看。":"\(alerts.count) new session update(s) to review."
                UNUserNotificationCenter.current().add(UNNotificationRequest(identifier:UUID().uuidString,content:content,trigger:nil))
            }
            if panel.isVisible{render()}
        }
    }
    func render(){
        guard ready,let data=snapshot else{return}
        web.callAsyncJavaScript("window.updateBoard(d, alerts)",arguments:["d":data,"alerts":enabled],in:nil,in:.page,completionHandler:nil)
    }
    func userContentController(_ c: WKUserContentController,didReceive msg:WKScriptMessage){
        guard msg.frameInfo.isMainFrame, let req=msg.body as? [String:Any],let action=req["action"] as? String else{return}
        switch action {
        case "ready":ready=true;render()
        case "quit":NSApp.terminate(nil)
        case "alerts":
            if demo { return }
            if enabled{setAlerts(false);return}
            UNUserNotificationCenter.current().requestAuthorization(options:[.alert]){granted,_ in
                DispatchQueue.main.async {
                    self.setAlerts(granted)
                    if !granted{
                        let alert=NSAlert()
                        alert.messageText=self.zh ? "请在系统设置的通知中允许 TurnPerch 发送提醒。":"Allow TurnPerch in System Settings → Notifications."
                        alert.runModal()
                    }
                }
            }
        case "add","ack","set","remove","open","refresh":
            if engine.isRunning,var bytes=try? JSONSerialization.data(withJSONObject:req){
                bytes.append(10)
                try? input.fileHandleForWriting.write(contentsOf:bytes)
            }
        default:break
        }
    }
    func setAlerts(_ on:Bool){enabled=on;UserDefaults.standard.set(on,forKey:"alerts");render()}
    func userNotificationCenter(_ center:UNUserNotificationCenter,didReceive response:UNNotificationResponse,withCompletionHandler completionHandler:@escaping ()->Void){
        DispatchQueue.main.async {self.show();completionHandler()}
    }
    func userNotificationCenter(_ center:UNUserNotificationCenter,willPresent notification:UNNotification,withCompletionHandler completionHandler:@escaping (UNNotificationPresentationOptions)->Void){completionHandler([.banner])}
    func applicationWillTerminate(_ notification:Notification){
        closing=true
        try? input.fileHandleForWriting.close()
        if engine.isRunning{engine.terminate()}
    }
}
let app=NSApplication.shared
let controller=App()
app.delegate=controller
app.setActivationPolicy(.accessory)
app.run()
