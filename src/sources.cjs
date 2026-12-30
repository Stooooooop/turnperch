'use strict';
const fs=require('node:fs'), path=require('node:path'), os=require('node:os');
const zlib=require('node:zlib');
const {base,apply,row,hash,clean}=require('./events.cjs');
const MB=1024**2;
const memo=new Map();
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
function transcript(file,stat,agent){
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
function list(dir,agent,depth,files,min,warn){
  let entries;
  try{entries=fs.readdirSync(dir,{withFileTypes:true});}
  catch(e){if(e.code!=='ENOENT')warn.add(agent+' · cannot read folder');return;}
  for(const item of entries){
    if(item.isSymbolicLink())continue;
    const name=path.join(dir,item.name);
    if(item.isDirectory() && depth>0 && item.name!=='subagents')list(name,agent,depth-1,files,min,warn);
    if(!item.isFile() || !/\.jsonl(\.zst)?$/.test(item.name) || item.name.startsWith('agent-'))continue;
    try{
      const stat=fs.statSync(name);
      if(stat.mtimeMs>=min)files.push({name,agent,stat});
    }catch{warn.add(agent+' · file unavailable');}
  }
}
function database(file,read){
  const {DatabaseSync}=require('node:sqlite');
  const db=new DatabaseSync(file,{readOnly:true,enableDoubleQuotedStringLiterals:false});
  try{return read(db);}finally{db.close();}
}
function work(home,min,now,warn){
  const file=path.join(home,'sqlite','codex.db');
  if(!fs.existsSync(file))return [];
  try{
    const found=database(file,db=>db.prepare(`SELECT thread_id,project_id,display_title,source_recency_at,chatgpt_async_status
      FROM local_thread_catalog WHERE conversation_origin='tpp' AND missing_candidate=0
      AND source_recency_at>=? ORDER BY source_recency_at DESC LIMIT 100`).all(min/1000));
    const names=new Map();
    const settings=path.join(home,'.codex-global-state.sqlite');
    if(found.length && fs.existsSync(settings))try{
      const sidebar=database(settings,db=>db.prepare("SELECT value FROM settings WHERE key='chatgpt-sidebar-state-v2'").all());
      for(const record of sidebar)for(const account of Object.values(JSON.parse(record.value)))
        for(const p of account.projects||[])if(p.id && p.name)names.set(p.id,clean(p.name));
    }catch{warn.add('Work · project names unavailable');}
    return found.filter(x=>x.source_recency_at*1000<now+60000).map(x=>{
      const id=hash('work:'+x.thread_id), group=hash(x.project_id||id);
      return {id,group,project:names.get(x.project_id) || 'Work · '+group.slice(0,5),agent:'ChatGPT Work',
        label:clean(x.display_title)||'#'+id.slice(0,7),at:Math.round(x.source_recency_at*1000),
        state:x.chatgpt_async_status===4?'unread':x.chatgpt_async_status===3?'running':'recent'};
    });
  }catch{warn.add('Work · catalog unavailable or unsupported');return [];}
}
function scan({now=Date.now(),hours=24,quiet=15,home=os.homedir(),
  codex=process.env.CODEX_HOME||path.join(home,'.codex'),claude=process.env.CLAUDE_CONFIG_DIR||path.join(home,'.claude'),
  includeWork=true}={}){
  const min=now-hours*3600000,files=[],warn=new Set(),rows=new Map();
  list(path.join(codex,'sessions'),'Codex',4,files,min,warn);
  list(path.join(claude,'projects'),'Claude Code',1,files,min,warn);
  files.sort((a,b)=>b.stat.mtimeMs-a.stat.mtimeMs);
  if(files.length>150)warn.add('Only the newest 150 log files were scanned');
  const live=new Set();
  for(const {name,stat,agent} of files.slice(0,150)){
    live.add(name);
    try{
      const parsed=transcript(name,stat,agent);
      if(parsed.bad)warn.add(agent+' · invalid records skipped');
      const r=row(parsed.s,name,now,quiet*60000);
      if(r && r.at>=min && (!rows.has(r.id)||rows.get(r.id).at<r.at))rows.set(r.id,r);
    }catch{warn.add(agent+' · unreadable, incomplete or oversized log');}
  }
  for(const file of memo.keys())if(!live.has(file))memo.delete(file);
  if(includeWork)for(const r of work(codex,min,now,warn))rows.set(r.id,r);
  return {rows:[...rows.values()],warnings:[...warn]};
}
module.exports={scan};
