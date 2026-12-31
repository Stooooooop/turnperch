'use strict';
// Navigation details stay private to the scanner until the host requests a
// specific session. Titles, paths, ordinals and active windows are not IDs.
const {execFileSync}=require('node:child_process');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {hash}=require('./events.cjs');
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
function attach(row,binding){
  Object.defineProperty(row,'binding',{value:binding});
  return row;
}
function kind(r){
  if(!r?.binding || r.manual)return '';
  const {thread,log,project,ambiguous}=r.binding;
  if(typeof thread!=='string' || !uuid.test(thread))return '';
  const work=r.agent==='ChatGPT Work',codex=r.agent==='Codex';
  if(r.id!==hash((work?'work':r.agent)+':'+thread))return '';
  // A Work catalog ID names a ChatGPT conversation, never a local rollout.
  if(work){
    if(r.origin!=='desktop' || ambiguous || typeof project!=='string' || !/^g-p-[a-f0-9]{32}$/.test(project))return '';
    return r.group===hash(project)?'work':'';
  }
  if(r.agent==='Antigravity'){
    if(ambiguous || r.binding.stepIssue || r.binding.indexIssue)return '';
    if(r.origin==='desktop')return 'antigravity';
    if(r.origin==='terminal' && typeof r.binding.lock==='string' &&
       path.isAbsolute(r.binding.lock) && !/[\r\n\0]/.test(r.binding.lock) &&
       path.basename(r.binding.lock).toLowerCase()===thread+'.lock' &&
       path.basename(path.dirname(r.binding.lock))==='presence')return 'terminal';
    return '';
  }
  if(r.origin==='desktop' && codex)return 'desktop';
  if(r.origin==='terminal' && log && (codex||r.agent==='Claude Code'))return 'terminal';
  return '';
}
// Use only hashed metadata to detect a move or account change between scans.
function routeKey(r){
  const mode=kind(r);
  if(r?.agent==='Antigravity' && mode){
    const {project,lock}=r.binding;
    return mode+':ag:'+hash([uuid.test(project)?project.toLowerCase():project,lock && path.dirname(lock)].join('|'));
  }
  return mode==='work' ? mode+':'+r.group+':'+(r.binding.host||'') : mode;
}
function reconcileWork(a,b){
  if(a && a.agent==='ChatGPT Work' && routeKey(a)!==routeKey(b)){
    // Keep displaying the newest state, but never guess which host to open.
    a.binding.ambiguous=b.binding.ambiguous=true;
  }
}
function lsof(args){
  return execFileSync('/usr/sbin/lsof',['-n','-P','-w','-Fpcfatn',...args],{
    encoding:'utf8',timeout:1200,maxBuffer:65536,stdio:['ignore','pipe','ignore']
  });
}
function files(output){
  let process,fd;
  const list=[];
  for(const line of output.split('\n')){
    const key=line[0],value=line.slice(1);
    if(key==='p'){process={pid:value};fd=null;}
    else if(key==='c' && process)process.command=value;
    else if(key==='f' && process){fd={...process,fd:value};list.push(fd);}
    else if(fd && ['a','t','n'].includes(key))fd[key]=value;
  }
  return list;
}
const isPID=p=>/^[1-9][0-9]{0,8}$/.test(p);
const writableFile=f=>f.t==='REG' && ['w','u'].includes(f.a);
function agyHolder(f,lock){
  // lsof canonicalizes /var to /private/var. Resolve only the directory,
  // never follow a lock symlink to a different conversation.
  return f.command==='agy' && isPID(f.pid) && (f.n===lock ||
    f.n===path.join(fs.realpathSync(path.dirname(lock)),path.basename(lock)));
}
function liveWriter(r,run){
  const {log,thread,markers}=r.binding;
  if(r.agent==='Antigravity'){
    // A shared language server can own many conversations. Never route a
    // terminal via the server, a stale lock file or a matching working dir.
    const {lock}=r.binding;
    const holders=files(run(['--',lock])).filter(writableFile);
    const pids=new Set(holders.map(f=>f.pid));
    if(pids.size!==1 || holders.some(f=>!agyHolder(f,lock)))return;
    return holders[0].pid;
  }
  if(r.agent==='Claude Code' && markers?.length){
    const active=markers.filter(m=>{
      if(!isPID(m.pid) || !Number.isSafeInteger(m.pid))return false;
      try{
        const stat=fs.lstatSync(m.file);
        if(!stat.isFile()||stat.size>65536)return false;
        const live=JSON.parse(fs.readFileSync(m.file,'utf8'));
        return live.pid===m.pid && live.sessionId===thread && live.status!=='exited';
      }catch{return false;}
    });
    if(active.length!==1)return;
    return String(active[0].pid);
  }
  if(!log.startsWith('/') || /[\r\n\0]/.test(log))return;
  const proc=r.agent==='Codex'?'codex':'claude';
  const writers=new Set(files(run(['--',log])).filter(f=>f.t==='REG' && ['w','u'].includes(f.a)
    && f.command===proc && isPID(f.pid)).map(f=>f.pid));
  if(writers.size===1)return [...writers][0];
}
function uniqueAgySession(lock,pid,tty,run){
  // The forward lookup alone cannot exclude two conversations in one client.
  // Scope the reverse lookup to this PID and the two known presence stores.
  const dir=path.dirname(lock),store=path.dirname(dir),owner=path.basename(store);
  const args=['-a','-p',pid,'+d',dir];
  if(owner==='antigravity' || owner==='antigravity-cli'){
    const other=owner==='antigravity'?'antigravity-cli':'antigravity';
    const sibling=path.join(path.dirname(store),other,'presence');
    const stat=fs.lstatSync(sibling,{throwIfNoEntry:false});
    if(stat && !stat.isDirectory())return false;
    if(stat)args.push('+d',sibling);
  }
  let output;
  try{output=run(args);}
  catch(e){
    // macOS lsof 4.91 returns 1 when any +d entry isn't held by this PID.
    // Only this query can have partial matches. Never accept timeouts or
    // truncated output, and still require a positive, exact lock match.
    if(e.status!==1 || e.signal || e.code || typeof e.stdout!=='string' || !e.stdout)return false;
    output=e.stdout;
  }
  const locks=files(output).filter(f=>writableFile(f) && /\.lock$/i.test(f.n));
  if(!locks.length || locks.some(f=>f.pid!==pid || !agyHolder(f,lock)))return false;

  // A single tab may host multiple background clients. Only inspect stdio
  // on the target tty, and require the same agy PID in both directions.
  const peers=files(run(['-a','-d','0,1,2','--',tty])).filter(f=>f.command==='agy');
  return peers.length>0 && peers.every(f=>f.pid===pid && f.t==='CHR' &&
    ['0','1','2'].includes(f.fd) && f.n===tty);
}
function destination(row,id,run=lsof){
  const fail={id,kind:'unavailable'};
  if(!row || row.id!==id)return fail;
  const mode=kind(row);
  if(mode==='work')return {id,kind:mode,thread:row.binding.thread,project:row.binding.project};
  if(mode==='antigravity'){
    const {thread,project}=row.binding;
    return {id,kind:mode,thread,...(typeof project==='string' && uuid.test(project)?{project:project.toLowerCase()}:{})};
  }
  if(mode==='desktop')return {id,kind:mode,thread:row.binding.thread};
  if(mode!=='terminal')return fail;
  try{
    const pid=liveWriter(row,run);
    if(!pid)return fail;
    const proc=row.agent==='Codex'?'codex':row.agent==='Antigravity'?'agy':'claude';
    const streams=files(run(['-a','-p',pid,'-d','0,1,2'])).filter(f=>f.pid===pid && ['0','1','2'].includes(f.fd));
    const command=streams[0]?.command;
    // The native Claude launcher is a symlink to a version-numbered binary.
    // Verify the PID actually has that installed executable mapped.
    if(command!==proc){
      if(proc!=='claude' || !/^\d+\.\d+\.\d+$/.test(command) || !row.binding.markers?.length)return fail;
      const exe=path.join(os.homedir(),'.local','share','claude','versions',command);
      if(!files(run(['-a','-p',pid,'-d','txt','--',exe])).some(f=>f.pid===pid && f.fd==='txt' && f.n===exe))return fail;
    }
    const devices=new Set(streams.filter(f=>f.t==='CHR' && /^\/dev\/ttys[0-9]{1,6}$/.test(f.n)).map(f=>f.n));
    if(devices.size!==1)return fail;
    const [tty]=devices;
    if(proc==='agy' && !uniqueAgySession(row.binding.lock,pid,tty,run))return fail;
    if(liveWriter(row,run)!==pid)return fail;
    return {id,kind:mode,tty};
  }catch{return fail;}
}
module.exports={attach,kind,destination,routeKey,reconcileWork};
