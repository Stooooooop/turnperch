'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const {Board}=require('../src/monitor.cjs');
const {hash}=require('../src/events.cjs');

function home(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'tp-restore-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:3}));
  return root;
}
function session(t,state){
  const file=path.join(home(t),'state.json');
  const row={id:'one',agent:'Codex',project:'Atlas',group:'atlas',state,at:Date.now()};
  let board=new Board(file);
  const show=(action,id=row.id)=>{
    if(action)board.action({action,id});
    return board.render({rows:[row]});
  };
  return {row,show,restart(){board=new Board(file);return show();}};
}

test('restore clears only the review mark and emits a one-frame focus hint, never another notification',t=>{
  for(const state of ['done','stopped','unread','quiet']){
    const {show,restart}=session(t,state);
    const initial=show();
    assert.equal(show('ack').rows[0].seen,true);
    assert.equal(restart().projects,0);
    const restored=show('restore');
    assert.equal(restored.restored,'one');
    assert.deepEqual(restored.rows,initial.rows);
    assert.equal(restored.projects,1);
    assert.deepEqual(restored.alerts,[]);
    assert.ok(!show().restored);
    assert.deepEqual(restart().rows,initial.rows);
  }
});

test('a recent session can be tracked without claiming it is running, then returned to history',t=>{
  const {show,restart,row}=session(t,'recent');
  row.agent='ChatGPT Work';
  assert.equal(show().projects,0);
  const restored=show('restore');
  assert.equal(restored.restored,row.id);
  for(const report of [restored,restart()]){
    assert.equal(report.rows[0].state,'recent');
    assert.equal(report.rows[0].tracked,true);
    assert.equal(report.rows[0].seen,false);
    assert.equal(report.projects,1);
    assert.deepEqual(report.alerts,[]);
  }
  assert.ok(!show('restore').restored);
  assert.equal(show('ack').projects,0);
  assert.ok(!restart().rows[0].tracked);
  assert.equal(show('restore').rows[0].tracked,true);
  row.state='running';row.at++;
  assert.ok(!show().rows[0].tracked);
  row.state='recent';row.at++;
  assert.deepEqual(show().alerts.map(a=>a.state),['unread']);
});

test('restoring a noted approval leaves it pending and a later request alerts once',t=>{
  const {row,show,restart}=session(t,'waiting');
  row.waitAt=row.at;row.waitKind='approval';
  const initial=show();
  assert.equal(show('ack').rows[0].noted,true);
  row.at++;
  assert.equal(restart().rows[0].noted,true);
  const restored=show('restore');
  assert.equal(restored.restored,row.id);
  assert.deepEqual(restored.rows,[{...initial.rows[0],at:row.at}]);
  assert.deepEqual(restored.alerts,[]);
  assert.equal(restart().rows[0].noted,false);
  row.state='running';row.at++;delete row.waitAt;
  show();
  row.state='waiting';row.waitAt=++row.at;
  assert.deepEqual(show().alerts.map(a=>a.id),[row.id]);
  assert.deepEqual(show().alerts,[]);
});

test('unknown IDs and already visible sessions cannot be restored',t=>{
  for(const state of ['running','waiting','done','quiet']){
    const {show}=session(t,state),initial=show();
    for(const id of ['missing','__proto__','one']){
      const next=show('restore',id);
      assert.ok(!next.restored);
      assert.deepEqual(next.rows,initial.rows);
      assert.deepEqual(next.alerts,[]);
    }
  }
});

test('--watch restores only the selected bird across restarts in a shared project',t=>{
  const root=home(t),folder=path.join(root,'.codex','sessions');
  fs.mkdirSync(folder,{recursive:true});
  for(const id of ['a','b']){
    const records=[{type:'session_meta',payload:{id,cwd:root,source:'exec'}},
      {type:'event_msg',timestamp:new Date().toISOString(),payload:{type:'task_complete'}}];
    fs.writeFileSync(path.join(folder,id+'.jsonl'),records.map(r=>JSON.stringify(r)).join('\n')+'\n');
  }
  function watch(...actions){
    const env={HOME:root,USERPROFILE:root,TURNPERCH_HOME:root,PATH:''};
    if(process.env.SystemRoot)env.SystemRoot=process.env.SystemRoot;
    const result=spawnSync(process.execPath,['--no-warnings',path.resolve(__dirname,'../src/monitor.cjs'),'--watch'],
      {env,cwd:root,encoding:'utf8',timeout:10000,input:actions.map(a=>JSON.stringify(a)+'\n').join('')});
    assert.equal(result.status,0,result.stderr);
    return result.stdout.trim().split('\n').map(line=>JSON.parse(line));
  }
  const id=hash('Codex:a'),other=hash('Codex:b');
  const reports=watch({action:'alias',id,alias:'Bird A'},{action:'ack',id},{action:'ack',id:other},{action:'restore',id},{action:'refresh'});
  assert.equal(reports[3].projects,0);
  assert.deepEqual(reports.map(r=>r.restored).filter(Boolean),[id]);
  for(const report of [...reports.slice(4),...watch()]){
    assert.equal(report.rows[0].alias,'Bird A');
    assert.equal(report.rows[0].code,reports[0].rows.find(r=>r.id===id).code);
    assert.deepEqual(report.rows.map(r=>[r.id,r.seen]),[[id,false],[other,true]]);
    assert.deepEqual(report.alerts,[]);
    assert.equal(report.projects,1);
  }
});
