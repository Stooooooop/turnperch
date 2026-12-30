'use strict';
const {createHash} = require('node:crypto');
const hash = text => createHash('sha256').update(String(text)).digest('hex').slice(0,24);
const clean = (text, n=60) => typeof text === 'string' ?
  text.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,n).toWellFormed() : '';
const folder = cwd => clean(cwd?.split(/[\\/]/).filter(Boolean).pop());
function base(agent) {
  return {agent,at:0,state:'recent',pending:new Set(),id:'',cwd:'',label:''};
}
function acceptReply(text,s){
  if(typeof text!=='string' || !text.trimStart().startsWith('<send_user_message_question_reply>'))return false;
  try{
    const list=JSON.parse(text.trim().slice('<send_user_message_question_reply>'.length).split('</send_user_message_question_reply>')[0]);
    for(const item of list){
      let key;
      try{key=JSON.parse(item.questionItemId);}catch{continue;}
      if(!Array.isArray(key))continue;
      const [kind,call,index]=key;
      if(kind==='request_user_input_async')s.pending.delete('async:'+clean(call,160)+':'+index);
    }
    return true;
  }catch{return false;}
}
function apply(s,j) {
  if(!j || typeof j!=='object')return;
  const t = Date.parse(j.timestamp);
  const p = j.payload || {};
  if(s.agent==='Codex' && j.type==='session_meta'){
    s.id=clean(p.id || p.session_id,150);
    s.cwd=clean(p.cwd,2048);
    s.skip=!!(p.source?.subagent || p.thread_source?.subagent || p.source==='subagent');
    return;
  }
  // Validate the timestamp before touching pending questions or the current turn.
  if(!Number.isFinite(t) || t<s.at)return;
  const move = state => {
    s.state=state; s.at=t;
  };
  const ask = key => {
    if(!s.pending.has(key))s.waitAt=t;
    s.pending.add(key);
  };
  const active = () => move(s.pending.size ? 'waiting':'running');
  const end = state => { s.pending.clear();move(state); };
  if(s.agent==='Codex'){
    const turn=clean(p.turn_id,160);
    if(j.type==='event_msg' && ['task_started','turn_started'].includes(p.type)){
      s.turn=turn;end('running');return;
    }
    if(s.turn && turn && s.turn!==turn)return;
    if(j.type==='event_msg'){
      switch(p.type){
        case 'user_message':
          if(acceptReply(p.message,s) && ['done','stopped'].includes(s.state))return;
          active();
          break;
        case 'task_complete': case 'turn_complete': case 'turn_completed':
          end('done'); break;
        case 'turn_aborted': case 'task_aborted': case 'turn_failed':
          end('stopped'); break;
        case 'request_user_input': case 'exec_approval_request': case 'apply_patch_approval_request':
          ask(clean(p.call_id || p.id,160) || 'approval');active();break;
        case 'token_count':case 'agent_message':case 'item_completed':
          if(s.state==='running')active();break;
      }
    } else if(j.type==='response_item'){
      if(['done','stopped'].includes(s.state))return;
      if(p.type==='message' && !['user','assistant'].includes(p.role))return;
      if(!['message','reasoning','function_call','function_call_output','custom_tool_call',
           'custom_tool_call_output','web_search_call','local_shell_call'].includes(p.type))return;
      const call=clean(p.call_id,160);
      if(p.type==='function_call' && p.name==='request_user_input')
        ask(call || 'approval');
      if(p.type==='function_call' && p.name==='request_user_input_async'){
        let n=1;
        try{n=JSON.parse(p.arguments).questions.length||1;}catch{}
        // A tool receipt is immediate. Only the matching per-question reply clears it.
        for(let i=0;i<Math.min(n,100);i++)ask('async:'+call+':'+i);
      }
      if(p.type==='message' && p.role==='user' && Array.isArray(p.content))
        for(const item of p.content)acceptReply(item?.text,s);
      if(p.type==='function_call_output' || p.type==='custom_tool_call_output')
        s.pending.delete(call || 'approval');
      active();
    }
    return;
  }
  if(j.isSidechain===true)return;
  s.id ||= clean(j.sessionId,150);
  s.cwd ||= clean(j.cwd,2048);
  if(j.type==='user'){
    const results=Array.isArray(j.message?.content) && j.message.content.filter(x=>x?.type==='tool_result');
    if(results?.length)for(const v of results)s.pending.delete(clean(v.tool_use_id,160));
    else if(!j.isMeta)s.pending.clear();
    if(!j.isMeta)active();
  }else if(j.type==='assistant'){
    const m=j.message || {};
    if(Array.isArray(m.content))for(const v of m.content)
      if(v?.type==='tool_use' && ['AskUserQuestion','ExitPlanMode'].includes(v.name))ask(clean(v.id,160));
    if(j.isApiErrorMessage || ['max_tokens','refusal'].includes(m.stop_reason))end('stopped');
    else if(m.stop_reason==='end_turn' && !s.pending.size)end('done');
    else active();
  }else if(j.type==='system' && j.subtype==='turn_duration' && !s.pending.size && s.state==='running')end('done');
  else if(j.type==='progress' && s.state==='running')active();
}
function row(s, file, now, quietMs){
  if(!s.at || s.skip || s.at>now+60000)return;
  const id=hash(s.agent+':'+(s.id||file));
  const key=s.cwd || id;
  const pathKey=/^[a-z]:[\\/]/i.test(key)? key.replaceAll('\\','/').toLowerCase(): key;
  return {id,group:hash(pathKey.replace(/\/+$/,'') || '/'),
    project:folder(s.cwd)||s.agent+' · '+id.slice(0,5),cwd:s.cwd,agent:s.agent,
    waitAt:s.state==='waiting'?s.waitAt:undefined,label:s.label || '#'+(s.id||id).slice(-7),at:s.at,
    state:s.state==='running' && now-s.at>quietMs?'quiet':s.state};
}
module.exports={base,apply,row,hash,clean,folder};
