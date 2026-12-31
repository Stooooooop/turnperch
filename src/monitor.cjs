'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {randomUUID}=require('node:crypto');
const {spawn}=require('node:child_process');
const {discover:observe,Registry}=require('./discovery.cjs');
const {hash,clean}=require('./events.cjs');
const {destination,kind,routeKey}=require('./jump.cjs');
const needs=new Set(['waiting','unread','done','stopped']);
const rank={waiting:0,unread:1,done:2,stopped:3,running:4,quiet:5,recent:6};
const missedScanWindow=5*60000;
function shortName(r){
  // Use only the same display metadata the panel already has. A generated
  // session suffix is less useful than the project alongside a bird code.
  let label=clean(r.label).replace(/\s+/g,' ');
  if(/^#[\w-]{1,7}$/.test(label))label='';
  // Prefer "export tests" to a clipped title containing just "Update".
  if(label.length>12)label=label.replace(/^(?:update|review|check|confirm|compare|build|create|fix|run) /i,'');
  const name=(clean(r.alias)||label||clean(r.project)||r.code).replace(/\s+/g,' ');
  if(/[^\x20-\x7e]/.test(name))return Array.from(name).slice(0,8).join('').trimEnd();
  const clipped=name.slice(0,12);
  const space=clipped.lastIndexOf(' ');
  return (name.length>12 && name[12]!==' ' && space>=6?clipped.slice(0,space):clipped).trimEnd();
}
function timing(r,now){
  const active=r.state==='running' || r.state==='waiting' || r.state==='quiet';
  if(!active || r.manual){r.since=r.at;return;}
  const since=r.since ?? r.waitAt;
  if(Number.isFinite(since) && since>0 && since<=r.at)r.since=since;
  else {r.since=r.at;r.estimated=true;}
  if(r.state==='quiet' || now-r.at>15*60000)r.stale=true;
}
function example(now){
  return [
    ['Atlas','Claude Code','Confirm migration','waiting',2],
    ['Papertrail','Codex','Update export tests','done',4],
    ['Atlas','Codex','Index docs','running',1],
    ['Northwind','OpenCode','Compare release notes','running',3],
    ['Cedar','Codex','Check imports','quiet',23],
    ['Atlas','Codex','Run billing tests','running',2],
  ].map(([project,agent,label,state,ago],i)=>({project,group:project,id:'sample'+i,agent,label,state,
    origin:['terminal','ide','terminal','unknown','desktop','desktop'][i],at:now-ago*60000}));
}
function load(file){
  if(!file || !fs.existsSync(file))return {marks:{},work:{},manual:[]};
  const data=JSON.parse(fs.readFileSync(file,'utf8'));
  const map=value=>value && typeof value==='object' && !Array.isArray(value);
  if(!map(data?.marks) || !map(data.work) || !Array.isArray(data.manual) ||
    Object.values(data.marks).some(stamp=>typeof stamp!=='string') ||
    Object.values(data.work).some(item=>!Number.isFinite(item?.at)) ||
    data.manual.some(r=>!r?.manual || r.agent!=='Manual' || !clean(r.project) || !clean(r.id) ||
      !clean(r.group) || !Number.isFinite(r.at) || !['running','waiting','done','stopped'].includes(r.state)))
    throw Error('Invalid local state');
  if(data.birds!==undefined && (!map(data.birds) || Object.values(data.birds).some(b=>
    !Number.isFinite(b?.at) || !/^[A-Z]{2}[0-9]{2,}$/.test(b.code) ||
    (b.alias!==undefined && typeof b.alias!=='string') ||
    (b.tracked!==undefined && typeof b.tracked!=='boolean'))))throw Error('Invalid bird registry');
  return data;
}
class Board{
  constructor(file,{hours=24}={}){
    this.hours=hours;
    this.agSnapshots=new Map();
    this.agHidden=new Map();
    this.destinations=new Map();
    this.file=file;
    this.data=load(file);
    this.data.birds ??= {};
    this.previous=null;
    // Notification history is separate from the bounded display cache.
    this.signals=new Map();
    this.paths=new Map();
    this.first=Date.now();
  }
  persist(){
    if(!this.file)return;
    const json=JSON.stringify(this.data);
    if(json===this.last)return;
    fs.mkdirSync(path.dirname(this.file),{recursive:true,mode:0o700});
    const tmp=this.file+'.'+randomUUID()+'.tmp';
    fs.writeFileSync(tmp,json,{mode:0o600,flag:'wx'});
    fs.renameSync(tmp,this.file);
    this.last=json;
  }
  // Use durable, per-provider numbers. Never derive a slot from a project,
  // a title, a PID or the board's current sort position.
  identify(entries,now){
    const birds=this.data.birds;
    const active=new Set(entries.map(r=>r.id));
    for(const [id,bird] of Object.entries(birds))
      if(!active.has(id) && bird.at<now-31*86400000)delete birds[id];
    const used=new Set(),next=new Map();
    const prefix={'Antigravity':'AG','Codex':'CX','Claude Code':'CL','OpenCode':'OC','ChatGPT Work':'CW','Manual':'MN'};
    for(const [id,bird] of Object.entries(birds)){
      if(used.has(bird.code))delete birds[id];
      else used.add(bird.code);
    }
    for(const r of entries){
      const p=prefix[r.agent]||'TP';
      if(!Object.hasOwn(birds,r.id)){
        let n=next.get(p)||1;
        while(used.has(p+String(n).padStart(2,'0')))n++;
        const code=p+String(n).padStart(2,'0');
        next.set(p,n+1);
        used.add(code);
        birds[r.id]={code,at:r.at};
      }
      birds[r.id].at=Math.max(birds[r.id].at,r.at);
    }
  }
  action({action,id,project,state,alias}={}){
    const data=this.data;
    const row=this.previous?.get(id);
    if(action==='ack' && row?.reviewable){
      data.marks[id]=row.stamp;
      delete data.birds[id].tracked;
    }
    if(action==='restore' && row?.restorable){
      // Keep the agent's real state. A recent-only record needs a separate
      // visibility preference until a stronger signal arrives.
      delete data.marks[id];
      if(row.recent)data.birds[id].tracked=true;
      this.restoring=id;
    }
    if(action==='alias' && this.previous?.has(id) && typeof alias==='string'){
      const name=clean(alias,40);
      if(name)data.birds[id].alias=name;
      else delete data.birds[id].alias;
    }
    if(action==='add' && clean(project)){
      const title=clean(project);
      data.manual.push({id:randomUUID(),agent:'Manual',project:title,label:'',state:'running',at:Date.now(),
        manual:true,group:hash('manual:'+title)});
    }
    if(action==='remove' && data.manual.some(x=>x.id===id)){
      data.manual=data.manual.filter(x=>x.id!==id);
      delete data.birds[id];delete data.marks[id];
    }
    if(action==='set' && ['running','done','waiting','stopped'].includes(state)){
      const r=data.manual.find(x=>x.id===id);
      if(r && r.state!==state){r.state=state;r.at=Date.now();}
    }
    if(action==='open' && this.paths.has(id)){
      const target=this.paths.get(id);
      if(!localDir(target))return;
      const cmd=process.platform==='darwin'?'/usr/bin/open':process.platform==='win32'?
        path.join(process.env.SystemRoot,'explorer.exe'):'xdg-open';
      const args=process.platform==='darwin'?['-a','Finder',target]:[target];
      spawn(cmd,args,{stdio:'ignore'}).on('error',()=>{});
    }
  }
  // Retain a display-only snapshot for at most nine 5-second scans when
  // SQLite is busy. Never carry a route, cwd or an old result into a new turn.
  stabilize(input,now){
    const {rows,agIssues=[],agOmitted=[],agFiltered=[]}=input;
    const provider=input.discovery?.sources.find(s=>s.key==='antigravity');
    const enabled=origin=>!provider || provider.enabled && provider.channels.some(c=>c.origin===origin && c.enabled);
    const seen=new Map(rows.filter(r=>r.agent==='Antigravity').map(r=>[r.id,r]));
    const omitted=new Map(agOmitted.map(m=>[m.id,m]));
    const cache=this.agSnapshots;
    let changed=false;
    // A disabled winner must still veto its older replica on the next
    // scan if its catalog is busy. Remember only opaque IDs and times.
    for(const [id,hidden] of this.agHidden){
      const r=seen.get(id);
      if(!agIssues.includes(hidden.store) || now-hidden.time>missedScanWindow || r?.at>hidden.at){
        this.agHidden.delete(id);
      }else if(r){seen.delete(id);changed=true;}
    }
    for(const item of agFiltered){
      this.agHidden.set(item.id,{store:item.store,at:item.at,time:now});
      cache.delete(item.id);
    }
    for(const [id,old] of cache){
      const row=seen.get(id),meta=row?.binding || omitted.get(id);
      const locked=agIssues.includes(old.store) && (!meta || meta.store!==old.store && row?.at<=old.row.at);
      const same=meta && meta.store===old.store && meta.steps===old.steps &&
        (row||meta).at===old.row.at && (!row || meta.project===old.project);
      const partial=same && ['missing','unavailable'].includes(meta.stepIssue)
        && (!row || row.state==='recent' || row.state===old.row.state ||
            row.state==='running' && old.row.state==='waiting');
      if(!locked && !partial){
        if(!same || !meta.indexIssue || meta.stepIssue)cache.delete(id);
        continue;
      }
      if(row){seen.delete(id);changed=true;}
      if(!enabled(old.row.origin) || old.row.at<now-this.hours*3600000){
        this.agHidden.set(id,{store:old.store,at:old.row.at,time:now});
        cache.delete(id);continue;
      }
      if(now-old.time<=45000){
        seen.set(id,{...old.row,stale:true,rechecking:true});
        changed=true;
      }else if(partial && row?.origin===old.row.origin){
        seen.set(id,row);
      }
      if(now-old.time>missedScanWindow)cache.delete(id);
    }
    for(const r of seen.values()){
      const b=r.binding;
      if(r.agent!=='Antigravity' || !b?.store || b.stepIssue || b.ambiguous || b.indexIssue)continue;
      const {cwd,...display}=r;
      cache.set(r.id,{row:display,time:now,project:b.project,steps:b.steps,store:b.store});
    }
    if(changed && provider){
      const list=[...seen.values()].filter(r=>r.agent==='Antigravity');
      provider.sessions=list.length;
      provider.active=list.filter(r=>r.state==='running').length;
      for(const channel of provider.channels){
        const matches=list.filter(r=>r.origin===channel.origin);
        provider[channel.origin]=channel.sessions=matches.length;
        channel.active=matches.filter(r=>r.state==='running').length;
        if(matches.length)channel.detected=true;
      }
    }
    return changed ? [...rows.filter(r=>r.agent!=='Antigravity'),...seen.values()] : rows;
  }
  render(input,now=Date.now()){
    const {warnings=[]}=input;
    const source=this.stabilize(input,now);
    this.destinations=new Map(source.filter(row=>kind(row)).map(row=>[row.id,row]));
    const alerts=[],rows=[],current=new Map(),groups=new Set(),all=new Set();
    this.paths.clear();
    const unique=new Map(),names=new Map();
    for(const row of [...source,...this.data.manual]){
      if(!unique.has(row.id) || unique.get(row.id).at<row.at)unique.set(row.id,row);
    }
    const entries=[...unique.values()];
    this.identify(entries,now);
    for(const {project,group} of entries){
      const name=project.toLowerCase();
      if(!names.has(name))names.set(name,new Set());
      names.get(name).add(group);
    }
    for(const entry of entries){
      const {cwd,group,...r}=entry;
      const bird=this.data.birds[r.id];
      r.code=bird.code;
      if(bird.alias)r.alias=bird.alias;
      r.short=shortName(r);
      // Distinguish same-name directories without including their parent paths.
      if(names.get(r.project.toLowerCase()).size>1)r.project+=' · '+group.slice(0,6);
      if(r.agent==='ChatGPT Work'){
        const old=this.data.work[r.id];
        // The catalog can change status without advancing its recency timestamp.
        // Once work resumes, the previous reply's review mark no longer applies.
        if(r.state==='running' && old?.state==='unread' && r.at>=old.at)delete this.data.marks[r.id];
        // Keep an observed end of activity on the review list, even after
        // switching back to the desktop app clears its own unread flag.
        if(r.state==='recent' && (old?.state==='running' || old?.state==='unread') && r.at>=old.at)r.state='unread';
        this.data.work[r.id]={state:r.state,at:r.at};
      }
      const stamp=r.state+'@'+(r.waitAt || r.at);
      timing(r,now);
      delete r.waitAt;
      r.manual=!!r.manual;
      // Silencing a reminder is not answering a question in the agent.
      r.noted=r.state==='waiting' && this.data.marks[r.id]===stamp;
      r.seen=!r.noted && r.state!=='running' && this.data.marks[r.id]===stamp;
      r.attention=needs.has(r.state) && !r.seen && !r.noted;
      const recent=r.state==='recent';
      if(!recent)delete bird.tracked;
      if(bird.tracked)r.tracked=true;
      const visible=!r.seen && (!recent || r.tracked===true);
      r.canOpen=!r.manual && localDir(cwd);
      if(r.canOpen)this.paths.set(r.id,cwd);
      const last=this.signals.get(r.id);
      // With overlapping locations an interrupted read can expose an older
      // copy of the same transcript. Do not replay its transition either.
      const uncertain=r.rechecking || (entry.binding?.stepIssue && r.state==='recent');
      if(!uncertain && (!last || r.at>=last.signal || now-last.at>missedScanWindow)){
        if(this.previous && r.attention && !r.manual && last?.stamp!==stamp && (last || r.at>=this.first-1000))
          alerts.push({state:r.state,project:r.project,id:r.id,code:r.code});
        this.signals.set(r.id,{stamp,at:now,signal:r.at});
      }
      current.set(r.id,{stamp,recent,reviewable:visible && r.state!=='running',restorable:!visible || r.noted});
      all.add(group);
      if(visible)groups.add(group);
      rows.push(r);
    }
    for(const [id,value] of Object.entries(this.data.work))if(value.at<now-31*86400000)delete this.data.work[id];
    for(const [id,stamp] of Object.entries(this.data.marks))
      if(!current.has(id) && Number(stamp.split('@')[1])<now-31*86400000)delete this.data.marks[id];
    for(const [id,last] of this.signals)if(now-last.at>missedScanWindow)this.signals.delete(id);
    this.previous=current;
    try{this.persist();}catch{warnings.push('Cannot save local read marks');}
    rows.sort((a,b)=>Number(a.seen)-Number(b.seen)||Number(b.attention)-Number(a.attention)||
      rank[a.state]-rank[b.state]||b.at-a.at);
    const report={rows,alerts,warnings,projects:groups.size,totalProjects:all.size,now};
    // Focus once, without moving the user back to this bird on every poll.
    if(this.restoring && current.get(this.restoring)?.restorable===false)report.restored=this.restoring;
    this.restoring=null;
    return report;
  }
}
function localDir(p){
  if(!p || !path.isAbsolute(p) || /^[\\/]{2}/.test(p) || /[\0\r\n]/.test(p))return false;
  try{return fs.statSync(p).isDirectory();}catch{return false;}
}
function main(args){
  const demo=args.includes('--demo'),watch=args.includes('--watch');
  const options={includeWork:!args.includes('--no-work')};
  const diagnose=args.includes('--diagnose');
  if(diagnose && (demo || watch))throw Error('Run --diagnose separately from --demo and --watch');
  for(let i=0;i<args.length;i++){
    const arg=args[i];
    if(['--demo','--watch','--diagnose','--no-work'].includes(arg))continue;
    if(arg==='--hours'||arg==='--quiet'){
      const v=Number(args[++i]),cap=arg==='--hours'?720:1440;
      if(!(Number.isInteger(v)&&v>=1&&v<=cap))throw Error(arg+' needs an integer from 1 to '+cap);
      options[arg.slice(2)]=v;
    }else if(arg==='--help'){
      console.log('node src/monitor.cjs [--demo] [--watch] [--diagnose] [--hours 24] [--quiet 15] [--no-work]');return;
    }else throw Error('Unknown option. Use --help');
  }
  const root=process.env.TURNPERCH_HOME||path.join(os.homedir(),'.turnperch');
  const board=new Board(demo||diagnose?null:path.join(root,'state.json'),options);
  const registry=demo?null:new Registry(path.join(root,'sources.json'),options);
  if(!watch)board.file=null;
  let preview=null;
  let examples=example(Date.now());
  // Only the signed-in local native host requests one destination after a click.
  // Never include navigation identifiers in ordinary snapshots or diagnostics.
  const native=watch && !demo && process.platform==='darwin' && process.env.TURNPERCH_HOST==='mac';
  let offered=new Map();
  function publish(reconfigure=false,focus,copyResume=false,serial){
    // Demo launches never touch the user's files. In-app preview has its
    // own board but leaves live monitoring and genuine notifications running.
    const source=demo?{rows:examples}:registry.observe();
    if(diagnose){
      // Custom folder names can identify a customer or project.
      for(const s of source.discovery.sources)for(const p of s.paths){
        if(!p.auto)p.label='Custom · '+p.id.slice(0,5);
      }
      process.stdout.write(JSON.stringify({discovery:source.discovery,warnings:source.warnings})+'\n');
      return;
    }
    const live=board.render(source);
    if(reconfigure)live.alerts=[];
    if(!demo && watch)live.discovery=source.discovery;
    const report=preview?preview.render({rows:examples}):live;
    if(preview)report.alerts=live.alerts;
    const output={...report,demo:demo||!!preview,preview:!!preview};
    if(native && !preview){
      const byID=board.destinations;
      for(const row of output.rows)row.jump=kind(byID.get(row.id));
      const current=new Map([...byID.values()].map(row=>[row.id,routeKey(row)]));
      if(focus){
        const stable=current.has(focus) && current.get(focus)===offered.get(focus);
        const row=stable?byID.get(focus):null;
        if(copyResume){
          output.destination=kind(row)==='terminal' && row.agent==='Antigravity' ?
            {id:focus,kind:'copyResume',thread:row.binding.thread}:{id:focus,kind:'unavailable'};
        }else output.destination=destination(row,focus);
        if(Number.isSafeInteger(serial))output.destination.serial=serial;
      }
      offered=current;
    }else offered.clear();
    process.stdout.write(JSON.stringify(output)+'\n');
  }
  publish();
  if(watch){
    const timer=setInterval(publish,5000);
    const reader=require('node:readline').createInterface({input:process.stdin});
    reader.on('line',line=>{
      let reconfigure=false,focus,copyResume=false,serial;
      try{
        const msg=JSON.parse(line);
        if(msg?.action==='preview' && !demo){
          if(msg.enabled)examples=example(Date.now());
          preview=msg.enabled?new Board():null;
        }
        else if(native && !preview && ['focus','copyResume'].includes(msg?.action) && typeof msg.id==='string' && /^[a-f0-9]{24}$/.test(msg.id)){
          // A click can arrive as the row disappears. Always answer it, but
          // don't allow a previously missing session to bind on this scan.
          focus=msg.id;
          copyResume=msg.action==='copyResume';
          serial=msg.serial;
        }
        else if(!demo && !preview && ['sourceAdd','sourceRemove','sourceToggle','sourceChannel','sourceConfirm'].includes(msg?.action)){
          registry.change(msg);reconfigure=!registry.error;
        }else if(msg?.action==='refresh')registry?.refresh();
        else if(msg && typeof msg==='object')(preview||board).action(msg);
      }
      catch{process.stderr.write('Invalid command. Send one JSON object per line.\n');}
      publish(reconfigure,focus,copyResume,serial);
    });
    reader.on('close',()=>clearInterval(timer));
  }
}
if(require.main===module)try{main(process.argv.slice(2));}catch(e){
  console.error(e.code ? 'Could not start TurnPerch ('+e.code+')' : e instanceof SyntaxError?'Invalid local state JSON':e.message);
  process.exitCode=1;
}
module.exports={Board,example,observe};
