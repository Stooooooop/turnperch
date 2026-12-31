'use strict';
const {createHash} = require('node:crypto');
const hash = text => createHash('sha256').update(String(text)).digest('hex').slice(0,24);
const clean = (text, n=60) => typeof text === 'string' ?
  text.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,n).toWellFormed() : '';
const folder = cwd => clean(cwd?.split(/[\\/]/).filter(Boolean).pop());
// Only use explicit client metadata. Codex Desktop and the VS Code
// extension can both write source='vscode', so that field alone is ambiguous.
function clientOrigin(client,source){
  const norm=value=>clean(value,100).toLowerCase().replace(/[_ -]/g,'');
  const origin=norm(client);
  if(['codexdesktop','claudedesktop','claudecodedesktop','desktop'].includes(origin))return 'desktop';
  if(['codexvscode','claudevscode','claudecodevscode','vscode','jetbrains','ide'].includes(origin))return 'ide';
  if(['codexcli','codexclirs','codexexec','claudecli','sdkcli','cli','terminal','exec'].includes(origin))return 'terminal';
  const kind=norm(source);
  if(['cli','exec','terminal'].includes(kind))return 'terminal';
  if(['desktop','codexdesktop'].includes(kind))return 'desktop';
  if(['ide','jetbrains'].includes(kind))return 'ide';
  return 'unknown';
}
function base(agent) {
  return {agent,origin:'unknown',at:0,state:'recent',pending:new Map(),id:'',cwd:'',label:''};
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
    const origin=clientOrigin(p.originator,p.source);
    if(origin!=='unknown')s.origin=origin;
    s.skip=!!(p.source?.subagent || p.thread_source?.subagent || p.source==='subagent');
    return;
  }
  if(s.agent==='Claude Code'){
    if(j.isSidechain===true)return;
    // The CLI can exit while retrying, with a final accounting record
    // instead of a message. Do not leave an abandoned retry labelled busy.
    if(j.type==='cost-state' && s.retrying && j.sessionId===s.id && s.state==='running'){
      s.lostSignal=true;
      return;
    }
    // Claude appends these metadata records without timestamps. A rename
    // isn't activity, and an automatic suggestion mustn't undo a user's name.
    if(j.type==='custom-title'||j.type==='ai-title'){
      const id=clean(j.sessionId,150);
      if(!id || (s.id && s.id!==id))return;
      if(s.titleFor!==id){s.aiTitle='';s.customTitle='';}
      if(j.type==='custom-title')s.customTitle=clean(j.customTitle);
      else s.aiTitle=clean(j.aiTitle);
      s.titleFor=id;
      return;
    }
  }
  // Validate the timestamp before touching pending questions or the current turn.
  if(!Number.isFinite(t) || t<s.at)return;
  const move = state => {
    s.state=state; s.at=t;
    s.lostSignal=false;s.retrying=false;
  };
  const ask = (key,kind='input') => {
    // The newest request identifies a new reminder. The oldest outstanding
    // request tells us how long this session has actually been waiting.
    if(!s.pending.has(key))s.waitAt=t;
    s.pending.set(key,{kind,at:s.pending.get(key)?.at??t});
  };
  const active = () => move(s.pending.size ? 'waiting':'running');
  const end = state => { s.pending.clear();s.startedAt=undefined;move(state); };
  if(s.agent==='Codex'){
    const turn=clean(p.turn_id,160);
    if(j.type==='event_msg' && ['task_started','turn_started'].includes(p.type)){
      if(!turn || turn!==s.turn || !s.startedAt)s.startedAt=t;
      s.turn=turn;s.pending.clear();move('running');return;
    }
    if(s.turn && turn && s.turn!==turn)return;
    if(j.type==='event_msg'){
      switch(p.type){
        case 'user_message':
          if(acceptReply(p.message,s) && ['done','stopped'].includes(s.state))return;
          if(['recent','done','stopped'].includes(s.state))s.startedAt=t;
          active();
          break;
        case 'task_complete': case 'turn_complete': case 'turn_completed':
          end('done'); break;
        case 'turn_aborted': case 'task_aborted': case 'turn_failed':
          end('stopped'); break;
        case 'request_user_input': case 'exec_approval_request': case 'apply_patch_approval_request':
          ask(clean(p.call_id || p.id,160) || 'approval',p.type==='request_user_input'?'input':'approval');active();break;
        case 'exec_command_begin':case 'exec_command_end':case 'patch_apply_begin':case 'patch_apply_end':{
          const key=clean(p.call_id || p.id,160);
          if(!key || s.pending.get(key)?.kind!=='approval')break;
          s.pending.delete(key);active();break;
        }
        case 'token_count':case 'agent_message':case 'item_completed':
          if(s.state==='running')active();break;
      }
    } else if(j.type==='response_item'){
      if(['done','stopped'].includes(s.state))return;
      if(p.type==='message' && !['user','assistant'].includes(p.role))return;
      if(!['message','reasoning','function_call','function_call_output','custom_tool_call',
           'custom_tool_call_output','web_search_call','local_shell_call'].includes(p.type))return;
      const call=clean(p.call_id,160);
      if(p.type==='function_call' && ['request_user_input','functions.request_user_input'].includes(p.name))
        ask(call || 'approval');
      if(p.type==='function_call' && ['request_user_input_async','functions.request_user_input_async'].includes(p.name)){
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
  const session=clean(j.sessionId || j.session_id,150);
  // A resumed/forked transcript can contain its parent's history. Keep the
  // identity of the latest top-level turn, even when both use the same cwd.
  if(['user','assistant'].includes(j.type) && !j.isMeta && session && session!==s.id){
    if(s.id){s.pending.clear();s.startedAt=undefined;s.origin='unknown';}
    s.id=session;
    s.cwd=clean(j.cwd,2048)||s.cwd;
  }
  if((!session || session===s.id) && !j.isMeta){
    const origin=clientOrigin(j.entrypoint);
    if(origin!=='unknown')s.origin=origin;
  }
  s.cwd ||= clean(j.cwd,2048);
  if(j.type==='user'){
    const results=Array.isArray(j.message?.content) && j.message.content.filter(x=>x?.type==='tool_result');
    if(results?.length)for(const v of results)s.pending.delete(clean(v.tool_use_id,160));
    else if(!j.isMeta){s.pending.clear();s.startedAt=t;}
    if(!j.isMeta)active();
  }else if(j.type==='assistant'){
    const m=j.message || {};
    if(Array.isArray(m.content))for(const v of m.content)
      if(v?.type==='tool_use' && ['AskUserQuestion','ExitPlanMode'].includes(v.name))
        ask(clean(v.id,160),v.name==='ExitPlanMode'?'approval':'input');
    if(j.isApiErrorMessage || ['max_tokens','refusal'].includes(m.stop_reason))end('stopped');
    else if(m.stop_reason==='end_turn' && !s.pending.size)end('done');
    else active();
  }else if(j.type==='system' && j.subtype==='api_error' && s.state==='running'){
    active();s.retrying=true;
  }else if(j.type==='system' && j.subtype==='turn_duration' && !s.pending.size && s.state==='running')end('done');
  else if(j.type==='progress' && s.state==='running')active();
}
function row(s, file, now, quietMs){
  if(!s.at || s.skip || s.at>now+60000)return;
  const id=hash(s.agent+':'+(s.id||file.replace(/\.zst$/,'')));
  const key=s.cwd || id;
  const label=(s.titleFor===s.id && (s.customTitle || s.aiTitle)) || s.label || '#'+(s.id||id).slice(-7);
  const kinds=new Set();
  let since=s.state==='waiting'?s.waitAt:s.state==='running'?s.startedAt:undefined;
  for(const item of s.pending.values()){
    kinds.add(item.kind);
    if(item.at<since)since=item.at;
  }
  // macOS terminals and desktop clients can use different names for the same temporary folder.
  const pathKey=/^[a-z]:[\\/]/i.test(key)? key.replaceAll('\\','/').toLowerCase():
    process.platform==='darwin'?key.replace(/^\/private\/(?=(tmp|var|etc)(\/|$))/,'/'):key;
  return {id,group:hash(pathKey.replace(/\/+$/,'') || '/'),
    project:folder(s.cwd)||s.agent+' · '+id.slice(0,5),cwd:s.cwd,agent:s.agent,origin:s.origin||'unknown',
    ...(s.state==='waiting'?{waitAt:s.waitAt,pendingCount:s.pending.size,
      waitKind:kinds.size>1?'mixed':kinds.values().next().value}:{}),label,at:s.at,
    ...(since?{since}:{}),
    ...(s.lostSignal ? {lostSignal:true} : {}),
    state:s.state==='running' && (s.lostSignal || now-s.at>quietMs)?'quiet':s.state};
}
module.exports={base,apply,row,hash,clean,folder,clientOrigin};
