const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {DeskController}=require('../app/controller.cjs');
const {lanes}=require('../app/config.cjs');
const {chatState,messagesFromThread,plain}=require('../app/normalize.cjs');
const {normalizeTask}=require('../app/sources.cjs');
async function fixture(t,call){const root=await fs.mkdtemp(path.join(os.tmpdir(),'mcc-test-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));const c=new DeskController({root,bridge:{call},integrations:{snapshot:async()=>[]}});await c.init();return c;}
test('unloaded activity is unknown, never working or between tasks',()=>{assert.equal(chatState('notLoaded'),'unknown');assert.equal(chatState('active'),'working');assert.equal(chatState({type:'waitingForApproval'}),'attention');});
test('private reasoning, commands and quiet heartbeat markup never enter messages',()=>{
 const d={turns:[{id:'turn',status:'completed',startedAt:1791856216,items:[{type:'reasoning',text:'private'},{type:'commandExecution',command:'SECRET_KEY'},{type:'agentMessage',text:'<heartbeat status="DONT_NOTIFY"></heartbeat>',phase:'final_answer'},{type:'agentMessage',text:'Fixed the display. <heartbeat status="NOTIFY"></heartbeat>',phase:'final_answer'}]}]};
 const m=messagesFromThread(d);assert.equal(m.length,1);assert.equal(m[0].text,'Fixed the display.');assert.ok(!JSON.stringify(m).includes('SECRET'));assert.equal(m[0].completed,true);
});
test('plain English extracts requested explanation and strips code',()=>{assert.equal(plain('Technical details.\n**Plain English:** The app is ready.'),'The app is ready.');assert.ok(!plain('```secret```').includes('secret'));});
test('send rejects cross-lane, unknown recipient and invalid text before delivery',async t=>{
 let calls=0;const c=await fixture(t,async()=>{calls++;});
 await assert.rejects(c.sendTask({laneId:'nfl',agentId:lanes[0].managerId,prompt:'hello'}),/different team/);
 await assert.rejects(c.sendTask({laneId:'kalshi',agentId:'arbitrary',prompt:'hello'}),/existing/);
 await assert.rejects(c.sendTask({laneId:'kalshi',agentId:lanes[0].managerId,prompt:''}),/Write/);assert.equal(calls,0);
});
test('same request delivers once and persists receipt without prompt',async t=>{
 let calls=0;const c=await fixture(t,async(name,args)=>{assert.equal(name,'send_message_to_thread');assert.equal(args.threadId,lanes[0].managerId);assert.equal(args.model,'gpt-6.1-sol');assert.equal(args.thinking,'medium');calls++;return {ok:true};});
 const request={laneId:'kalshi',agentId:lanes[0].managerId,prompt:'Confidential user request',requestId:'request-0001'};
 const a=await c.sendTask(request),b=await c.sendTask(request);assert.equal(a.status,'sent');assert.equal(b.id,a.id);assert.equal(calls,1);
 const disk=await fs.readFile(path.join(c.root,'data/dispatches.json'),'utf8');assert.ok(!disk.includes(request.prompt));
 await assert.rejects(c.sendTask({...request,prompt:'Different'}),/different work/);
});
test('uncertain transport delivery never retries even after restart',async t=>{
 let calls=0;const bridge=async()=>{calls++;throw new Error('Connection closed after delivery');};const c=await fixture(t,bridge);
 const request={laneId:'cfb',agentId:lanes[2].managerId,prompt:'A human request',requestId:'request-0002'};
 assert.equal((await c.sendTask(request)).status,'uncertain');const restarted=new DeskController({root:c.root,bridge:{call:bridge},integrations:{snapshot:async()=>[]}});await restarted.init();assert.equal((await restarted.sendTask(request)).status,'uncertain');assert.equal(calls,1);
});
test('known app rejection is labeled rejected, no automatic retry',async t=>{
 const c=await fixture(t,async()=>{const e=new Error('Automatic approval review rejected the send');e.rejected=true;throw e;});const r=await c.sendTask({laneId:'nfl',agentId:lanes[3].managerId,prompt:'A user request',requestId:'request-0003'});assert.equal(r.status,'rejected');assert.match(r.message,/rejected/);
});
test('explicit negative result cannot become a sent receipt',async t=>{
 const c=await fixture(t,async()=>({success:false,error:{message:'Delivery rejected by the destination'}}));const result=await c.sendTask({laneId:'nfl',agentId:lanes[3].managerId,prompt:'A user request',requestId:'negative-001'});assert.equal(result.status,'rejected');assert.match(result.message,/rejected/);
});
test('concurrent distinct deliveries keep both durable receipts',async t=>{
 const c=await fixture(t,async()=>({accepted:true}));
 await Promise.all([c.sendTask({laneId:'kalshi',agentId:lanes[0].managerId,prompt:'one',requestId:'parallel-001'}),c.sendTask({laneId:'cfb',agentId:lanes[2].managerId,prompt:'two',requestId:'parallel-002'})]);
 const records=JSON.parse(await fs.readFile(path.join(c.root,'data/dispatches.json'),'utf8'));assert.equal(records.length,2);assert.ok(records.every(r=>r.status==='sent'));
});
test('move uses supported organization methods and never a workspace rewrite',async t=>{
 const calls=[];const c=await fixture(t,async(name,args)=>{calls.push({name,args});return {ok:true};});c.chatList=[{id:'local-chat',cwd:'E:/existing'}];
 const r=await c.moveChat({threadId:'local-chat',laneId:'nfl'});assert.match(r.message,/execution folder stays unchanged/);assert.deepEqual(calls.map(x=>x.name),['move_thread_to_project','move_thread_to_sidebar_section']);assert.ok(!calls.some(x=>'cwd' in x.args));
 await assert.rejects(c.moveChat({threadId:'unknown',laneId:'cfb'}),/current list/);
});
test('task acceptance is read from saved task state, not assumed from delivery',()=>{const task=normalizeTask({id:'A',title:'Test',status:'accepted',owner_chat_id:'owner',next_action:'Wait'},'source','2026-10-12T20:00:00Z');assert.equal(task.state,'accepted');assert.equal(task.ownerId,'owner');assert.equal(task.source,'source');});
test('NFL structured evidence retains bound packet paths and named owner',()=>{
 const task=normalizeTask({id:'NFL-REL-001',owner_chat_id:'reliability',title:'Reconcile completion',status:'ready_for_review',evidence:[{packet:'E:/manager/project/reports/packet',manifest_sha256:'example',disposition:'READY_FOR_REVIEW_NOT_ACCEPTED'}]},'E:/manager/project/WORK.json','2026-10-12T20:00:00Z');
 assert.equal(task.state,'ready_for_review');assert.equal(task.ownerId,'reliability');assert.deepEqual(task.evidence,['E:/manager/project/reports/packet']);
});
test('open chat allows only known local and directly created chats',async t=>{
 const calls=[];const c=await fixture(t,async(name,args)=>{calls.push({name,args});return {ok:true};});
 await assert.rejects(c.openChat('arbitrary-external'),/known local/);c.createdChats.add('fresh-local');await c.openChat('fresh-local');assert.equal(calls.length,1);assert.equal(calls[0].name,'navigate_to_codex_page');
});
