import Cocoa
import WebKit

// Keep the hit area as small as the actual wire. The separate tooltip
// ignores mouse events so it never steals clicks from the app behind it.
final class BirdWebView: WKWebView {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

final class Grip: NSView {
    var moved: (() -> Void)?
    override func acceptsFirstMouse(for event:NSEvent?) -> Bool { true }
    override func resetCursorRects() { addCursorRect(bounds,cursor:.openHand) }
    override func mouseDown(with event:NSEvent) {
        NSCursor.closedHand.push()
        window?.performDrag(with:event)
        NSCursor.pop()
        moved?()
    }
    override func draw(_ dirtyRect:NSRect) {
        NSColor(calibratedWhite:1, alpha:0.58).setFill()
        for i in 0..<3 {
            for x in [10,15] {
                NSBezierPath(ovalIn:NSRect(x:CGFloat(x),y:CGFloat(32+7*i),width:2.7,height:2.7)).fill()
            }
        }
    }
}

// Retain the hover shortcut, but provide a real control for keyboard,
// VoiceOver and pointer clicks even when global mouse tracking is unavailable.
final class EdgeButton: NSButton {
    var expand:(() -> Void)?
    override func acceptsFirstMouse(for event:NSEvent?) -> Bool {true}
    @objc func openStrip(){expand?()}
}

final class Perch {
    typealias Row = [String:Any]
    let panel = NSPanel(contentRect:NSRect(x:0,y:0,width:200,height:82),
                        styleMask:[.borderless,.nonactivatingPanel],backing:.buffered,defer:false)
    let tip = NSPanel(contentRect:NSRect(x:0,y:0,width:300,height:63),
                      styleMask:[.borderless,.nonactivatingPanel],backing:.buffered,defer:false)
    let top=NSTextField(labelWithString:""), bottom=NSTextField(labelWithString:"")
    var web: BirdWebView!
    var ready=false,compact=false,privacy=false,edge=false
    private var edgeTimer:Timer?
    private var fullFrame=NSRect.zero
    private var manualOrigin:NSPoint?
    private var lastInside=Date()
    private let handle=EdgeButton(frame:.zero)
    private var grip:Grip!
    static func attention(_ row:Row)->Bool {
        row["attention"] as? Bool == true
    }
    private func unfold(){
        lastInside=Date()
        guard !handle.isHidden else{return}
        handle.isHidden=true
        panel.setFrame(fullFrame,display:true)
        web.isHidden=false;grip.isHidden=false
    }
    private func checkEdge(){
        guard panel.isVisible && edge else{return}
        if panel.frame.contains(NSEvent.mouseLocation){
            if NSEvent.pressedMouseButtons==0{unfold()}
            return
        }
        guard handle.isHidden,Date().timeIntervalSince(lastInside)>2.5 else{return}
        clearTip()
        web.isHidden=true;grip.isHidden=true
        let width=min(fullFrame.width,128)
        panel.setFrame(NSRect(x:fullFrame.midX-width/2,y:fullFrame.minY,width:width,height:22),display:true)
        handle.frame=NSRect(x:0,y:0,width:width,height:22)
        handle.isHidden=false
    }
    private func useEdgeTimer(_ active:Bool){
        if !active{edgeTimer?.invalidate();edgeTimer=nil}
        else if edgeTimer==nil {
            edgeTimer=Timer.scheduledTimer(withTimeInterval:0.18,repeats:true){ [weak self] _ in self?.checkEdge() }
            edgeTimer?.tolerance=0.06
        }
    }
    private var positioned=false, cap=6
    private var cards=[Row]()
    private var hoverID="", offset:CGFloat=0
    private var zh=false
    private let prefs=UserDefaults.standard
    private var previous:String=""
    var blocks: [String:String] {
        zh ? ["running":"运行中","waiting":"等你处理","stopped":"已中断","quiet":"暂无动静",
              "done":"本轮结束","unread":"查看更新","recent":"近期活动"] :
        ["running":"Running","waiting":"Needs input","stopped":"Interrupted","quiet":"Quiet",
         "done":"Turn ended","unread":"Check reply","recent":"Recent"]
    }

    func mount(_ docs:URL, handler:WKScriptMessageHandler, navigator:WKNavigationDelegate) {
        for p in [panel,tip] {
            p.isReleasedWhenClosed=false
            p.isFloatingPanel=true
            p.level = .floating
            p.hidesOnDeactivate=false
            p.collectionBehavior=[.canJoinAllSpaces,.fullScreenAuxiliary,.ignoresCycle]
            p.isOpaque=false
            p.backgroundColor = .clear
            p.hasShadow=true
            p.contentView?.wantsLayer=true
            p.contentView?.layer?.masksToBounds=true
            p.contentView?.layer?.cornerRadius = p===panel ? 17 : 12
        }
        panel.title="TurnPerch · Birds"
        panel.contentView?.layer?.backgroundColor=NSColor(srgbRed:12/255,green:57/255,blue:59/255,alpha:1).cgColor
        grip=Grip(frame:NSRect(x:0,y:0,width:26,height:82))
        grip.moved={ [weak self] in self?.afterDrag() }
        grip.toolTip="Drag to move · 拖动小鸟"
        panel.contentView?.addSubview(grip)
        let config=WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.add(handler,name:"turnperch")
        web=BirdWebView(frame:NSRect(x:26,y:0,width:174,height:82),configuration:config)
        web.autoresizingMask=[.width,.height]
        web.navigationDelegate=navigator
        panel.contentView?.addSubview(web)
        handle.isHidden=true;handle.alignment = .center
        handle.isBordered=false
        handle.target=handle
        handle.action = #selector(EdgeButton.openStrip)
        handle.expand={ [weak self] in self?.unfold() }
        panel.contentView?.addSubview(handle)
        web.loadFileURL(docs.appendingPathComponent("perch.html"),allowingReadAccessTo:docs)
        tip.ignoresMouseEvents=true
        tip.level = .popUpMenu
        tip.contentView?.layer?.backgroundColor=NSColor(srgbRed:0.98,green:1,blue:0.98,alpha:1).cgColor
        top.frame=NSRect(x:12,y:34,width:276,height:18)
        bottom.frame=NSRect(x:12,y:10,width:276,height:20)
        top.font = .systemFont(ofSize:12,weight:.semibold)
        bottom.font = .systemFont(ofSize:13,weight:.medium)
        for label in [top,bottom] {
            label.textColor=NSColor(srgbRed:0.04,green:0.22,blue:0.22,alpha:1)
            label.lineBreakMode = .byTruncatingTail
            tip.contentView?.addSubview(label)
        }
    }
    private func clamp(_ p:NSPoint, _ rect:NSRect, _ visible:NSRect) -> NSPoint {
        NSPoint(x:max(visible.minX,min(visible.maxX-rect.width,p.x)),
                y:max(visible.minY,min(visible.maxY-rect.height,p.y)))
    }
    private func afterDrag() {
        guard let visible = panel.screen?.visibleFrame else{return}
        clearTip()
        panel.setFrameOrigin(clamp(panel.frame.origin,panel.frame,visible))
        prefs.set(NSStringFromPoint(panel.frame.origin),forKey:"perchOrigin")
    }
    func clearTip() {
        tip.orderOut(nil)
        hoverID=""
    }
    func hover(id:String,x:CGFloat) {
        guard !id.isEmpty, panel.isVisible,let v=panel.screen?.visibleFrame,
              let r=cards.first(where:{$0["id"] as? String == id}) else { clearTip();return }
        hoverID=id;offset=x
        let text = { (key:String) in r[key] as? String ?? "" }
        let origins=["desktop":zh ? "桌面端":"Desktop","terminal":zh ? "终端":"Terminal","ide":"IDE"]
        let status=r["stale"] as? Bool == true ? (zh ? "待确认":"Check signal") : (blocks[text("state")] ?? "")
        let titleParts=[text("code"),text("agent"),origins[text("origin")] ?? "",status]
        top.stringValue=titleParts.filter{!$0.isEmpty}.joined(separator:" · ")
        let title=text("alias").isEmpty ? text("label"):text("alias")
        let timed=["running","waiting"].contains(text("state")) && r["estimated"] as? Bool != true && r["stale"] as? Bool != true
        let now=Date().timeIntervalSince1970
        let stamp=(r[timed ? "since":"at"] as? NSNumber)?.doubleValue ?? now*1000
        let minutes=max(0,Int((now-stamp/1000)/60))
        let elapsed=(minutes==0 ? "<1":String(minutes))+(zh ? " 分钟":"m")
        let duration=timed ? elapsed : (zh ? "信号 "+elapsed+"前":"Signal "+elapsed+" ago")
        bottom.stringValue=privacy ? duration : [text("project"),title,duration].filter{!$0.isEmpty}.joined(separator:"  /  ")
        let y=panel.frame.maxY+8
        let point=NSPoint(x:panel.frame.minX+26+x-tip.frame.width/2,
                          y:y+tip.frame.height<v.maxY ? y : panel.frame.minY-tip.frame.height-8)
        tip.setFrameOrigin(clamp(point,tip.frame,v))
        tip.orderFrontRegardless()
    }
    static func onDesk(_ row:Row) -> Bool {
        row["seen"] as? Bool != true && (row["state"] as? String != "recent" || row["tracked"] as? Bool == true)
    }
    func display(_ rows:[Row],active:Bool,motion:Bool,chinese:Bool,focus:String) {
        let withNames = !privacy
        cards=rows.filter{Perch.onDesk($0) && (!compact || Perch.attention($0))}
        zh=chinese
        let urgent=cards.filter(Perch.attention).count
        let handleText=(zh ? "↑  \(cards.count) 只 · \(urgent) 待处理":"↑  \(cards.count) birds · \(urgent) new")
        handle.attributedTitle=NSAttributedString(string:handleText,attributes:[
            .foregroundColor:NSColor(srgbRed:0.78,green:0.96,blue:0.9,alpha:1),
            .font:NSFont.systemFont(ofSize:11,weight:.semibold)])
        handle.setAccessibilityLabel((zh ? "展开小鸟 ":"Show birds ")+handleText)
        useEdgeTimer(ready && edge && active && !cards.isEmpty)
        guard ready, active, !cards.isEmpty else{
            clearTip()
            panel.orderOut(nil)
            previous=""
            return
        }
        if !positioned, let point=prefs.string(forKey:"perchOrigin"){
            let saved=NSPointFromString(point)
            if NSScreen.screens.contains(where:{$0.visibleFrame.contains(saved)}){
                panel.setFrameOrigin(saved);positioned=true
            }
        }
        guard let screen=(positioned ? panel.screen:nil) ?? NSScreen.main else{return}
        let v=screen.visibleFrame
        let slot=withNames ? 94 : 62
        cap=max(1,min(8,Int(v.width-132)/slot))
        let width=CGFloat(60 + slot*min(cards.count,cap) + (cards.count>cap ? 52:0))
        let rect=NSRect(x:0,y:0,width:width,height:withNames ? 101:82)
        var desired=positioned ? (fullFrame.isEmpty ? panel.frame.origin:fullFrame.origin) : NSPoint(x:v.midX-width/2,y:v.minY+18)
        if !edge && manualOrigin==nil && handle.isHidden && positioned{desired=panel.frame.origin}
        if edge {
            if manualOrigin==nil {manualOrigin=desired;lastInside=Date()}
            desired.y=v.minY
        } else if let previous=manualOrigin {desired=previous;manualOrigin=nil}
        let frame=NSRect(origin:clamp(desired,rect,v),size:rect.size)
        let moved=fullFrame != frame
        fullFrame=frame
        if !edge || !focus.isEmpty || moved || !panel.isVisible {unfold()}
        if handle.isHidden && frame != panel.frame{panel.setFrame(frame,display:true)}
        positioned=true
        // A short label is optional. No paths, long titles or navigation data.
        var fields:Set<String>=["id","agent","code","state","waitKind","noted","stale"]
        if withNames {fields.insert("short")}
        let minimal=cards.map{row in row.filter{fields.contains($0.key)}}
        let key=String(data:(try? JSONSerialization.data(withJSONObject:minimal,options:.sortedKeys)) ?? Data(),encoding:.utf8)!+"-\(cap)-\(zh)-\(motion)"
        if key != previous || !focus.isEmpty {
            previous=focus.isEmpty ? key : ""
            clearTip()
            web.callAsyncJavaScript("window.roost(rows,words,zh,cap,motion,focus)",arguments:[
                "rows":minimal,"words":blocks,"zh":zh,"cap":cap,"motion":motion,"focus":focus
            ],in:nil,in:.page,completionHandler:nil)
        }else if !hoverID.isEmpty {
            hover(id:hoverID,x:offset)
        }
        if !panel.isVisible{panel.orderFrontRegardless()}
    }
}
