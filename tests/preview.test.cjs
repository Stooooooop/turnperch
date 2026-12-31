'use strict';
// Logic checks for the same HTML used by the Mac panel and the browser demo.
// No local agent home, browser, or network. Layout is checked in browser.cjs.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {Board, example} = require('../src/monitor.cjs');
const html = fs.readFileSync(path.resolve(__dirname, '../docs/index.html'), 'utf8');
const script = new vm.Script(html.match(/<script>([\s\S]+?)<\/script>/)[1]);

function panel(native = false) {
  const messages = [];
  const window = {};
  if (native) window.webkit = {messageHandlers:{turnperch:{postMessage(msg) {
    messages.push(structuredClone(msg));
  }}}};
  // Only the DOM operations used by the panel. Lookups follow the current tree.
  class Element {
    children = [];
    dataset = {};
    append(...nodes) {
      this.children.push(...nodes);
      for (const node of nodes) node.parentElement = this;
    }
    replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
    find(id) {
      if (this.id === id) return this;
      for (const n of this.children) { const match = n.find(id); if (match) return match; }
    }
    setAttribute(k,v) { this[k] = v; }
    setCustomValidity(v) { this.error = v; }
    reportValidity() {}
    scrollIntoView() {}
    focus() { document.activeElement = this; }
  }
  const body = new Element();
  for (const m of html.matchAll(/<[^>]*\bid="([^"]+)"[^>]*>/g)) {
    body.append(Object.assign(new Element(),{id:m[1],hidden:m[0].includes(' hidden')}));
  }
  const get = id => body.find(id);
  const document = {body,documentElement:{},createElement:() => new Element(),getElementById:get};
  const timers=new Map();
  const setTimeout=(fn,ms)=>{timers.set(fn,ms);return fn;};
  const clearTimeout=fn=>timers.delete(fn);
  script.runInNewContext({window,document,setTimeout,clearTimeout,URLSearchParams,location:{search:'?lang=en'}});
  const click = id => { const n = get(id); assert.ok(n, 'Missing '+id); n.focus(); n.onclick(); };
  const stats = () => get('stats').children.map(n => Number(n.children[0].textContent));
  return {get,click,stats,messages,window,body,timers,document};
}

test('web preview follows the native demo through review, filter and language changes', () => {
  const {get,click,stats} = panel();
  const board = new Board(), now = Date.now(), source = {rows:example(now)};
  function compare() {
    const {projects,rows} = board.render(source, now);
    const live = rows.filter(r => !r.seen);
    assert.deepEqual(stats(),[projects,live.length,live.filter(r => r.state === 'running').length,
      live.filter(r => !r.noted && ['done','waiting'].includes(r.state)).length]);
    assert.deepEqual(get('list').children.map(n => n.children[0].id),live.map(r => 'row-'+r.id));
  }
  compare();
  for (const id of ['sample1','sample0']) {
    click('row-'+id);
    compare(); // Opening a row should never mark it reviewed.
    click('ack-'+id+'-');
    board.action({action:'ack',id});
    compare();
  }
  assert.deepEqual(stats(),[3,5,3,0]);
  click('filter-3');
  click('lang');
  assert.ok(get('row-sample1'));
  assert.equal(get('filter-3').textContent,'历史 1');
  click('edge');
  assert.deepEqual(stats(),[2,2,0,1]);
  click('row-sample1');
  assert.equal(get('ack-sample1-'),undefined);
  click('clear');
  assert.deepEqual(stats(),[0,0,0,0]);
  get('empty').children[1].onclick();
  assert.equal(get('list').children.length,2);
});

test('manual tracking rejects blank names and keeps markup literal through updates', () => {
  const {get,click,stats} = panel();
  click('clear');
  click('add');
  const submit = value => {
    get('project').value = value;
    get('project').oninput();
    get('entry').onsubmit({preventDefault(){}});
  };
  submit('   ');
  assert.ok(get('project').error);
  submit('Atlas <img src=x>');
  assert.equal(get('row-manual1').children[1].children[0].textContent,'Atlas <img src=x>');
  assert.deepEqual(stats(),[1,1,1,0]);
  click('row-manual1');
  click('set-manual1-done');
  assert.deepEqual(stats(),[1,1,0,1]);
  click('row-manual1');
  click('remove-manual1-');
  assert.deepEqual(stats(),[0,0,0,0]);
});

test('Mac panel sends only the intended commands and waits for authoritative snapshots', () => {
  const {window,messages,click,get,stats} = panel(true);
  assert.deepEqual(messages,[{action:'ready'}]);
  assert.ok(get('intro').hidden && get('links').hidden);
  const now = Date.now(), board = new Board(), source = {rows:example(now)};
  const update = demo => window.updateBoard({...board.render(source,now),demo},false);
  update(true);
  assert.equal(get('bell').hidden,true);
  assert.deepEqual(stats(),[3,1,0,1]);
  click('row-sample1');
  update(true);
  click('ack-sample1-');
  const msg = messages.at(-1);
  assert.deepEqual(msg,{action:'ack',id:'sample1'});
  assert.deepEqual(stats(),[3,1,0,1]);
  board.action(msg);
  update(false);
  assert.deepEqual(stats(),[3,1,0,0]);
  assert.equal(get('bell').hidden,false);
  click('bell');
  click('refresh');
  click('quit');
  assert.deepEqual(messages.slice(-3),[{action:'alerts',enabled:true},{action:'refresh'},{action:'quit'}]);
});

test('the Mac loading state lasts only until a snapshot arrives, including an empty result',()=>{
  const {body,window,get}=panel(true);
  assert.match(body.className,/booting/);
  assert.match(get('opening').textContent,/Preparing/);
  window.updateBoard({rows:[],warnings:[],projects:0,now:Date.now()},false);
  assert.equal(body.className,'native');
  assert.ok(get('empty'));
});

test('source panel opens from live mode, updates in place and returns to the selected bird',()=>{
  const {get,window,click,messages}=panel(true);
  const now=Date.now(),rows=example(now),snapshot=new Board().render({rows},now);
  const discovery={clients:[{kind:'terminal',name:'Codex',supported:true}],error:'',sources:[
    {key:'codex',name:'Codex',status:'ready',enabled:true,active:1,terminal:1,desktop:1,
      paths:[{id:'auto',auto:true,label:'~/.codex/sessions',exists:true},
        {id:'extra',auto:false,label:'Custom · 12345',exists:true}]},
    {key:'work',name:'ChatGPT Work',status:'disabled',enabled:false,locked:true,paths:[]}
  ]};
  const update=(fields={})=>window.updateBoard({...snapshot,demo:false,discovery:structuredClone(discovery),...fields},false);
  update();
  assert.equal(get('sources').hidden,false);
  click('sources');
  assert.equal(get('board').hidden,true);
  click('source-codex');
  assert.equal(get('forget-auto'),undefined);
  click('choose-codex');
  click('toggle-codex');
  click('forget-extra');
  click('rescan');
  assert.deepEqual(messages.slice(-4),[
    {action:'chooseSource',key:'codex'},{action:'sourceToggle',key:'codex',enabled:false},
    {action:'sourceRemove',key:'codex',id:'extra'},{action:'refresh'}
  ]);
  discovery.error='duplicate';
  update({now:now+5000});
  assert.ok(!get('sourceProblem').hidden);
  assert.equal(get('source-codex')['aria-expanded'],'true');
  assert.equal(get('sourceScreen').hidden,false);
  click('source-work');
  assert.equal(get('toggle-work'),undefined);
  assert.equal(get('choose-work'),undefined);
  window.selectBird('sample1');
  assert.equal(get('board').hidden,false);
  assert.equal(get('sourceScreen').hidden,true);
  assert.ok(get('ack-sample1-'));
  click('sources');
  click('sourceBack');
  assert.equal(get('sourceScreen').hidden,true);
  click('sources');
  update({demo:true,discovery:undefined});
  assert.equal(get('sources').hidden,true);
  assert.equal(get('sourceScreen').hidden,true);
});

test('first run offers detected channels, accepts only a confirmed save and preserves the choice',()=>{
  const {get,click,window,messages,document}=panel(true);
  const channel=(origin,detected,enabled=true,sessions=0,active=0)=>({origin,detected,enabled,sessions,active});
  const antigravity={key:'antigravity',name:'Antigravity',status:'ready',paths:[],enabled:true,active:1,
    channels:[channel('desktop',true,true,2,1),channel('terminal',true,false),channel('unknown',false)]};
  const discovery={onboarding:true,clients:[
    {name:'Antigravity',kind:'desktop',supported:true},
    {name:'Antigravity',kind:'terminal',supported:true},
    {name:'Cursor',kind:'desktop',supported:false}
  ],sources:[
    {key:'opencode',name:'OpenCode',status:'missing',enabled:true,paths:[],channels:[channel('unknown',false)]},
    antigravity,
    {key:'work',name:'ChatGPT Work',status:'disabled',enabled:false,locked:true,paths:[],channels:[channel('desktop',true)]}
  ]};
  const snapshot=new Board().render({rows:[]});
  const update=()=>window.updateBoard({...snapshot,demo:false,discovery:structuredClone(discovery)},false,{zh:true});
  update();
  assert.equal(get('sourceScreen').hidden,false);
  assert.equal(get('board').hidden,true);
  assert.equal(get('sourceConfirm').hidden,false);
  assert.equal(get('sourceBack').hidden,true);
  assert.equal(get('otherSources').hidden,true);
  assert.ok(get('otherSources').find('source-opencode'));
  assert.equal(get('channel-work-desktop').disabled,true);
  assert.equal(get('toggle-work'),undefined);
  assert.equal(get('unsupportedClients').children.length,2);
  assert.equal(get('channel-antigravity-desktop').checked,true);
  const terminal=get('channel-antigravity-terminal');
  assert.equal(terminal.checked,false);
  terminal.focus();
  terminal.checked=true;
  terminal.onchange();
  assert.deepEqual(messages.at(-1),{action:'sourceChannel',key:'antigravity',origin:'terminal',enabled:true});
  discovery.error='save';update();
  assert.equal(get('channel-antigravity-terminal').checked,false);
  assert.equal(document.activeElement.id,'channel-antigravity-terminal');
  assert.match(get('sourceProblem').textContent,/保存失败/);
  discovery.error='';
  antigravity.channels[1].enabled=true;
  update();
  assert.equal(get('channel-antigravity-terminal').checked,true);
  click('source-antigravity');
  assert.equal(get('choose-antigravity'),undefined);
  assert.ok(get('channel-antigravity-unknown'));
  click('toggle-antigravity');
  assert.deepEqual(messages.at(-1),{action:'sourceToggle',key:'antigravity',enabled:false});
  antigravity.enabled=false;
  antigravity.status='disabled';
  for(const c of antigravity.channels){c.detected=false;c.sessions=0;}
  update();
  assert.equal(get('otherSources').find('source-antigravity'),undefined);
  assert.equal(get('channel-antigravity-terminal').disabled,true);
  assert.equal(get('channel-antigravity-terminal').checked,true);
  click('moreSources');
  assert.equal(get('otherSources').hidden,false);
  click('source-opencode');
  assert.match(get('channel-opencode-unknown')['aria-label'],/共享记录/);
  assert.equal(get('channel-opencode-terminal'),undefined);
  click('sourceConfirm');
  assert.deepEqual(messages.at(-1),{action:'sourceConfirm'});
  assert.equal(get('board').hidden,true);
  discovery.error='save';update();
  assert.equal(get('board').hidden,true);
  discovery.error='';discovery.onboarding=false;update();
  assert.equal(get('sourceScreen').hidden,true);
  click('sources');
  assert.equal(get('sourceConfirm').hidden,true);
  assert.equal(get('sourceBack').hidden,false);
  click('source-antigravity');
  assert.equal(get('channel-antigravity-terminal').disabled,true);
  document.onkeydown({key:'Escape'});
  update();
  assert.equal(get('sourceScreen').hidden,true);
});

test('a failed setup can still reach the manual board, without claiming a saved preference',()=>{
  const {get,click,window,messages}=panel(true);
  const snapshot={...new Board().render({rows:[]}),demo:false,discovery:{
    onboarding:true,error:'unreadable',sources:[],clients:[]
  }};
  window.updateBoard(snapshot,false);
  assert.equal(get('sourceBack').hidden,false);
  click('sourceBack');
  window.updateBoard({...snapshot,now:snapshot.now+5000},false);
  assert.equal(get('board').hidden,false);
  assert.deepEqual(messages,[{action:'ready'}]);
});

test('two Antigravity sessions with the same name keep distinct desktop and terminal targets',()=>{
  const {get,click,window,messages}=panel(true);
  const now=Date.now();
  const rows=['desktop','terminal'].map(origin=>({id:'ag-'+origin,agent:'Antigravity',project:'Demo',
    label:'Same task',group:'demo',origin,state:'running',at:now,jump:origin==='desktop'?'antigravity':'terminal'}));
  window.updateBoard({...new Board().render({rows},now),demo:false},false,{zh:true,birds:true});
  for(const {id,origin} of rows){
    click('row-'+id);
    assert.equal(get('focus-'+id+'-').textContent,origin==='desktop'?'打开会话':'定位终端');
    click('focus-'+id+'-');
    assert.deepEqual(messages.at(-1),{action:'focus',id});
  }
  for(const [jumpMessage,expect] of Object.entries({
    agPermission:/辅助功能.*监控无需授权/,agUnavailable:/展开对应项目/,agClosed:/打开 Antigravity 客户端/
  })){
    window.updateBoard({...new Board().render({rows},now),demo:false},false,{zh:true,birds:true,jumpMessage},'ag-desktop');
    assert.match(get('jumpNotice').textContent,expect);
    assert.equal(get('row-ag-desktop')['aria-expanded'],'true');
    assert.equal(get('row-ag-terminal')['aria-expanded'],'false');
  }
});

test('undo and history restore the same bird, including after the shortcut expires',()=>{
  const {click,get,timers,stats}=panel();
  click('row-sample1');
  click('ack-sample1-');
  assert.equal(get('undoBar').hidden,false);
  assert.match(get('undoText').textContent,/CX01/);
  click('undoRead');
  assert.deepEqual(stats(),[4,6,3,2]);
  assert.equal(get('row-sample1')['aria-expanded'],'true');
  assert.equal(timers.size,0);
  click('ack-sample1-');
  click('lang');
  assert.equal(get('undoRead').textContent,'撤销已读');
  assert.deepEqual([...timers.values()],[10000]);
  for(const fn of timers.keys())fn();
  assert.equal(get('undoBar').hidden,true);
  click('filter-3');
  click('row-sample1');
  assert.equal(get('restore-sample1-').textContent,'恢复跟踪');
  click('restore-sample1-');
  assert.deepEqual(stats(),[4,6,3,2]);
  assert.equal(get('filter-0')['aria-pressed'],'true');
  assert.ok(get('ack-sample1-'));
  click('ack-sample1-');
  click('edge');
  assert.equal(get('undoBar').hidden,true);
  assert.equal(timers.size,0);
});

test('native restore uses the exact ID, waits for confirmation and keeps recent separate from running',()=>{
  const {click,get,window,messages,stats,document}=panel(true);
  const board=new Board(),now=Date.now(),source={rows:example(now)};
  source.rows.push({id:'recent',project:'New',group:'New',agent:'ChatGPT Work',state:'recent',at:now});
  const update=()=>window.updateBoard({...board.render(source,now),demo:false},false);
  const confirm=()=>{board.action(messages.at(-1));update();};
  update();
  click('filter-3');click('row-recent');click('restore-recent-');
  assert.deepEqual(messages.at(-1),{action:'restore',id:'recent'});
  assert.deepEqual(stats(),[3,1,0,1]);
  confirm();
  assert.deepEqual(stats(),[3,1,0,1]);
  assert.equal(get('filter-0').textContent,'Tracking 7');
  assert.equal(document.activeElement.id,'row-recent');
  assert.equal(get('ack-recent-').textContent,'Move to history');
  click('ack-recent-');confirm();
  assert.deepEqual(stats(),[3,1,0,1]);
  assert.equal(get('filter-0').textContent,'Tracking 6');
  click('row-sample1');click('ack-sample1-');confirm();
  assert.deepEqual(stats(),[3,1,0,0]);
  assert.equal(get('undoBar').hidden,false);
  document.onkeydown({key:'z',metaKey:true,preventDefault(){}});
  assert.deepEqual(messages.at(-1),{action:'restore',id:'sample1'});
  confirm();
  assert.deepEqual(stats(),[3,1,0,1]);
  assert.equal(get('undoBar').hidden,true);
  assert.equal(document.activeElement.id,'row-sample1');
  click('row-sample0');click('ack-sample0-');confirm();
  assert.equal(get('undoBar').hidden,true);
  assert.deepEqual(stats(),[3,0,0,1]);
  click('row-sample0');click('restore-sample0-');confirm();
  assert.ok(get('ack-sample0-'));
});

test('when a session resumes, a stale undo can no longer target it',()=>{
  const {click,get,window,messages}=panel(true);
  const board=new Board(),now=Date.now(),source={rows:example(now)};
  const update=()=>window.updateBoard({...board.render(source,now),demo:false},false);
  update();click('row-sample1');click('ack-sample1-');
  board.action(messages.at(-1));update();
  assert.equal(get('undoBar').hidden,false);
  source.rows[1].state='running';update();
  assert.equal(get('undoBar').hidden,true);
  click('undoRead');
  assert.equal(messages.at(-1).action,'ack');
});

test('native dashboard separates prompts, interruptions and results and keeps the oldest wait time',()=>{
  const {get,click,stats,window}=panel(true);
  const now=Date.now(),rows=example(now);
  rows[0].waitAt=now-68*60000;
  rows[0].waitKind='approval';
  rows[2].since=now-9*60000;
  rows[4].state='stopped';
  window.updateBoard({...new Board().render({rows},now),demo:false},false);
  assert.deepEqual(stats(),[3,1,1,1]);
  const visible=()=>get('list').children.map(n=>n.children[0].id);
  click('filter-1');
  assert.deepEqual(visible(),['row-sample0']);
  const status=id=>get('row-sample'+id).children[2].children.map(n=>n.textContent);
  assert.deepEqual(status(0),['Approval','Waiting 1h8m']);
  click('filter-4');
  assert.deepEqual(visible(),['row-sample4']);
  click('filter-5');
  assert.deepEqual(visible(),['row-sample1']);
  click('filter-2');
  assert.equal(visible().length,3);
  assert.equal(status(2)[1],'Active 9m');
  assert.match(status(5)[1],/^Signal /);
  click('filter-2');
  assert.equal(visible().length,6);
});

test('the native panel routes identical names by session ID and falls back to that exact record',()=>{
  const {get,click,window,messages,document}=panel(true);
  const now=Date.now(),rows=example(now);
  rows[2].label=rows[5].label='Same task';
  const board=new Board();
  const show=(id='',jumpMessage='',privacy=false)=>{
    const snapshot=board.render({rows},now);
    for(const r of snapshot.rows)if(['sample2','sample5'].includes(r.id))r.jump=r.origin;
    window.updateBoard({...snapshot,demo:false},false,{zh:false,birds:true,privacy,jumpMessage},id);
  };
  show();
  for(const id of ['sample2','sample5','sample2']){
    click('row-'+id);
    click('focus-'+id+'-');
    assert.deepEqual(messages.at(-1),{action:'focus',id});
    const terminal=id==='sample2';
    show(id,terminal?'terminal':'client');
    assert.equal(document.activeElement.id,'row-'+id);
    assert.equal(get('jumpNotice').hidden,false);
    assert.match(get('jumpNotice').textContent,terminal?/unique live Terminal/:/open this conversation/);
    click('copy-'+id+'-');
    assert.deepEqual(messages.at(-1),{action:'copy',id});
  }
  show('sample2','permission',true);
  assert.match(get('jumpNotice').textContent,/automation/);
  assert.equal(get('copy-sample2-'),undefined);
  assert.equal(get('rename-sample2-'),undefined);
  assert.equal(get('add').hidden,true);
  assert.equal(get('row-sample2')['aria-expanded'],'true');
  assert.equal(get('row-sample5')['aria-expanded'],'false');
  show('','expired');
  assert.match(get('jumpNotice').textContent,/no longer/);
});

test('native display controls are optional and the sample board cannot issue a real focus command',()=>{
  const {get,window,messages,click}=panel(true);
  const now=Date.now(),snapshot=new Board().render({rows:example(now)},now);
  const prefs={zh:false,birds:true,motion:true,compact:false,edge:false,privacy:false};
  window.updateBoard({...snapshot,demo:false},false,{...prefs});
  assert.equal(get('birdbar').hidden,true);
  click('settings');
  assert.equal(get('birdbar').hidden,false);
  for(const [id,key] of [['compact','compact'],['pinEdge','edge'],['privacy','privacy']]){
    click(id);
    assert.deepEqual(messages.at(-1),{action:key,enabled:true});
    prefs[key]=true;
    window.updateBoard({...snapshot,demo:false},false,{...prefs});
    assert.equal(get(id)['aria-pressed'],'true');
  }
  click('tryBirds');
  assert.deepEqual(messages.at(-1),{action:'preview',enabled:true});
  snapshot.rows.find(r=>r.id==='sample2').jump='terminal';
  window.updateBoard({...snapshot,demo:true,preview:true},false,prefs,'sample2');
  assert.equal(get('focus-sample2-'),undefined);
  assert.equal(get('previewNote').hidden,false);
  assert.equal(get('birdbar').hidden,true);
  click('endDemo');
  assert.deepEqual(messages.at(-1),{action:'preview',enabled:false});
});

test('Work opens a project chat by opaque ID, with title lookup if its project is unknown',()=>{
  const {get,click,window,messages}=panel(true);
  const now=Date.now(),id='project-chat',board=new Board();
  const source={rows:[{id,project:'Twin',label:'Same name',agent:'ChatGPT Work',
    group:'example',origin:'desktop',at:now,state:'unread'}]};
  const update=(jump,problem='')=>{
    const s=board.render(source,now);
    s.rows[0].jump=jump;
    window.updateBoard({...s,demo:false},false,{zh:true,birds:true,jumpMessage:problem},id);
  };
  update('work');
  assert.equal(get('focus-project-chat-').textContent,'打开项目会话');
  click('focus-project-chat-');
  assert.deepEqual(messages.at(-1),{action:'focus',id});
  update('','work');
  assert.equal(get('focus-project-chat-'),undefined);
  assert.match(get('jumpNotice').textContent,/无法确认.*项目/);
  assert.equal(get('copy-project-chat-').textContent,'复制标题');
});

test('Antigravity resume is a separate, privacy-aware user action, disabled while a session is being verified',()=>{
  const {get,click,window,messages}=panel(true);
  const id='cli-sample',board=new Board();
  function show(origin,privacy=false,rechecking=false){
    const s=board.render({rows:[{id,group:'aa',project:'Twin',label:'Same name',agent:'Antigravity',
      origin,state:'done',at:Date.now(),rechecking,stale:rechecking}]});
    s.rows[0].jump=rechecking?'':origin==='terminal'?'terminal':'antigravity';
    window.updateBoard({...s,demo:false},false,{zh:true,birds:true,privacy},id);
  }
  show('terminal');
  assert.equal(get('copyResume-cli-sample-').textContent,'复制恢复命令');
  click('copyResume-cli-sample-');
  assert.deepEqual(messages.at(-1),{action:'copyResume',id});
  show('terminal',true);
  assert.equal(get('copyResume-cli-sample-'),undefined);
  show('desktop');
  assert.equal(get('copyResume-cli-sample-'),undefined);
  show('terminal',false,true);
  assert.equal(get('copyResume-cli-sample-'),undefined);
  assert.equal(get('focus-cli-sample-'),undefined);
});
