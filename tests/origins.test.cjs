'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite'),{zstdCompressSync}=require('node:zlib');
const {scan}=require('../src/sources.cjs');
const {hash}=require('../src/events.cjs');

function fixture(t){
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'tp source check '));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true,maxRetries:3}));
  const cwd=path.join(home,'Orbit'),codex=path.join(home,'cd'),claude=path.join(home,'cc');
  const sessions=path.join(codex,'sessions'),projects=path.join(claude,'projects','same');
  const desktop=path.join(home,'special','claude-code-sessions'),now=Date.now();
  for(const dir of [sessions,projects,desktop,cwd])fs.mkdirSync(dir,{recursive:true});
  let at=now-5000;
  const stamp=()=>new Date(++at).toISOString();
  const start=(id,source,originator)=>({type:'session_meta',payload:{id,cwd,source,originator}});
  const event=(type,other={})=>({type:'event_msg',timestamp:stamp(),payload:{type,...other}});
  const chat=(sessionId,entrypoint)=>({type:'user',sessionId,entrypoint,cwd,timestamp:stamp(),message:{content:'private input'}});
  const lines=(...items)=>items.map(x=>JSON.stringify(x)).join('\n')+'\n';
  const add=(dir,file,...items)=>fs.appendFileSync(path.join(dir,file+'.jsonl'),lines(...items));
  const read=overrides=>scan({now,home,codex,claude,...overrides});
  return {home,now,codex,claude,sessions,projects,desktop,start,event,chat,lines,add,read};
}

test('same folder with parallel CLI, desktop and IDE sessions keeps independent IDs, origins and state',t=>{
  const {read,sessions,projects,desktop,add,start,event,chat}=fixture(t);
  for(const suffix of ['A','B']){
    add(sessions,'term'+suffix,start('term'+suffix,'exec','codex_cli_rs'),event('task_started'));
    add(sessions,'app'+suffix,start('app'+suffix,'vscode','Codex Desktop'),event('task_started'));
    add(projects,'term'+suffix,chat('term'+suffix,suffix==='A'?'cli':'sdk-cli'));
    add(desktop,'app'+suffix,chat('app'+suffix,'claude-desktop'));
  }
  add(projects,'ide',chat('ide','vscode'));
  add(sessions,'ide',start('ide','vscode','codex_vscode'),event('task_started'));
  const poll=()=>read({claudeDesktop:desktop});
  const first=poll();
  assert.deepEqual(first.warnings,[]);
  assert.equal(first.rows.length,10);
  assert.equal(new Set(first.rows.map(x=>x.group)).size,1);
  assert.equal(new Set(first.rows.map(x=>x.id)).size,10);
  for(const agent of ['Codex','Claude Code']){
    const same=first.rows.filter(r=>r.agent===agent);
    assert.deepEqual(same.map(r=>r.origin).sort(),['desktop','desktop','ide','terminal','terminal']);
    assert.ok(same.every(r=>r.state==='running'));
  }
  add(sessions,'termB',event('exec_approval_request',{call_id:'x'}));
  add(sessions,'appB',event('task_complete'));
  const second=poll();
  assert.equal(second.rows.filter(x=>x.state==='running').length,8);
  assert.equal(second.rows.find(x=>x.state==='waiting').id,hash('Codex:termB'));
  assert.equal(second.rows.find(x=>x.state==='done').id,hash('Codex:appB'));
  assert.doesNotMatch(JSON.stringify(second),/private input|codex_cli_rs|codex_vscode/);
});

test('vscode alone is ambiguous, metadata database may fill missing origin but cannot override explicit desktop data',t=>{
  const {read,sessions,add,start,event,codex}=fixture(t);
  for(const id of ['A','B','C','D'])
    add(sessions,id,start(id,'vscode',id==='C'?'Codex Desktop':null),event('task_started'));
  assert.equal(read().rows.filter(x=>x.origin==='unknown').length,3);
  const db=new DatabaseSync(path.join(codex,'state_5.sqlite'));
  try{
    db.exec("CREATE TABLE threads (id TEXT,originator TEXT,source TEXT,title TEXT);"+
      "INSERT INTO threads VALUES ('A','Codex Desktop','vscode','sensitive prompt'),"+
      "('B','codex_vscode','vscode','sensitive prompt'),('C','codex_vscode','vscode','sensitive prompt');");
  }finally{db.close();}
  const result=read();
  assert.deepEqual(Object.fromEntries(result.rows.map(r=>[r.label,r.origin])),
    {'#A':'desktop','#B':'ide','#C':'desktop','#D':'unknown'});
  assert.doesNotMatch(JSON.stringify(result),/sensitive prompt/);
});

test('custom log roots isolate source scans and preserve partial append handling across switches',t=>{
  const {read,home,sessions,projects,add,start,event,chat,lines}=fixture(t);
  const custom=path.join(home,'custom');
  fs.mkdirSync(custom);
  add(sessions,'ignored',start('old','cli'),event('turn_complete'));
  add(projects,'another',chat('another','cli'));
  const body=lines(start('A','cli'),event('task_started'));
  fs.writeFileSync(path.join(custom,'A.jsonl'),body);
  fs.writeFileSync(path.join(custom,'compressed.jsonl.zst'),zstdCompressSync(Buffer.from(body)));
  const opts={codexLogs:custom,includeClaude:false,includeWork:false};
  const one=read(opts);
  assert.deepEqual(one.rows.map(x=>[x.label,x.origin,x.state]),[['#A','terminal','running']]);
  const end=lines(event('turn_complete'));
  fs.appendFileSync(path.join(custom,'A.jsonl'),end.slice(0,-1));
  assert.deepEqual(read(opts),one);
  assert.deepEqual(read({includeCodex:false,includeClaude:false,includeWork:false}),{rows:[],warnings:[]});
  assert.deepEqual(read({includeCodex:false,claudeLogs:projects}).rows.map(x=>x.label),['#another']);
  fs.appendFileSync(path.join(custom,'A.jsonl'),'\n');
  assert.deepEqual(read(opts).rows.map(x=>[x.id,x.state]),[[one.rows[0].id,'done']]);
});

test('desktop annotation never duplicates a Claude session or counts settings as activity',t=>{
  const {read,projects,desktop,add,chat}=fixture(t);
  const opts={claudeDesktop:desktop,includeCodex:false,includeWork:false};
  fs.writeFileSync(path.join(desktop,'schedule.json'),JSON.stringify({scheduledTasks:['not activity']}));
  assert.deepEqual(read(opts),{rows:[],warnings:[]});
  const record=chat('same');
  add(projects,'main',record);
  add(desktop,'clone',record);
  add(desktop,'new',chat('new','desktop'));
  assert.equal(read().rows.length,1);
  const combined=read(opts);
  assert.equal(combined.rows.length,2);
  assert.ok(combined.rows.every(x=>x.origin==='desktop'));
  assert.equal(read({...opts,includeClaude:false}).rows.length,2);
  add(projects,'main',chat('same','cli'));
  const updated=read(opts);
  assert.equal(updated.rows.length,2);
  assert.equal(updated.rows.find(x=>x.id===hash('Claude Code:same')).origin,'terminal');
  assert.doesNotMatch(JSON.stringify(updated),/not activity|private input/);
});

test('Claude forks and stale or unrelated live markers do not inherit a launcher',t=>{
  const {read,now,claude,projects,add,chat}=fixture(t);
  add(projects,'fork',chat('parent','cli'),chat('fork'));
  add(projects,'app',chat('app','claude-desktop'));
  const markers=path.join(claude,'sessions');
  fs.mkdirSync(markers);
  const mark=(id,entrypoint,statusUpdatedAt)=>fs.writeFileSync(path.join(markers,id+'.json'),
    JSON.stringify({sessionId:'app',entrypoint,statusUpdatedAt,status:'busy'}));
  mark(1,'vscode',now-6000);
  const first=read();
  assert.deepEqual(Object.fromEntries(first.rows.map(x=>[x.label,x.origin])),{'#fork':'unknown','#app':'desktop'});
  mark(2,'cli',now);
  assert.equal(read().rows.find(x=>x.label==='#app').origin,'terminal');
});

test('custom Work database is opt-in, reads only tpp and reports desktop for distinct threads',t=>{
  const {home,now,read}=fixture(t);
  const workDB=path.join(home,'custom.db'),db=new DatabaseSync(workDB);
  try{
    db.exec('CREATE TABLE local_thread_catalog(thread_id TEXT,project_id TEXT,display_title TEXT,'+
      'source_recency_at REAL,chatgpt_async_status INTEGER,conversation_origin TEXT,missing_candidate INTEGER)');
    const add=db.prepare("INSERT INTO local_thread_catalog VALUES (?, 'orbit', 'Same', ?, 3, ?, 0)");
    for(const [id,origin] of [['A','tpp'],['A','tpp'],['B','tpp'],['C',null]])add.run(id,now/1000,origin);
  }finally{db.close();}
  const opts={workDB,includeCodex:false,includeClaude:false};
  assert.equal(read().rows.length,0);
  assert.equal(read({...opts,includeWork:false}).rows.length,0);
  const result=read(opts);
  assert.equal(result.rows.length,2);
  assert.ok(result.rows.every(x=>x.agent==='ChatGPT Work' && x.origin==='desktop' && x.state==='running'));
});
