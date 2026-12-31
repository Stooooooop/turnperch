'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const {hash}=require('../src/events.cjs');
const {attach,kind,destination}=require('../src/jump.cjs');

const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222';
const projectA='g-p-'+'a'.repeat(32),projectB='g-p-'+'b'.repeat(32);
function home(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tp-jump-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:3}));
  return root;
}
function session(thread=A,agent='Codex',origin='terminal'){
  const work=agent==='ChatGPT Work',id=hash((work?'work':agent)+':'+thread);
  return attach({id,agent,origin,project:'Orbit',group:work?hash(projectA):'orbit',label:'Same'},
    {thread,project:work?projectA:undefined,log:'/private/shared folder/'+thread+'.jsonl',markers:[]});
}
const unavailable=id=>({kind:'unavailable',id});
const terminal=(id,tty)=>({kind:'terminal',id,tty});
// Synthetic lsof -Fpcfatn responses. No test needs a running client or a real terminal.
const writer=(pid,access='u',command='codex',file='/session.jsonl')=>'p'+pid+'\nc'+command+'\nf41\na'+access+'\ntREG\nn'+file+'\n';
const stream=(pid,tty,command='codex',fd=0)=>'p'+pid+'\nc'+command+'\nf'+fd+'\nau\ntCHR\nn'+tty+'\n';
const ttyA='/dev/ttys001',ttyB='/dev/ttys002';

test('desktop selection requires the exact agent and thread even for identical projects and labels',()=>{
  for(const agent of ['Codex','ChatGPT Work']){
    const a=session(A,agent,'desktop'),b=session(B,agent,'desktop');
    const route=agent==='Codex'?{kind:'desktop'}:{kind:'work',project:projectA};
    assert.equal(kind(a),route.kind);
    assert.deepEqual(destination(a,a.id),{id:a.id,...route,thread:A});
    assert.deepEqual(destination(b,b.id),{id:b.id,...route,thread:B});
    assert.ok(!JSON.stringify(a).includes(projectA));
    assert.deepEqual(destination(a,b.id),unavailable(b.id));
    assert.deepEqual(destination(undefined,b.id),unavailable(b.id));
    assert.doesNotMatch(JSON.stringify(a),/binding|thread|jsonl|11111111/);
    assert.equal(kind({...a}),'');
    a.binding.thread=B;
    assert.deepEqual(destination(a,a.id),unavailable(a.id));
    b.agent=agent==='Codex'?'ChatGPT Work':'Codex';
    assert.deepEqual(destination(b,b.id),unavailable(b.id));
  }
});

test('watch snapshots keep raw thread IDs and logs private outside one native focus reply',t=>{
  const root=home(t),folder=path.join(root,'.codex','sessions');
  fs.mkdirSync(folder,{recursive:true});
  for(const id of [A,B]){
    const events=[{type:'session_meta',payload:{id,cwd:root,originator:'Codex Desktop'}},
      {type:'event_msg',timestamp:new Date().toISOString(),payload:{type:'task_started',message:'privatePrompt'}}];
    fs.writeFileSync(path.join(folder,'privateLog-'+id+'.jsonl'),events.map(x=>JSON.stringify(x)).join('\n')+'\n');
  }
  const id=hash('Codex:'+B),focus={action:'focus',id};
  const missing=hash('Codex:missing');
  const input=[focus,{action:'focus',id:missing},{action:'refresh'},{action:'focus',id:'unknown'},{action:'preview',enabled:true},focus]
    .map(x=>JSON.stringify(x)).join('\n')+'\n';
  for(const host of ['','mac']){
    const env={HOME:root,USERPROFILE:root,TURNPERCH_HOME:root,TURNPERCH_HOST:host,PATH:''};
    if(process.env.SystemRoot)env.SystemRoot=process.env.SystemRoot;
    const result=spawnSync(process.execPath,['--no-warnings',path.resolve(__dirname,'../src/monitor.cjs'),'--watch'],
      {env,cwd:root,input,encoding:'utf8',timeout:10000});
    assert.equal(result.status,0,result.stderr);
    const reports=result.stdout.trim().split('\n').map(line=>JSON.parse(line));
    assert.equal(reports.length,7);
    assert.equal(reports[0].rows.length,2);
    const native=host==='mac' && process.platform==='darwin';
    for(const [index,report] of reports.entries()){
      const {destination,...snapshot}=report;
      assert.deepEqual(destination,native && index===1?{id,kind:'desktop',thread:B}:
        native && index===2?unavailable(missing):undefined);
      const wire=JSON.stringify(snapshot);
      for(const secret of [A,B,'privateLog','privatePrompt','binding'])assert.ok(!wire.includes(secret));
    }
  }
  const saved=fs.readFileSync(path.join(root,'state.json'),'utf8');
  for(const secret of [A,B,'privateLog','privatePrompt','binding'])assert.ok(!saved.includes(secret));
});

test('unknown sources, manual entries, malformed threads and unsafe paths never invoke lsof',()=>{
  let calls=0;
  const manual=session(),missing=session();
  manual.manual=true;
  delete missing.binding.log;
  const rows=[manual,missing,session(A,'Codex','ide'),session(A,'Codex','unknown'),
    session(A,'Claude Code','desktop'),session(A,'ChatGPT Work','terminal'),session(A,'OpenCode')];
  for(const value of ['',A+'?x=1',A+'\nother',A+';other','../'+B])rows.push(session(value,'Codex','desktop'));
  for(const log of ['-p123','relative.jsonl','/log\0x','/log\rnext','/log\nnext']){
    const r=session();r.binding.log=log;rows.push(r);
  }
  for(const r of rows)assert.deepEqual(destination(r,r.id,()=>{calls++;return '';}),unavailable(r.id));
  assert.equal(calls,0);
});

test('same-project terminals follow the unique log writer and recheck its PID after tty lookup',()=>{
  const a=session(),b=session(B);
  for(const [r,pid,tty] of [[a,401,ttyA],[b,402,ttyB]]){
    const calls=[];
    const result=destination(r,r.id,args=>{
      calls.push(args);
      if(args[0]==='--')return writer(499,'r')+writer(pid)+writer(pid,'w');
      return stream(pid,tty)+stream(pid,tty,'codex',1)+stream(pid,'/dev/null','codex',2)+stream(pid,ttyB,'codex',5);
    });
    assert.deepEqual(result,terminal(r.id,tty));
    assert.deepEqual(calls,[['--',r.binding.log],['-a','-p',String(pid),'-d','0,1,2'],['--',r.binding.log]]);
  }
});

test('lost, changed or ambiguous writers and devices cannot redirect the selected bird',()=>{
  const r=session(),live=writer(400),device=stream(400,ttyA);
  for(const [first,streams,last] of [
    ['',device,live],[writer(400,'r'),device,live],[writer(400,'w','other'),device,live],
    [live+writer(401),device,live],[writer('400,401'),device,live],
    [live,'',live],[live,stream(401,ttyA),live],[live,stream(400,ttyA,'other'),live],
    [live,stream(400,ttyA,'codex',4),live],[live,stream(400,ttyA+';x'),live],
    [live,device+stream(400,ttyB,'codex',2),live],[live,device,''],[live,device,writer(401)]
  ]){
    const replies=[first,streams,last];
    assert.deepEqual(destination(r,r.id,()=>replies.shift()),unavailable(r.id));
  }
  assert.deepEqual(destination(r,r.id,()=>{throw Error('process exited');}),unavailable(r.id));
});

function claude(t){
  const r=session(A,'Claude Code'),root=home(t);
  function mark(pid,changes={}){
    const file=path.join(root,pid+'.json');
    fs.writeFileSync(file,JSON.stringify({pid,sessionId:A,status:'busy',...changes}));
    if(!r.binding.markers.some(m=>m.file===file))r.binding.markers.push({pid,file});
    return file;
  }
  return {r,mark};
}

test('Claude marker must still identify the same live session before returning a tty',t=>{
  const {r,mark}=claude(t),file=mark(501),run=()=>stream(501,ttyA,'claude');
  assert.deepEqual(destination(r,r.id,run),terminal(r.id,ttyA));
  for(const changed of [{pid:502},{pid:'501'},{sessionId:B},{status:'exited'}]){
    mark(501,changed);
    assert.deepEqual(destination(r,r.id,run),unavailable(r.id));
  }
  mark(501);
  assert.deepEqual(destination(r,r.id,()=>{fs.unlinkSync(file);return run();}),unavailable(r.id));
  mark(501);mark(502);
  assert.deepEqual(destination(r,r.id,run),unavailable(r.id));
});

test('version-named Claude must have its exact native executable mapped by the selected PID',t=>{
  const {r,mark}=claude(t),version='2.1.352',exe=path.join(os.homedir(),'.local','share','claude','versions',version);
  mark(501);
  const txt=(pid,file)=>'p'+pid+'\nc'+version+'\nftxt\ntREG\nn'+file+'\n';
  const resolve=reply=>destination(r,r.id,args=>args.includes('txt')?reply:stream(501,ttyA,version));
  assert.deepEqual(resolve(txt(501,exe)),terminal(r.id,ttyA));
  for(const reply of ['',txt(502,exe),txt(501,exe+'.other')])assert.deepEqual(resolve(reply),unavailable(r.id));
});

test('Work cannot fall back to local desktop when its project is missing, malformed or inconsistent',()=>{
  const r=session(A,'ChatGPT Work','desktop');
  for(const project of [null,undefined,'',1,[projectA],A,projectB,projectA.slice(1),projectA.slice(0,-1),
    projectA+'/c/'+B,projectA+'?foo',projectA+'#fragment',projectA+'\n','g-p-'+'x'.repeat(32)]){
    r.binding.project=project;
    assert.equal(kind(r),'');
    assert.deepEqual(destination(r,r.id),unavailable(r.id));
  }
});

function workFixture(t){
  const {DatabaseSync}=require('node:sqlite');
  // Close the writers before the fixture directory is removed on Windows.
  const writers=[];
  t.after(()=>{for(const db of writers)db.close();});
  const root=home(t),now=Date.now(),folder=path.join(root,'.codex','sqlite');
  function setup(dir){
    fs.mkdirSync(dir,{recursive:true});
    const file=path.join(dir,'codex.db'),db=new DatabaseSync(file);
    writers.push(db);
    db.exec('CREATE TABLE local_thread_catalog(thread_id TEXT,project_id TEXT,host_id TEXT,source_kind TEXT,'+
      'display_title TEXT,source_recency_at REAL,chatgpt_async_status INTEGER,conversation_origin TEXT,missing_candidate INTEGER)');
    const insert=db.prepare("INSERT INTO local_thread_catalog VALUES (?,?,?,?, 'Same',?,3,'tpp',0)");
    const add=(id,project=projectA,host='chatgpt:private-test',kind='chatgpt',at=now)=>insert.run(id,project,host,kind,at/1000);
    return {db,file,add};
  }
  return {root,now,setup,...setup(folder)};
}

test('conflicting Work projects or hosts disable navigation without dropping a bird or leaking metadata',t=>{
  const {root,now,setup,add}=workFixture(t);
  const {observe}=require('../src/monitor.cjs');
  const extra=setup(path.join(root,'extra'));
  const C='33333333-3333-4333-8333-333333333333',D='44444444-4444-4444-8444-444444444444';
  const E='55555555-5555-4555-8555-555555555555',F='66666666-6666-4666-8666-666666666666';
  add(A);add(A,projectB);
  add(B);add(B,projectA,'chatgpt:another');
  add(C);extra.add(C,projectB,undefined,undefined,now+100);
  add(D);extra.add(D);
  add(E,projectA,'local');
  add(F,projectA,undefined,'vscode');
  const result=observe({home:root,now,detected:[],extraSources:[{key:'work',path:extra.file}]});
  assert.equal(result.rows.length,6);
  const find=id=>result.rows.find(row=>row.id===hash('work:'+id));
  for(const id of [A,B,C,E,F]){
    const row=find(id);
    assert.deepEqual(destination(row,row.id),unavailable(row.id));
  }
  assert.deepEqual(destination(find(D),find(D).id),{kind:'work',id:find(D).id,thread:D,project:projectA});
  for(const secret of [projectA,projectB,A,B,C,D,E,F,'chatgpt:private-test','chatgpt:another'])assert.ok(!JSON.stringify(result).includes(secret));
});

test('a Mac focus rechecks the project and host for identical Work titles, even after a project move',
  {skip:process.platform!=='darwin',timeout:12000},async t=>{
  const {root,db,add}=workFixture(t);
  add(A);add(B);
  const child=require('node:child_process').spawn(process.execPath,
    ['--no-warnings',path.resolve(__dirname,'../src/monitor.cjs'),'--watch'],
    {cwd:root,env:{HOME:root,TURNPERCH_HOME:root,TURNPERCH_HOST:'mac',PATH:''}});
  t.after(()=>{child.stdin.end();if(child.exitCode===null)child.kill();});
  const lines=require('node:readline').createInterface({input:child.stdout})[Symbol.asyncIterator]();
  const id=thread=>hash('work:'+thread);
  async function read(thread){
    if(thread)child.stdin.write(JSON.stringify({action:'focus',id:id(thread)})+'\n');
    const {value,done}=await lines.next();
    assert.equal(done,false);
    const {destination:dest,...snapshot}=JSON.parse(value);
    const wire=JSON.stringify(snapshot);
    for(const secret of [projectA,projectB,A,B,'chatgpt:private-test','chatgpt:other'])assert.ok(!wire.includes(secret));
    assert.ok(!snapshot.rows.some(r=>r.jump==='desktop'));
    return {dest,rows:snapshot.rows};
  }
  const first=await read();
  assert.equal(first.dest,undefined);
  assert.deepEqual(first.rows.map(r=>r.jump),['work','work']);
  const codes=Object.fromEntries(first.rows.map(r=>[r.id,r.code]));
  assert.notEqual(codes[id(A)],codes[id(B)]);
  for(const thread of [A,B,A]){
    assert.deepEqual((await read(thread)).dest,{kind:'work',id:id(thread),thread,project:projectA});
  }
  db.prepare('UPDATE local_thread_catalog SET project_id=? WHERE thread_id=?').run(projectB,A);
  const moved=await read(A);
  assert.deepEqual(moved.dest,unavailable(id(A)));
  assert.equal(moved.rows.find(r=>r.id===id(A)).code,codes[id(A)]);
  assert.deepEqual((await read(A)).dest,{kind:'work',id:id(A),thread:A,project:projectB});
  db.prepare("UPDATE local_thread_catalog SET host_id='chatgpt:other' WHERE thread_id=?").run(A);
  assert.deepEqual((await read(A)).dest,unavailable(id(A)));
  db.prepare('UPDATE local_thread_catalog SET missing_candidate=1 WHERE thread_id=?').run(A);
  assert.deepEqual((await read(A)).dest,unavailable(id(A)));
  assert.deepEqual((await read(B)).dest,{kind:'work',id:id(B),thread:B,project:projectA});
  const saved=fs.readFileSync(path.join(root,'state.json'),'utf8');
  for(const secret of [projectA,projectB,A,B,'chatgpt:private-test','chatgpt:other'])assert.ok(!saved.includes(secret));
});

test('Antigravity navigates by UUID and never by a reused title, project or ordering',()=>{
  const a=session(A,'Antigravity','desktop'),b=session(B,'Antigravity','desktop');
  assert.equal(kind(a),'antigravity');
  assert.deepEqual(destination(b,b.id),{id:b.id,kind:'antigravity',thread:B});
  assert.deepEqual(destination(b,a.id),unavailable(a.id));
  a.binding.ambiguous=true;
  assert.deepEqual(destination(a,a.id),unavailable(a.id));
  assert.doesNotMatch(JSON.stringify(b),/22222222/);
});

test('two live agy TTYs need unique, rechecked per-conversation holders, never the shared server',()=>{
  const a=session(A,'Antigravity'),b=session(B,'Antigravity');
  for(const [r,pid,tty] of [[a,901,ttyA],[b,902,ttyB]]){
    const dir='/private/tmp/fixture/presence';
    const lock=r.binding.lock=dir+'/'+r.binding.thread+'.lock';
    const other=dir+'/'+(r===a?B:A)+'.lock';
    const owner=writer(pid,'u','agy',lock),device=stream(pid,tty,'agy');
    const rival=writer(810,'u','agy',lock),elsewhere=writer(pid,'w','agy',other);
    const responses=()=>[owner,device,owner,device+stream(123,tty,'zsh'),owner];
    const replies=responses(),calls=[];
    assert.deepEqual(destination(r,r.id,args=>{calls.push(args);return replies.shift();}),terminal(r.id,tty));
    assert.deepEqual(calls,[['--',lock],['-a','-p',String(pid),'-d','0,1,2'],
      ['-a','-p',String(pid),'+d',dir],['-a','-d','0,1,2','--',tty],['--',lock]]);
    for(const [index,replacement] of [
      [0,writer(810,'u','language_server',lock)],[0,owner+rival],[0,writer(pid,'r','agy',lock)],[0,''],[0,elsewhere],
      [2,owner+elsewhere],[2,elsewhere],[2,rival],[2,''],
      [3,device+stream(811,tty,'agy',2)],[3,stream(811,tty,'agy')],[3,stream(pid,tty,'zsh')],
      [3,stream(pid,tty===ttyA?ttyB:ttyA,'agy')],[3,''],[4,rival],[4,'']
    ]){
      const fail=responses();fail[index]=replacement;
      assert.deepEqual(destination(r,r.id,()=>fail.shift()),unavailable(r.id));
    }
    for(const [error,ok] of [[{},true],[{code:'ENOBUFS'},false],[{signal:'SIGTERM'},false],
      [{status:2},false],[{stdout:owner+elsewhere},false]]){
      const results=responses();
      const resolve=args=>{
        const stdout=results.shift();
        if(args.includes('+d'))throw Object.assign(new Error('lsof'),{status:1,stdout},error);
        return stdout;
      };
      assert.deepEqual(destination(r,r.id,resolve),ok?terminal(r.id,tty):unavailable(r.id));
    }
  }
  a.binding.lock=b.binding.lock;
  assert.equal(kind(a),'');
});
