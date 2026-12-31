'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {fileURLToPath,pathToFileURL}=require('node:url');
const {base,row,clean,hash}=require('./events.cjs');
const {attach}=require('./jump.cjs');

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const agent='Antigravity',indexName='conversation_summaries.db';
// Numeric Cortex enums in the local 2.43 desktop and agy schemas. Unknown
// values are not evidence of a successful turn or a request for approval.
const step={done:3,canceled:6,error:7,waiting:9,interrupted:12};
const type={planner:15,error:17,command:21,question:138};
const source={client:1,subagent:16,cli:17,vscode:22};

function open(file){
  const {DatabaseSync}=require('node:sqlite');
  if(!path.isAbsolute(file)||/^[\\/]{2}/.test(file)||!fs.lstatSync(file).isFile())throw Error();
  // A read-only connection can still create sidecars. Read a checkpointed
  // WAL file as immutable, but never apply that shortcut to a live WAL.
  const fd=fs.openSync(file,'r'),header=Buffer.alloc(20);
  try{fs.readSync(fd,header,0,header.length,0);}finally{fs.closeSync(fd);}
  if(header[18]===2 && header[19]===2){
    if(!fs.existsSync(file+'-wal'))file=pathToFileURL(file).href+'?immutable=1';
    else if(!fs.existsSync(file+'-shm'))throw Error();
  }
  const db=new DatabaseSync(file,{readOnly:true,enableDoubleQuotedStringLiterals:false});
  try{
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=35; BEGIN');
    return db;
  }catch(e){db.close();throw e;}
}

// Keep a single snapshot per store. Only fetch labels, project, workspace and
// activity for winners whose channel is enabled. The CLI index can contain
// desktop mirrors, and the desktop store can contain live agy conversations.
function summaries(db,min,max,titles,idsOnly){
  const tables=new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(t=>t.name));
  if(!tables.has('conversation_summaries'))throw Error();
  const fields=new Set(db.prepare('PRAGMA table_info(conversation_summaries)').all().map(c=>c.name));
  const col=name=>fields.has(name)?name:'NULL';
  const select=`SELECT conversation_id AS thread, last_modified_time AS modified,
    ${col('app_data_dir')} AS owner ${idsOnly?'':`,${col('step_count')} AS steps,${col('source')} AS source`}
    FROM conversation_summaries AS s
    WHERE coalesce(${col('nesting_depth')},0)=0 AND coalesce(${col('parent_conversation_id')},'')=''
    ${tables.has('conversation_parents')?"AND NOT EXISTS (SELECT 1 FROM conversation_parents p WHERE p.conversation_id=s.conversation_id COLLATE NOCASE AND p.parent_id<>'')":''}
    AND julianday(last_modified_time) BETWEEN julianday(?,'unixepoch') AND julianday(?,'unixepoch')`;
  const list=db.prepare(select+' ORDER BY last_modified_time DESC LIMIT 151').all(min/1000,max/1000);
  const overlap=ids=>db.prepare(select+' AND lower(conversation_id) IN ('+ids.map(()=>'?').join(',')+')')
    .all(min/1000,max/1000,...ids);
  // No preview, raw_summary, search index or message content.
  const load=idsOnly?null:db.prepare(`SELECT
    ${titles?'substr('+col('title')+',1,80)':'NULL'} AS name,
    substr(${col('workspace_uris')},1,8192) AS workspaces,
    substr(${col('project_id')},1,160) AS project,
    ${col('last_user_input_time')} AS input, ${col('status')} AS status,
    ${col('not_fully_idle')} AS busy, ${col('killed')} AS killed
    FROM conversation_summaries WHERE conversation_id=? COLLATE BINARY AND last_modified_time=?`);
  return {list,load,overlap};
}

// Resolve case-preserving filenames on both case-sensitive and insensitive
// volumes. Two files for one UUID on a case-sensitive volume are ambiguous.
function localFile(cache,dir,thread,suffix){
  if(!cache.has(dir)){
    const names=new Map();
    try{
      if(!fs.lstatSync(dir).isDirectory())throw Error();
      for(const name of fs.readdirSync(dir)){
        if(!name.endsWith(suffix) || !uuid.test(name.slice(0,-suffix.length)))continue;
        const key=name.toLowerCase();
        names.set(key,names.has(key)?null:name);
      }
    }catch(e){if(e.code!=='ENOENT')throw e;}
    cache.set(dir,names);
  }
  const name=cache.get(dir).get(thread+suffix);
  if(name===null)throw Object.assign(Error(),{code:'CONFLICT'});
  return path.join(dir,name||thread+suffix);
}

// A stale planner response from an earlier turn is not a new completion.
function latest(file,s,enabled){
  const db=open(file);
  try{
    const meta=db.prepare('SELECT cascade_id, source FROM trajectory_meta LIMIT 2').all();
    if(meta.length!==1 || typeof meta[0].cascade_id!=='string' || meta[0].cascade_id.toLowerCase()!==s.thread)
      throw Object.assign(Error(),{code:'CONFLICT'});
    const origin=originOf(s,meta[0].source);
    if(!enabled.has(origin))return {origin};
    try{
      const last=db.prepare('SELECT idx, step_type AS type, status FROM steps ORDER BY idx DESC LIMIT 1').get();
      return {origin,last:last && last.idx+1===s.steps?last:null};
    }catch{return {origin,stepIssue:'unavailable'};}
  }finally{db.close();}
}

function workspace(uris){
  try{
    const list=JSON.parse(uris);
    if(!Array.isArray(list)||list.length!==1||typeof list[0]!=='string')return '';
    const url=new URL(list[0]);
    if(url.protocol!=='file:' || url.host || url.search || url.hash)return '';
    const dir=fileURLToPath(url);
    if(path.isAbsolute(dir) && !/^[\\/]{2}|[\0\r\n]/.test(dir) && dir!==path.parse(dir).root)return dir;
  }catch{}
  return '';
}

// Some clients share the same index and project. Use explicit trajectory
// metadata ahead of the owning data directory, never the title or workspace.
function originOf(s,code){
  const tag=String(s.source??'').toUpperCase().replace(/^CORTEX_TRAJECTORY_SOURCE_/,'').replace(/\.0+$/,'');
  const matches=(n,key)=>code===n || tag===String(n) || tag===key;
  if(matches(source.subagent,'SUBAGENT'))return;
  const cli=matches(source.cli,'CLI'),ide=matches(source.vscode,'VSCODE') || s.owner==='antigravity-ide';
  const client=matches(source.client,'CASCADE_CLIENT');
  if(cli && ide || client && (ide || cli && s.channel==='desktop'))return 'unknown';
  if(cli)return 'terminal';
  if(ide)return 'ide';
  if(client)return s.channel;
  if(code!=null || tag)return 'unknown';
  return ['antigravity','antigravity-cli'].includes(s.owner)?s.channel:'unknown';
}

function activity(s,last){
  const state=String(s.status||'').replace(/^CASCADE_RUN_STATUS_/,'').replace(/\.0+$/,'');
  if(s.killed===1)return 'stopped';
  if(last?.status===step.waiting && [type.question,type.command].includes(last.type))return 'waiting';
  if(['RUNNING','BUSY','2','4'].includes(state))return 'running';
  if(!['IDLE','1'].includes(state) || s.busy || !last)return 'recent';
  if(last.type===type.error || [step.error,step.canceled,step.interrupted].includes(last.status))return 'stopped';
  return last.type===type.planner && last.status===step.done?'done':'recent';
}

function scanAntigravity({home=os.homedir(),now=Date.now(),hours=24,quiet=15,titles=true,enabledOrigins,
  desktopDB=path.join(home,'.gemini','antigravity',indexName),
  terminalDB=path.join(home,'.gemini','antigravity-cli',indexName)}={}){
  const rows=[],warnings=new Set(),min=now-hours*3600000,max=now+60000;
  const warn=reason=>warnings.add(agent+' · '+reason);
  const enabled=new Set(enabledOrigins??[...(desktopDB?['desktop','ide','unknown']:[]),...(terminalDB?['terminal']:[])]);
  const files=[],issues=new Set(),omitted=[],cache=new Map(),connections=[];
  if(enabled.size){
    files.push([desktopDB||path.join(home,'.gemini','antigravity',indexName),'desktop']);
    const cli=terminalDB||path.join(home,'.gemini','antigravity-cli',indexName);
    if(cli!==files[0][0])files.push([cli,'terminal']);
  }
  const indexIssue=channel=>{
    issues.add(channel);
    warn('index busy, unavailable or unsupported');
  };
  const winners=new Map(),detected=new Set(),filtered=[],truncated=[];
  function consider(s,{file,channel,load}){
    if(typeof s.thread!=='string'||!uuid.test(s.thread))return;
    const owner=clean(s.owner,2048).split(/[\\/]/).filter(Boolean).pop();
    if(owner==='antigravity' && channel==='terminal' || owner==='antigravity-cli' && channel==='desktop')return;
    const at=Date.parse(s.modified);
    if(!Number.isFinite(at)||at<min||at>max)return;
    const thread=s.thread.toLowerCase(),old=winners.get(thread);
    // SQLite timestamps can be more precise than JavaScript dates.
    const subms=(String(s.modified).match(/\.(\d+)/)?.[1]||'').padEnd(9,'0').slice(3,9);
    if(old && (old.at>at || old.at===at && old.subms>subms))return;
    if(old && old.at===at && old.subms===subms){
      old.tied=true;
      if(!load || !enabled.has(channel) || !enabled.has(old.channel)){
        old.load=null;
        if(!enabled.has(channel))old.channel=channel;
      }
      return;
    }
    winners.set(thread,{...s,raw:s.thread,thread,at,subms,owner,channel,load,root:path.dirname(file)});
  }
  try{
    for(const [file,channel] of files){
      try{
        const db=open(file);
        connections.push(db);
        const {list,load,overlap}=summaries(db,min,max,titles,channel==='terminal'&&!enabled.has('terminal'));
        const store={file,channel,load,overlap};
        if(list.length>150){warn('scan limit reached');truncated.push(store);}
        for(const s of list.slice(0,150))consider(s,store);
      }catch(e){if(e.code!=='ENOENT')indexIssue(channel);}
    }
    // A busy disabled channel must still veto stale birds in the other store
    // beyond its top 150. Look up only IDs already selected for display.
    for(const store of truncated){
      const ids=[...winners.values()].filter(s=>s.channel!==store.channel).map(s=>s.thread);
      if(!ids.length)continue;
      try{for(const s of store.overlap(ids))consider(s,store);}
      catch{indexIssue(store.channel);}
    }
    const deadline=performance.now()+350;
    for(const s of [...winners.values()].sort((a,b)=>b.at-a.at)){
      const identity={id:hash(agent+':'+s.thread),store:s.channel,at:s.at};
      if(!s.load){filtered.push(identity);continue;}
      if(rows.length>=150 || performance.now()>deadline){warn('scan limit reached');break;}
      let log,lock,last,origin,stepIssue,ambiguous=!!s.tied;
      try{
        log=localFile(cache,path.join(s.root,'conversations'),s.thread,'.db');
        ({origin,last,stepIssue}=latest(log,s,enabled));
      }catch(e){
        stepIssue=e.code==='ENOENT'?'missing':e.code==='CONFLICT'?'mismatch':'unavailable';
        origin=originOf(s);
      }
      if(stepIssue){
        if(stepIssue!=='missing')warn('step metadata unavailable');
        ambiguous=true;
      }
      if(origin)detected.add(origin);
      if(!enabled.has(origin)){
        if(stepIssue && origin)omitted.push({...identity,steps:s.steps,stepIssue});
        else if(origin)filtered.push(identity);
        continue;
      }
      try{
        const fields=s.load.get(s.raw,s.modified);
        if(!fields)throw Error();
        Object.assign(s,fields);
      }catch{indexIssue(s.channel);continue;}
      try{lock=localFile(cache,path.join(s.root,'presence'),s.thread,'.lock');}
      catch{ambiguous=true;warn('presence metadata unavailable');}
      const session={...base(agent),id:s.thread,at:s.at,origin,cwd:workspace(s.workspaces),
        label:clean(s.name)||'#'+hash(agent+':'+s.thread).slice(0,7),state:activity(s,last)};
      if(session.state==='waiting'){
        session.waitAt=s.at;
        session.pending.set('step',{kind:last.type===type.question?'input':'approval',at:s.at});
      }
      const start=Date.parse(s.input);
      if(session.state==='running' && start>0 && start<=s.at)session.startedAt=start;
      const r=row(session,log,now,quiet*60000);
      if(!r)continue;
      if(!r.cwd && s.project){
        r.group=hash(agent+':project:'+s.project);
        r.project=agent+' · '+r.group.slice(0,5);
      }
      rows.push(attach(r,{thread:s.thread,project:s.project,log,lock,ambiguous,store:s.channel,steps:s.steps,stepIssue}));
    }
  }finally{for(const db of connections)db.close();}
  if(issues.size)for(const r of rows)r.binding.indexIssue=true;
  return Object.defineProperties({rows,warnings:[...warnings]},{
    agIssues:{value:[...issues]},agOmitted:{value:omitted},agFiltered:{value:filtered},agDetected:{value:[...detected]}
  });
}
module.exports={scanAntigravity};
