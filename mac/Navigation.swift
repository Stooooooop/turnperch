import Cocoa
import ScriptingBridge

// Only use the Terminal dictionary's identity and selection properties. No
// terminal text, keystrokes, shell commands or Accessibility access are needed.
@objc private protocol SessionTerminal {
    func windows() -> SBElementArray
}
@objc private protocol SessionWindow {
    func tabs() -> SBElementArray
    func setFrontmost(_ value:Bool)
    func setMiniaturized(_ value:Bool)
}
@objc private protocol SessionTab {
    func tty() -> String?
    func selected() -> Bool
    func setSelected(_ value:Bool)
}

// Keep the selection rules separate from platform automation. Check the
// identity again after selecting because the user can close or move a tab.
private func chooseTab(_ tty:String, _ matches:[(SessionWindow,SessionTab)]) -> Bool {
    guard matches.count==1, let (window,tab)=matches.first, tab.tty()==tty else{return false}
    tab.setSelected(true)
    guard tab.selected(),tab.tty()==tty else{return false}
    window.setMiniaturized(false)
    window.setFrontmost(true)
    return tab.selected() && tab.tty()==tty
}

private func selectTerminal(_ tty:String) -> Bool {
    guard tty.range(of:"^/dev/ttys[0-9]{1,6}$",options:.regularExpression) != nil,
          let app=SBApplication(bundleIdentifier:"com.apple.Terminal"),app.isRunning else{return false}
    app.timeout=120
    let terminal=unsafeBitCast(app,to:SessionTerminal.self)
    var matches=[(SessionWindow,SessionTab)]()
    for case let object as SBObject in terminal.windows() {
        let window=unsafeBitCast(object,to:SessionWindow.self)
        for case let item as SBObject in window.tabs(){
            let tab=unsafeBitCast(item,to:SessionTab.self)
            if tab.tty()==tty {matches.append((window,tab))}
        }
    }
    guard chooseTab(tty,matches) else{return false}
    app.activate()
    return true
}

// The two clients share an app bundle but use different stores. Work opens a
// private project conversation. Only a Codex rollout can use the local scheme.
private func sessionURL(row:[String:Any],destination:[String:Any]) -> URL? {
    guard let id=row["id"] as? String, destination["id"] as? String==id,
          row["origin"] as? String=="desktop", row["manual"] as? Bool != true,
          let mode=row["jump"] as? String, destination["kind"] as? String==mode,
          let raw=destination["thread"] as? String,let uuid=UUID(uuidString:raw),
          raw.lowercased()==uuid.uuidString.lowercased() else{return nil}
    let thread=uuid.uuidString.lowercased()
    switch (row["agent"] as? String, mode) {
    case ("ChatGPT Work","work"):
        guard let project=destination["project"] as? String,project.utf8.count==36,
              project.range(of:"^g-p-[a-f0-9]{32}$",options:.regularExpression) != nil else{return nil}
        return URL(string:"https://chatgpt.com/g/"+project+"/c/"+thread)
    case ("Codex","desktop"):
        return URL(string:"codex://threads/"+thread)
    default:return nil
    }
}

extension App {
    func cancelJump(){
        navigationSerial += 1
        pendingJump=""
    }
    func details(_ id:String,reason:String=""){
        cancelJump()
        jumpMessage=reason
        target=id
        show()
    }
    func jump(_ id:String,copyResume:Bool=false){
        cancelJump()
        guard let row=rows.first(where:{$0["id"] as? String==id}) else{details("",reason:"expired");return}
        perch.clearTip()
        guard snapshot?["demo"] as? Bool==false,row["manual"] as? Bool != true else{details(id);return}
        if row["rechecking"] as? Bool==true {details(id,reason:"agRechecking");return}
        if copyResume {
            guard !privacy,row["jump"] as? String=="terminal",row["agent"] as? String=="Antigravity",
                  row["origin"] as? String=="terminal" else{return}
        }
        guard !(row["jump"] as? String ?? "").isEmpty else{
            details(id,reason:row["agent"] as? String=="ChatGPT Work" ? "work":"unsupported")
            return
        }
        pendingJump=id
        forward(["action":copyResume ? "copyResume":"focus","id":id,"serial":navigationSerial])
    }
    func navigate(_ dest:[String:Any]){
        guard let id=dest["id"] as? String,id==pendingJump,!id.isEmpty,dest["serial"] as? Int==navigationSerial else{return}
        pendingJump=""
        guard let row=rows.first(where:{$0["id"] as? String==id}) else{details("",reason:"expired");return}
        let serial=navigationSerial
        let kind=dest["kind"] as? String
        if kind=="copyResume" {
            guard !privacy,row["agent"] as? String=="Antigravity",row["origin"] as? String=="terminal",
                  row["jump"] as? String=="terminal",let raw=dest["thread"] as? String,
                  let thread=UUID(uuidString:raw),thread.uuidString.lowercased()==raw else{return}
            NSPasteboard.general.clearContents()
            let ok=NSPasteboard.general.setString("agy --conversation "+raw,forType:.string)
            details(id,reason:ok ? "agCopied":"terminal")
            return
        }
        if kind=="antigravity",row["jump"] as? String=="antigravity",
           row["agent"] as? String=="Antigravity",row["origin"] as? String=="desktop",
           let thread=dest["thread"] as? String {
            openAntigravity(id,raw:thread,project:(dest["project"] as? String).flatMap(UUID.init(uuidString:)),serial:serial)
            return
        }
        if let url=sessionURL(row:row,destination:dest),
           let client=NSWorkspace.shared.urlForApplication(withBundleIdentifier:"com.openai.codex"){
            // Target the installed client explicitly, including for HTTPS. No
            // automatic browser fallback or local-thread retry for Work.
            panel.orderOut(nil)
            let config=NSWorkspace.OpenConfiguration()
            config.activates=true
            NSWorkspace.shared.open([url],withApplicationAt:client,configuration:config){[weak self] app,error in
                if app==nil || error != nil {
                    DispatchQueue.main.async{
                        guard let self=self, self.navigationSerial==serial else{return}
                        self.details(id,reason:"client")
                    }
                }
            }
            return
        }
        if kind=="terminal", row["jump"] as? String=="terminal",
           let tty=dest["tty"] as? String,
           !NSRunningApplication.runningApplications(withBundleIdentifier:"com.apple.Terminal").isEmpty {
            // Asking for access may take a while. Resolve the association again
            // after the user responds, rather than jumping to a recycled device.
            do {
                let address=NSAppleEventDescriptor(bundleIdentifier:"com.apple.Terminal")
                let status=AEDeterminePermissionToAutomateTarget(address.aeDesc, typeWildCard, typeWildCard, false)
                if status==OSStatus(errAEEventWouldRequireUserConsent){
                    DispatchQueue.global(qos:.userInitiated).async{[weak self] in
                        let dst=NSAppleEventDescriptor(bundleIdentifier:"com.apple.Terminal")
                        let allowed=AEDeterminePermissionToAutomateTarget(dst.aeDesc,typeWildCard,typeWildCard,true)==noErr
                        DispatchQueue.main.async{
                            guard let self=self,self.navigationSerial==serial else{return}
                            if allowed {self.jump(id)}else{self.details(id,reason:"permission")}
                        }
                    }
                    return
                }
                guard status==noErr else{details(id,reason:"permission");return}
            }
            if selectTerminal(tty){panel.orderOut(nil);return}
        }
        if row["agent"] as? String=="ChatGPT Work" && kind != "work" {
            details(id,reason:"work")
        } else {
            details(id,reason:row["origin"] as? String=="terminal" ? "terminal":"client")
        }
    }
}

// Exercise the compiled selector without opening Terminal or asking for access.
func navigationSmoke() -> Bool {
    let project="g-p-"+String(repeating:"a",count:32)
    let first="11111111-1111-4111-8111-111111111111", second="22222222-2222-4222-8222-222222222222"
    let work=["id":"a","agent":"ChatGPT Work","origin":"desktop","jump":"work"]
    let workB=["id":"b","agent":"ChatGPT Work","origin":"desktop","jump":"work"]
    let local=["id":"a","agent":"Codex","origin":"desktop","jump":"desktop"]
    let one=["id":"a","kind":"work","project":project,"thread":first]
    let two=["id":"b","kind":"work","project":project,"thread":second]
    let codex=["id":"a","kind":"desktop","thread":first]
    guard sessionURL(row:work,destination:one)?.absoluteString=="https://chatgpt.com/g/"+project+"/c/"+first,
          sessionURL(row:workB,destination:two)?.absoluteString=="https://chatgpt.com/g/"+project+"/c/"+second,
          sessionURL(row:local,destination:codex)?.absoluteString=="codex://threads/"+first,
          sessionURL(row:work,destination:two)==nil,sessionURL(row:work,destination:codex)==nil,
          sessionURL(row:local,destination:one)==nil else{return false}
    for bad in ["",project+"?x=1","../p","g-p-"+String(repeating:"g",count:32)] {
        var invalid=one;invalid["project"]=bad
        if sessionURL(row:work,destination:invalid) != nil{return false}
    }

    final class Window: NSObject, SessionWindow {
        var raised=false
        func tabs() -> SBElementArray {fatalError("unused by synthetic tabs")}
        func setMiniaturized(_ value:Bool){}
        func setFrontmost(_ value:Bool){raised=value}
    }
    final class Tab: NSObject, SessionTab {
        var device:String, isChosen=false, closed=false
        init(_ value:String){device=value}
        func tty() -> String? {closed && isChosen ? nil:device}
        func selected() -> Bool {isChosen}
        func setSelected(_ value:Bool){isChosen=value}
    }
    let a=Tab("/dev/ttys010"),b=Tab("/dev/ttys020"),w=Window()
    let other=Window()
    guard !chooseTab(a.device,[]),!chooseTab(a.device,[(w,a),(other,a)]),
        !chooseTab(b.device,[(w,a)]),!a.isChosen,!w.raised,!other.raised else{return false}
    a.closed=true
    guard !chooseTab(a.device,[(w,a)]),!w.raised else{return false}
    return chooseTab(b.device,[(other,b)]) && b.isChosen && other.raised && !w.raised
}
