import Cocoa
import ApplicationServices

// Only follow the client's own local /c/<UUID> links. No title matching,
// screen coordinates, simulated key presses, arbitrary URLs or HTTP requests.
private func localPage(_ url:URL) -> Bool {
    ["http","https"].contains(url.scheme ?? "") &&
        ["127.0.0.1","localhost","[::1]"].contains(url.host ?? "") && (1...65535).contains(url.port ?? 0) &&
        url.user==nil && url.password==nil
}
private func pageURL(_ text:String) -> URL? {
    // Electron sometimes exposes the display value without a scheme.
    let lower=text.lowercased()
    let bare=["127.0.0.1:","localhost:","[::1]:"].contains{lower.hasPrefix($0)}
    guard let url=URL(string:bare ? "http://"+text:text),localPage(url) else{return nil}
    return url
}
private func sameServer(_ url:URL,_ page:URL) -> Bool {
    localPage(page) && localPage(url) && url.port==page.port && url.scheme==page.scheme && url.host==page.host
}
private func projectAnchor(_ url:URL,page:URL,project:UUID) -> Bool {
    guard sameServer(url,page),let parts=URLComponents(url:url,resolvingAgainstBaseURL:false),
          ["","/"].contains(parts.percentEncodedPath),parts.fragment==nil,
          let args=parts.queryItems,args.count==1,args.first?.name=="project",
          let value=args.first?.value else{return false}
    return UUID(uuidString:value)==project
}
private func matches(_ url:URL, page:URL, thread:UUID) -> Bool {
    guard sameServer(url,page),
          URLComponents(url:url,resolvingAgainstBaseURL:false)?.percentEncodedPath.lowercased()=="/c/"+thread.uuidString.lowercased()
    else{return false}
    return true
}

private func attribute(_ element:AXUIElement,_ key:String) -> AnyObject? {
    var result:CFTypeRef?
    guard AXUIElementCopyAttributeValue(element,key as CFString,&result) == .success else{return nil}
    return result
}
private func elementValue(_ object:AnyObject?)->AXUIElement? {
    guard let obj=object,CFGetTypeID(obj)==AXUIElementGetTypeID() else{return nil}
    return (obj as! AXUIElement)
}
private func address(_ element:AXUIElement) -> URL? {
    // Electron may supply a CFURL, an NSString, a display URL or a
    // scheme-less NSURL. A URL object can also be relative to a base.
    let role=attribute(element,kAXRoleAttribute) as? String
    var keys=role=="AXLink" ? [kAXURLAttribute,kAXValueAttribute] : [kAXURLAttribute,kAXDocumentAttribute]
    if role=="AXWebArea" || role=="AXHTMLContent" {keys.append(kAXValueAttribute)}
    for key in keys {
        let raw=attribute(element,key)
        if let url=raw as? NSURL,let text=url.absoluteString,let local=pageURL(text){return local}
        if let text=raw as? String,let url=pageURL(text){return url}
        if let text=raw as? NSAttributedString,let url=pageURL(text.string){return url}
    }
    return nil
}
private func children(_ element:AXUIElement) -> [AXUIElement] {
    for key in [kAXChildrenAttribute,"AXChildrenInNavigationOrder",kAXVisibleChildrenAttribute,kAXContentsAttribute] {
        var raw:CFArray?
        if AXUIElementCopyAttributeValues(element,key as CFString,0,2048,&raw) == .success,
           let objects=raw as? [AnyObject],!objects.isEmpty {
            return objects.compactMap(elementValue)
        }
        if let list=attribute(element,key) as? [AnyObject],!list.isEmpty{return list.compactMap(elementValue)}
    }
    return []
}
// Breadth first so long conversations do not bury the sidebar. Inspect roles
// and link URLs only, stopping at the edge of the navigation landmark.
private func find(_ root:AXUIElement,depth:Int,limit:Int,deadline:Date,
                  predicate:(AXUIElement,String)->Bool) -> AXUIElement? {
    var level=[root],remaining=limit
    for _ in 0...depth {
        var next=[AXUIElement]()
        for item in level {
            guard remaining>0, Date()<deadline else{return nil}
            remaining-=1
            let role=attribute(item,kAXRoleAttribute) as? String ?? ""
            if predicate(item,role){return item}
            if !["AXStaticText","AXButton","AXLink","AXTextArea","AXTextField","AXImage"].contains(role) && next.count<remaining {
                next.append(contentsOf:children(item).prefix(remaining-next.count))
            }
        }
        level=next
        if level.isEmpty{break}
    }
    return nil
}

// Chromium can expose an empty web view before its real page or put
// the URL on the focused document's ancestor. Ignore embedded links.
private func document(_ window:AXUIElement,_ deadline:Date) -> URL? {
    if let page=address(window){return page}
    var pid:pid_t=0
    if AXUIElementGetPid(window,&pid) == .success {
        let app=AXUIElementCreateApplication(pid)
        if let focused=elementValue(attribute(app,kAXFocusedWindowAttribute)),CFEqual(focused,window){
            var cursor=elementValue(attribute(app,kAXFocusedUIElementAttribute))
            for _ in 0..<18 {
                guard let node=cursor,Date()<deadline,!CFEqual(node,window) else{break}
                if let role=attribute(node,kAXRoleAttribute) as? String,
                   ["AXWebArea","AXDocument","AXHTMLContent","AXGroup"].contains(role),
                   let page=address(node){return page}
                cursor=elementValue(attribute(node,kAXParentAttribute))
            }
        }
    }
    var result:URL?
    _=find(window,depth:12,limit:180,deadline:deadline){ item,role in
        guard ["AXWebArea","AXDocument","AXHTMLContent","AXGroup"].contains(role),
              let page=address(item) else{return false}
        result=page
        return true
    }
    return result
}
// The focused web area can be absent from an Electron window's child
// list even when its parent chain and all of its own children are exposed.
private func documentRoot(_ window:AXUIElement) -> AXUIElement? {
    var pid:pid_t=0
    guard AXUIElementGetPid(window,&pid) == .success else{return nil}
    let app=AXUIElementCreateApplication(pid)
    guard let focused=elementValue(attribute(app,kAXFocusedWindowAttribute)),CFEqual(focused,window) else{return nil}
    var cursor=elementValue(attribute(app,kAXFocusedUIElementAttribute))
    for _ in 0..<20 {
        guard let node=cursor,!CFEqual(node,window) else{break}
        if let role=attribute(node,kAXRoleAttribute) as? String,
           ["AXWebArea","AXHTMLContent","AXDocument","AXGroup"].contains(role),address(node) != nil{return node}
        cursor=elementValue(attribute(node,kAXParentAttribute))
    }
    return nil
}
private func navigation(_ window:AXUIElement,_ deadline:Date) -> AXUIElement? {
    var roots=[window]
    if let root=documentRoot(window){roots.insert(root,at:0)}
    for root in roots {
        var candidate:AXUIElement?
        _=find(root,depth:20,limit:420,deadline:deadline){ item,role in
            if role=="AXLink" {
                // Some builds drop the landmark role. Both of the app's
                // own navigation links must be in this exact container.
                if let url=address(item),url.path=="/customizations",
                   let parent=elementValue(attribute(item,kAXParentAttribute)),
                   sidebarOrigin(parent,deadline) != nil {
                    candidate=parent
                    return true
                }
                return false
            }
            guard !["AXStaticText","AXButton","AXImage","AXTextArea","AXTextField"].contains(role) else{return false}
            let sub=attribute(item,kAXSubroleAttribute) as? String ?? ""
            let named=[kAXDescriptionAttribute,kAXTitleAttribute].contains{ key in
                let name=(attribute(item,key) as? String ?? "").lowercased()
                return ["sidebar","side bar","边栏","侧边栏","側邊欄","側欄"].contains(name)
            }
            if named || role=="AXLandmarkNavigation" || sub=="AXLandmarkNavigation" || sub=="AXLandmarkComplementary" {
                candidate=item
                return true
            }
            return false
        }
        if let found=candidate{return found}
    }
    return nil
}
// When the document URL is unavailable, require both native sidebar
// navigation anchors on the same loopback host before considering links.
private func sidebarOrigin(_ sidebar:AXUIElement,_ deadline:Date) -> URL? {
    var home:URL?,plugins:URL?
    _=find(sidebar,depth:4,limit:80,deadline:deadline){ item,role in
        guard role=="AXLink",let url=address(item),url.query==nil else{return false}
        if url.path=="/" || url.path.isEmpty{home=url}
        if url.path=="/customizations"{plugins=url}
        return home != nil && plugins != nil
    }
    guard let base=home,let other=plugins,sameServer(base,other) else{return nil}
    return base
}

// Project header in Antigravity 2.43: a heading containing a disclosure
// button, next to the new-chat link. Only use the latter as a project ID.
// Never press a new-chat link, a menu button or an unlabelled row.
private func disclosure(_ anchor:AXUIElement,sidebar:AXUIElement,deadline:Date) -> AXUIElement? {
    guard let page=address(anchor) else{return nil}
    func role(_ item:AXUIElement)->String {attribute(item,kAXRoleAttribute) as? String ?? ""}
    func projectLink(_ node:AXUIElement)->Bool {
        guard role(node)=="AXLink",let url=address(node),
              let parts=URLComponents(url:url,resolvingAgainstBaseURL:false),
              let value=parts.queryItems?.first?.value,let id=UUID(uuidString:value) else{return false}
        return projectAnchor(url,page:page,project:id)
    }
    // Walk the exposed controls in *display order*. Chromium omits
    // presentational containers inconsistently between AXParent and
    // AXChildren. Do not assume the link and heading are direct siblings.
    // An ungrouped button is eligible only on the same project header
    // line. This excludes controls in the preceding conversation row.
    // Frames validate structure only. All actions target AX objects.
    func center(_ node:AXUIElement)->CGPoint? {
        var pos=CGPoint.zero,size=CGSize.zero
        guard let p=attribute(node,kAXPositionAttribute),CFGetTypeID(p)==AXValueGetTypeID(),
              let s=attribute(node,kAXSizeAttribute),CFGetTypeID(s)==AXValueGetTypeID(),
              AXValueGetValue(p as! AXValue,.cgPoint,&pos),
              AXValueGetValue(s as! AXValue,.cgSize,&size),size.width>0,size.height>0 else{return nil}
        return CGPoint(x:pos.x+size.width/2,y:pos.y+size.height/2)
    }
    var remaining=1600
    var target:AXUIElement?,heading:AXUIElement?,previous:AXUIElement?
    var sawMenu=false,inside=false,finished=false
    func visit(_ node:AXUIElement,_ depth:Int,_ inHeading:Bool) {
        guard depth<=22,Date()<deadline,remaining>0,!finished else{return}
        remaining-=1
        let r=role(node)
        switch r {
        case "AXLink":
            // Match only the exact project URL, never the heading text.
            if inside {
                // Consecutive project links without a conversation in
                // between identify a collapsed group, even if AXExpanded
                // isn't provided. Never infer this from an unloaded edge.
                if !projectLink(node) || address(node)?.query==page.query{target=nil}
                finished=true
                return
            }
            if let url=address(node),sameServer(url,page),url.query==page.query,
               projectLink(node){
                inside=true
                // Only use the verified heading or the one regular button
                // immediately preceding the menu and project link.
                target=heading
                if target==nil,sawMenu,let button=previous,let a=center(node),let b=center(button),
                   abs(a.y-b.y)<8,abs(a.x-b.x)>30 {target=button}
                if let button=target,attribute(button,kAXExpandedAttribute) as? Bool==false{
                    finished=true
                }
            }
            heading=nil
            previous=nil
            sawMenu=false
            return
        case "AXPopUpButton","AXMenuButton":
            sawMenu=true
            return
        case "AXButton","AXDisclosureTriangle":
            if attribute(node,kAXHasPopupAttribute) as? Bool==true {sawMenu=true;return}
            if inHeading {heading=node}
            previous=node
            sawMenu=false
            return
        case "AXImage","AXStaticText","AXTextField","AXTextArea":return
        default:break
        }
        let header=inHeading || r=="AXHeading"
        for child in children(node) {
            visit(child,depth+1,header)
            if finished || remaining<=0 || Date()>=deadline{break}
        }
    }
    visit(sidebar,0,false)
    return finished ? target:nil
}
private struct AGTarget {
    let window:AXUIElement,link:AXUIElement?,page:URL
    var header:(anchor:AXUIElement,button:AXUIElement,project:UUID)?=nil
    var reveal:AXUIElement?=nil
    func selected(_ thread:UUID,_ deadline:Date) -> Bool {
        guard let current=document(window,deadline) else{return false}
        return matches(current,page:page,thread:thread)
    }
}
private func locate(_ app:NSRunningApplication,thread:UUID,project:UUID?,pass:Int,issue:inout String) -> AGTarget? {
    let element=AXUIElementCreateApplication(app.processIdentifier)
    AXUIElementSetMessagingTimeout(element,0.35)
    let deadline=Date().addingTimeInterval(4)
    // Electron may not construct its accessibility tree until a client asks.
    if pass==1 {
        AXUIElementSetAttributeValue(element,"AXEnhancedUserInterface" as CFString,kCFBooleanTrue)
        AXUIElementSetAttributeValue(element,"AXManualAccessibility" as CFString,kCFBooleanTrue)
        Thread.sleep(forTimeInterval:0.2)
    }
    var windows=attribute(element,kAXWindowsAttribute) as? [AXUIElement] ?? []
    if windows.isEmpty {
        Thread.sleep(forTimeInterval:0.15)
        windows=attribute(element,kAXWindowsAttribute) as? [AXUIElement] ?? []
    }
    issue=windows.isEmpty ? "agWindow":"agPage"
    var candidates=[(AXUIElement,AXUIElement,URL)]()
    for window in windows.prefix(12) {
        let url=document(window,deadline)
        if let page=url {
            if matches(page,page:page,thread:thread){return AGTarget(window:window,link:nil,page:page)}
            issue="agSidebar"
        }
        guard let sidebar=navigation(window,deadline) else{
            if url==nil {
                let roots=children(window)
                let web=find(window,depth:12,limit:120,deadline:deadline){_,role in role=="AXWebArea"}
                issue=roots.isEmpty ? "agTree" : (web==nil ? "agPage":"agAddress")
            }
            continue
        }
        guard let page=url ?? sidebarOrigin(sidebar,deadline) else{issue="agAddress";continue}
        candidates.append((window,sidebar,page))
    }
    var folded:AGTarget?,projectRow:AGTarget?,edge:AGTarget?
    for (window,sidebar,page) in candidates {
        issue="agUnavailable"
        var anchor:AXUIElement?
        if let link=find(sidebar,depth:20,limit:1800,deadline:deadline,predicate:{ item,role in
            guard role=="AXLink",let url=address(item),sameServer(url,page) else{return false}
            if let project=project,projectAnchor(url,page:page,project:project){anchor=item}
            if project != nil,(edge==nil || pass>0),url.path.hasPrefix("/c/") || url.query?.hasPrefix("project=")==true {
                edge=AGTarget(window:window,link:nil,page:page,reveal:item)
            }
            return matches(url,page:page,thread:thread)
        }) {return AGTarget(window:window,link:link,page:page)}
        if let anchor=anchor,let project=project,folded==nil {
            if let button=disclosure(anchor,sidebar:sidebar,deadline:deadline) {
                folded=AGTarget(window:window,link:nil,page:page,header:(anchor,button,project))
            }else{
                issue="agFolded"
                projectRow=AGTarget(window:window,link:nil,page:page,reveal:anchor)
            }
        }
    }
    return folded ?? projectRow ?? edge
}

extension App {
    func openAntigravity(_ id:String,raw:String,project:UUID?,serial:Int,pass:Int=0){
        guard let thread=UUID(uuidString:raw),
              let client=NSRunningApplication.runningApplications(withBundleIdentifier:"com.google.antigravity").first
        else{details(id,reason:"agClosed");return}
        // Prompt only on the first explicit click, never on startup or scans.
        if !AXIsProcessTrusted(){
            if !requestedAGAccess {
                requestedAGAccess=true
                _ = AXIsProcessTrustedWithOptions(["AXTrustedCheckOptionPrompt":true] as CFDictionary)
            }
            details(id,reason:"agPermission")
            return
        }
        let isCurrent={ [weak self] in
            guard let self=self,self.navigationSerial==serial,!client.isTerminated else{return false}
            return self.rows.contains{ $0["id"] as? String==id && $0["jump"] as? String=="antigravity" }
        }
        DispatchQueue.global(qos:.userInitiated).async { [weak self] in
            var failure="agUnavailable"
            let target=locate(client,thread:thread,project:project,pass:pass,issue:&failure)
            let issue=failure
            DispatchQueue.main.async {
                guard let self=self,isCurrent() else{return}
                // Rebuild the tree after expanding one verified project or
                // waiting for Electron to supply its initially empty AX tree.
                if target==nil || target?.header != nil || target?.reveal != nil {
                    // Reacquire all elements after each virtual-list update.
                    // Permit a single disclosure and bound scrolling to four passes.
                    guard pass<5,(pass==0 || target != nil),
                          pass<4 || target?.header != nil else{self.details(id,reason:issue);return}
                    if let node=target?.reveal {
                        // Virtualized lists can omit the most recent project.
                        // Scroll an existing row into view without selecting it.
                        AXUIElementPerformAction(node,"AXScrollToVisible" as CFString)
                    }
                    if let t=target,let header=t.header {
                        guard let url=address(header.anchor),projectAnchor(url,page:t.page,project:header.project),
                              let role=attribute(header.button,kAXRoleAttribute) as? String,
                              ["AXButton","AXDisclosureTriangle"].contains(role),
                              attribute(header.button,kAXHasPopupAttribute) as? Bool != true,
                              AXUIElementPerformAction(header.button,kAXPressAction as CFString) == .success else{
                            self.details(id,reason:"agFolded");return
                        }
                    }
                    let expanded=target?.header != nil
                    DispatchQueue.main.asyncAfter(deadline:.now()+0.3){
                        if isCurrent(){self.openAntigravity(id,raw:raw,project:expanded ? nil:project,serial:serial,pass:expanded ? 5:pass+1)}
                    }
                    return
                }
                guard let target=target else{self.details(id,reason:issue);return}
                if let link=target.link {
                    guard let url=address(link),matches(url,page:target.page,thread:thread),
                          AXUIElementPerformAction(link,kAXPressAction as CFString) == .success else{
                        self.details(id,reason:"agPress");return
                    }
                }
                // Keep the panel available on failure. Do not treat accepting
                // AXPress, launching the client or focusing a window as success.
                DispatchQueue.global(qos:.userInitiated).async {
                    let deadline=Date().addingTimeInterval(2)
                    while Date()<deadline {
                        if target.selected(thread,deadline){
                            DispatchQueue.main.async {
                                guard isCurrent() else{return}
                                AXUIElementSetAttributeValue(target.window,kAXMinimizedAttribute as CFString,kCFBooleanFalse)
                                AXUIElementPerformAction(target.window,kAXRaiseAction as CFString)
                                client.activate(options:[])
                                // A background tab can acknowledge a click then
                                // redirect. Confirm the actual foreground window.
                                DispatchQueue.main.asyncAfter(deadline:.now()+0.25){
                                    guard isCurrent() else{return}
                                    let app=AXUIElementCreateApplication(client.processIdentifier)
                                    AXUIElementSetMessagingTimeout(app,0.35)
                                    guard client.isActive,let window=attribute(app,kAXFocusedWindowAttribute),
                                          CFEqual(window,target.window),
                                          target.selected(thread,Date().addingTimeInterval(0.65)) else{
                                        self.details(id,reason:"agVerify");return
                                    }
                                    self.panel.orderOut(nil)
                                }
                            }
                            return
                        }
                        Thread.sleep(forTimeInterval:0.12)
                    }
                    DispatchQueue.main.async {if isCurrent(){self.details(id,reason:"agVerify")}}
                }
            }
        }
    }
}

func antigravitySmoke()->Bool {
    let id=UUID(),other=UUID(),base="http://127.0.0.1:57777",route="/c/"+id.uuidString.lowercased()
    let page=URL(string:base+"/c/"+other.uuidString)!
    guard let bare=pageURL("127.0.0.1:57777"+route),matches(bare,page:page,thread:id),
          pageURL("example.org:57777"+route)==nil,pageURL("127.0.0.1:0"+route)==nil,
          projectAnchor(URL(string:base+"/?project="+other.uuidString)!,page:page,project:other),
          !projectAnchor(URL(string:base+"/?project="+id.uuidString)!,page:page,project:other),
          !projectAnchor(URL(string:base+"/?project="+other.uuidString+"&prompt=x")!,page:page,project:other)
          else{return false}
    return matches(URL(string:base+route+"?project="+other.uuidString)!,page:page,thread:id)
        && !matches(page,page:page,thread:id)
        && ["http://127.0.0.1:57778"+route,"https://example.org"+route,base+route+"/extra",base+route+"+"+other.uuidString,
            "http://user@127.0.0.1:57777"+route,base+"/?q="+route].allSatisfy{
                !matches(URL(string:$0)!,page:page,thread:id)
            }
}
