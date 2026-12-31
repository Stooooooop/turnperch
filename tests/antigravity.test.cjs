'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {randomUUID}=require('node:crypto');
const {pathToFileURL}=require('node:url');
const {scanAntigravity}=require('../src/antigravity.cjs');
const {hash}=require('../src/events.cjs');

const now=Date.UTC(2026,11,20),minute=60000;
const utc=t=>new Date(t).toISOString().replace('T',' ').replace('Z','123+00:00');

function fixture(t){
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'turnperch agy #'));
  const connections=[];
  t.after(()=>{
    for(const db of connections)if(db.isOpen)db.close();
    fs.rmSync(home,{recursive:true,force:true,maxRetries:3});
  });
  function open(file){
    const db=new DatabaseSync(file);
    connections.push(db);
    return db;
  }
  function store(owner){
    const root=path.join(home,'.gemini',owner);
    fs.mkdirSync(path.join(root,'conversations'),{recursive:true});
    const file=path.join(root,'conversation_summaries.db'),db=open(file);
    db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE conversation_summaries(conversation_id TEXT PRIMARY KEY,title TEXT,preview TEXT,
        step_count INTEGER,last_modified_time datetime,workspace_uris TEXT,status TEXT,source TEXT,project_id TEXT,
        parent_conversation_id TEXT,nesting_depth INTEGER,not_fully_idle numeric,killed numeric,
        last_user_input_time datetime,app_data_dir TEXT,raw_summary BLOB);
      CREATE TABLE conversation_parents(conversation_id TEXT PRIMARY KEY,parent_id TEXT);`);
    const insert=db.prepare('INSERT INTO conversation_summaries VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
    function add(name,{id=randomUUID(),at=now-minute,workspace=pathToFileURL(path.join(home,'Example')).href,
      status='CASCADE_RUN_STATUS_IDLE',source='',project='test-project-id',parent='',depth=0,busy=0,killed=0,
      dataDir=owner,count=2}={}){
      insert.run(id,name,'hidden preview',count,utc(at),JSON.stringify([workspace]),status,source,project,
        parent,depth,busy,killed,utc(at-minute),dataDir,Buffer.from('hidden summary'));
      return id;
    }
    function detail(id,{source=1,type=15,status=3,idx=1,cascade=id}={}){
      const db=open(path.join(root,'conversations',id+'.db'));
      db.exec(`PRAGMA journal_mode=WAL;
        CREATE TABLE trajectory_meta(cascade_id TEXT,source INTEGER);
        CREATE TABLE steps(idx INTEGER PRIMARY KEY,step_type INTEGER,status INTEGER,step_payload BLOB);`);
      db.prepare('INSERT INTO trajectory_meta VALUES (?,?)').run(cascade,source);
      db.prepare('INSERT INTO steps VALUES (?,?,?,?)').run(idx,type,status,Buffer.from('hidden payload'));
      return db;
    }
    return {db,file,add,detail};
  }
  const desktop=store('antigravity'),terminal=store('antigravity-cli');
  const scan=opts=>scanAntigravity({home,now,...opts});
  return {home,desktop,terminal,scan};
}
const states=report=>Object.fromEntries(report.rows.map(x=>[x.label,x.state]));

test('two simultaneous desktop and two agy sessions in a shared workspace keep independent IDs and channels',t=>{
  const {desktop,terminal,scan}=fixture(t);
  const a=desktop.add('same name',{status:'CASCADE_RUN_STATUS_RUNNING'});
  const b=desktop.add('same name');
  desktop.detail(b);
  const c=desktop.add('same name',{status:'CASCADE_RUN_STATUS_BUSY'});
  desktop.detail(c,{source:17,type:21,status:9});
  const d=terminal.add('same name',{killed:1});
  // The CLI mirror contains a newer, empty copy of the first desktop row.
  terminal.add('mirror',{id:a,dataDir:'antigravity',status:'',at:now});
  const report=scan();
  assert.deepEqual(report.warnings,[]);
  assert.equal(report.rows.length,4);
  const find=id=>report.rows.find(r=>r.id===hash('Antigravity:'+id));
  assert.equal(find(a).state,'running');
  assert.equal(find(a).since,now-2*minute);
  assert.equal(find(b).state,'done');
  assert.equal(find(c).state,'waiting');
  assert.equal(find(c).waitKind,'approval');
  assert.equal(find(c).waitAt,now-minute);
  assert.equal(find(d).state,'stopped');
  assert.ok(report.rows.every(r=>r.project==='Example' && r.label==='same name'));
  assert.equal(new Set(report.rows.map(r=>r.group)).size,1);
  for(const id of [a,b,c,d]){
    const expected=[a,b].includes(id)?'desktop':'terminal';
    assert.equal(find(id).origin,expected);
    assert.equal(find(id).binding.thread,id);
    assert.equal(path.basename(find(id).binding.log),id+'.db');
    assert.equal(path.basename(find(id).binding.lock),id+'.lock');
    assert.ok(!JSON.stringify(report).includes(id));
  }
  assert.doesNotMatch(JSON.stringify(report),/hidden|test-project-id|mirror/);
  assert.deepEqual(scan({desktopDB:null}).rows.map(x=>x.id).sort(),[find(c).id,find(d).id].sort());
  assert.deepEqual(scan({terminalDB:null}).rows.map(x=>x.id).sort(),[find(a).id,find(b).id].sort());
  assert.deepEqual(scan({desktopDB:null,terminalDB:null}),{rows:[],warnings:[]});
});

test('only corroborated final responses count as done, stale activity and explicit interruptions remain distinct',t=>{
  const {desktop:d,scan}=fixture(t);
  d.add('idle');
  d.add('unrecognized',{status:'other'});
  d.add('stale',{at:now-16*minute,status:'CASCADE_RUN_STATUS_BUSY'});
  d.detail(d.add('running',{status:'CASCADE_RUN_STATUS_RUNNING'}));
  d.detail(d.add('overlap',{busy:1}));
  d.detail(d.add('old response'),{idx:0});
  d.detail(d.add('tool'),{type:21,status:3});
  d.detail(d.add('error'),{type:17});
  d.detail(d.add('failed'),{status:7});
  d.detail(d.add('cancel'),{status:6});
  d.detail(d.add('interrupted'),{status:12});
  d.detail(d.add('question'),{type:138,status:9});
  d.detail(d.add('killed',{killed:1}),{type:138,status:9});
  d.detail(d.add('done'));
  const report=scan();
  assert.deepEqual(report.warnings,[]);
  assert.deepEqual(states(report),{idle:'recent',unrecognized:'recent',stale:'quiet',running:'running',
    overlap:'recent','old response':'recent',tool:'recent',error:'stopped',failed:'stopped',cancel:'stopped',
    interrupted:'stopped',question:'waiting',killed:'stopped',done:'done'});
  assert.equal(report.rows.find(r=>r.label==='question').waitKind,'input');
  assert.equal(states(scan({quiet:20})).stale,'running');
});

test('subagents, unknown IDs, previous days, future sessions and remote workspaces do not create unsafe targets',t=>{
  const {desktop:d,scan}=fixture(t);
  d.add('old',{at:now-25*60*minute});
  d.add('future',{at:now+2*minute});
  d.add('not uuid',{id:'../../outside'});
  d.add('nested',{depth:1});
  d.add('child',{parent:randomUUID()});
  d.detail(d.add('subagent'),{source:16});
  const child=d.add('child link');
  d.db.prepare('INSERT INTO conversation_parents VALUES (?,?)').run(child,randomUUID());
  d.add('remote',{workspace:'file://untrusted/share'});
  d.add('non-local',{workspace:'https://untrusted/private'});
  const report=scan();
  assert.deepEqual(states(report),{remote:'recent','non-local':'recent'});
  assert.ok(report.rows.every(r=>!r.cwd));
  assert.equal(report.rows[0].group,report.rows[1].group);
  assert.doesNotMatch(JSON.stringify(report),/untrusted|outside|test-project-id/);
  assert.equal(scan({hours:26}).rows.length,3);
  assert.ok(scan({titles:false}).rows.every(r=>/^#[a-f0-9]{7}$/.test(r.label)));
});

test('mismatched step DBs do not infer completion, partial failures never discard the healthy source',t=>{
  const {desktop:d,terminal,scan}=fixture(t);
  const id=d.add('conflict');
  d.detail(id,{cascade:randomUUID()});
  terminal.add('cli',{status:'CASCADE_RUN_STATUS_RUNNING'});
  const report=scan();
  assert.deepEqual(states(report),{conflict:'recent',cli:'running'});
  assert.equal(report.rows.find(r=>r.label==='conflict').binding.ambiguous,true);
  assert.match(report.warnings[0],/step metadata/);
  d.db.close();
  fs.writeFileSync(d.file,'not SQLite, hidden data');
  const partial=scan();
  assert.deepEqual(states(partial),{cli:'running'});
  assert.match(partial.warnings[0],/index/);
  assert.doesNotMatch(partial.warnings.join(),/hidden|turnperch agy/);
});

test('live SQLite WAL exposes only committed turns, dormant WAL leaves no sidecars or edits',t=>{
  const {desktop:d,scan}=fixture(t);
  const id=d.add('task',{status:'CASCADE_RUN_STATUS_RUNNING'});
  const log=d.detail(id,{type:21,status:2});
  d.db.exec('BEGIN IMMEDIATE');
  d.db.exec("UPDATE conversation_summaries SET status='CASCADE_RUN_STATUS_IDLE'");
  log.exec('UPDATE steps SET step_type=15,status=3');
  assert.deepEqual(states(scan()),{task:'running'});
  d.db.exec('COMMIT');
  assert.deepEqual(states(scan()),{task:'done'});
  d.db.close();log.close();
  const root=path.dirname(d.file);
  const names=()=>fs.readdirSync(root,{recursive:true}).sort();
  const before=names(),bytes=fs.readFileSync(d.file);
  assert.deepEqual(states(scan()),{task:'done'});
  assert.deepEqual(names(),before);
  assert.deepEqual(fs.readFileSync(d.file),bytes);
});

test('mixed desktop and terminal turns keep bird codes, independent state, exact destinations and saved selections',t=>{
  const {Registry}=require('../src/discovery.cjs');
  const {Board}=require('../src/monitor.cjs');
  const {destination,kind}=require('../src/jump.cjs');
  const {home,desktop:d,terminal:c}=fixture(t);
  const config=path.join(home,'.turnperch','sources.json');
  let registry=new Registry(config,{home,now});
  const board=new Board(),start={status:'CASCADE_RUN_STATUS_RUNNING'};
  const a=d.add('task',start), b=d.add('task',start), x=d.add('task',start), y=c.add('task',start);
  d.detail(a,{status:8});
  const bSteps=d.detail(b,{status:8});
  const xSteps=d.detail(x,{source:17,status:8});
  c.detail(y,{source:17,status:8});
  const scan=()=>registry.observe();
  const first=scan(),initial=board.render(first,now);
  const provider=first.discovery.sources.find(s=>s.key==='antigravity');
  assert.deepEqual([provider.desktop,provider.terminal,provider.active],[2,2,4]);
  assert.equal(initial.rows.length,4);
  const codes=new Map(initial.rows.map(r=>[r.id,r.code]));
  assert.equal(new Set(codes.values()).size,4);
  assert.ok([...codes.values()].every(c=>/^AG\d{2}$/.test(c)));
  const terminals=[x,y];
  for(const r of first.rows){
    const id=r.binding.thread;
    if([a,b].includes(id)){
      assert.equal(kind(r),'antigravity');
      assert.equal(destination(r,r.id).thread,id);
      continue;
    }
    const n=terminals.indexOf(id);
    assert.ok(n>=0);
    const pid=1500+n,tty='/dev/ttys00'+n;
    const run=args=>{
      if(args[0]==='--' || args.includes('+d')){
        const lock=r.binding.lock;
        assert.equal(path.basename(lock),id+'.lock');
        if(args[0]==='--')assert.equal(args[1],lock);
        else assert.deepEqual(args.slice(0,5),['-a','-p',String(pid),'+d',path.dirname(lock)]);
        return 'p'+pid+'\ncagy\nf6\nau\ntREG\nn'+lock+'\n';
      }
      if(args[1]==='-d')assert.deepEqual(args,['-a','-d','0,1,2','--',tty]);
      else assert.equal(args[2],String(pid));
      return 'p'+pid+'\ncagy\nf0\nau\ntCHR\nn'+tty+'\n';
    };
    assert.deepEqual(destination(r,r.id,run),{id:r.id,kind:'terminal',tty});
    assert.equal(destination(r,r.id,()=>'').kind,'unavailable');
  }
  bSteps.exec('UPDATE steps SET status=3');
  d.db.prepare("UPDATE conversation_summaries SET status='CASCADE_RUN_STATUS_IDLE', last_modified_time=? WHERE conversation_id=?").run(utc(now),b);
  xSteps.exec('UPDATE steps SET step_type=138,status=9');
  c.db.prepare('UPDATE conversation_summaries SET killed=1 WHERE conversation_id=?').run(y);
  const next=board.render(scan(),now);
  assert.deepEqual([a,b,x,y].map(thread=>next.rows.find(r=>r.id===hash('Antigravity:'+thread)).state),
    ['running','done','waiting','stopped']);
  assert.equal(next.alerts.length,3);
  assert.ok(next.rows.every(r=>codes.get(r.id)===r.code));
  assert.equal(board.render(scan(),now).alerts.length,0);
  const toggle=(origin,enabled)=>registry.change({action:'sourceChannel',key:'antigravity',origin,enabled});
  toggle('desktop',false);
  registry=new Registry(config,{home,now});
  assert.deepEqual(scan().rows.map(r=>r.binding.thread).sort(),[x,y].sort());
  toggle('terminal',false);
  assert.equal(scan().rows.length,0);
  toggle('desktop',true);
  assert.deepEqual(scan().rows.map(r=>r.binding.thread).sort(),[a,b].sort());
  toggle('terminal',true);
  assert.ok(board.render(scan(),now).rows.every(r=>codes.get(r.id)===r.code));
});

test('shared summaries identify agy even without a CLI index, keep unknowns separate, and reject ambiguous routes',t=>{
  const {discover}=require('../src/discovery.cjs');
  const {kind,routeKey}=require('../src/jump.cjs');
  const {home,desktop:d,terminal:c,scan}=fixture(t);
  const id=d.add('resumable'),log=d.detail(id);
  const first=scan().rows[0];
  log.exec('UPDATE trajectory_meta SET source=17');
  const changed=scan().rows[0];
  assert.equal(changed.id,first.id);
  assert.equal(changed.origin,'terminal');
  assert.notEqual(routeKey(first),routeKey(changed));
  c.add('same timestamp',{id,project:'different-project'});
  assert.equal(kind(scan().rows[0]),'');
  c.db.close();fs.unlinkSync(c.file);
  d.detail(d.add('unknown'),{source:99});
  d.detail(d.add('other'),{source:22});
  d.add('unspecified',{source:'CORTEX_TRAJECTORY_SOURCE_UNSPECIFIED'});
  d.add('shared',{source:'CORTEX_TRAJECTORY_SOURCE_CLI'});
  d.add('enum',{source:17,status:2});
  d.detail(d.add('disagree',{source:'CORTEX_TRAJECTORY_SOURCE_CLI'}),{source:22});
  const report=discover({home,now});
  assert.deepEqual(Object.fromEntries(report.rows.map(r=>[r.label,r.origin])),
    {resumable:'terminal',unknown:'unknown',unspecified:'unknown',other:'ide',shared:'terminal',
      enum:'terminal',disagree:'unknown'});
  assert.equal(states(report).enum,'running');
  assert.ok(report.rows.filter(r=>r.origin!=='terminal').every(r=>kind(r)===''));
  const cliOnly=discover({home,now,channelOff:['antigravity:desktop','antigravity:unknown','antigravity:ide']});
  assert.deepEqual(cliOnly.rows.map(r=>r.label).sort(),['enum','resumable','shared']);
});

test('a disabled newer store suppresses stale copies before filtering in either direction',t=>{
  const {discover}=require('../src/discovery.cjs');
  const {home,desktop:d,terminal:c,scan}=fixture(t);
  const x=d.add('old desktop'),y=c.add('old agy');
  d.detail(x);c.detail(y,{source:17});
  c.detail(c.add('new agy',{id:x,at:now}),{source:17});
  d.detail(d.add('new desktop',{id:y,at:now}));
  assert.deepEqual(states(scan()),{'new agy':'done','new desktop':'done'});
  for(const off of ['desktop','terminal']){
    const expected=off==='desktop'?{'new agy':'done'}:{'new desktop':'done'};
    assert.deepEqual(states(scan({[off+'DB']:null})),expected);
    const report=discover({home,now,channelOff:['antigravity:'+off]});
    assert.deepEqual(states(report),expected);
    assert.deepEqual(report.agFiltered,[{id:hash('Antigravity:'+(off==='desktop'?y:x)),store:off,at:now}]);
    assert.doesNotMatch(JSON.stringify(report),/agFiltered/);
  }
  const tie=d.add('tied');
  d.detail(tie);c.detail(c.add('other',{id:tie}),{source:17});
  const same=scan().rows.filter(r=>r.id===hash('Antigravity:'+tie));
  assert.equal(same.length,1);
  assert.equal(same[0].binding.ambiguous,true);
  assert.deepEqual(states(scan({terminalDB:null})),{'new desktop':'done'});
  assert.deepEqual(states(scan({desktopDB:null})),{'new agy':'done'});
});

test('UUID casing is stable across indices, physical filenames and trajectory IDs',t=>{
  const {desktop:d,terminal:c,scan}=fixture(t);
  const id='ab12cd34-abcd-4abc-babc-1200fedcba90',upper=id.toUpperCase(),mixed=id.replace('cd','CD');
  const key=hash('Antigravity:'+id);
  d.add('desktop',{id:upper});
  d.detail(mixed,{cascade:id});
  const first=scan().rows[0];
  assert.equal(first.id,key);
  assert.equal(first.binding.thread,id);
  assert.equal(first.state,'done');
  assert.equal(path.basename(first.binding.log),mixed+'.db');
  c.add('new agy',{id,at:now});
  c.detail(upper,{cascade:mixed,source:17,type:21,status:9});
  const dir=path.join(path.dirname(c.file),'presence');
  fs.mkdirSync(dir);fs.writeFileSync(path.join(dir,mixed+'.lock'),'');
  const report=scan();
  assert.deepEqual(states(report),{'new agy':'waiting'});
  const [row]=report.rows;
  assert.equal(row.id,key);
  assert.equal(row.binding.thread,id);
  assert.equal(path.basename(row.binding.log),upper+'.db');
  assert.equal(path.basename(row.binding.lock),mixed+'.lock');
  assert.equal(row.binding.ambiguous,false);
  assert.deepEqual(states(scan({terminalDB:null})),{});
  assert.doesNotMatch(JSON.stringify(report),/ab12cd34/i);
});

test('scan exposes private, targeted failure information for stale-state protection',t=>{
  const {discover}=require('../src/discovery.cjs');
  const {home,desktop:d,terminal:c,scan}=fixture(t);
  const x=d.add('shared');
  const log=d.detail(x,{source:17});
  d.add('missing');
  d.detail(d.add('mismatch'),{cascade:randomUUID()});
  const healthy=scan();
  assert.deepEqual(healthy.agIssues,[]);
  assert.equal(healthy.rows.find(r=>r.label==='missing').binding.stepIssue,'missing');
  assert.equal(healthy.rows.find(r=>r.label==='mismatch').binding.stepIssue,'mismatch');
  assert.equal(healthy.rows.find(r=>r.label==='shared').binding.stepIssue,undefined);
  log.exec('PRAGMA journal_mode=DELETE; BEGIN EXCLUSIVE');
  c.db.close();fs.writeFileSync(c.file,'unavailable');
  const partial=discover({home,now});
  assert.deepEqual(partial.agIssues,['terminal']);
  const {binding}=partial.rows.find(r=>r.label==='shared');
  assert.equal(binding.indexIssue,true);
  assert.equal(binding.store,'desktop');
  assert.equal(binding.steps,2);
  assert.equal(binding.stepIssue,'unavailable');
  assert.equal(binding.ambiguous,true);
  const cli=discover({home,now,channelOff:['antigravity:desktop']});
  assert.deepEqual(cli.agOmitted.find(r=>r.id===hash('Antigravity:'+x)),
    {id:hash('Antigravity:'+x),store:'desktop',steps:2,at:now-minute,stepIssue:'unavailable'});
  assert.doesNotMatch(JSON.stringify(cli),/agIssues|agOmitted|shared|stepIssue/);
  log.exec('ROLLBACK');
  fs.unlinkSync(c.file);
  const recovered=discover({home,now});
  assert.deepEqual(recovered.agIssues,[]);
  assert.equal(recovered.rows.find(r=>r.label==='shared').origin,'terminal');
});

test('disabled providers are never opened and a disabled CLI store is used only to deduplicate',t=>{
  const {discover}=require('../src/discovery.cjs');
  const {home,desktop:d,terminal:c}=fixture(t);
  const x=d.add('old');
  c.detail(c.add('new',{id:x,at:now}),{source:17});
  const opened=[];
  const open=fs.openSync;
  t.mock.method(fs,'openSync',(file,...args)=>{
    if(String(file).startsWith(home))opened.push(file);
    return open(file,...args);
  });
  discover({home,now,disabled:['antigravity']});
  assert.deepEqual(opened,[]);
  const report=discover({home,now,channelOff:['antigravity:terminal']});
  assert.deepEqual(report.rows,[]);
  assert.ok(opened.includes(c.file));
  assert.ok(!opened.some(f=>f.includes('/conversations/')));
});

test('newer ownership beyond the disabled store scan limit still vetoes an old bird',t=>{
  const {desktop:d,terminal:c,scan}=fixture(t);
  const x=d.add('old desktop',{at:now-120000});
  d.detail(x);
  c.add('newer cli',{id:x,at:now-60000});
  for(let i=0;i<155;i++)c.add('other',{at:now-i});
  d.add('unrelated',{at:now-121000});
  assert.deepEqual(states(scan({terminalDB:null})),{unrelated:'recent'});
});

test('microseconds resolve ownership and unreadable steps do not lose a confirmed agy origin',t=>{
  const {desktop:d,terminal:c,scan}=fixture(t);
  const id=d.add('older desktop');
  d.detail(id);
  c.detail(c.add('newer CLI',{id}),{source:17});
  c.db.prepare('UPDATE conversation_summaries SET last_modified_time=?').run(utc(now-minute).replace('123+','456+'));
  const shared=d.add('shared');
  d.detail(shared,{source:17}).exec('DROP TABLE steps');
  const report=scan();
  assert.deepEqual(states(report),{'newer CLI':'done',shared:'recent'});
  assert.equal(report.rows.find(r=>r.label==='shared').origin,'terminal');
  assert.equal(report.rows.find(r=>r.label==='shared').binding.stepIssue,'unavailable');
  assert.deepEqual(scan({terminalDB:null}).rows,[]);
});

test('conflicting explicit client and CLI origins cannot select a desktop or terminal route',t=>{
  const {desktop:d,scan}=fixture(t);
  d.detail(d.add('client',{source:'CORTEX_TRAJECTORY_SOURCE_CASCADE_CLIENT'}),{source:17});
  d.detail(d.add('cli',{source:'CORTEX_TRAJECTORY_SOURCE_CLI'}),{source:1});
  const report=scan();
  assert.deepEqual(report.rows.map(r=>r.origin),['unknown','unknown']);
});
