'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {Board}=require('../src/monitor.cjs');
const {base,apply,row}=require('../src/events.cjs');

const minute=60000;
function entry(id,at,state='running',fields={}){
  return {id,at,state,project:'Atlas',group:'one',agent:'Codex',...fields};
}
function stream(agent='Codex'){
  const s=base(agent);
  function add(at,record){apply(s,{timestamp:new Date(at).toISOString(),...record});}
  function event(at,type,payload={}){add(at,{type:'event_msg',payload:{type,...payload}});}
  function read(now){return row(s,'synthetic',now,15*minute);}
  return {add,event,read};
}

test('interrupted scans cannot replay old alerts or leave a missing bird actionable',()=>{
  const board=new Board(),now=Date.now(),a=entry('a',now),b=entry('b',now);
  const report=(n,...rows)=>board.render({rows},now+n);
  report(0,a,b);
  a.state='waiting';a.waitAt=a.at=now+3000;
  b.state='done';b.at=a.at;
  assert.equal(report(5000,a,b).alerts.length,2);
  assert.deepEqual(report(10000).rows,[]);
  board.action({action:'ack',id:'b'});
  assert.deepEqual(report(15000,b).alerts,[]);
  a.at+=10000;
  const recovered=report(20000,a,b);
  assert.deepEqual(recovered.alerts,[]);
  assert.ok(recovered.rows.every(r=>r.attention));
  assert.deepEqual(report(21000,entry('a',now,'done')).alerts,[]);
  assert.deepEqual(report(22000,a,b).alerts,[]);
  report(25000);
  a.waitAt=a.at=now+26000;
  assert.deepEqual(report(30000,a,b).alerts.map(r=>r.id),['a']);
  assert.deepEqual(report(35000,a,b).alerts,[]);
});

test('acknowledging a request removes it from attention, not tracking or the original agent',()=>{
  const board=new Board(),now=Date.now();
  const a=entry('a',now,'waiting',{waitAt:now}),b=entry('b',now,'done');
  const show=()=>board.render({rows:[a,b]},now+10000);
  show();
  board.action({action:'ack',id:a.id});
  const noted=show();
  assert.deepEqual(noted.rows.map(r=>[r.id,r.state,r.noted,r.seen,r.attention]),
    [['b','done',false,false,true],['a','waiting',true,false,false]]);
  assert.equal(noted.projects,1);
  assert.deepEqual(noted.alerts,[]);
  board.action({action:'restore',id:a.id});
  const restored=show();
  assert.equal(restored.rows[0].attention,true);
  assert.deepEqual(restored.alerts,[]);
  board.action({action:'ack',id:a.id});
  show();
  a.at=a.waitAt=now+5000;
  assert.deepEqual(show().alerts.map(r=>r.id),['a']);
});

test('parallel Codex turns use their own clocks and time the oldest unanswered request',()=>{
  const a=stream(),b=stream(),now=Date.now(),board=new Board();
  a.add(now,{type:'session_meta',payload:{id:'a',source:'exec'}});
  b.add(now,{type:'session_meta',payload:{id:'b',originator:'Codex Desktop'}});
  a.event(now,'task_started',{turn_id:'first'});
  b.event(now+100,'turn_started');
  a.event(now+150,'user_message',{message:'private prompt'});
  a.event(now+200,'token_count');
  b.event(now+250,'agent_message');
  const read=()=>board.render({rows:[a.read(now+1000),b.read(now+1000)]},now+1000);
  const first=read();
  assert.deepEqual(first.rows.map(r=>[r.origin,r.since,r.at]),
    [['desktop',now+100,now+250],['terminal',now,now+200]]);
  assert.ok(first.rows.every(r=>!r.estimated));
  a.event(now+300,'exec_approval_request',{call_id:'A'});
  a.event(now+400,'request_user_input',{call_id:'B'});
  a.event(now+500,'request_user_input',{call_id:'B'});
  const waiting=read().rows[0];
  assert.equal(waiting.since,now+300);
  assert.equal(waiting.at,now+500);
  assert.equal(waiting.waitKind,'mixed');
  a.event(now+600,'exec_command_begin',{call_id:'A'});
  const partial=read();
  assert.equal(partial.rows[0].since,now+400);
  assert.deepEqual(partial.alerts,[]);
  a.event(now+700,'turn_started',{turn_id:'next'});
  assert.equal(read().rows[0].since,now+700);
  assert.doesNotMatch(JSON.stringify(first),/private prompt/);
});

test('Claude tool traffic preserves turn time, while a new user turn or fork resets it',()=>{
  const s=stream('Claude Code'),now=Date.now(),board=new Board();
  function send(delta,type,content,sessionId='a'){
    s.add(now+delta,{type,sessionId,message:{content}});
    return board.render({rows:[s.read(now+delta)]},now+delta).rows[0];
  }
  send(0,'user','private');
  assert.equal(send(100,'assistant',[{type:'tool_use',name:'AskUserQuestion',id:'Q'}]).since,now+100);
  assert.equal(send(200,'user',[{type:'tool_result',tool_use_id:'Q'}]).since,now);
  assert.equal(send(300,'user','next').since,now+300);
  const fork=send(400,'assistant',[],'b');
  assert.equal(fork.since,fork.at);
  assert.equal(fork.estimated,true);
});

test('stale flags follow the last signal, independently of duration and review state',()=>{
  const board=new Board(),now=Date.now(),old=now-20*minute;
  const a=entry('a',old,'waiting',{waitAt:old}),b=entry('b',old,'running',{agent:'ChatGPT Work'});
  const report=()=>board.render({rows:[a,b]},now);
  const first=report();
  assert.ok(first.rows.every(r=>r.stale));
  assert.equal(first.rows[0].state,'waiting');
  assert.equal(first.rows[1].estimated,true);
  a.at=b.at=now;
  const fresh=report();
  assert.ok(fresh.rows.every(r=>!r.stale));
  assert.deepEqual(fresh.rows.map(r=>r.since),[old,now]);
  assert.deepEqual(fresh.alerts,[]);
  const quiet=entry('q',now,'quiet',{lostSignal:true});
  assert.equal(board.render({rows:[quiet]},now).rows[0].stale,true);
  assert.ok(!board.render({rows:[entry('m',old,'waiting',{manual:true})]},now).rows[0].stale);
});

test('local short names favor nicknames, then existing titles, then the project',()=>{
  const board=new Board(),now=Date.now();
  const a=entry('a',now,'running',{label:'Update export tests'}),b=entry('b',now,'running',{label:'#abc1234'});
  const names=()=>board.render({rows:[a,b]},now).rows.map(r=>r.short);
  assert.deepEqual(names(),['export tests','Atlas']);
  board.action({action:'alias',id:'a',alias:'修复付款失败后的跳转问题'});
  board.action({action:'alias',id:'b',alias:'abcdefghijklmnop'});
  assert.deepEqual(names(),['修复付款失败后的','abcdefghijkl']);
  board.action({action:'alias',id:'a',alias:''});
  assert.equal(names()[0],'export tests');
  assert.doesNotMatch(JSON.stringify(board.data),/Update export|Atlas/);
});
