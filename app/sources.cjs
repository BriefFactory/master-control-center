const fs=require('node:fs/promises');
const path=require('node:path');
const {plain,timestamp}=require('./normalize.cjs');
const {lanes}=require('./config.cjs');
const array=v=>Array.isArray(v)?v:typeof v==='object'&&v?Object.values(v):[];
function normalizeTask(t,source,updatedAt) {
 return {id:String(t.id||t.task_id||t.assignment_id||t.work_id||'Work item'),title:plain(t.task||t.title||t.description||t.scope||'Saved assignment',400),ownerId:t.owner_chat_id||t.owner_thread_id||t.thread_id||t.chat_id||null,state:String(t.status||t.state||'unknown').toLowerCase(),blocker:plain(t.blocker||t.hold_reason||'',500)||null,nextAction:plain(t.next_action||t.nextAction||t.next_review||'',500),source,evidence:array(t.evidence||t.report_paths||[t.report_path].filter(Boolean)).map(x=>typeof x==='string'?x:x?.packet||x?.path||x?.report).filter(x=>typeof x==='string').slice(0,5),updatedAt:timestamp(t.last_verified_at||t.last_check_utc||t.checked_at||t.updated_at||t.updated_utc||updatedAt)};
}
async function readSources(lane) {
 const tasks=[],sources=[];
 if(lane.id==='prop') {
  const file=path.join(lane.root,'project/team/WORK_QUEUE.md');
  try {
   const stat=await fs.stat(file);if(stat.size>512*1024)throw new Error('Queue exceeds the bounded read limit.');
   const text=await fs.readFile(file,'utf8');
   for(const line of text.split('\n')) {
    if(!/^\|\s*PF-\d+/.test(line))continue;
    const cells=line.split('|').slice(1,-1).map(s=>s.trim());if(cells.length<6)continue;
    const [key,owner,scope,state,blocker,next]=cells;
    const member=lane.members.find(m=>m[1]===owner||owner==='Project Manager'&&m[1]==='Manager');
    const known=/^accepted$/i.test(state)?'accepted':/^blocked/i.test(state)?'blocked':/^queued/i.test(state)?'queued':/review/i.test(state)?'review':/^working/i.test(state)?'working':state.toLowerCase();
    tasks.push(normalizeTask({id:key.split('/')[0].trim(),title:scope,thread_id:member?.[0],status:known,blocker:/^(none|no)\b/i.test(blocker)?null:blocker,next_action:next},file,stat.mtime.toISOString()));
   }
   sources.push({path:file,status:'read',updatedAt:stat.mtime.toISOString(),description:'Manager-owned queue. Accepted work and scheduled waiting remain separate.'});
  }catch(e){sources.push({path:file,status:'unavailable',updatedAt:null,description:e.message});}
 }
 for(const relative of lane.sources) {
  const file=path.isAbsolute(relative)?relative:path.join(lane.root,relative);
  try {
   const stat=await fs.stat(file);
   if(stat.size>2*1024*1024)throw new Error('Saved queue exceeds the bounded read limit.');
   const d=JSON.parse((await fs.readFile(file,'utf8')).replace(/^\uFEFF/,''));
   const updatedAt=stat.mtime.toISOString();
   sources.push({path:file,status:'read',updatedAt,description:'Saved team assignments; acceptance is reported by the team, not independently certified by this app.'});
   let rows=Array.isArray(d.tasks)?d.tasks:[];
   if(lane.id==='kalshi')rows=array(d.roles);
   if(lane.id==='prop')rows=[]; // Delivery history is not current task acceptance.
   tasks.push(...rows.map(t=>normalizeTask(t,file,updatedAt)));
   if(lane.id==='nfl'&&!rows.length)sources[sources.length-1].description='Project program only. Individual work is shown from live chats; no structured team queue was found here.';
  } catch(e) {sources.push({path:file,status:'unavailable',updatedAt:null,description:'Could not read this saved queue: '+e.message});}
 }
 const rank=t=>/running|in_progress|working/.test(t.state)?0:/review/.test(t.state)?1:/blocked|hold/.test(t.state)?2:/assigned|queued/.test(t.state)?3:/accepted|complete|done|archived|merged/.test(t.state)?5:4;
 tasks.sort((a,b)=>rank(a)-rank(b)||(Date.parse(b.updatedAt)||0)-(Date.parse(a.updatedAt)||0));
 return {tasks,sources};
}
async function allSources() {return new Map(await Promise.all(lanes.map(async l=>[l.id,await readSources(l)])));}
module.exports={readSources,allSources,normalizeTask};
