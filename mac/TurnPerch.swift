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
    try input.fileHandleForWriting.write(contentsOf:Data(#"{"action":"restore","id":"sample1"}"#.utf8)+Data([10]))
    try input.fileHandleForWriting.close()
    let lines = output.fileHandleForReading.readDataToEndOfFile().split(separator: 10)
    process.waitUntilExit()
    guard process.terminationStatus == 0, lines.count == 3, let first = lines.first, let last = lines.last,
          let before = try JSONSerialization.jsonObject(with: first) as? [String:Any],
          let after = try JSONSerialization.jsonObject(with: lines[1]) as? [String:Any],
          let restored = try JSONSerialization.jsonObject(with: last) as? [String:Any],
          let finalRows = restored["rows"] as? [[String:Any]] else { return false }
    return navigationSmoke() && antigravitySmoke() && before["demo"] as? Bool == true && before["projects"] as? Int == 4
        && (before["rows"] as? [[String:Any]])?.count == 6 && after["projects"] as? Int == 3
        && restored["restored"] as? String == "sample1" && restored["projects"] as? Int == 4
        && finalRows.filter(Perch.onDesk).count == 6
}

final class App: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate, UNUserNotificationCenterDelegate {
    let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    let panel = NSPanel(contentRect: NSRect(x:0,y:0,width:446,height:634), styleMask:[.titled,.closable,.fullSizeContentView,.resizable],backing:.buffered,defer:false)
    let engine = Process(), input = Pipe(), output = Pipe()
    let demo = CommandLine.arguments.contains("--demo") || Bundle.main.object(forInfoDictionaryKey:"TurnPerchDemo") as? Bool == true
    var enabled = UserDefaults.standard.bool(forKey:"alerts")
    var web: WKWebView!
    var pending = Data(), snapshot: [String:Any]?
    var ready=false, closing=false, failed=false
    var zh = (UserDefaults.standard.object(forKey:"chinese") as? Bool) ?? (Locale.preferredLanguages.first?.hasPrefix("zh") == true)
    let perch=Perch()
    var birds = !UserDefaults.standard.bool(forKey:"hideBirds")
    var motion = !UserDefaults.standard.bool(forKey:"disableMotion")
    var target="",pendingJump="",jumpMessage=""
    var navigationSerial=0,requestedAGAccess=false
    var compact=UserDefaults.standard.bool(forKey:"compact")
    var privacy=UserDefaults.standard.bool(forKey:"privacy")
    var edge=UserDefaults.standard.bool(forKey:"edge")
    var rows:[[String:Any]] { snapshot?["rows"] as? [[String:Any]] ?? [] }
    func updateBirds(focus:String=""){
        perch.compact=compact;perch.privacy=privacy;perch.edge=edge
        perch.display(rows,active:birds,motion:motion,chinese:zh,focus:focus)
    }
    @objc func toggleBirds(){
        birds.toggle()
        if !demo {UserDefaults.standard.set(!birds,forKey:"hideBirds")}
        updateBirds();render()
    }
    @objc func toggleMotion(){
        motion.toggle()
        if !demo {UserDefaults.standard.set(!motion,forKey:"disableMotion")}
        updateBirds();render()
    }
    func applicationDidChangeScreenParameters(_ notification:Notification){updateBirds()}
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
        perch.mount(docs,handler:self,navigator:self)
        UNUserNotificationCenter.current().delegate=self
        show()
        engine.executableURL=root.appendingPathComponent("node")
        engine.arguments=["--no-warnings",root.appendingPathComponent("src/monitor.cjs").path,"--watch"] + (demo ? ["--demo"] : CommandLine.arguments.filter{$0 == "--no-work"})
        var env=ProcessInfo.processInfo.environment
        for key in ["NODE_OPTIONS","NODE_PATH","NODE_EXTRA_CA_CERTS"] { env.removeValue(forKey:key) }
        env["TURNPERCH_HOST"]="mac"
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
            menu.addItem(withTitle:birds ? (zh ? "隐藏小鸟":"Hide birds") : (zh ? "显示小鸟":"Show birds"),action:#selector(toggleBirds),keyEquivalent:"").target=self
            menu.addItem(withTitle:motion ? (zh ? "关闭动画":"Disable animation") : (zh ? "开启动画":"Enable animation"),action:#selector(toggleMotion),keyEquivalent:"").target=self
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
            guard var d=(try? JSONSerialization.jsonObject(with:line)) as? [String:Any],let rows=d["rows"] as? [[String:Any]] else {continue}
            let dest=d.removeValue(forKey:"destination") as? [String:Any]
            let restored=d.removeValue(forKey:"restored") as? String ?? ""
            if !restored.isEmpty {target=restored}
            snapshot=d
            updateBirds(focus:restored)
            let tracked=rows.filter(Perch.onDesk)
            let todo=tracked.filter{Perch.attention($0)}
            let waiting=todo.filter{$0["state"] as? String=="waiting"}.count
            let count=todo.count
            let n=tracked.count
            let preview=d["demo"] as? Bool == true
            item.button?.title=(preview ? (zh ? " 示例":" Demo") : "")+" \(n)"+(waiting>0 ? " !\(waiting)" : (count>0 ? " •\(count)":""))
            item.button?.toolTip=zh ? "\(n) 跟踪 · \(waiting) 等你处理 · \(count-waiting) 其他更新":"\(n) tracked · \(waiting) need input · \(count-waiting) other updates"
            if let alerts=d["alerts"] as? [[String:Any]],!alerts.isEmpty,enabled && !demo {
                let content=UNMutableNotificationContent()
                func priority(_ a:[String:Any])->Int{
                    switch a["state"] as? String{
                    case "waiting":return a["waitKind"] as? String=="approval" ? 0:1
                    case "stopped":return 2
                    default:return 3
                    }
                }
                if let first=alerts.map({a in rows.first(where:{$0["id"] as? String==a["id"] as? String}) ?? a}).min(by:{priority($0)<priority($1)}),let id=first["id"] as? String{
                    let p=priority(first)
                    content.userInfo=["id":id]
                    content.title="TurnPerch · "+(first["code"] as? String ?? "")
                    let labels=zh ? ["等待授权","需要你的回答","任务已中断","有新结果待查看"]:["Approval needed","Input needed","Interrupted","Check the result"]
                    content.body=labels[p]+(alerts.count>1 ? (zh ? "，另有 \(alerts.count-1) 条更新":" · \(alerts.count-1) other updates"):"")
                    UNUserNotificationCenter.current().add(UNNotificationRequest(identifier:UUID().uuidString,content:content,trigger:nil))
                }
            }
            if let dest=dest {navigate(dest)}
            else if panel.isVisible{render()}
        }
    }
    func render(){
        guard ready,var data=snapshot else{return}
        let prefs:[String:Any]=["birds":birds,"motion":motion,"zh":zh,"compact":compact,"privacy":privacy,"edge":edge,"jumpMessage":jumpMessage]
        if privacy {
            data["rows"]=rows.map{ row in
                var clean=row
                for field in ["alias","label","short","project"]{clean.removeValue(forKey:field)}
                clean["project"]=row["code"]
                return clean
            }
            data["alerts"]=[]
            if var discovery=data["discovery"] as? [String:Any],let sources=discovery["sources"] as? [[String:Any]]{
                discovery["sources"]=sources.map{s in
                    var copy=s
                    copy["paths"]=(s["paths"] as? [[String:Any]] ?? []).map{entry in
                        var p=entry
                        p["label"]=String((p["id"] as? String ?? "").prefix(5))
                        return p
                    }
                    return copy
                }
                data["discovery"]=discovery
            }
        }
        web.callAsyncJavaScript("window.updateBoard(d, alerts, prefs, target)",arguments:[
            "d":data,"alerts":enabled,"prefs":prefs,"target":target
        ],in:nil,in:.page,completionHandler:nil)
        target=""
        jumpMessage=""
    }
    func forward(_ req:[String:Any]){
        if engine.isRunning,var bytes=try? JSONSerialization.data(withJSONObject:req){
            bytes.append(10)
            try? input.fileHandleForWriting.write(contentsOf:bytes)
        }
    }
    func rename(_ id:String){
        guard let r=rows.first(where:{$0["id"] as? String==id}) else{return}
        let alert=NSAlert()
        alert.messageText=(r["code"] as? String ?? "")+(zh ? " 的本机别名":" · Local nickname")
        alert.informativeText=zh ? "保存在此电脑。留空可恢复原名。":"Saved on this computer. Clear the field to use the original title."
        let field=NSTextField(frame:NSRect(x:0,y:0,width:260,height:24))
        field.placeholderString=r["label"] as? String
        field.stringValue=r["alias"] as? String ?? ""
        alert.accessoryView=field
        alert.addButton(withTitle:zh ? "保存":"Save")
        alert.addButton(withTitle:zh ? "取消":"Cancel")
        alert.window.initialFirstResponder=field
        alert.beginSheetModal(for:panel){[weak self] answer in
            if answer == .alertFirstButtonReturn {
                self?.forward(["action":"alias","id":id,"alias":field.stringValue])
            }
        }
    }
    func chooseSource(_ key:String){
        guard !demo, snapshot?["demo"] as? Bool == false, ["codex","claude","work","opencode"].contains(key) else{return}
        let picker=NSOpenPanel()
        let names=["codex":"Codex","claude":"Claude Code","work":"ChatGPT Work","opencode":"OpenCode"]
        picker.title=names[key]
        picker.prompt=zh ? "添加位置":"Add location"
        picker.canChooseDirectories=true
        picker.canChooseFiles=key=="work" || key=="opencode"
        picker.allowsMultipleSelection=false
        picker.canCreateDirectories=false
        picker.showsHiddenFiles=true
        picker.directoryURL=FileManager.default.homeDirectoryForCurrentUser
        let formats=["codex":"CODEX_HOME / sessions","claude":"CLAUDE_CONFIG_DIR / projects / claude-code-sessions","work":"sqlite / codex.db","opencode":"opencode.db"]
        picker.message=(zh ? "选择本机日志位置，不用选择代码项目。":"Choose a log location on this computer. ")+(formats[key] ?? "")
        picker.beginSheetModal(for:panel){ [weak self] answer in
            guard answer == .OK,let file=picker.url, file.isFileURL else{return}
            self?.forward(["action":"sourceAdd","key":key,"path":file.path])
        }
    }
    func userContentController(_ c: WKUserContentController,didReceive msg:WKScriptMessage){
        guard msg.frameInfo.isMainFrame, let req=msg.body as? [String:Any],let action=req["action"] as? String else{return}
        let id=req["id"] as? String ?? ""
        if msg.webView===perch.web {
            switch action {
            case "perchReady":perch.ready=true;updateBirds()
            case "hover":perch.hover(id:id,x:(req["x"] as? NSNumber)?.doubleValue ?? 0)
            case "select":jump(id)
            case "inspect":details(id)
            case "birds":if birds{toggleBirds()}
            default:break
            }
            return
        }
        switch action {
        case "birds":toggleBirds()
        case "motion":toggleMotion()
        case "language":
            zh=req["zh"] as? Bool ?? zh
            if !demo {UserDefaults.standard.set(zh,forKey:"chinese")}
            updateBirds()
        case "chooseSource":chooseSource(req["key"] as? String ?? "")
        case "sourceChannel","sourceConfirm","sourceToggle","sourceRemove":forward(req)
        case "rename":if !privacy{rename(id)}
        case "focus":jump(id)
        case "copyResume":jump(id,copyResume:true)
        case "copy":
            if !privacy,let row=rows.first(where:{$0["id"] as? String==id}),
               let label=(row["label"] as? String).flatMap({$0.isEmpty ? nil:$0}) ?? row["project"] as? String {
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(label,forType:.string)
            }
        case "edge","compact","privacy":
            guard let value=req["enabled"] as? Bool else{return}
            if action=="edge"{edge=value}
            if action=="compact"{compact=value}
            if action=="privacy"{privacy=value}
            if !demo {UserDefaults.standard.set(value,forKey:action)}
            updateBirds();render()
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
        case "preview":cancelJump();forward(req)
        case "add","ack","restore","set","remove","open","refresh":forward(req)
        default:break
        }
    }
    func setAlerts(_ on:Bool){enabled=on;UserDefaults.standard.set(on,forKey:"alerts");render()}
    func userNotificationCenter(_ center:UNUserNotificationCenter,didReceive response:UNNotificationResponse,withCompletionHandler completionHandler:@escaping ()->Void){
        DispatchQueue.main.async {
            let id=response.notification.request.content.userInfo["id"] as? String ?? ""
            if self.snapshot?["preview"] as? Bool == true {
                self.show()
                self.target=id
                self.forward(["action":"preview","enabled":false])
            } else {
                if self.rows.contains(where:{$0["id"] as? String==id}){self.target=id}
                self.show()
            }
            completionHandler()
        }
    }
    func userNotificationCenter(_ center:UNUserNotificationCenter,willPresent notification:UNNotification,withCompletionHandler completionHandler:@escaping (UNNotificationPresentationOptions)->Void){completionHandler([.banner])}
    func applicationWillTerminate(_ notification:Notification){
        closing=true
        try? input.fileHandleForWriting.close()
        if engine.isRunning{engine.terminate()}
    }
}
