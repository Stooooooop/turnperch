'use strict';
// Only check known, local installation locations. Never execute a discovered binary,
// inspect process arguments, search arbitrary project trees or query a remote agent.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {hash,clean}=require('./events.cjs');
const {scan}=require('./sources.cjs');
const {reconcileWork}=require('./jump.cjs');
const {scanOpenCode}=require('./opencode.cjs');
const {scanAntigravity}=require('./antigravity.cjs');
const origins=['desktop','terminal','ide','unknown'];
const names={antigravity:'Antigravity',codex:'Codex',claude:'Claude Code',opencode:'OpenCode',work:'ChatGPT Work'};
const supported=key=>key==='work'?['desktop']:key==='opencode'?['unknown']:origins;
function validChannel(value){
  if(typeof value!=='string')return false;
  const [key,origin,...extra]=value.split(':');
  return !extra.length && Object.hasOwn(names,key) && supported(key).includes(origin);
}
const local=p=>typeof p==='string' && path.isAbsolute(p) && !/^[\\/]{2}|[\0\r\n]/.test(p) && path.parse(p).root!==p;
const join=path.join;
function isDir(p){try{return fs.statSync(p).isDirectory();}catch{return false;}}
function isFile(p){try{return fs.statSync(p).isFile();}catch{return false;}}
function canonical(p){
  try{p=fs.realpathSync.native(p);}catch{p=path.resolve(p);}
  return process.platform==='win32'?p.toLowerCase():p;
}
function context(options){
  const home=options.home||os.homedir();
  const env=options.env ?? (options.home?{}:process.env);
  const platform=options.platform||process.platform;
  const support=platform==='darwin'?join(home,'Library','Application Support'):
    platform==='win32'?env.APPDATA||join(home,'AppData','Roaming'):env.XDG_CONFIG_HOME||join(home,'.config');
  const codex=options.codex||env.CODEX_HOME||join(home,'.codex');
  const claude=options.claude||env.CLAUDE_CONFIG_DIR||join(home,'.claude');
  const xdg=env.XDG_DATA_HOME||join(home,'.local','share');
  const oc=options.opencode??(env.OPENCODE_DB||'opencode.db');
  const opencode=oc && oc!==':memory:'?path.resolve(join(xdg,'opencode'),oc):null;
  return {home,env,platform,support,codex,claude,opencode};
}
function clients(options={}){
  const {home,platform,env}=context(options);
  const win=platform==='win32',mac=platform==='darwin',user=env.LOCALAPPDATA||join(home,'AppData','Local');
  const dirs=[join(home,'.local','bin'),join(home,'.npm-global','bin'),join(home,'.bun','bin'),join(home,'.opencode','bin'),
    ...(win?[join(env.APPDATA||join(home,'AppData','Roaming'),'npm'),join(user,'Microsoft','WindowsApps')]:
      options.home?[]:['/usr/bin','/usr/local/bin','/opt/homebrew/bin']),...(env.PATH||env.Path||'').split(path.delimiter).slice(0,60)].filter(local);
  const apps=options.appDirs||(mac?[...(options.home?[]:['/Applications']),join(home,'Applications')]:
    win?[join(user,'Programs'),user,env.ProgramFiles,env['ProgramFiles(x86)']].filter(local):[]);
  const found=[];
  function add(name,kind,supported=true){found.push({name,kind,supported});}
  for(const [exe,name,supported] of [['agy','Antigravity'],['codex','Codex'],['claude','Claude Code'],['opencode','OpenCode'],['gemini','Gemini CLI',false]]){
    const ext=win?['.cmd','.exe','.bat']:[''];
    if(dirs.some(root=>ext.some(s=>isFile(join(root,exe+s)))))add(name,'terminal',supported);
  }
  for(const [name,supported] of [['Codex'],['ChatGPT'],['Claude'],['OpenCode'],['Cursor',false],['Antigravity']]){
    const detected=apps.some(dir=>mac?isDir(join(dir,name+'.app')):win && [
      join(dir,name,name+'.exe'),join(dir,name,'app',name+'.exe'),join(dir,name+'.exe')
    ].some(isFile));
    if(detected)add(name==='ChatGPT'?'ChatGPT Work':name==='Claude'?'Claude Code':name,'desktop',supported);
  }
  if(mac && !found.some(r=>r.name==='Codex'&&r.kind==='terminal') &&
     apps.some(dir=>isFile(join(dir,'ChatGPT.app','Contents','Resources','codex-cli','bin','codex'))))
    add('Codex (ChatGPT)','terminal');
  for(const [root,editor] of [['.vscode','VS Code'],['.vscode-insiders','VS Code Insiders'],['.cursor','Cursor']]){
    let exts;
    try{exts=fs.readdirSync(join(home,root,'extensions'),{withFileTypes:true}).filter(e=>e.isDirectory()).map(e=>e.name.toLowerCase());}
    catch{continue;}
    for(const [prefix,name] of [['openai.chatgpt-','Codex'],['anthropic.claude-code-','Claude Code'],['sst-dev.opencode-','OpenCode']])
      if(exts.some(s=>s.startsWith(prefix)))add(editor+' · '+name,'ide');
  }
  return found;
}
function defaults(options){
  const {support,codex,claude,opencode,home,env}=context(options);
  const codexDefault=codex===join(home,'.codex'),claudeDefault=claude===join(home,'.claude');
  const paths=[
    ...['desktop','terminal'].map(channel=>{
      const dir=channel==='desktop'?'antigravity':'antigravity-cli';
      return {key:'antigravity',channel,path:join(home,'.gemini',dir,'conversation_summaries.db'),
        label:dir+'/conversation_summaries.db'};
    }),
    {key:'codex',path:join(codex,'sessions'),root:codex,label:codexDefault?'~/.codex/sessions':'CODEX_HOME/sessions'},
    {key:'claude',path:join(claude,'projects'),root:claude,label:claudeDefault?'~/.claude/projects':'CLAUDE_CONFIG_DIR/projects'},
    {key:'work',path:join(codex,'sqlite','codex.db'),root:codex,label:codexDefault?'~/.codex/sqlite/codex.db':'CODEX_HOME/sqlite/codex.db'}
  ];
  if(opencode)paths.push({key:'opencode',path:isDir(opencode)?join(opencode,'opencode.db'):opencode,label:'OpenCode · opencode.db'});
  const desktop=options.claudeDesktop||join(support,'Claude','claude-code-sessions');
  if((options.claudeDesktop || (!options.claude && !env.CLAUDE_CONFIG_DIR)) && isDir(desktop))
    paths.push({key:'claude',path:desktop,desktop:true,label:'Claude Desktop · claude-code-sessions'});
  return paths.filter(p=>local(p.path)).map(s=>({...s,auto:true}));
}
function pathID(item){return hash(item.key+':'+path.normalize(item.path));}
function normalize(key,p,home){
  if(key==='antigravity'||!Object.hasOwn(names,key)||!local(p))throw Error('invalid');
  p=fs.realpathSync.native(p);
  if(!local(p)||canonical(p)===canonical(home))throw Error('invalid');
  const dir=isDir(p);
  if(key==='codex'||key==='claude'){
    if(!dir)throw Error('invalid');
    const sub=key==='codex'?'sessions':'projects';
    if(isDir(join(p,sub)))p=join(p,sub);
    const desktop=key==='claude'&&path.basename(p)==='claude-code-sessions';
    if(!desktop && path.basename(p)!==sub){
      if(['sessions','projects','claude-code-sessions'].includes(path.basename(p)))throw Error('invalid');
      // A custom leaf folder must contain recognizable transcript metadata.
      // An arbitrary project containing JSONL data is not a log source.
      const logs=fs.readdirSync(p,{withFileTypes:true}).filter(e=>e.isFile() && /\.jsonl(?:\.zst)?$/i.test(e.name));
      if(!logs.slice(0,8).some(e=>{
        if(e.name.endsWith('.zst'))return key==='codex' && e.name.startsWith('rollout-');
        const fd=fs.openSync(join(p,e.name),'r');
        try{
          const buf=Buffer.alloc(65536);
          return buf.toString('utf8',0,fs.readSync(fd,buf,0,buf.length,0)).split('\n').some(line=>{
            try{
              const r=JSON.parse(line);
              return key==='codex'?r?.type==='session_meta' && (r.payload?.id||r.payload?.session_id):
                (r?.sessionId||r?.session_id) && ['user','assistant','system'].includes(r.type);
            }catch{return false;}
          });
        }finally{fs.closeSync(fd);}
      }))throw Error('invalid');
    }
    fs.accessSync(p,fs.constants.R_OK);
    return {key,path:p,desktop};
  }
  if(key==='work'){
    if(dir)p=path.basename(p)==='sqlite'||isFile(join(p,'codex.db'))?join(p,'codex.db'):join(p,'sqlite','codex.db');
    if(path.basename(p)!=='codex.db')throw Error('invalid');
  }else{
    if(dir)p=join(p,'opencode.db');
    if(!/\.(?:db|sqlite3?)$/i.test(p))throw Error('invalid');
  }
  if(!isFile(p))throw Error('invalid');
  fs.accessSync(p,fs.constants.R_OK);
  return {key,path:p};
}
function inspect(item,opts){
  const opt={now:opts.now,hours:opts.hours,quiet:opts.quiet,home:opts.home,
    includeCodex:false,includeClaude:false,includeWork:false};
  const p=item.path;
  if(item.key==='opencode')return scanOpenCode({...opt,opencode:p});
  if(item.key==='work')return scan({...opt,workDB:p,codex:item.root||path.dirname(path.dirname(p)),includeWork:true});
  const root=item.root||(['sessions','projects'].includes(path.basename(p))?path.dirname(p):p);
  if(item.key==='codex')return scan({...opt,codex:root,codexLogs:p,includeCodex:true});
  if(item.desktop)return scan({...opt,claudeDesktop:p});
  return scan({...opt,claude:root,claudeLogs:p,includeClaude:true});
}
function describe(item){
  // Keep path labels short in the local panel. Omit custom names in diagnostics.
  const name=clean(path.basename(item.path));
  const parent=clean(path.basename(path.dirname(item.path)),30);
  const label=['sessions','projects','opencode.db','codex.db'].includes(name) && parent?parent+'/'+name:name;
  return item.auto?item.label:label+' · '+pathID(item).slice(0,5);
}
function discover(options={}){
  const opts={...options,now:options.now??Date.now()};
  const candidates=[...defaults(opts),...(opts.extraSources||[]).map(s=>({...s,auto:false}))];
  const detected=opts.detected??clients(opts);
  const channelOff=new Set(opts.channelOff||[]);
  const sources=[],rows=[],warnings=new Set(),disabled=new Set(opts.disabled||[]);
  const agIssues=[],agOmitted=[],agFiltered=[];
  if(options.includeWork===false)disabled.add('work');
  for(const [key,name] of Object.entries(names)){
    const enabled=!disabled.has(key);
    const paths=[],distinct=new Map(),found=new Set();
    const on=origin=>!channelOff.has(key+':'+origin);
    const scanning=enabled && supported(key).some(on);
    const ag={desktopDB:null,terminalDB:null};
    const known=new Set(detected.filter(c=>c.supported && (c.name===name ||
      c.name.endsWith(' · '+name) || key==='codex' && c.name==='Codex (ChatGPT)')).map(c=>c.kind));
    if(key==='opencode' && known.size)known.add('unknown');
    for(const item of candidates.filter(c=>c.key===key)){
      const info={id:pathID(item),label:describe(item),auto:item.auto,exists:false,issue:false};
      if(!scanning){paths.push(info);continue;}
      // Resolve ownership across both indices before filtering by channel.
      if(key==='antigravity')ag[item.channel+'DB']=item.path;
      try{
        const p=canonical(item.path);
        if(found.has(p))continue;
        found.add(p);
        paths.push(info);
        const stat=fs.statSync(item.path);
        info.exists=true;
        if(['opencode','work','antigravity'].includes(key)?!stat.isFile():!stat.isDirectory())throw Error('type');
        if(key==='antigravity'){
          known.add(item.channel);
          continue;
        }
        if(key==='work'||item.desktop)known.add('desktop');
        if(key==='opencode')known.add('unknown');
        if(item.desktop && !on('desktop'))continue;
        const result=inspect(item,opts);
        for(const w of result.warnings){warnings.add(w);info.issue=true;}
        for(const row of result.rows){
          const prior=distinct.get(row.id);
          if(key==='work')reconcileWork(prior,row);
          if(!row.origin)row.origin='unknown';
          if(!prior||row.at>prior.at||row.at===prior.at&&prior.origin==='unknown'&&row.origin!=='unknown')
            distinct.set(row.id,row);
        }
      }catch(e){
        if(e.code!=='ENOENT'||!item.auto){
          info.issue=true;warnings.add(name+' · source unavailable');
        }
      }
    }
    if((ag.desktopDB||ag.terminalDB) && paths.some(p=>p.exists||p.issue)){
      try{
        const result=scanAntigravity({...ag,home:opts.home,now:opts.now,hours:opts.hours,quiet:opts.quiet,
          enabledOrigins:supported(key).filter(on)});
        agIssues.push(...result.agIssues);
        agOmitted.push(...result.agOmitted);
        agFiltered.push(...result.agFiltered);
        for(const origin of result.agDetected)known.add(origin);
        for(const row of result.rows)distinct.set(row.id,row);
        for(const w of result.warnings)warnings.add(w);
        if(result.warnings.length)for(const p of paths)if(p.exists)p.issue=true;
      }catch{
        agIssues.push('desktop','terminal');
        warnings.add('Antigravity · source unavailable');
        for(const p of paths)if(p.exists)p.issue=true;
      }
    }
    for(const row of distinct.values())known.add(row.origin);
    const unique=[...distinct.values()].filter(r=>on(r.origin));
    const channels=supported(key).map(origin=>{
      const matches=unique.filter(r=>r.origin===origin);
      return {origin,enabled:on(origin),detected:known.has(origin),sessions:matches.length,
        active:matches.filter(r=>r.state==='running').length};
    });
    rows.push(...unique);
    const status=!scanning?'disabled':paths.some(p=>p.issue)?'warning':unique.length?'ready':
      paths.some(p=>p.exists)?'idle':'missing';
    const counts={terminal:0,desktop:0,ide:0,unknown:0};
    for(const r of unique)counts[Object.hasOwn(counts,r.origin)?r.origin:'unknown']++;
    sources.push({key,name,enabled,status,channels,paths,locked:key==='work'&&options.includeWork===false,sessions:unique.length,active:unique.filter(r=>r.state==='running').length,...counts});
  }
  const report={rows,warnings:[...warnings],discovery:{sources,clients:detected,onboarding:opts.onboarding===true,error:opts.error||''}};
  return Object.defineProperties(report,{agIssues:{value:agIssues},agOmitted:{value:agOmitted},agFiltered:{value:agFiltered}});
}
class Registry{
  constructor(file,options={}){
    this.file=file;this.opts=options;this.error='';this.extraSources=[];this.disabled=[];this.channelOff=[];this.onboarding=true;
    if(!file)return;
    try{
      const s=JSON.parse(fs.readFileSync(file,'utf8'));
      if(!Array.isArray(s.disabled)||!s.disabled.every(k=>typeof k==='string'&&Object.hasOwn(names,k))||
        (s.channelOff!==undefined && (!Array.isArray(s.channelOff)||!s.channelOff.every(validChannel)))||
        (s.confirmed!==undefined && typeof s.confirmed!=='boolean')||
        !Array.isArray(s.extraSources)||s.extraSources.length>16||
        !s.extraSources.every(x=>x&&x.key!=='antigravity'&&typeof x.key==='string'&&Object.hasOwn(names,x.key)&&local(x.path)&&
          (x.desktop===undefined||typeof x.desktop==='boolean')))throw Error();
      this.extraSources=s.extraSources.map(({key,path,desktop})=>({key,path,desktop:!!desktop}));
      this.disabled=s.disabled;this.channelOff=s.channelOff||[];this.onboarding=s.confirmed!==true;
    }catch(e){
      if(e.code==='ENOENT')return;
      this.broken=true;this.error='unreadable';
      this.disabled=Object.keys(names);
    }
  }
  change(msg){
    if(this.broken)return;
    this.error='';
    const extraSources=this.extraSources.slice(),off=new Set(this.disabled),channels=new Set(this.channelOff);
    const confirmed=!this.onboarding || msg.action==='sourceConfirm';
    const {key,action}=msg;
    if(action!=='sourceConfirm' && (typeof key!=='string'||!Object.hasOwn(names,key)||key==='work'&&this.opts.includeWork===false)){this.error='invalid';return;}
    try{
      if(action==='sourceToggle' && typeof msg.enabled==='boolean'){
        if(msg.enabled)off.delete(key);else off.add(key);
      }else if(action==='sourceChannel' && typeof msg.enabled==='boolean' &&
          typeof msg.origin==='string' && supported(key).includes(msg.origin)){
        const channel=key+':'+msg.origin;
        if(msg.enabled)channels.delete(channel);else channels.add(channel);
      }else if(action==='sourceAdd'){
        if(extraSources.length>=16){this.error='limit';return;}
        const item=normalize(key,msg.path,context(this.opts).home);
        if([...defaults(this.opts),...extraSources].some(s=>s.key===key&&canonical(s.path)===canonical(item.path))){
          this.error='duplicate';return;
        }
        if(['opencode','work'].includes(key) && inspect(item,this.opts).warnings.some(w=>/unsupported/.test(w))){
          this.error='invalid';return;
        }
        extraSources.push(item);off.delete(key);
      }else if(action==='sourceRemove'){
        const index=extraSources.findIndex(s=>s.key===key&&pathID(s)===msg.id);
        if(index===-1){this.error='invalid';return;}
        extraSources.splice(index,1);
      }else if(action!=='sourceConfirm'){this.error='invalid';return;}
    }catch(e){this.error=e.code==='EACCES'||e.code==='EPERM'?'unreadable':'invalid';return;}
    const disabled=[...off],channelOff=[...channels];
    if(this.file){
      const tmp=this.file+'.'+randomUUID()+'.tmp';
      try{
        fs.mkdirSync(path.dirname(this.file),{recursive:true,mode:0o700});
        fs.writeFileSync(tmp,JSON.stringify({extraSources,disabled,channelOff,confirmed}),{mode:0o600,flag:'wx'});
        fs.renameSync(tmp,this.file);
      }catch{try{fs.unlinkSync(tmp);}catch{}this.error='save';return;}
    }
    this.extraSources=extraSources;this.disabled=disabled;this.channelOff=channelOff;this.onboarding=!confirmed;
  }
  refresh(){
    if(this.broken){
      const retry=new Registry(this.file,this.opts);
      if(!retry.broken){this.broken=false;this.disabled=retry.disabled;this.extraSources=retry.extraSources;this.channelOff=retry.channelOff;this.onboarding=retry.onboarding;}
    }
    this.expires=0;if(!this.broken)this.error='';
  }
  observe(){
    if(!this.expires||Date.now()>=this.expires){
      this.detected=clients(this.opts);this.expires=Date.now()+60000;
    }
    const report=discover({...this.opts,detected:this.detected,extraSources:this.extraSources,disabled:this.disabled,channelOff:this.channelOff,onboarding:this.onboarding,error:this.error});
    if(this.broken)report.warnings.push('Monitoring paused. Check sources.json and rescan');
    return report;
  }
}
module.exports={discover,Registry,clients};
