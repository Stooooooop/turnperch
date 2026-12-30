'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {randomUUID}=require('node:crypto');
const {spawn}=require('node:child_process');
const {scan}=require('./sources.cjs');
const {hash,clean}=require('./events.cjs');
const needs=new Set(['waiting','unread','done','stopped']);
const rank={waiting:0,unread:1,done:2,stopped:3,running:4,quiet:5,recent:6};
function example(now){
  return [
    ['Atlas','Claude Code','Confirm migration','waiting',2],
    ['Papertrail','Codex','Update export tests','done',4],
    ['Atlas','Codex','Index docs','running',1],
    ['Northwind','ChatGPT Work','Compare release notes','running',3],
    ['Cedar','Codex','Check imports','quiet',23],
  ].map(([project,agent,label,state,ago],i)=>({project,group:project,id:'sample'+i,agent,label,state,at:now-ago*60000}));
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
  return data;
}
class Board{
  constructor(file){
    this.file=file;
    this.data=load(file);
    this.previous=null;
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
  action({action,id,project,state}={}){
    const data=this.data;
    if(action==='ack' && this.previous?.get(id)?.reviewable)data.marks[id]=this.previous.get(id).stamp;
    if(action==='add' && clean(project)){
      const title=clean(project);
      data.manual.push({id:randomUUID(),agent:'Manual',project:title,label:'',state:'running',at:Date.now(),
        manual:true,group:hash('manual:'+title)});
    }
    if(action==='remove')data.manual=data.manual.filter(x=>x.id!==id);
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
  render({rows:source,warnings=[]},now=Date.now()){
    const alerts=[],rows=[],current=new Map(),groups=new Set(),all=new Set();
    this.paths.clear();
    const entries=[...source,...this.data.manual],names=new Map();
    for(const {project,group} of entries){
      const name=project.toLowerCase();
      if(!names.has(name))names.set(name,new Set());
      names.get(name).add(group);
    }
    for(const entry of entries){
      const {cwd,group,...r}=entry;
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
      delete r.waitAt;
      r.manual=!!r.manual;
      r.seen=r.state!=='running' && this.data.marks[r.id]===stamp;
      r.canOpen=!r.manual && localDir(cwd);
      if(r.canOpen)this.paths.set(r.id,cwd);
      if(this.previous && needs.has(r.state) && !r.seen && !r.manual &&
         this.previous.get(r.id)?.stamp!==stamp && (this.previous.has(r.id)||r.at>=this.first-1000))
        alerts.push({state:r.state,project:r.project});
      current.set(r.id,{stamp,reviewable:r.state!=='running'});
      all.add(group);
      if(!r.seen&&r.state!=='recent')groups.add(group);
      rows.push(r);
    }
    for(const [id,value] of Object.entries(this.data.work))if(value.at<now-31*86400000)delete this.data.work[id];
    for(const [id,stamp] of Object.entries(this.data.marks))
      if(!current.has(id) && Number(stamp.split('@')[1])<now-31*86400000)delete this.data.marks[id];
    this.previous=current;
    try{this.persist();}catch{warnings.push('Cannot save local read marks');}
    rows.sort((a,b)=>Number(a.seen)-Number(b.seen)||rank[a.state]-rank[b.state]||b.at-a.at);
    return {rows,alerts,warnings,projects:groups.size,totalProjects:all.size,now};
  }
}
function localDir(p){
  if(!p || !path.isAbsolute(p) || /^[\\/]{2}/.test(p) || /[\0\r\n]/.test(p))return false;
  try{return fs.statSync(p).isDirectory();}catch{return false;}
}
function main(args){
  const demo=args.includes('--demo'),watch=args.includes('--watch');
  const options={includeWork:!args.includes('--no-work')};
  for(let i=0;i<args.length;i++){
    const arg=args[i];
    if(['--demo','--watch','--no-work'].includes(arg))continue;
    if(arg==='--hours'||arg==='--quiet'){
      const v=Number(args[++i]),cap=arg==='--hours'?720:1440;
      if(!(Number.isInteger(v)&&v>=1&&v<=cap))throw Error(arg+' needs an integer from 1 to '+cap);
      options[arg.slice(2)]=v;
    }else if(arg==='--help'){
      console.log('node src/monitor.cjs [--demo] [--watch] [--hours 24] [--quiet 15] [--no-work]');return;
    }else throw Error('Unknown option. Use --help');
  }
  const board=new Board(demo?null:path.join(process.env.TURNPERCH_HOME||path.join(os.homedir(),'.turnperch'),'state.json'));
  if(!watch)board.file=null;
  const examples=example(Date.now());
  function publish(){
    const report=board.render(demo?{rows:examples}:scan(options));
    process.stdout.write(JSON.stringify({...report,demo})+'\n');
  }
  publish();
  if(watch){
    const timer=setInterval(publish,5000);
    const reader=require('node:readline').createInterface({input:process.stdin});
    reader.on('line',line=>{
      try{const msg=JSON.parse(line);if(msg && typeof msg==='object')board.action(msg);}
      catch{process.stderr.write('Invalid command. Send one JSON object per line.\n');}
      publish();
    });
    reader.on('close',()=>clearInterval(timer));
  }
}
if(require.main===module)try{main(process.argv.slice(2));}catch(e){
  console.error(e.code ? 'Could not start TurnPerch ('+e.code+')' : e instanceof SyntaxError?'Invalid local state JSON':e.message);
  process.exitCode=1;
}
module.exports={Board,example};
