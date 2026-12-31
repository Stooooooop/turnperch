'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite'),{randomUUID}=require('node:crypto');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Board}=require('../src/monitor.cjs');
const {discover}=require('../src/discovery.cjs');
const {kind}=require('../src/jump.cjs');

function setup(t,source=1){
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'ag-lock-'));
  const root=path.join(home,'.gemini','antigravity'),thread=randomUUID();
  fs.mkdirSync(path.join(root,'conversations'),{recursive:true});
  const index=new DatabaseSync(path.join(root,'conversation_summaries.db'));
  const detail=new DatabaseSync(path.join(root,'conversations',thread+'.db'));
  t.after(()=>{index.close();detail.close();fs.rmSync(home,{recursive:true,force:true});});
  index.exec('PRAGMA journal_mode=DELETE; CREATE TABLE conversation_summaries(conversation_id TEXT,title TEXT,last_modified_time TEXT,step_count INTEGER,status TEXT,app_data_dir TEXT,project_id TEXT)');
  detail.exec('PRAGMA journal_mode=DELETE; CREATE TABLE steps(idx INTEGER,step_type INTEGER,status INTEGER); CREATE TABLE trajectory_meta(cascade_id TEXT,source INTEGER); INSERT INTO steps VALUES (1,15,3)');
  detail.prepare('INSERT INTO trajectory_meta VALUES (?,?)').run(thread,source);
  const board=new Board(),start=Date.now();
  index.prepare('INSERT INTO conversation_summaries VALUES (?,?,?,2,?,?,?)').run(thread,'same',new Date(start).toISOString(),'RUNNING','antigravity',randomUUID());
  const scan=(dt=0,options={})=>{
    const now=start+dt;
    const input=discover({home,now,disabled:['codex','claude','opencode','work'],detected:[],...options});
    const report=board.render(input,now);
    return {...report,stats:input.discovery.sources.find(s=>s.key==='antigravity')};
  };
  const update=(state,dt)=>index.prepare('UPDATE conversation_summaries SET status=?, last_modified_time=?').run(state,new Date(start+dt).toISOString());
  assert.equal(scan().rows[0].state,'running');
  update('IDLE',100);
  const ready=scan(100);
  assert.equal(ready.alerts.length,1);
  return {scan,index,detail,update,board,ready,thread};
}

for(const db of ['detail','index'])test('short '+db+' lock preserves one bird, blocks navigation and does not replay completion',t=>{
  const f=setup(t),old=f.ready.rows[0];
  f[db].exec('BEGIN EXCLUSIVE');
  for(const dt of [5100,10100]){
    const {rows,alerts,stats}=f.scan(dt);
    assert.equal(rows.length,1);
    assert.equal(rows[0].state,'done');
    assert.equal(rows[0].code,old.code);
    assert.equal(rows[0].stale,true);
    assert.equal(rows[0].canOpen,false);
    assert.equal(kind(f.board.destinations.get(old.id)),'');
    assert.equal(alerts.length,0);
    assert.equal(stats.sessions,1);
    assert.equal(stats.desktop,1);
    assert.ok(!JSON.stringify(rows).includes(f.thread));
  }
  f[db].exec('ROLLBACK');
  const clear=f.scan(15100);
  assert.equal(clear.rows[0].state,'done');
  assert.equal(clear.rows[0].stale,undefined);
  assert.equal(clear.alerts.length,0);
  assert.equal(kind(f.board.destinations.get(old.id)),'antigravity');
  f.update('RUNNING',20000);assert.equal(f.scan(20000).rows[0].state,'running');
  f.update('IDLE',25000);assert.equal(f.scan(25000).alerts.length,1);
});

test('repeated locks expire the snapshot without replaying the same alert',t=>{
  const {scan,detail}=setup(t);
  detail.exec('BEGIN EXCLUSIVE');
  assert.equal(scan(5000).rows[0].state,'done');
  assert.equal(scan(70000).rows[0].state,'recent');
  detail.exec('ROLLBACK');
  assert.equal(scan(75000).alerts.length,0);
});

test('same-store CLI does not become a desktop bird on read failure or bypass an explicit channel switch',t=>{
  const {scan,detail}=setup(t,17);
  detail.exec('BEGIN EXCLUSIVE');
  const cli=scan(5000,{channelOff:['antigravity:desktop']});
  assert.equal(cli.rows[0]?.origin,'terminal');
  assert.equal(cli.stats.terminal,1);
  assert.equal(scan(10000,{channelOff:['antigravity:terminal']}).rows.length,0);
});

test('disabling a source, a deleted session, changed turn, or mismatched metadata never restores a cached completion',t=>{
  const {scan,detail,index,update}=setup(t);
  detail.exec('BEGIN EXCLUSIVE');
  update('RUNNING',1500);
  assert.equal(scan(1500).rows[0].state,'running');
  detail.exec('ROLLBACK');
  update('IDLE',2000);assert.equal(scan(2000).rows[0].state,'done');
  detail.exec("UPDATE trajectory_meta SET cascade_id='other'");
  assert.notEqual(scan(3000).rows[0].state,'done');
  index.exec('DELETE FROM conversation_summaries');
  assert.equal(scan(4000).rows.length,0);
  const next=setup(t);
  next.index.exec('BEGIN EXCLUSIVE');
  assert.equal(next.scan(5000,{disabled:['antigravity']}).rows.length,0);
  assert.equal(next.scan(10000).rows.length,0);
});

test('a newer, disabled agy winner still suppresses its old desktop copy during a subsequent index lock',t=>{
  const {scan,index,thread}=setup(t);
  const f=index.prepare('PRAGMA database_list').get().file;
  const root=path.join(path.dirname(path.dirname(f)),'antigravity-cli');
  fs.mkdirSync(path.join(root,'conversations'),{recursive:true});
  fs.copyFileSync(f,path.join(root,path.basename(f)));
  const cli=new DatabaseSync(path.join(root,path.basename(f)));
  t.after(()=>{if(cli.isOpen)cli.close();});
  cli.prepare("UPDATE conversation_summaries SET app_data_dir='antigravity-cli',last_modified_time=?").run(new Date(Date.now()+1000).toISOString());
  const log=path.join(root,'conversations',thread+'.db');
  fs.copyFileSync(path.join(path.dirname(f),'conversations',thread+'.db'),log);
  const steps=new DatabaseSync(log);
  steps.exec('UPDATE trajectory_meta SET source=17');steps.close();
  const off={channelOff:['antigravity:terminal']};
  assert.equal(scan(2000,off).rows.length,0);
  cli.exec('BEGIN EXCLUSIVE');
  assert.equal(scan(7000,off).rows.length,0);
  cli.exec('ROLLBACK');cli.close();
  assert.equal(scan(12000).rows[0].origin,'terminal');
});

test('a verified project id is only sent for a native click, never a cached or serialized row',t=>{
  const {board,ready,thread}=setup(t),{id}=ready.rows[0],row=board.destinations.get(id);
  const {destination,routeKey}=require('../src/jump.cjs');
  const project=row.binding.project;
  assert.deepEqual(destination(row,id),{id,kind:'antigravity',thread,project});
  const key=routeKey(row);
  row.binding.project=project.toUpperCase();
  assert.equal(routeKey(row),key);
  assert.equal(destination(row,id).project,project);
  row.binding.project='invalid';
  assert.ok(!('project' in destination(row,id)));
  assert.ok(!JSON.stringify(ready).includes(project));
});

test('native host revalidates before copying a CLI ID and never exposes it in the board', {skip:process.platform!=='darwin'},t=>{
  const {spawnSync}=require('node:child_process');
  const {index,ready,thread}=setup(t,17),id=ready.rows[0].id;
  const home=path.resolve(index.prepare('PRAGMA database_list').get().file,'../../..');
  const actions=[
    {action:'copyResume',id,serial:17},
    {action:'sourceChannel',key:'antigravity',origin:'terminal',enabled:false},
    {action:'copyResume',id,serial:18}
  ];
  const child=spawnSync(process.execPath,['--no-warnings',require.resolve('../src/monitor.cjs'),'--watch'],{
    env:{HOME:home,TURNPERCH_HOME:home,TURNPERCH_HOST:'mac',PATH:''},
    input:actions.map(x=>JSON.stringify(x)+'\n').join(''),encoding:'utf8',timeout:10000
  });
  assert.equal(child.status,0,child.stderr);
  const results=child.stdout.trim().split('\n').map(line=>JSON.parse(line));
  assert.equal(results.length,4);
  assert.deepEqual(results[1].destination,{id,kind:'copyResume',serial:17,thread});
  assert.deepEqual(results[3].destination,{id,kind:'unavailable',serial:18});
  delete results[1].destination;
  assert.ok(!JSON.stringify(results).includes(thread));
  assert.ok(!fs.readFileSync(path.join(home,'state.json'),'utf8').includes(thread));
});
