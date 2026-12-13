const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {lanes,laneById,findAgent}=require('./config.cjs');
const {agentFrom,messagesFromThread,plain}=require('./normalize.cjs');
const {allSources}=require('./sources.cjs');
const {portfolioSnapshot}=require('./portfolio.cjs');
const {portfolioMarkdown}=require('./portfolio-report.cjs');

class DeskController {
 constructor({bridge,root,integrations}) {
  this.bridge=bridge;this.root=root;this.integrations=integrations;this.details=new Map();this.chatList=[];this.dispatches=[];this.snapshot=null;this.flight=null;this.sent=new Map();this.inFlightSends=new Map();this.createdChats=new Set();
 }
 async init() {
  await fs.mkdir(path.join(this.root,'data'),{recursive:true});
  try {
   const saved=JSON.parse(await fs.readFile(path.join(this.root,'data/dispatches.json'),'utf8'));
   if(!Array.isArray(saved)||saved.some(d=>!d||typeof d.id!=='string'||typeof d.digest!=='string'))throw new Error('Delivery history has an invalid schema.');
   this.dispatches=saved;for(const d of saved)this.sent.set(d.id,d);
  } catch(e) {
   if(e.code!=='ENOENT')throw new Error('Delivery history could not be read; preserve data/dispatches.json and restore a verified copy before sending tasks.');
  }
 }
 async getThread(id,{cached=false}={}) {
  const member=findAgent(id);
  let details=this.details.get(id);
  if(!cached||!details) {
   let raw=await this.bridge.call('read_thread',{threadId:id,hostId:'local',turnLimit:3,includeOutputs:false,maxOutputCharsPerItem:9000});
   if(member.role==='Manager'&&!messagesFromThread(raw).some(m=>m.phase!=='user'))raw=await this.bridge.call('read_thread',{threadId:id,hostId:'local',turnLimit:12,includeOutputs:false,maxOutputCharsPerItem:9000});
   // Drop sensitive raw arguments and reasoning immediately rather than caching them.
   const turns=(raw.turns||[]).map(t=>({...t,items:(t.items||[]).filter(i=>i.type==='agentMessage'||i.type==='userMessage')}));
   details={thread:raw.thread,turns,_checkedAt:new Date().toISOString()};this.details.set(id,details);
  }
  const lane=this.snapshot?.lanes.find(l=>l.id===member.lane.id);
  const thread=this.chatList.find(t=>t.id===id)||details.thread;
  return {agent:agentFrom(member,thread,details,lane?.tasks||[]),messages:messagesFromThread(details),turns:details.turns.map(t=>({id:t.id,status:t.status,completedAt:t.completedAt,startedAt:t.startedAt,error:t.error?plain(t.error.message):null}))};
 }
 async refresh() {
  if(this.flight)return this.flight;
  this.flight=this._refresh().finally(()=>{this.flight=null;});return this.flight;
 }
 async _refresh() {
  const checkedAt=new Date().toISOString();let connected=true,message='Connected to your local Codex app.';
  try {
   const r=await this.bridge.call('list_threads',{limit:50});
   if(!Array.isArray(r.threads))throw new Error('Codex returned an unreadable chat list.');
   this.chatList=[...(r.pinnedThreads||[]),...r.threads].filter(t=>t.kind==='codex'&&t.hostId==='local');
   // Refresh active or changed chats; idle details are reused for sixty seconds.
   const members=lanes.flatMap(l=>l.members.map(([id,role])=>({id,role})));
   const due=members.filter(m=>{
    const d=this.details.get(m.id),t=this.chatList.find(t=>t.id===m.id);
    return !d||Date.now()-Date.parse(d._checkedAt)>(t?.status==='active'?5000:60000)||t?.updatedAt!==d.thread?.updatedAt;
   });
   // Four bounded reads at a time, no long-lived wait subscriptions.
   for(let i=0;i<due.length;i+=4)await Promise.all(due.slice(i,i+4).map(m=>this.getThread(m.id).catch(e=>{const old=this.details.get(m.id);if(old)old.error=e.message;})));
   this.lastSuccessAt=checkedAt;
  } catch(e) {connected=false;message=e.message;}
  const sources=await allSources();
  const normalized=lanes.map(l=>{
   const source=sources.get(l.id);
   return {id:l.id,label:l.label,root:l.root,color:l.color,managerId:l.managerId,tasks:source.tasks,sources:source.sources,agents:l.members.map(([id,role])=>{
    const d=this.details.get(id);const thread=this.chatList.find(t=>t.id===id)||d?.thread||{};
    const a=agentFrom({id,role},thread,d,source.tasks);
    if(!connected){a.status='unavailable';a.statusLabel='Connection lost';}
    else if(!d){a.status='unknown';a.statusLabel='Details unavailable';}
    if(d?.error){a.detailError=d.error;a.status='unknown';a.statusLabel='Details unavailable';}
    return a;
   })};
  });
  const activity=normalized.flatMap(l=>l.agents.flatMap(a=>a.messages.filter(m=>m.phase!=='user').slice(-3).map(m=>({...m,agentId:a.id,laneId:l.id,title:a.title,text:plain(m.text,700)})))).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)).slice(0,65);
  let integrationState=[];try {integrationState=await this.integrations.snapshot();} catch(e){integrationState=[{id:'integration-error',label:'Repository workspaces',status:'unavailable',description:e.message}];}
  const portfolio=await portfolioSnapshot({now:Date.parse(checkedAt)});
  this.snapshot={checkedAt,connection:{connected,message,lastSuccessAt:this.lastSuccessAt||null},lanes:normalized,activity,allChats:this.chatList.map(({id,title,cwd,status})=>({id,title,cwd,status})),integrations:integrationState,dispatches:this.dispatches.slice(0,50),portfolio};
  return this.snapshot;
 }
 async saveDispatch(record) {
  this.dispatches=[record,...this.dispatches.filter(d=>d.id!==record.id)].slice(0,200);
  this.sent.set(record.id,record);
  const write=async()=>{const file=path.join(this.root,'data/dispatches.json'),tmp=file+'.tmp';await fs.writeFile(tmp,JSON.stringify(this.dispatches,null,2));await fs.rename(tmp,file);};
  this.dispatchWrite=(this.dispatchWrite||Promise.resolve()).catch(()=>{}).then(write);
  await this.dispatchWrite;
 }
 async sendTask({laneId,agentId,prompt,requestId}) {
  const lane=laneById(laneId);const agent=findAgent(agentId);
  if(agent.lane.id!==lane.id)throw new Error('The selected person belongs to a different team. Choose the recipient again.');
  if(typeof prompt!=='string'||!prompt.trim()||prompt.length>12000)throw new Error('Write a request between 1 and 12,000 characters.');
  const id=requestId||randomUUID();if(typeof id!=='string'||!/^[a-zA-Z0-9-]{8,80}$/.test(id))throw new Error('Invalid request identifier.');
  const digest=createHash('sha256').update(laneId+'\0'+agentId+'\0'+prompt).digest('hex');
  const prior=this.sent.get(id);
  if(prior){if(prior.digest!==digest)throw new Error('This request identifier was already used for different work.');return prior;}
  if(this.inFlightSends.has(id))return this.inFlightSends.get(id);
  const run=this._send({id,lane,agentId,prompt:prompt.trim(),digest});this.inFlightSends.set(id,run);
  try{return await run;}finally{this.inFlightSends.delete(id);}
 }
 async _send({id,lane,agentId,prompt,digest}) {
  // Persist before delivery. A crash/timeout can never trigger an automatic duplicate.
  const record={id,laneId:lane.id,agentId,digest,at:new Date().toISOString(),status:'checking',message:'Delivery has not been confirmed. Check the destination chat before resending.'};
  await this.saveDispatch(record);
  try {
   const r=await this.bridge.call('send_message_to_thread',{threadId:agentId,hostId:'local',model:'gpt-6.1-sol',thinking:'medium',prompt});
   if(r?.ok===false||r?.success===false||r?.isError===true||r?.error){const e=new Error(plain(r.message||r.error?.message||r.error||'Codex rejected the delivery.',500));e.rejected=true;throw e;}
   record.status='sent';record.message=typeof r.message==='string'?plain(r.message,400):'Codex accepted your request for the selected chat. Completion will appear in its updates.';
  } catch(e) {record.status=e.rejected?'rejected':'uncertain';record.message=e.message;}
  await this.saveDispatch(record);return record;
 }
 async openChat(id) {
  let allowed=this.chatList.some(t=>t.id===id)||this.createdChats.has(id);
  if(!allowed){try{findAgent(id);allowed=true;}catch{}}
  if(!allowed)throw new Error('Choose a known local chat. Refresh to see newly created chats.');
  return this.bridge.call('navigate_to_codex_page',{threadId:id});
 }
 async moveChat({threadId,laneId}) {
  const lane=laneById(laneId);
  if(!this.chatList.find(t=>t.id===threadId))throw new Error('Refresh and choose a local chat from the current list.');
  // These supported tools only organize Codex. No database edits or execution-root rewrites.
  const moved=await this.bridge.call('move_thread_to_project',{threadId,hostId:'local',projectId:lane.projectId});
  try {await this.bridge.call('move_thread_to_sidebar_section',{threadId,hostId:'local',sectionId:lane.sectionId});}
  catch(e){return {message:'Project membership changed, but sidebar organization failed: '+e.message+'. The execution folder stays unchanged.'};}
  return {message:'Chat organized under '+lane.label+'. Its execution folder stays unchanged.',result:moved};
 }
 async exportReport({laneId}={}) {
  const s=this.snapshot||await this.refresh();const selected=laneId?[s.lanes.find(l=>l.id===laneById(laneId).id)]:s.lanes;
  const at=new Date();const stamp=at.toISOString().replace(/[:.]/g,'-');
  let md='# Master Control Center — team report\n\nExported '+at.toLocaleString('en-US',{timeZone:'America/New_York'})+' Eastern Time.\n\nDashboard checked '+s.checkedAt+'. Last successful chat list '+(s.connection.lastSuccessAt||'unknown')+'.\n\n'+s.connection.message+'\n\nChat progress and final reports are separate from independently accepted work and operating-system health.\n\n';
  for(const lane of selected){md+='## '+lane.label+'\n\n';for(const a of lane.agents){md+='### '+a.title+'\n\n'+a.statusLabel+' — last chat update '+(a.lastUpdate||'unknown')+'; last message read '+(a.detailCheckedAt||'unknown')+'\n\nLatest work update: '+a.workingOn+'\n\n';if(a.detailError)md+='Cached message warning: '+a.detailError+'\n\n';if(a.needsAttention)md+='Needs attention: '+a.needsAttention+'\n\n';for(const c of a.recentlyCompleted.slice(0,2))md+='Recent final report ('+c.at+'): '+c.text+'\n\n';for(const t of a.tasks)md+='Saved assignment '+t.id+' ('+t.state+'): '+t.title+'. Next: '+t.nextAction+'\n\n';}md+='Sources:\n\n'+lane.sources.map(x=>'- '+x.path+' — '+x.status+'; '+(x.updatedAt||'unknown')).join('\n')+'\n\n';}
  md+=portfolioMarkdown(s.portfolio,{laneId});
  const dir=path.join(this.root,'data/reports');await fs.mkdir(dir,{recursive:true});const file=path.join(dir,'team-report-'+stamp+'.md');await fs.writeFile(file,md);return {path:file};
 }
}
module.exports={DeskController};
