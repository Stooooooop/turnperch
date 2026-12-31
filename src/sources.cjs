'use strict';
const fs=require('node:fs'), path=require('node:path'), os=require('node:os');
const zlib=require('node:zlib');
const {base,apply,row,hash,clean,clientOrigin}=require('./events.cjs');
const {attach,reconcileWork}=require('./jump.cjs');
const MB=1024**2;
// A poll may call scan() once per source. Evict stale files only in the
// roots that participated, and bound inactive roots after settings change.
const roots=new Map();
function cacheFor(agent,dir){
  const key=agent+'\0'+path.resolve(dir);
  const memo=roots.get(key)||new Map();
  roots.delete(key);
  roots.set(key,memo);
  // Allow all 16 optional directories plus the default transcript roots.
  if(roots.size>24)roots.delete(roots.keys().next().value);
  return memo;
}
function readBlock(fd,start,length){
  const block=Buffer.alloc(length);
  if(fs.readSync(fd,block,0,length,start)!==length)throw Error('changed');
  return block;
}
// An agent may replace a transcript in place with a larger file. Check both
// ends of the already parsed range, without retaining any transcript bytes.
function checkpoint(fd,offset){
  const n=Math.min(512,offset);
  return hash(readBlock(fd,0,n))+hash(readBlock(fd,offset-n,n));
}
function transcript(file,stat,agent,memo){
  const zip=file.endsWith('.zst');
  let cache=memo.get(file);
  if(cache && cache.ino===stat.ino && cache.size===stat.size && cache.time===stat.mtimeMs)return cache;
  if(stat.size>96*MB)throw Error('size');
  const fd=fs.openSync(file,'r');
  try{
    const append=cache && !zip && cache.ino===stat.ino && stat.size>cache.size &&
      checkpoint(fd,cache.offset)===cache.checkpoint;
    if(!append)cache={s:base(agent),offset:0,bad:0};
    const buf=readBlock(fd,cache.offset,stat.size-cache.offset);
    const data=zip?zlib.zstdDecompressSync(buf,{maxOutputLength:192*MB}):buf;
    // On a subsequent append, reread the incomplete line from its byte offset.
    const offset=zip?stat.size:cache.offset+data.lastIndexOf(10)+1;
    const check=zip?null:checkpoint(fd,offset);
    let pos=0;
    for(let end;(end=data.indexOf(10,pos))>=0;pos=end+1){
      const line=data.toString('utf8',pos,end);
      if(!line.trim())continue;
      try{apply(cache.s,JSON.parse(line));}catch{cache.bad++;}
    }
    if(zip && pos<data.length){
      try{apply(cache.s,JSON.parse(data.toString('utf8',pos)));}catch{cache.bad++;}
    }
    Object.assign(cache,{size:stat.size,time:stat.mtimeMs,ino:stat.ino,offset,checkpoint:check});
    memo.set(file,cache);
    return cache;
  }finally{fs.closeSync(fd);}
}
function list(dir,agent,depth,files,min,warn,scope){
  let entries;
  try{entries=fs.readdirSync(dir,{withFileTypes:true});}
  catch(e){if(e.code!=='ENOENT')warn.add(agent+' · cannot read folder');return;}
  for(const item of entries){
    if(item.isSymbolicLink())continue;
    const name=path.join(dir,item.name);
    if(item.isDirectory() && depth>0 && item.name!=='subagents')list(name,agent,depth-1,files,min,warn,scope);
    if(!item.isFile() || !/\.jsonl(\.zst)?$/.test(item.name) || item.name.startsWith('agent-'))continue;
    try{
      const stat=fs.statSync(name);
      if(stat.mtimeMs>=min)files.push({name,agent,stat,scope});
    }catch{warn.add(agent+' · file unavailable');}
  }
}
function database(file,read){
  const {DatabaseSync}=require('node:sqlite');
  const db=new DatabaseSync(file,{readOnly:true,enableDoubleQuotedStringLiterals:false});
  try{return read(db);}finally{db.close();}
}
// "title", "preview" and "first_user_message" can all contain the user's
// opening prompt. Only use the dedicated name fields, never those fallbacks.
function codexNames(root,ids,rows,warn){
  const names=new Map();
  if(!ids.size)return names;
  try{
    const latest=fs.readdirSync(root,{withFileTypes:true})
      .filter(x=>x.isFile() && /^state_\d+\.sqlite$/.test(x.name))
      .map(x=>x.name).sort((a,b)=>parseInt(b.slice(6))-parseInt(a.slice(6)))[0];
    if(latest)database(path.join(root,latest),db=>{
      const cols=db.prepare("PRAGMA table_info(threads)").all().map(col=>col.name);
      const fields=['name','originator','source'].filter(field=>cols.includes(field));
      if(!cols.includes('id') || !fields.length)return;
      const bind=Array(ids.size).fill('?').join(',');
      for(const entry of db.prepare(`SELECT id,${fields.join(',')} FROM threads WHERE id IN (${bind})`).all(...ids.keys())){
        const name=clean(entry.name),id=ids.get(entry.id),r=rows.get(id);
        if(name)names.set(id,name);
        if(r?.origin==='unknown')r.origin=clientOrigin(entry.originator,entry.source);
      }
    });
  }catch{warn.add('Codex · session names unavailable');}
  if(names.size===ids.size)return names;
  try{
    const file=path.join(root,'session_index.jsonl');
    const stat=fs.lstatSync(file);
    if(!stat.isFile())return names;
    // Newest entries win. Bound work on large indexes and skip a partial
    // first record when reading a suffix. A partial append is retried next scan.
    const offset=Math.max(0,stat.size-4*MB),fd=fs.openSync(file,'r');
    const aliases=new Map();
    try{
      const lines=readBlock(fd,offset,stat.size-offset).toString('utf8').split('\n');
      if(offset)lines.shift();
      for(const line of lines){
        if(!line.trim())continue;
        try{
          const item=JSON.parse(line),key=ids.get(item?.id);
          if(key && !names.has(key))aliases.set(key,clean(item.thread_name));
        }catch{/* Skip unknown or incomplete index records. */}
      }
    }finally{fs.closeSync(fd);}
    for(const [key,value] of aliases)if(value)names.set(key,value);
  }catch(e){if(e.code!=='ENOENT')warn.add('Codex · name index unavailable');}
  return names;
}
function work(home,file,min,now,warn){
  if(!fs.existsSync(file))return [];
  try{
    const found=database(file,db=>{
      // Older catalogs have no host/source columns. When present they must agree
      // with the Work origin, even if a custom database supplies this entry.
      const cols=db.prepare('PRAGMA table_info(local_thread_catalog)').all().map(c=>c.name);
      const extra=['host_id','source_kind'].filter(c=>cols.includes(c)).map(c=>','+c).join('');
      return db.prepare(`SELECT thread_id,project_id,display_title,source_recency_at,chatgpt_async_status${extra}
        FROM local_thread_catalog WHERE conversation_origin='tpp' AND missing_candidate=0
        AND source_recency_at>=? ORDER BY source_recency_at DESC LIMIT 100`).all(min/1000);
    });
    const names=new Map();
    const settings=path.join(home,'.codex-global-state.sqlite');
    if(found.length && fs.existsSync(settings))try{
      const sidebar=database(settings,db=>db.prepare("SELECT value FROM settings WHERE key='chatgpt-sidebar-state-v2'").all());
      for(const record of sidebar)for(const account of Object.values(JSON.parse(record.value)))
        for(const p of account.projects||[])if(p.id && p.name)names.set(p.id,clean(p.name));
    }catch{warn.add('Work · project names unavailable');}
    return found.filter(x=>clean(x.thread_id) && x.source_recency_at*1000<now+60000).map(x=>{
      const id=hash('work:'+x.thread_id), group=hash(x.project_id||id);
      const ambiguous=('source_kind' in x && x.source_kind!=='chatgpt') ||
        ('host_id' in x && (typeof x.host_id!=='string' || !/^chatgpt:\S+$/.test(x.host_id)));
      return attach({id,group,project:names.get(x.project_id) || 'Work · '+group.slice(0,5),agent:'ChatGPT Work',origin:'desktop',
        label:clean(x.display_title)||'#'+id.slice(0,7),at:Math.round(x.source_recency_at*1000),
        state:x.chatgpt_async_status===4?'unread':x.chatgpt_async_status===3?'running':'recent'},
        {thread:x.thread_id,project:x.project_id,host:x.host_id?hash(x.host_id):'',ambiguous});
    });
  }catch{warn.add('Work · catalog unavailable or unsupported');return [];}
}
// Match local Claude runtime markers only to known transcript IDs. Their
// presence alone is not proof of activity. Never inspect process arguments.
function claudeStatus(root,rows,now,quiet,warn){
  const dir=path.join(root,'sessions');
  let files;
  try{files=fs.readdirSync(dir,{withFileTypes:true});}
  catch(e){if(e.code!=='ENOENT')warn.add('Claude Code · runtime status unavailable');return;}
  for(const entry of files.filter(x=>x.isFile() && /^\d+\.json$/.test(x.name)).slice(0,200)){
    try{
      const file=path.join(dir,entry.name);
      if(fs.statSync(file).size>65536)continue;
      const live=JSON.parse(fs.readFileSync(file,'utf8'));
      if(!live?.sessionId)continue;
      const id=hash('Claude Code:'+clean(live.sessionId,150)),r=rows.get(id);
      if(!r || r.agent!=='Claude Code')continue;
      if(r.binding && String(live.pid)===entry.name.slice(0,-5))r.binding.markers.push({file,pid:live.pid});
      const stamp=Number(live.statusUpdatedAt || live.updatedAt);
      if(!Number.isFinite(stamp) || stamp>now+60000 || stamp<r.at)continue;
      const origin=clientOrigin(live.entrypoint);
      if(origin!=='unknown')r.origin=origin;
      if(live.status==='waiting' && r.state!=='waiting'){
        r.state='waiting';r.waitAt=stamp;r.at=stamp;r.since=stamp;delete r.estimated;delete r.stale;r.pendingCount=1;
        r.waitKind=live.waitingFor==='permission prompt'?'approval':'input';
        delete r.lostSignal;
      }else if(live.status==='busy' && r.state==='quiet' && now-stamp<=quiet*60000){
        r.state='running';r.at=stamp;delete r.lostSignal;delete r.stale;
      }
    }catch{/* The CLI may replace or remove a marker during a scan. */}
  }
}
function scan({now=Date.now(),hours=24,quiet=15,home=os.homedir(),
  codex=process.env.CODEX_HOME||path.join(home,'.codex'),claude=process.env.CLAUDE_CONFIG_DIR||path.join(home,'.claude'),
  includeCodex=true,includeClaude=true,includeWork=true,
  codexLogs=path.join(codex,'sessions'),claudeLogs=path.join(claude,'projects'),
  workDB=path.join(codex,'sqlite','codex.db'),claudeDesktop}={}){
  const min=now-hours*3600000,files=[],warn=new Set(),rows=new Map(),scopes=[];
  function collect(dir,agent,depth,desktop=false){
    const scope={memo:cacheFor(agent,dir),live:new Set(),desktop};
    scopes.push(scope);
    list(dir,agent,depth,files,min,warn,scope);
  }
  if(includeCodex)collect(codexLogs,'Codex',4);
  if(includeClaude)collect(claudeLogs,'Claude Code',1);
  // Only actual transcript records count as activity. Desktop schedules,
  // cache files and account metadata must never create extra sessions.
  if(claudeDesktop)collect(claudeDesktop,'Claude Code',4,true);
  files.sort((a,b)=>b.stat.mtimeMs-a.stat.mtimeMs);
  if(files.length>150)warn.add('Only the newest 150 log files were scanned');
  const codexIds=new Map();
  for(const {name,stat,agent,scope} of files.slice(0,150)){
    scope.live.add(name);
    try{
      const parsed=transcript(name,stat,agent,scope.memo);
      if(parsed.bad)warn.add(agent+' · invalid records skipped');
      const r=row(parsed.s,name,now,quiet*60000);
      if(!r || r.at<min)continue;
      if(scope.desktop && r.origin==='unknown' && parsed.s.id)r.origin='desktop';
      const prior=rows.get(r.id);
      attach(r,{thread:parsed.s.id,log:name,markers:[]});
      if(!prior || prior.at<r.at || (r.at===prior.at && prior.origin==='unknown' && r.origin!=='unknown')){
        rows.set(r.id,r);
        if(agent==='Codex' && parsed.s.id)codexIds.set(parsed.s.id,r.id);
      }
    }catch{warn.add(agent+' · unreadable, incomplete or oversized log');}
  }
  for(const {memo,live} of scopes)for(const file of memo.keys())if(!live.has(file))memo.delete(file);
  if(includeCodex)for(const [id,name] of codexNames(codex,codexIds,rows,warn))rows.get(id).label=name;
  if(includeClaude && [...rows.values()].some(r=>r.agent==='Claude Code'))claudeStatus(claude,rows,now,quiet,warn);
  // Work may report the same thread from multiple hosts. Its catalog query
  // returns newest first, so an older duplicate must not mask a running turn.
  if(includeWork)for(const r of work(codex,workDB,min,now,warn)){
    const prior=rows.get(r.id);
    if(prior)reconcileWork(prior,r);
    else rows.set(r.id,r);
  }
  return {rows:[...rows.values()],warnings:[...warn]};
}
module.exports={scan};
