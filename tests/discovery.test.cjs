'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const {discover,Registry,clients}=require('../src/discovery.cjs');

function fixture(t){
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'tp-private-home-'));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true,maxRetries:3}));
  const at=(...parts)=>path.join(home,...parts);
  const dir=(...parts)=>{const p=at(...parts);fs.mkdirSync(p,{recursive:true});return p;};
  const now=Date.now(),file=at('.turnperch','sources.json');
  const options={home,now,env:{},platform:'darwin',appDirs:[at('Applications')]};
  const registry=()=>new Registry(file,options);
  function log(folder,id,desktop=false,delta=0){
    const cwd=at('PrivateWorkspace');
    const records=[
      {type:'session_meta',payload:{id,cwd,source:desktop?'vscode':'exec',originator:desktop?'Codex Desktop':'codex_exec'}},
      {type:'event_msg',timestamp:new Date(now-5000+delta).toISOString(),payload:{type:'task_started',message:'PrivatePrompt'}}
    ];
    const p=path.join(folder,id+'.jsonl');
    fs.writeFileSync(p,records.map(r=>JSON.stringify(r)).join('\n')+'\n');
    return p;
  }
  return {at,dir,options,log,file,registry,home};
}
const source=(result,key='codex')=>result.discovery.sources.find(x=>x.key===key);

test('fresh install distinguishes missing, idle and active sources without configuration',t=>{
  const {registry,dir,log,file}=fixture(t),reg=registry();
  const empty=reg.observe();
  assert.deepEqual(empty.rows,[]);
  assert.deepEqual(empty.warnings,[]);
  assert.deepEqual(empty.discovery.sources.map(s=>s.key).sort(),['antigravity','claude','codex','opencode','work']);
  assert.ok(empty.discovery.sources.every(s=>s.status==='missing'));
  const folder=dir('.codex','sessions');
  dir('.claude','projects');
  dir('Library','Application Support','Claude','claude-code-sessions');
  const idle=reg.observe();
  assert.equal(source(idle).status,'idle');
  assert.equal(source(idle,'claude').paths.length,2);
  assert.equal(source(idle,'claude').status,'idle');
  for(const id of ['a','b']){log(folder,'cli'+id);log(folder,'app'+id,true);}
  const active=source(reg.observe());
  assert.equal(active.status,'ready');
  assert.equal(active.sessions,4);
  assert.equal(active.active,4);
  assert.equal(active.desktop,2);
  assert.equal(active.terminal,2);
  assert.ok(!fs.existsSync(file));
});

test('client inventory separates installed terminal, desktop and IDE clients from sessions',t=>{
  const {dir,options}=fixture(t);
  dir('Applications','Codex.app');
  dir('Applications','Claude.app');
  dir('.vscode','extensions','openai.chatgpt-1.2.3');
  const bin=dir('custom-bin');
  fs.writeFileSync(path.join(bin,'codex'),'');
  options.env.PATH=bin;
  const result=discover(options);
  assert.deepEqual(result.rows,[]);
  for(const [name,kind] of [['Codex','terminal'],['Codex','desktop'],['Claude Code','desktop'],['VS Code · Codex','ide']])
    assert.ok(result.discovery.clients.some(x=>x.name===name&&x.kind===kind&&x.supported));
  fs.writeFileSync(path.join(bin,'claude.cmd'),'');
  fs.writeFileSync(path.join(dir('Applications','Codex'),'Codex.exe'),'');
  const win=clients({...options,platform:'win32'});
  assert.ok(win.some(x=>x.name==='Claude Code'&&x.kind==='terminal'));
  assert.ok(win.some(x=>x.name==='Codex'&&x.kind==='desktop'));
});

test('environment overrides select only the configured home and data locations',t=>{
  const {dir,log,options}=fixture(t);
  log(dir('.codex','sessions'),'ignored');
  const env={CODEX_HOME:dir('other'),CLAUDE_CONFIG_DIR:dir('cc'),XDG_DATA_HOME:dir('xdg')};
  log(dir('other','sessions'),'selected',true);
  dir('cc','projects');
  fs.writeFileSync(path.join(dir('xdg','opencode'),'opencode.db'),'invalid database');
  const result=discover({...options,env});
  assert.deepEqual(result.rows.map(r=>r.origin),['desktop']);
  assert.equal(source(result,'claude').status,'idle');
  assert.equal(source(result,'opencode').status,'warning');
  assert.equal(source(result,'opencode').paths[0].exists,true);
});

test('canonical duplicate paths are rejected, copied records count once, and settings survive restart',t=>{
  const {registry,dir,at,log}=fixture(t);
  const folder=dir('.codex','sessions'),other=dir('other','sessions');
  log(folder,'a');
  log(other,'a',true,1000);
  const original=log(other,'b');
  const reg=registry();
  const add=p=>reg.change({action:'sourceAdd',key:'codex',path:p});
  add(at('.codex'));assert.equal(reg.error,'duplicate');
  add(at('other'));assert.equal(reg.error,'');
  add(other);assert.equal(reg.error,'duplicate');
  const combined=source(registry().observe());
  assert.equal(combined.paths.length,2);
  assert.equal(combined.sessions,2);
  assert.equal(combined.desktop,1);
  assert.equal(combined.terminal,1);
  const change=msg=>registry().change({key:'codex',...msg});
  change({action:'sourceToggle',enabled:false});
  const disabled=registry().observe();
  assert.equal(source(disabled).status,'disabled');
  assert.deepEqual(disabled.rows,[]);
  change({action:'sourceToggle',enabled:true});
  assert.equal(source(registry().observe()).sessions,2);
  change({action:'sourceRemove',id:combined.paths.find(x=>!x.auto).id});
  const final=source(registry().observe());
  assert.equal(final.paths.length,1);
  assert.equal(final.sessions,1);
  assert.ok(fs.existsSync(original));
});

test('invalid paths and vanished directories stay isolated from healthy sources',t=>{
  const {registry,at,dir,home,log}=fixture(t),reg=registry();
  const add=p=>reg.change({action:'sourceAdd',key:'codex',path:p});
  const unrelated=dir('unrelated');
  fs.writeFileSync(path.join(unrelated,'rows.jsonl'),'{"type":"sample"}\n');
  for(const p of [home,'relative',at('missing'),unrelated,path.parse(home).root]){
    add(p);assert.equal(reg.error,'invalid');
  }
  log(dir('.codex','sessions'),'healthy');
  const folder=dir('other','sessions');
  add(folder);assert.equal(reg.error,'');
  fs.rmdirSync(folder);
  fs.writeFileSync(path.join(dir('.claude'),'projects'),'wrong type');
  const check=registry().observe();
  assert.equal(source(check).status,'warning');
  assert.equal(source(check,'claude').status,'warning');
  assert.equal(check.rows.length,1);
  assert.ok(check.warnings.length);
  assert.doesNotMatch(JSON.stringify(check.warnings),/tp-private-home/);
});

test('malformed settings pause monitoring until a valid file is restored and rescanned',t=>{
  const {dir,file,registry,log}=fixture(t);
  dir('.turnperch');
  log(dir('.codex','sessions'),'private');
  for(const content of ['{oops',JSON.stringify({disabled:[['codex']],extraSources:[]}),JSON.stringify({disabled:[],extraSources:[{key:'codex',path:'relative'}]})]){
    fs.writeFileSync(file,content);
    const reg=registry();
    const paused=reg.observe();
    assert.equal(paused.discovery.error,'unreadable');
    assert.ok(paused.warnings.length>0);
    assert.deepEqual(paused.rows,[]);
    reg.change({action:'sourceToggle',key:'codex',enabled:false});
    reg.refresh();
    assert.equal(reg.observe().discovery.error,'unreadable');
    assert.equal(fs.readFileSync(file,'utf8'),content);
    fs.writeFileSync(file,JSON.stringify({disabled:[],extraSources:[]}));
    reg.refresh();
    assert.equal(reg.observe().rows.length,1);
    assert.equal(reg.error,'');
  }
});

test('a failed write preserves the current selection and --no-work cannot be overridden',t=>{
  const {file,at,options,dir,log}=fixture(t);
  log(dir('.codex','sessions'),'active');
  const reg=new Registry(file,{...options,includeWork:false});
  fs.writeFileSync(at('.turnperch'),'file instead of folder');
  reg.change({action:'sourceToggle',key:'codex',enabled:false});
  assert.equal(reg.error,'save');
  assert.equal(source(reg.observe()).sessions,1);
  reg.change({action:'sourceToggle',key:'work',enabled:true});
  assert.equal(reg.error,'invalid');
  const work=source(reg.observe(),'work');
  assert.equal(work.status,'disabled');
  assert.equal(work.locked,true);
});

test('--diagnose exposes only aggregated counts and redacted paths, even for custom sources',t=>{
  const {at,dir,log,registry,home}=fixture(t);
  const custom=dir('PrivateClient');
  log(custom,'PrivateSession',true);
  log(dir('.codex','sessions'),'PrivateTerminal');
  const reg=registry();
  reg.change({action:'sourceAdd',key:'codex',path:custom});
  assert.equal(reg.error,'');
  const env={HOME:home,USERPROFILE:home,PATH:'',CODEX_HOME:at('.codex'),CLAUDE_CONFIG_DIR:at('.claude'),
    XDG_DATA_HOME:at('data'),TURNPERCH_HOME:at('.turnperch'),APPDATA:at('AppData')};
  if(process.env.SystemRoot)env.SystemRoot=process.env.SystemRoot;
  const result=spawnSync(process.execPath,['--no-warnings',path.join(__dirname,'../src/monitor.cjs'),'--diagnose'],
    {cwd:home,env,encoding:'utf8',timeout:10000});
  assert.equal(result.status,0,result.stderr);
  const report=JSON.parse(result.stdout);
  assert.deepEqual(Object.keys(report).sort(),['discovery','warnings']);
  assert.equal(source(report).sessions,2);
  assert.equal(source(report).terminal,1);
  assert.equal(source(report).desktop,1);
  assert.doesNotMatch(result.stdout+result.stderr,/tp-private-home|Private(?:Workspace|Client|Session|Terminal|Prompt)/i);
});

test('first launch offers installed Antigravity and agy separately without starting either',t=>{
  const {dir,registry,file}=fixture(t);
  dir('Applications','Antigravity.app');
  fs.writeFileSync(path.join(dir('.local','bin'),'agy'),'not an executable');
  const reg=registry(),before=reg.observe();
  const ag=source(before,'antigravity');
  assert.equal(before.discovery.onboarding,true);
  assert.deepEqual(ag.channels.filter(x=>x.detected).map(x=>x.origin),['desktop','terminal']);
  assert.ok(!fs.existsSync(file));
  assert.ok(before.discovery.clients.filter(c=>c.name==='Antigravity').every(c=>c.supported));
  reg.change({action:'sourceChannel',key:'antigravity',origin:'terminal',enabled:false});
  assert.equal(registry().observe().discovery.onboarding,true);
  reg.change({action:'sourceConfirm'});
  const next=registry().observe();
  assert.equal(next.discovery.onboarding,false);
  assert.deepEqual(source(next,'antigravity').channels.filter(x=>x.detected).map(x=>x.enabled),[true,false]);
});

test('unchecking one origin drops only its birds and keeps that selection after a pause and restart',t=>{
  const {dir,log,registry}=fixture(t);
  const folder=dir('.codex','sessions');
  for(const id of ['1','2']){log(folder,'cli'+id);log(folder,'app'+id,true);}
  const reg=registry();
  const set=(origin,enabled)=>reg.change({action:'sourceChannel',key:'codex',origin,enabled});
  const ids=registry().observe().rows.filter(r=>r.origin==='desktop').map(r=>r.id);
  set('terminal',false);
  const onlyApps=registry().observe();
  assert.deepEqual(onlyApps.rows.map(r=>r.id),ids);
  assert.equal(source(onlyApps).active,2);
  assert.equal(source(onlyApps).terminal,0);
  reg.change({action:'sourceToggle',key:'codex',enabled:false});
  assert.equal(registry().observe().rows.length,0);
  reg.change({action:'sourceToggle',key:'codex',enabled:true});
  assert.deepEqual(registry().observe().rows.map(r=>r.id),ids);
  set('desktop',false);set('ide',false);set('unknown',false);
  assert.equal(source(reg.observe()).status,'disabled');
  set('terminal',true);
  assert.deepEqual(registry().observe().rows.map(r=>r.origin),['terminal','terminal']);
  set('all',true);assert.equal(reg.error,'invalid');
  reg.change({action:'sourceChannel',key:'work',origin:'terminal',enabled:true});
  assert.equal(reg.error,'invalid');
});

test('upgrade keeps disabled providers and rejects corrupt channel selections without resetting them',t=>{
  const {file,dir,registry,log}=fixture(t);
  dir('.turnperch');
  log(dir('.codex','sessions'),'hidden');
  const old={extraSources:[],disabled:['codex']};
  fs.writeFileSync(file,JSON.stringify(old));
  const reg=registry();
  assert.equal(reg.observe().rows.length,0);
  reg.change({action:'sourceConfirm'});
  assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')).disabled,old.disabled);
  for(const channelOff of [['bad'],['work:terminal'],['codex:desktop:x'],null]){
    fs.writeFileSync(file,JSON.stringify({...old,channelOff}));
    assert.equal(registry().observe().discovery.error,'unreadable');
  }
});
