'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {zstdCompressSync}=require('node:zlib');
const {scan}=require('../src/sources.cjs');

const lines=(...records)=>records.map(x=>JSON.stringify(x)).join('\n')+'\n';
function fixture(t){
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'turnperch-signals-'));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true,maxRetries:3}));
  const codex=path.join(home,'codex'),claude=path.join(home,'claude'),cwd=path.join(home,'Example');
  const cd=path.join(codex,'sessions'),cc=path.join(claude,'projects','example');
  for(const root of [cd,cc])fs.mkdirSync(root,{recursive:true});
  const append=(dir,id,...entries)=>fs.appendFileSync(path.join(dir,id+'.jsonl'),lines(...entries));
  const now=Date.now();
  let tick=now-60000;
  const stamp=()=>new Date(++tick).toISOString();
  const read=()=>scan({home,codex,claude,now});
  const meta=id=>({type:'session_meta',payload:{id,cwd}});
  const event=(type,extra={})=>({type:'event_msg',timestamp:stamp(),payload:{type,...extra}});
  const response=payload=>({type:'response_item',timestamp:stamp(),payload});
  const msg=(sessionId,type='user',content='secret prompt')=>({sessionId,type,cwd,timestamp:stamp(),message:{content}});
  const index=path.join(codex,'session_index.jsonl');
  return {append,read,meta,event,response,msg,codex,cd,cc,index};
}
test('Codex uses only name metadata, preserves per-session identity on rename and never emits the prompt',t=>{
  const {append,read,meta,event,codex,cd,index}=fixture(t);
  for(const id of ['one','two','three'])append(cd,id,meta(id),event('user_message',{message:'secret prompt'}));
  const db=new DatabaseSync(path.join(codex,'state_12.sqlite'));
  try{
    db.exec("CREATE TABLE threads(id TEXT, name TEXT, title TEXT, first_user_message TEXT);"+
      "INSERT INTO threads VALUES('one','First','secret prompt','secret prompt'),('three',NULL,'secret prompt','secret prompt')");
  }finally{db.close();}
  fs.writeFileSync(index,lines({id:'one',thread_name:'Earlier'},{id:'two',thread_name:'Second'})+'{"id":');
  const initial=read();
  assert.equal(initial.rows.length,3);
  assert.equal(new Set(initial.rows.map(r=>r.group)).size,1);
  assert.equal(new Set(initial.rows.map(r=>r.id)).size,3);
  assert.deepEqual(initial.rows.map(r=>r.label).sort(),['#three','First','Second']);
  assert.doesNotMatch(JSON.stringify(initial),/secret|Earlier/);
  const previous=initial.rows.find(r=>r.label==='Second');
  fs.appendFileSync(index,'"two","thread_name":"New\\nname"}\n');
  assert.deepEqual(read().rows.find(r=>r.id===previous.id),{...previous,label:'New name'});
});
test('unsupported Codex database and malformed name entries do not hide local sessions',t=>{
  const {append,read,meta,event,codex,cd,index}=fixture(t);
  append(cd,'task',meta('task'),event('task_started'));
  fs.writeFileSync(path.join(codex,'state_9.sqlite'),'private incompatible database');
  fs.writeFileSync(index,'secret malformed index\n'+lines({id:'task',thread_name:'Build app'}));
  const report=read();
  assert.equal(report.rows[0].label,'Build app');
  assert.equal(report.rows[0].state,'running');
  assert.match(report.warnings.join(' '),/session names/);
  assert.doesNotMatch(JSON.stringify(report),/secret|private/);
});
test('Claude names without timestamps update independently of activity or other same-folder sessions',t=>{
  const {append,cc,msg,read}=fixture(t);
  for(const sessionId of ['A','B']){
    append(cc,sessionId,msg(sessionId),{type:'ai-title',aiTitle:'Build',sessionId},
      {type:'last-prompt',lastPrompt:'secret last prompt',sessionId});
  }
  const first=read();
  assert.equal(first.rows.length,2);
  assert.equal(new Set(first.rows.map(r=>r.id)).size,2);
  assert.ok(first.rows.every(r=>r.label==='Build'));
  append(cc,'A',{type:'custom-title',customTitle:'Test',sessionId:'A'},
    {type:'ai-title',aiTitle:'Override',sessionId:'A'},
    {type:'custom-title',customTitle:'Override',sessionId:'B'},
    {type:'custom-title',customTitle:'Override',sessionId:'A',isSidechain:true});
  const changed=read(), renamed=changed.rows.find(r=>r.label==='Test');
  assert.ok(renamed);
  assert.deepEqual({...renamed,label:'Build'},first.rows.find(r=>r.id===renamed.id));
  assert.deepEqual(changed.rows.map(r=>r.label).sort(),['Build','Test']);
  assert.doesNotMatch(JSON.stringify(changed),/secret|Override/);
});
test('Claude fork with copied parent records gets a new identity, with no inherited questions or names',t=>{
  const {append,cc,msg,read}=fixture(t);
  const history=[msg('parent'),{type:'custom-title',customTitle:'Parent',sessionId:'parent'},
    msg('parent','assistant',[{type:'tool_use',name:'ExitPlanMode',id:'confirmation'}])];
  append(cc,'parent',...history);
  append(cc,'fork',...history,msg('fork','assistant',[{type:'tool_use',name:'AskUserQuestion',id:'question'}]));
  const result=read().rows;
  assert.equal(result.length,2);
  assert.deepEqual(result.map(r=>[r.label,r.waitKind,r.pendingCount]).sort(),[['#fork','input',1],['Parent','approval',1]]);
  append(cc,'fork',msg('fork','user',[{type:'tool_result',tool_use_id:'question'}]));
  assert.deepEqual(read().rows.map(r=>[r.label,r.state]).sort(),[['#fork','running'],['Parent','waiting']]);
});
test('Codex permission resolution, unrelated tool output and async questions are scoped by session',t=>{
  const {append,read,meta,event,response,cd}=fixture(t);
  for(const id of ['A','B'])append(cd,id,meta(id),event('task_started'),event('exec_approval_request',{call_id:'cmd'}));
  append(cd,'A',response({type:'function_call',call_id:'q',name:'functions.request_user_input_async',
    arguments:JSON.stringify({questions:[{},{}]})}),response({type:'function_call_output',call_id:'q'}));
  const counts=()=>read().rows.map(r=>[r.label,r.state,r.waitKind,r.pendingCount]).sort();
  assert.deepEqual(counts(),[['#A','waiting','mixed',3],['#B','waiting','approval',1]]);
  append(cd,'A',event('exec_command_begin',{call_id:'cmd'}));
  append(cd,'B',event('exec_command_begin',{call_id:'not-cmd'}));
  assert.deepEqual(counts(),[['#A','waiting','input',2],['#B','waiting','approval',1]]);
  append(cd,'B',event('exec_command_end',{call_id:'cmd'}));
  assert.deepEqual(counts(),[['#A','waiting','input',2],['#B','running',undefined,undefined]]);
});
test('plain and zstd copies share one identity even before session metadata is available',t=>{
  const {read,event,cd}=fixture(t);
  const file=path.join(cd,'session.jsonl'),data=lines(event('task_started'));
  fs.writeFileSync(file,data);
  const before=read();
  fs.writeFileSync(file+'.zst',zstdCompressSync(Buffer.from(data)));
  assert.deepEqual(read(),before);
  fs.unlinkSync(file);
  assert.deepEqual(read(),before);
});
test('Work keeps newest status for repeated catalog entries without merging sessions or providers',t=>{
  const {read,append,event,meta,codex,cd}=fixture(t);
  append(cd,'one',meta('one'),event('task_started'));
  const folder=path.join(codex,'sqlite');
  fs.mkdirSync(folder);
  const db=new DatabaseSync(path.join(folder,'codex.db'));
  try{
    db.exec('CREATE TABLE local_thread_catalog(thread_id TEXT,project_id TEXT,display_title TEXT,'+
      'source_recency_at REAL,chatgpt_async_status INTEGER,conversation_origin TEXT,missing_candidate INTEGER)');
    const add=db.prepare("INSERT INTO local_thread_catalog VALUES (?, 'same', 'Build', ?, ?, 'tpp', 0)");
    const start=Date.now()/1000-100;
    add.run('one',start+20,3);
    add.run('two',start+10,4);
    add.run('one',start,null);
    add.run(null,start,3);
  }finally{db.close();}
  const {rows,warnings}=read();
  assert.deepEqual(warnings,[]);
  assert.equal(rows.length,3);
  assert.equal(new Set(rows.map(x=>x.id)).size,3);
  assert.deepEqual(rows.filter(x=>x.agent==='ChatGPT Work').map(x=>x.state).sort(),['running','unread']);
});
