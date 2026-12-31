'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {spawnSync}=require('node:child_process');
const {scanOpenCode}=require('../src/opencode.cjs');
const {hash}=require('../src/events.cjs');

const minute=60000,now=Date.UTC(2026,11,20);
function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'turnperch oc #'));
  const file=path.join(dir,'opencode.db');
  const db=new DatabaseSync(file);
  t.after(()=>{
    if(db.isOpen)db.close();
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
  });
  const scan=opts=>scanOpenCode({now,opencode:file,...opts});
  return {dir,file,db,scan};
}

// Synthetic subsets of anomalyco/opencode v1.15.5 session/session.sql.ts
// and packages/core/src/session/sql.ts. Include only columns read by the scanner.
function legacy(db){
  db.exec(`CREATE TABLE session(id TEXT PRIMARY KEY,directory TEXT,title TEXT,time_updated INTEGER,
      parent_id TEXT,time_archived INTEGER);
    CREATE TABLE message(id TEXT PRIMARY KEY,session_id TEXT,time_created INTEGER,time_updated INTEGER,data TEXT);
    CREATE TABLE part(id TEXT PRIMARY KEY,message_id TEXT,session_id TEXT,time_created INTEGER,time_updated INTEGER,data TEXT);`);
  const session=db.prepare('INSERT INTO session VALUES (?,?,?,?,?,?)');
  const message=db.prepare('INSERT INTO message VALUES (?,?,?,?,?)');
  const part=db.prepare('INSERT INTO part VALUES (?,?,?,?,?,?)');
  return {
    add(id,info,at=now-minute,parent=null,archived=null){
      session.run(id,'/test/Example',id,at,parent,archived);
      if(info)message.run('msg_'+id,id,at,at,JSON.stringify(info));
    },
    tool(id,tool,status,at=now-minute){
      part.run('part_'+id,'msg_'+id,id,at,at,JSON.stringify({type:'tool',tool,state:{status,input:'hidden input'}}));
    }
  };
}
function modern(db){
  db.exec(`CREATE TABLE session_v2(id TEXT PRIMARY KEY,directory TEXT,title TEXT,time_updated INTEGER,
      parent_id TEXT,time_archived INTEGER,time_busy INTEGER,time_idle INTEGER,idle_outcome TEXT);
    CREATE TABLE session_message(id TEXT PRIMARY KEY,session_id TEXT,type TEXT,seq INTEGER,
      time_created INTEGER,time_updated INTEGER,data TEXT);
    CREATE TABLE session_part(message_id TEXT,session_id TEXT,ordinal INTEGER,type TEXT,
      time_created INTEGER,time_updated INTEGER,data TEXT);`);
  const insert=db.prepare('INSERT INTO session_v2 VALUES (?,?,?,?,NULL,NULL,?,?,?)');
  return (id,busy,idle,outcome)=>insert.run(id,'/test/Example',id,now,busy,idle,outcome);
}
const states=report=>Object.fromEntries(report.rows.map(x=>[x.label,x.state]));

test('v1 separates sessions in one directory, classifies tool loops and excludes stale, archived and child sessions',t=>{
  const {scan,db}=fixture(t);
  const {add,tool}=legacy(db);
  const assistant={role:'assistant',time:{created:now-minute,completed:now-minute}};
  add('finished',{...assistant,finish:'stop'});
  add('loop',{...assistant,finish:'tool-calls'});
  tool('loop','question','completed');
  add('ask',{role:'assistant'});
  tool('ask','question','running');
  add('shell',assistant);
  tool('shell','bash','running');
  add('abort',{...assistant,error:{message:'hidden error'}});
  add('limit',{...assistant,finish:'length'});
  add('stale',{role:'user'},now-16*minute);
  add('old',{role:'user'},now-25*60*minute);
  add('future',{role:'user'},now+2*minute);
  add('child',assistant,now,'parent');
  add('archived',assistant,now,null,now);
  add('empty',null);
  const report=scan();
  assert.deepEqual(report.warnings,[]);
  assert.deepEqual(states(report),{finished:'done',loop:'running',ask:'waiting',shell:'running',
    abort:'stopped',limit:'stopped',stale:'quiet',empty:'recent'});
  assert.ok(report.rows.every(r=>r.agent==='OpenCode' && r.group===hash('/test/Example') && r.project==='Example'));
  assert.equal(new Set(report.rows.map(x=>x.id)).size,8);
  assert.equal(report.rows.find(x=>x.label==='ask').waitAt,now-minute);
  assert.equal(report.rows.find(x=>x.label==='ask').waitKind,'input');
  assert.doesNotMatch(JSON.stringify(report),/hidden/);
  assert.equal(states(scan({quiet:20})).stale,'running');
  assert.equal(states(scan({hours:26})).old,'quiet');
  db.prepare('INSERT INTO message VALUES (?,?,?,?,?)').run('new','ask',now,now,'{"role":"assistant","finish":"stop"}');
  assert.equal(states(scan()).ask,'done');
});

test('v2 native busy and idle timestamps override old results and titles, with v1 deduplication',t=>{
  const {scan,db}=fixture(t);
  const {add}=legacy(db);
  add('duplicate',{role:'user'});
  add('migrated archive',{role:'user'});
  const put=modern(db);
  put('migrated archive',null,null,null);
  db.exec("UPDATE session_v2 SET time_archived=time_updated WHERE id='migrated archive'");
  put('duplicate',now-2*minute,now-minute,'succeeded');
  put('resumed',now,now-minute,'failed');
  put('cancelled',now-minute,now,'interrupted');
  put('failed',now-minute,now,'failed');
  put('unknown',null,null,null);
  put('ask',now-minute,null,null);
  put('too old',now-27*60*minute,now-26*60*minute,'succeeded');
  db.prepare('INSERT INTO session_message VALUES (?,?,?,?,?,?,?)')
    .run('message','ask','assistant',2,now-minute,now,'{"content":[]}');
  db.prepare('INSERT INTO session_part VALUES (?,?,?,?,?,?,?)').run('message','ask',0,'tool',now-minute,now,
    JSON.stringify({type:'tool',name:'question',state:{status:'running',input:{message:'hidden'}}}));
  const report=scan();
  assert.deepEqual(report.warnings,[]);
  assert.deepEqual(states(report),{duplicate:'done',resumed:'running',cancelled:'stopped',failed:'stopped',
    unknown:'recent',ask:'waiting'});
  assert.equal(report.rows.length,6);
  assert.equal(report.rows.find(r=>r.label==='duplicate').at,now-minute);
  assert.ok(scan({titles:false}).rows.every(r=>/^#[0-9a-f]{7}$/.test(r.label)));
  db.exec("UPDATE session_v2 SET time_idle="+now+",idle_outcome='succeeded' WHERE id='ask'");
  assert.equal(states(scan()).ask,'done');
  db.exec("UPDATE session_v2 SET time_busy="+(now+1)+" WHERE id='ask'");
  assert.equal(states(scan()).ask,'running');
});

test('transitional session_message schema resolves an idle session without a legacy message',t=>{
  const {scan,db}=fixture(t);
  legacy(db).add('projected',null);
  db.exec(`CREATE TABLE session_message(id TEXT PRIMARY KEY,session_id TEXT,type TEXT,seq INTEGER,
    time_created INTEGER,time_updated INTEGER,data TEXT)`);
  db.prepare('INSERT INTO session_message VALUES (?,?,?,?,?,?,?)')
    .run('msg','projected','assistant',1,now-minute,now,'{"finish":"stop"}');
  assert.deepEqual(states(scan()),{projected:'done'});
});

test('CLI discovers OpenCode without other agents and strips paths, session IDs and private payloads',t=>{
  const {dir,file,db}=fixture(t);
  const {add,tool}=legacy(db);
  const start=Date.now()-1000;
  add('private-session-id',{role:'assistant'},start);
  tool('private-session-id','question','running',start);
  db.exec("UPDATE session SET title='Review migration'");
  db.close();
  const result=spawnSync(process.execPath,['--no-warnings',path.resolve(__dirname,'../src/monitor.cjs')],{
    encoding:'utf8',timeout:10000,cwd:dir,
    env:{...process.env,HOME:dir,USERPROFILE:dir,OPENCODE_DB:file,XDG_DATA_HOME:dir,CODEX_HOME:dir,
      CLAUDE_CONFIG_DIR:dir,TURNPERCH_HOME:dir}
  });
  assert.ifError(result.error);
  assert.equal(result.status,0,result.stderr);
  assert.doesNotMatch(result.stdout,/private-session-id|hidden input|\/test\/|turnperch oc/);
  const report=JSON.parse(result.stdout);
  assert.equal(report.rows.length,1);
  assert.equal(report.rows[0].code,'OC01');
  assert.equal(report.rows[0].label,'Review migration');
  assert.equal(report.rows[0].state,'waiting');
});

test('live WAL reads committed activity, leaves the database untouched, and creates no sidecars on a closed WAL',t=>{
  const {dir,file,scan,db}=fixture(t);
  db.exec('PRAGMA journal_mode=WAL;');
  const {add}=legacy(db);
  add('first',{role:'user'});
  db.exec('BEGIN IMMEDIATE');
  add('next',{role:'user'});
  assert.deepEqual(states(scan()),{first:'running'});
  db.exec('COMMIT');
  assert.equal(scan().rows.length,2);
  db.close();
  const bytes=fs.readFileSync(file),names=fs.readdirSync(dir);
  assert.equal(scan({opencode:dir}).rows.length,2);
  assert.deepEqual(fs.readFileSync(file),bytes);
  assert.deepEqual(fs.readdirSync(dir),names);
});

test('default and overridden OpenCode discovery are isolated to a synthetic home',t=>{
  const {dir,file,db}=fixture(t);
  legacy(db).add('found',{role:'user'});
  db.close();
  const root=path.join(dir,'.local','share','opencode');
  fs.mkdirSync(root,{recursive:true});
  fs.renameSync(file,path.join(root,'opencode.db'));
  const previous={OPENCODE_DB:process.env.OPENCODE_DB,XDG_DATA_HOME:process.env.XDG_DATA_HOME};
  t.after(()=>{
    for(const [key,value] of Object.entries(previous))
      if(value===undefined)delete process.env[key];else process.env[key]=value;
  });
  delete process.env.OPENCODE_DB;
  delete process.env.XDG_DATA_HOME;
  assert.equal(scanOpenCode({home:dir,now}).rows.length,1);
  process.env.XDG_DATA_HOME=dir;
  assert.deepEqual(scanOpenCode({home:dir,now}),{rows:[],warnings:[]});
  fs.mkdirSync(path.join(dir,'opencode'));
  fs.renameSync(path.join(root,'opencode.db'),path.join(dir,'opencode','custom.db'));
  process.env.OPENCODE_DB='custom.db';
  assert.equal(scanOpenCode({home:dir,now}).rows.length,1);
  process.env.OPENCODE_DB=':memory:';
  assert.deepEqual(scanOpenCode({home:dir,now}),{rows:[],warnings:[]});
});

test('malformed metadata, locked and incompatible databases produce bounded, sanitized results',t=>{
  const {scan,db,dir,file}=fixture(t);
  assert.equal(scan().warnings.length,1);
  assert.deepEqual(scan({opencode:path.join(dir,'missing.db')}),{rows:[],warnings:[]});
  const {add}=legacy(db);
  add('malformed',{role:'user'});
  db.exec("UPDATE message SET data='hidden broken json'");
  add('valid',{role:'assistant',finish:'stop'});
  const report=scan();
  assert.deepEqual(states(report),{malformed:'recent',valid:'done'});
  assert.equal(report.warnings.length,1);
  assert.doesNotMatch(JSON.stringify(report),/hidden|turnperch oc/);
  db.exec('BEGIN EXCLUSIVE');
  assert.match(scan().warnings[0],/OpenCode/);
  db.exec('ROLLBACK');
  db.close();
  fs.writeFileSync(file,'hidden invalid SQLite');
  assert.equal(scan().rows.length,0);
  assert.doesNotMatch(scan().warnings.join(),/hidden|turnperch oc/);
});

test('limits scanning to the newest 150 distinct sessions',t=>{
  const {scan,db}=fixture(t);
  const {add}=legacy(db);
  db.exec('BEGIN');
  for(let i=0;i<155;i++)add('task'+i,{role:'user'},now-i);
  db.exec('COMMIT');
  const report=scan();
  assert.equal(report.rows.length,150);
  assert.equal(report.rows.at(-1).label,'task149');
  assert.match(report.warnings[0],/limit/);
});
