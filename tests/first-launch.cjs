'use strict';
// Run with the Node binary inside the freshly extracted app. Never use a
// real agent profile or the user's list of monitored sources in this test.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawnSync}=require('node:child_process');
const home=fs.mkdtempSync(path.join(os.tmpdir(),'TurnPerch new user '));
const monitor=path.resolve(process.argv[2]);
const env={HOME:home,USERPROFILE:home,PATH:'/usr/bin:/bin',TURNPERCH_HOME:path.join(home,'.turnperch')};
function open(...actions) {
  const p=spawnSync(process.execPath,['--no-warnings',monitor,'--watch'],{
    cwd:home,env,input:actions.map(a=>JSON.stringify(a)+'\n').join(''),encoding:'utf8',timeout:20000
  });
  assert.equal(p.status,0,p.error?.message||p.stderr);
  return p.stdout.trim().split('\n').map(line=>JSON.parse(line));
}
try{
  const [empty]=open();
  assert.equal(empty.discovery.onboarding,true);
  assert.equal(empty.rows.length,0);
  const sessions=path.join(home,'.codex','sessions');
  fs.mkdirSync(sessions,{recursive:true});
  const start=(id,source,originator)=>{
    const meta={type:'session_meta',payload:{id,cwd:home,source,originator}};
    const event={timestamp:new Date(Date.now()-5000).toISOString(),type:'event_msg',payload:{type:'task_started'}};
    fs.writeFileSync(path.join(sessions,id+'.jsonl'),JSON.stringify(meta)+'\n'+JSON.stringify(event)+'\n');
  };
  start('alpha','vscode','Codex Desktop');start('beta','exec','codex_cli_rs');
  const toggle={action:'sourceChannel',key:'codex',origin:'terminal',enabled:false};
  const [auto,onlyDesktop,saved]=open(toggle,{action:'sourceConfirm'});
  assert.equal(auto.discovery.onboarding,true);
  assert.equal(auto.projects,1);
  assert.deepEqual(auto.rows.map(x=>x.origin).sort(),['desktop','terminal']);
  assert.equal(new Set(auto.rows.map(x=>x.code)).size,2);
  assert.deepEqual(onlyDesktop.rows.map(x=>x.origin),['desktop']);
  assert.equal(saved.discovery.onboarding,false);
  const [restarted,both]=open({...toggle,enabled:true});
  assert.equal(restarted.discovery.onboarding,false);
  assert.deepEqual(restarted.rows.map(x=>x.origin),['desktop']);
  assert.deepEqual(both.rows.map(x=>x.code).sort(),auto.rows.map(x=>x.code).sort());
  console.log('PASS clean profile, empty state, two default sessions, source selection, restart and stable codes.');
} finally {fs.rmSync(home,{recursive:true,force:true});}
