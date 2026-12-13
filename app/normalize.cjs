function timestamp(v) {
 if(!v)return null;
 if(typeof v==='number') {
  const date=new Date(v<1e12?v*1000:v);
  return Number.isFinite(date.getTime())?date.toISOString():null;
 }
 const t=Date.parse(v);return Number.isFinite(t)?new Date(t).toISOString():null;
}
function plain(text,max=720) {
 if(!text)return '';
 text=String(text).replace(/<heartbeat>[\s\S]*?<message>([\s\S]*?)<\/message>[\s\S]*?<\/heartbeat>/g,'$1').replace(/<heartbeat\b[^>]*>[\s\S]*?<\/heartbeat>/g,'').replace(/<oai-mem-citation>[\s\S]*?<\/oai-mem-citation>/g,'').replace(/::?[a-z][a-z0-9-]*\{[^}]*\}/g,'').replace(/```[\s\S]*?```/g,' [Technical details in the source chat] ').replace(/\[([^\]]+)\]\([^)]*\)/g,'$1').replace(/^#{1,6}\s*/gm,'').replace(/\*\*/g,'').replace(/\r/g,'').trim();
 const english=text.match(/Plain English[:\s]*([\s\S]*)/i);if(english)text=english[1].trim();
 text=text.replace(/\bcanonical\b/gi,'main project').replace(/\bprovenance\b/gi,'source history').replace(/\bchronological\b/gi,'in time order').replace(/\bimmutable\b/gi,'preserved').replace(/\bno-fit\b/gi,'without training').replace(/\btelemetry\b/gi,'activity reports').replace(/\bworktrees?\b/gi,'separate working folder').replace(/\bPID\b/g,'process ID').replace(/\bpreflight\b/gi,'checks before starting').replace(/\bmanifest\b/gi,'file checklist').replace(/\bsource-bound\b/gi,'linked to original data').replace(/\bQUALIFIED\b/g,'verified for the stated purpose');
 return text.length>max?text.slice(0,max-1)+'…':text;
}
function messagesFromThread(data) {
 const messages=[];
 for(const turn of [...(data.turns||[])].reverse()) {
  for(const item of turn.items||[]) {
   // Private reasoning, command text, arguments and raw tool outputs never enter the UI.
   if(item.type==='agentMessage' && typeof item.text==='string') {
    if(/<decision>DONT_NOTIFY<\/decision>/.test(item.text))continue;
    const text=plain(item.text,9000);if(!text)continue;
    messages.push({id:item.id,text,phase:item.phase||'commentary',at:timestamp(turn.completedAt||turn.startedAt||data.thread?.updatedAt),turnId:turn.id,completed:turn.status==='completed'});
   } else if(item.type==='userMessage') {
    const raw=(item.content||[]).filter(c=>c.type==='text').map(c=>c.text).join('\n');
    if(!raw||/^\s*<(heartbeat|environment_context|external_)/.test(raw))continue;
    messages.push({id:item.id,text:plain(raw,6000),phase:'user',at:timestamp(turn.startedAt),turnId:turn.id});
   }
  }
 }
 return messages.slice(-35);
}
function chatState(v) {const s=typeof v==='object'?v?.type:v;return ({active:'working',inProgress:'working',running:'working',idle:'waiting',notLoaded:'unknown',waitingForApproval:'attention',waitingForUserInput:'attention',errored:'attention',error:'attention'})[s]||'unknown';}
function agentFrom({id,role},thread={},details,tasks=[]) {
 const messages=details?messagesFromThread(details):[];
 const status=chatState(thread.status||details?.thread?.status);
 const latest=[...messages].reverse().find(m=>m.phase!=='user');
 const completed=messages.filter(m=>m.phase==='final_answer'&&m.completed).reverse();
 const current=tasks.filter(t=>t.ownerId===id&&!['accepted','complete','completed','archived','cancelled','done','merged'].includes(t.state));
 const active=current.find(t=>/running|progress|assigned|working/.test(t.state))||current[0];
 const workingOn=plain((status==='working'&&latest?.text)||active?.title||latest?.text||'No recent visible work message was found. Open this chat for its earlier reports.');
 return {id,title:thread.title||details?.thread?.title||role,role,status,statusLabel:({working:'Working now',waiting:'Between tasks',attention:'Needs attention',unavailable:'Not connected',unknown:'Activity unknown'})[status],workingOn,lastUpdate:timestamp(thread.updatedAt||details?.thread?.updatedAt),recentlyCompleted:completed.slice(0,3).map(m=>({text:plain(m.text,1600),at:m.at})),needsAttention:status==='attention'?'The chat needs an answer or approval. Open the source chat to see the request.':(active?.blocker?plain(active.blocker):null),messageCount:messages.length,messages,tasks:current,source:'Codex chat + saved team queue',detailCheckedAt:details?details._checkedAt:null};
}
module.exports={timestamp,plain,messagesFromThread,chatState,agentFrom};
