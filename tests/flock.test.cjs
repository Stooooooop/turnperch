'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm');
const {spawnSync}=require('node:child_process');
const {Board,observe}=require('../src/monitor.cjs');
const {DatabaseSync}=require('node:sqlite');
function home(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'TurnPerch birds '));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:3}));
  const options={home:root,codex:path.join(root,'codex'),claude:path.join(root,'claude'),
    opencode:path.join(root,'oc.db'),includeWork:false};
  const repo=path.join(root,'Atlas');
  for(const dir of [repo,path.join(options.codex,'sessions'),path.join(options.claude,'projects'),
    path.join(options.claude,'sessions')])fs.mkdirSync(dir,{recursive:true});
  return {root,repo,options,file:path.join(root,'state.json')};
}
test('three tools share a project, two birds per tool, independent of title, ordering, process and restart', t=>{
  const {repo,options,file}=home(t);
  const now=Date.now(),ts=new Date(now).toISOString();
  for(const id of ['sameA','sameB']){
    const write=(f,list)=>fs.writeFileSync(f,list.map(x=>JSON.stringify(x)).join('\n')+'\n');
    write(path.join(options.codex,'sessions',id+'.jsonl'),[
      {type:'session_meta',payload:{id,cwd:repo}},{timestamp:ts,type:'event_msg',payload:{type:'task_started'}}]);
    write(path.join(options.claude,'projects',id+'.jsonl'),[
      {type:'user',sessionId:id,cwd:repo,timestamp:ts,message:{content:'do not store this'}}]);
  }
  const db=new DatabaseSync(options.opencode);
  db.exec('CREATE TABLE session_v2 (id TEXT,directory TEXT,title TEXT,time_updated INTEGER,time_busy INTEGER)');
  for(const id of ['sameA','sameB'])db.prepare('INSERT INTO session_v2 VALUES(?,?,?,?,?)').run(id,repo,'Same',now,now);
  db.close();
  const board=new Board(file), source=observe(options);
  const first=board.render(source);
  assert.equal(first.projects,1);
  assert.equal(first.rows.length,6);
  assert.deepEqual(first.rows.map(r=>r.code).sort(),['CL01','CL02','CX01','CX02','OC01','OC02']);
  const target=first.rows.find(r=>r.code==='CX02');
  const key=Object.fromEntries(first.rows.map(r=>[r.id,r.code]));
  board.action({action:'alias',id:target.id,alias:'  Billing\nQA '});
  const change=source.rows.find(r=>r.id===target.id);
  change.at++;change.state='waiting';change.waitAt=change.at;
  const update=board.render({rows:source.rows.reverse()});
  assert.deepEqual(update.alerts,[{state:'waiting',project:'Atlas',id:target.id,code:'CX02'}]);
  board.action({action:'ack',id:target.id});
  const waiting=board.render({rows:[change]});
  assert.equal(waiting.projects,1);
  assert.equal(waiting.rows[0].seen,false);
  const restored=new Board(file);
  const restart=restored.render(source);
  assert.deepEqual(Object.fromEntries(restart.rows.map(r=>[r.id,r.code])),key);
  assert.equal(restart.rows[0].noted,true);
  assert.equal(restart.rows[0].alias,'Billing QA');
  assert.equal(restart.rows.filter(r=>r.alias).length,1);
  assert.equal(restart.alerts.length,0);
  change.state='running';delete change.waitAt;change.at++;
  restored.render(source);
  change.state='waiting';change.at++;
  assert.equal(restored.render(source).alerts[0].id,target.id);
  restored.action({action:'alias',id:target.id,alias:''});
  assert.equal(restored.render(source).rows[0].alias,undefined);
  assert.doesNotMatch(fs.readFileSync(file,'utf8'),/same[AB]|do not store|Atlas|Billing/);
});
test('Claude CLI exit during retry loses activity without claiming success, approval marker is session-specific',t=>{
  const {options,repo}=home(t);
  const ts=new Date(Date.now()-5000).toISOString();
  const event=(type,id,more={})=>JSON.stringify({type,sessionId:id,cwd:repo,timestamp:ts,...more})+'\n';
  const log=id=>path.join(options.claude,'projects',id+'.jsonl');
  for(const id of ['a','b'])fs.writeFileSync(log(id),event('user',id)+event('system',id,{subtype:'api_error'}));
  const marker=path.join(options.claude,'sessions','42.json');
  fs.writeFileSync(marker,JSON.stringify({sessionId:'b',status:'waiting',waitingFor:'permission prompt',
    statusUpdatedAt:Date.now()-1000}));
  fs.appendFileSync(log('a'),JSON.stringify({type:'cost-state',sessionId:'a'})+'\n');
  const result=observe(options);
  assert.equal(result.rows.find(x=>x.label==='#a').state,'quiet');
  assert.equal(result.rows.find(x=>x.label==='#a').lostSignal,true);
  assert.equal(result.rows.find(x=>x.label==='#b').waitKind,'approval');
  fs.appendFileSync(log('a'),event('user','a',{timestamp:new Date().toISOString()}));
  fs.appendFileSync(log('b'),event('assistant','b',{timestamp:new Date().toISOString(),message:{stop_reason:'end_turn'}}));
  assert.deepEqual(observe(options).rows.map(x=>x.state).sort(),['done','running']);
});
test('in-app preview isolates sample aliases, manual projects and marks from the live profile',t=>{
  const {options,file,root}=home(t);
  const commands=[{action:'add',project:'Real'},{action:'preview',enabled:true},
    {action:'alias',id:'sample2',alias:'Sample alias'},{action:'ack',id:'sample1'},
    {action:'add',project:'Fake'},{action:'preview',enabled:false}];
  const result=spawnSync(process.execPath,['--no-warnings',path.resolve(__dirname,'../src/monitor.cjs'),'--watch'],{
    encoding:'utf8',input:commands.map(x=>JSON.stringify(x)).join('\n')+'\n',timeout:12000,
    env:{...process.env,HOME:root,USERPROFILE:root,TURNPERCH_HOME:root,CODEX_HOME:options.codex,CLAUDE_CONFIG_DIR:options.claude,OPENCODE_DB:options.opencode}});
  assert.equal(result.status,0,result.stderr);
  const reports=result.stdout.trim().split('\n').map(x=>JSON.parse(x));
  assert.equal(reports[2].preview,true);
  assert.equal(reports[2].rows.length,6);
  assert.equal(reports[3].rows.find(r=>r.id==='sample2').alias,'Sample alias');
  assert.equal(reports.at(-1).demo,false);
  assert.equal(reports.at(-1).rows.length,1);
  assert.equal(reports.at(-1).rows[0].project,'Real');
  assert.doesNotMatch(fs.readFileSync(file,'utf8'),/sample|Fake|Sample alias/);
});
test('wire reuses nodes while statuses change, paginates and maps clicks back to the right session',()=>{
  class Element{
    constructor(){this.dataset={};this.children=[];this.classList={toggle:(cls,on)=>{this[cls]=on;}};}
    setAttribute(key,value){this[key]=value;}
    get firstElementChild(){return this.children[0];}
    get lastElementChild(){return this.children.at(-1);}
    remove(){if(this.parent)this.parent.children=this.parent.children.filter(c=>c!==this);}
    append(...nodes){for(const n of nodes){n.parent=this;this.children.push(n);}}
    insertBefore(node,before){node.remove();node.parent=this;this.children.splice(before?this.children.indexOf(before):this.children.length,0,node);}
  }
  const window={},document={createElement:()=>new Element()};
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../docs/flock.js'),'utf8'),{window,document});
  const root=new Element();let selected;
  const render=window.Flock.create(root,id=>{selected=id;});
  const birds=Array.from({length:21},(_,i)=>({id:'id'+i,agent:'Codex',code:'CX'+String(i+1).padStart(2,'0'),state:'running'}));
  const paint=()=>render(birds,{running:'Running',waiting:'Waiting'},false,8,false);
  paint();
  const [wire,nav]=root.children;
  const old=wire.children[2];
  birds[2].state='waiting';birds.reverse();paint();
  assert.equal(wire.children[2],old);
  assert.equal(wire.children.length,8);
  assert.ok(root.still);
  assert.match(old.firstElementChild.className,/is-waiting/);
  nav.children[2].onclick();nav.children[2].onclick();
  assert.equal(wire.children.length,5);
  wire.children[4].onclick();assert.equal(selected,'id20');
  // The restored bird may be two pages away from the visible group.
  render(birds,{running:'Running',waiting:'Waiting'},false,8,false,'id1');
  assert.equal(wire.children[1].dataset.session,'id1');
  assert.equal(wire.children[1].picked,true);
  paint();
  assert.equal(wire.children[1].dataset.session,'id1');
  birds.splice(0,13);paint();assert.equal(nav.hidden,true);
  assert.equal(wire.children[2],old.parent.children[2]);
  wire.children[2].onclick();assert.equal(selected,'id2');
});
