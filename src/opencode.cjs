'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const {base,clean,hash,row}=require('./events.cjs');

// OpenCode resolves a relative OPENCODE_DB against its XDG data directory.
// Never look for a running server, parse auth.json or probe other databases.
function databaseFile(home,opencode){
  const root=path.join(process.env.XDG_DATA_HOME || path.join(home,'.local','share'),'opencode');
  const name=opencode ?? (process.env.OPENCODE_DB || 'opencode.db');
  if(!name || name===':memory:')return;
  if(/^[\\/]{2}|^[a-z]+:\/\//i.test(name) || /^[\\/]{2}/.test(root))throw Error();
  const file=path.resolve(opencode?'.':root,name);
  return fs.statSync(file).isDirectory()?path.join(file,'opencode.db'):file;
}

function open(file){
  const {DatabaseSync}=require('node:sqlite');
  if(!fs.statSync(file).isFile())throw Error();
  // Even a read-only SQLite connection can create -wal/-shm on a closed
  // WAL database. Only use immutable for a checkpointed, dormant WAL file.
  // A live writer needs SQLite's normal snapshot, including uncheckpointed rows.
  const fd=fs.openSync(file,'r'),header=Buffer.alloc(20);
  try{fs.readSync(fd,header,0,header.length,0);}finally{fs.closeSync(fd);}
  if(header[18]===2 && header[19]===2){
    if(!fs.existsSync(file+'-wal'))file=pathToFileURL(file).href+'?immutable=1';
    else if(!fs.existsSync(file+'-shm'))throw Error();
  }
  return new DatabaseSync(file,{readOnly:true,enableDoubleQuotedStringLiterals:false});
}

// Only extract status metadata in SQLite. Never return prompts, tool input,
// tool output, error bodies or whole message/part JSON to the JS process.
function readers(db,tables,v2){
  const messages=v2?'session_message':'message',parts=v2?'session_part':'part';
  if(!tables.has(messages))return {};
  const columns=db.prepare('PRAGMA table_info('+messages+')').all();
  const order=v2 && columns.some(c=>c.name==='seq')?'seq DESC':'time_created DESC,id DESC';
  const message=db.prepare(`SELECT id,time_created,time_updated,
    ${v2?'type':"json_extract(info,'$.role')"} AS role,
    json_extract(info,'$.finish') AS finish,json_extract(info,'$.outcome') AS outcome,
    json_extract(info,'$.time.completed') AS completed,json_type(info,'$.error') AS error,
    info IS NULL AS invalid FROM (
      SELECT id,time_created,time_updated,${v2?'type,':''}
        CASE WHEN length(CAST(data AS BLOB))<=1048576 AND json_valid(data) THEN data END AS info
      FROM ${messages} WHERE session_id=? ORDER BY ${order} LIMIT 1
    )`);
  const part=tables.has(parts)?db.prepare(`SELECT max(time_updated) AS updated,
    min(asked) AS waiting,count(asked) AS pending FROM (
      SELECT time_updated,CASE WHEN length(CAST(data AS BLOB))<=1048576 AND json_valid(data) THEN
        CASE WHEN json_extract(data,'$.type')='tool'
          AND json_extract(data,'$.${v2?'name':'tool'}')='question'
          AND json_extract(data,'$.state.status')='running' THEN time_created END END AS asked
      FROM ${parts} WHERE message_id=?
    )`):null;
  return {message,part};
}

function terminal(outcome){
  if(outcome==='succeeded')return 'done';
  if(outcome==='failed' || outcome==='interrupted')return 'stopped';
  return 'recent';
}
function activity(s,read,warn){
  const busy=s.busy && s.busy>(s.idle||0);
  if(s.idle && !busy)return {at:s.idle,state:terminal(s.outcome)};
  const m=read.message?.get(s.id) || read.fallback?.get(s.id);
  if(!m)return {at:s.updated,state:busy?'running':'recent'};
  const at=Math.max(m.time_created,m.time_updated,s.busy||0,Number(m.completed)||0);
  if(m.invalid){
    warn.add('OpenCode · invalid or oversized message metadata');
    return {at,state:busy?'running':'recent'};
  }
  if(m.role==='idle' && !busy)return {at,state:terminal(m.outcome)};
  if(m.role!=='assistant')return {at,state:busy || m.role==='user'?'running':'recent',
    startedAt:m.role==='user'?m.time_created:undefined};
  if(busy && m.time_created<s.busy)return {at:s.busy,state:'running'};
  if(!busy){
    if((m.error && m.error!=='null') || ['length','content-filter','error'].includes(m.finish))
      return {at,state:'stopped'};
    // A completed model call can still be in the middle of a tool loop.
    if(m.finish==='stop')return {at,state:'done'};
  }
  const part=read.part?.get(m.id);
  const waitAt=part?.waiting;
  return {at:Math.max(at,part?.updated||0),waitAt,questions:part?.pending,state:waitAt?'waiting':'running'};
}

function scanOpenCode({home=os.homedir(),now=Date.now(),hours=24,quiet=15,opencode,titles=true}={}){
  const rows=new Map(),warn=new Set(),min=now-hours*3600000;
  let db;
  try{
    const file=databaseFile(home,opencode);
    if(!file)return {rows:[],warnings:[]};
    db=open(file);
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=75; BEGIN');
    const deadline=performance.now()+350;
    const tables=new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(x=>x.name));
    if(!tables.has('session_v2') && !tables.has('session'))throw Error();
    // During migration the same session can exist in both projections.
    const seen=new Set();
    for(const table of ['session_v2','session']){
      if(!tables.has(table))continue;
      const v2=table==='session_v2';
      const fields=new Set(db.prepare('PRAGMA table_info('+table+')').all().map(x=>x.name));
      const col=name=>fields.has(name)?name:'NULL';
      // An archived v2 session must not reappear via its old v1 copy.
      const migrated=!v2 && tables.has('session_v2')?'AND NOT EXISTS (SELECT 1 FROM session_v2 m WHERE m.id=session.id)':'';
      const sessions=db.prepare(`SELECT id,directory,${titles && fields.has('title')?'substr(title,1,60)':'NULL'} AS title,
        ${col('time_busy')} AS busy,${col('time_idle')} AS idle,${col('idle_outcome')} AS outcome,
        max(time_updated,coalesce(${col('time_busy')},0),coalesce(${col('time_idle')},0)) AS updated
        FROM ${table} WHERE ${col('parent_id')} IS NULL AND ${col('time_archived')} IS NULL
        ${migrated} AND updated BETWEEN ? AND ? ORDER BY updated DESC LIMIT 151`).all(min,now+60000);
      if(!sessions.length)continue;
      const read=readers(db,tables,v2);
      // v1.16 had a session_message projection before session_v2 existed.
      if(!v2 && !tables.has('session_v2'))read.fallback=readers(db,tables,true).message;
      if(!read.message && !read.fallback && !fields.has('time_busy'))warn.add('OpenCode · activity details unavailable');
      for(const s of sessions){
        if(!s.id || seen.has(s.id))continue;
        if(seen.size>=150 || performance.now()>deadline){
          warn.add('OpenCode · scan limit reached');
          break;
        }
        seen.add(s.id);
        const state=activity(s,read,warn);
        if(state.at<min)continue;
        const session={...base('OpenCode'),id:s.id,cwd:clean(s.directory,2048),
          label:clean(s.title)||'#'+hash('OpenCode:'+s.id).slice(0,7),...state};
        if(state.state==='running' && s.busy>(s.idle||0))session.startedAt=s.busy;
        if(state.waitAt)for(let i=0;i<Math.min(state.questions,100);i++)
          session.pending.set(i,{kind:'input',at:state.waitAt});
        const r=row(session,file,now,quiet*60000);
        if(r)rows.set(r.id,r);
      }
    }
  }catch(e){
    if(e.code!=='ENOENT')warn.add('OpenCode · database busy, unavailable or unsupported');
  }finally{db?.close();}
  return {rows:[...rows.values()],warnings:[...warn]};
}
module.exports={scanOpenCode};
