const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {supportSnapshot}=require('../app/portfolio-support.cjs');
const {lanes}=require('../app/config.cjs');
const NOW='2026-10-14T00:00:00Z';
const THEN='2026-10-13T22:00:00Z';

async function json(file,value){await fs.writeFile(file,JSON.stringify(value));}
function baseline(){return{schema_version:1,measured_at:THEN,method:'prompt characters divided by four; schedule-derived runs',before:{cadence:'15 minutes',runs_per_day:384,prompt_chars_per_cycle:12592,token_proxy_per_cycle:3149,token_proxy_per_day:302304},after:{cadence:'hourly fallback',runs_per_day:96,prompt_chars_per_cycle:2618,token_proxy_per_cycle:657,token_proxy_per_day:15768},static_prompt_proxy_reduction_percent:94.78,operational_monitors_changed:false};}
async function fixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'mcc-support-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const sourcePaths={capabilities:path.join(root,'capabilities.json'),tradingAcceptance:path.join(root,'trading.json'),integrations:path.join(root,'integrations.json'),automations:path.join(root,'automations'),coordination:path.join(root,'coordination'),actualUsage:path.join(root,'usage.json'),inventory:path.join(root,'inventory.json'),currentLease:path.join(root,'lease.json'),baseline:path.join(root,'baseline.json')};
 await fs.mkdir(sourcePaths.automations);await fs.mkdir(sourcePaths.coordination);
 for(const folder of ['requests','responses','releases'])await fs.mkdir(path.join(sourcePaths.coordination,folder));
 await json(sourcePaths.capabilities,{checked_utc:THEN,ecc:{state:'INSTALLED_NATIVE',version:'2.2.3'}});
 await json(sourcePaths.tradingAcceptance,{checked_utc:THEN,state:'OPERATIONAL_OFFLINE_SYNTHETIC_ACCEPTANCE',versions:{vectorbt:'1.1.2'},discovery:[]});
 await json(sourcePaths.integrations,{checkedAt:THEN,integrations:{bolt:{sourceInstalled:true,runtime:{passed:true}}}});
 await json(sourcePaths.inventory,{schema_version:1,checked_at:THEN,items:[{name:'ECC',kind:'workflow_plugin',state:'operational'}]});
 await json(sourcePaths.currentLease,{schema_version:1,updated_at:THEN,policy:{max_concurrent_heavy_jobs:1,protected_work:['essential collection'],coordination_desk:'desk/README.md'},active_lease:null});
 await json(sourcePaths.baseline,baseline());
 return{root,sourcePaths,snapshot:()=>supportSnapshot({now:NOW,sourcePaths})};
}
async function automation(f,id,extra={}){
 const directory=path.join(f.sourcePaths.automations,id);await fs.mkdir(directory);
 const values={id,name:id,status:'ACTIVE',kind:'heartbeat',prompt:'Read the saved team state.',rrule:'FREQ=HOURLY;INTERVAL=1',target_thread_id:lanes[0].managerId,...extra};
 const text=Object.entries(values).map(([key,value])=>`${key} = ${JSON.stringify(value)}`).join('\n');await fs.writeFile(path.join(directory,'automation.toml'),text);return values;
}
async function request(f,id='request-1'){
 await json(path.join(f.sourcePaths.coordination,'requests',id+'.json'),{id,sender:'kalshi',recipient:'nfl',reason:'Bounded saved recovery window',created_at:'2026-10-13T20:00:00Z',expires_at:'2026-10-13T21:00:00Z'});return id;
}
async function response(f,id,state,at='2026-10-13T20:10:00Z'){
 await json(path.join(f.sourcePaths.coordination,'responses',id+'-'+state+'.json'),{id,manager:'nfl',state,at,detail:`Owning manager reports ${state}.`});
}

test('automation costs filter exact project ownership and never reveal prompt text',async t=>{
 const f=await fixture(t);const prompt='Secret instruction sk-abcdef01234567890123456789';
 await automation(f,'team',{prompt});await automation(f,'unrelated',{target_thread_id:'unrelated',prompt:'NFL appears in text but ownership is unrelated'});
 const view=(await f.snapshot()).automationCost;
 assert.equal(view.records.length,1);assert.equal(view.records[0].promptCharacters,prompt.length);assert.equal(view.records[0].promptTokensProxy,prompt.length/4);
 assert.equal(view.records[0].scheduledRunsPerDayProxy,24);assert.equal(view.records[0].model,null);assert.equal(view.records[0].reasoningEffort,null);
 assert.equal(view.actualUsage.status,'unavailable');assert.equal(view.actualUsage.tokens,null);assert(!JSON.stringify(view).includes(prompt));assert(!JSON.stringify(view).includes('sk-abcdef'));
});

test('static schedule rates honor weekdays, multiple clock hours and paused state',async t=>{
 const f=await fixture(t);
 await automation(f,'weekdays',{rrule:'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=19;BYMINUTE=0;BYSECOND=0'});
 await automation(f,'three-times',{rrule:'FREQ=DAILY;BYHOUR=9,12,22;BYMINUTE=45;BYSECOND=0'});
 await automation(f,'paused',{status:'PAUSED',rrule:'FREQ=MINUTELY;INTERVAL=15'});
 const records=(await f.snapshot()).automationCost.records;
 assert.equal(records.find(r=>r.id==='weekdays').scheduledRunsPerDayProxy,5/7);
 assert.equal(records.find(r=>r.id==='three-times').scheduledRunsPerDayProxy,3);
 assert.equal(records.find(r=>r.id==='paused').scheduledRunsPerDayProxy,0);
});

test('unsupported calendar or finite-count schedules remain null rather than invented estimates',async t=>{
 const f=await fixture(t);await automation(f,'monthly',{rrule:'FREQ=MONTHLY;BYMONTHDAY=1'});await automation(f,'finite',{rrule:'FREQ=MINUTELY;INTERVAL=15;COUNT=4'});
 const view=(await f.snapshot()).automationCost;
 assert.equal(view.totals.unsupportedScheduleCount,2);assert.equal(view.totals.promptTokensPerDayProxy,null);assert(view.records.every(r=>r.scheduledRunsPerDayProxy===null));
});

test('manager baseline scope excludes operational monitors and marks a missing fourth heartbeat',async t=>{
 const f=await fixture(t);await automation(f,'kalshi-team-follow-up');await automation(f,'kalshi-flow-continuity-watch',{rrule:'FREQ=MINUTELY;INTERVAL=15'});
 const view=(await f.snapshot()).automationCost;assert.equal(view.records.length,2);assert.equal(view.managerRecords.length,1);assert.equal(view.managerRecords[0].id,'kalshi-team-follow-up');assert.equal(view.managerTotals.status,'partial');assert.equal(view.managerTotals.promptTokensPerDayProxy,null);assert(view.managerTotals.missingManagerLaneIds.includes('prop'));
});

test('repurposed Prop heartbeat requires the verified team name, manager owner and heartbeat kind',async t=>{
 const f=await fixture(t);const id='prop-firm-bot-mnq-harness-completion-watch';await automation(f,id,{name:'Prop Firm Bot team follow-through',target_thread_id:lanes[1].managerId});
 const file=path.join(f.sourcePaths.automations,id,'automation.toml');let original=await fs.readFile(file,'utf8');assert.equal((await f.snapshot()).automationCost.managerRecords.length,1);
 for(const [from,to] of [['Prop Firm Bot team follow-through','MNQ harness completion watch'],['kind = "heartbeat"','kind = "cron"'],[lanes[1].managerId,lanes[1].members[1][0]]]){
  await fs.writeFile(file,original.replace(from,to));assert.equal((await f.snapshot()).automationCost.managerRecords.length,0);
 }
});

test('allowed TOML strings include escaped newlines and root-level multiline literal prompts',async t=>{
 const f=await fixture(t);await automation(f,'multiline');
 const source=path.join(f.sourcePaths.automations,'multiline','automation.toml');
 let text=await fs.readFile(source,'utf8');text=text.replace('prompt = "Read the saved team state."',"prompt = '''\nFirst line\nSecond line'''\n");await fs.writeFile(source,text);
 assert.equal((await f.snapshot()).automationCost.records[0].promptCharacters,'First line\nSecond line'.length);
});

test('actual usage requires explicit counts and provenance and accepts nonoverlapping periods',async t=>{
 const f=await fixture(t);await json(f.sourcePaths.actualUsage,{schema_version:1,generated_at:THEN,measurements:[{id:'u1',source:'Owner supplied usage export',project:'kalshi',period_start:'2026-10-13T20:00:00Z',period_end:'2026-10-13T21:00:00Z',input_tokens:100,output_tokens:20,cache_read_input_tokens:50,model:'recorded-model'},{id:'u2',source:'Owner supplied usage export',project:'kalshi',period_start:'2026-10-13T21:00:00Z',period_end:THEN,input_tokens:40,output_tokens:10,cache_read_input_tokens:0}]});
 const usage=(await f.snapshot()).automationCost.actualUsage;assert.equal(usage.status,'available');assert.equal(usage.tokens,170);assert.equal(usage.inputTokens,140);assert.equal(usage.cacheReadInputTokens,50);assert.equal(usage.cost,null);assert.equal(usage.aggregationStatus,'validated-nonoverlapping');
});

test('invalid usage records reject negative, fractional, impossible timestamps and contradictory cache',async t=>{
 const f=await fixture(t);const valid={id:'u',source:'Explicit export',project:'nfl',period_start:'2026-10-13T20:00:00Z',period_end:'2026-10-13T21:00:00Z',input_tokens:20,output_tokens:2};
 for(const change of [{input_tokens:-1},{output_tokens:0.5},{cache_read_input_tokens:21},{period_start:'2026-02-30T20:00:00Z'},{period_end:'2026-10-13T19:00:00Z'},{source:''},{id:''},{project:'unrelated'},{period_end:'2026-10-15T00:00:00Z'}]){
  await json(f.sourcePaths.actualUsage,{schema_version:1,generated_at:THEN,measurements:[{...valid,...change}]});const usage=(await f.snapshot()).automationCost.actualUsage;assert.equal(usage.status,'invalid',JSON.stringify(change));assert.equal(usage.tokens,null);assert.deepEqual(usage.records,[]);
 }
});

test('overlapping supplied usage records are displayed but never summed',async t=>{
 const f=await fixture(t);const item={source:'Export',project:'cfb',period_start:'2026-10-13T20:00:00Z',period_end:THEN,input_tokens:20,output_tokens:5};await json(f.sourcePaths.actualUsage,{schema_version:1,generated_at:THEN,measurements:[{...item,id:'u1'},{...item,id:'u2',period_start:'2026-10-13T21:00:00Z'}]});
 const usage=(await f.snapshot()).automationCost.actualUsage;assert.equal(usage.status,'partial');assert.equal(usage.records.length,2);assert.equal(usage.tokens,null);assert.equal(usage.aggregationStatus,'overlapping-periods');
});

test('authoritative tools preserve exact gating and explicit adoption independently',async t=>{
 const f=await fixture(t);await json(f.sourcePaths.inventory,{schema_version:1,checked_at:THEN,items:[{name:'Serena',kind:'navigation',state:'configured',adoption:['NFL','CFB']},{name:'Agent Reach',kind:'research',state:'partially_operational_by_channel'},{name:'KalshiMarketMaker',kind:'research',state:'synthetic_only'},{name:'Opsiforce',kind:'builder',state:'source_only_not_operational'},{name:'Promptfoo',kind:'eval',state:'not_installed'}]});
 const view=(await f.snapshot()).toolInventory;assert.equal(view.status,'available');
 const serena=view.records.find(r=>r.label==='Serena');assert.equal(serena.operational,null);assert.equal(serena.installed,null);assert.deepEqual(serena.adoptedProjects,['nfl','cfb']);assert.equal(serena.availabilityState,'configured');
 assert.equal(view.records.find(r=>r.label==='Agent Reach').operational,null);assert.equal(view.records.find(r=>r.label==='KalshiMarketMaker').operational,null);
 assert.equal(view.records.find(r=>r.label==='Opsiforce').installed,true);assert.equal(view.records.find(r=>r.label==='Opsiforce').operational,false);
 assert.equal(view.records.find(r=>r.label==='Promptfoo').installed,false);assert.equal(view.records.find(r=>r.label==='Agent Reach').adoptionStatus,'unavailable');
});

test('missing invalid or future authoritative inventory never falls back to accepted installation receipts',async t=>{
 const f=await fixture(t);await fs.unlink(f.sourcePaths.inventory);let view=(await f.snapshot()).toolInventory;assert.equal(view.status,'unavailable');assert.deepEqual(view.records,[]);assert(view.installationReceipts.records.length>0);
 await json(f.sourcePaths.inventory,{schema_version:1,checked_at:'2026-10-15T00:00:00Z',items:[]});view=(await f.snapshot()).toolInventory;assert.equal(view.status,'invalid');assert.deepEqual(view.records,[]);
});

test('source byte limits and fatal UTF-8 decoding reject malformed authoritative records',async t=>{
 const f=await fixture(t);await fs.writeFile(f.sourcePaths.inventory,Buffer.alloc(1024*1024+1,32));let view=(await f.snapshot()).toolInventory;assert.equal(view.status,'invalid');assert.deepEqual(view.records,[]);
 await fs.writeFile(f.sourcePaths.inventory,Buffer.from([0x7b,0x22,0xff,0x22,0x3a,0x31,0x7d]));view=(await f.snapshot()).toolInventory;assert.equal(view.status,'invalid');assert.deepEqual(view.records,[]);
});

test('operational when started remains installed with unknown current availability',async t=>{
 const f=await fixture(t);await json(f.sourcePaths.inventory,{schema_version:1,checked_at:THEN,items:[{name:'Bolt.diy',kind:'optional_builder',state:'operational_when_started'}]});
 const record=(await f.snapshot()).toolInventory.records[0];assert.equal(record.installed,true);assert.equal(record.operational,null);assert.equal(record.availabilityState,'operational_when_started');assert.match(record.blocker,/explicitly started; not verified running/);
});

test('four-manager baseline accepts per-prompt rounding and keeps supplied projected reduction separate',async t=>{
 const f=await fixture(t);const value=(await f.snapshot()).automationCost.baseline;assert.equal(value.status,'available');assert.equal(value.cycleManagerCount,4);assert.equal(value.after.tokenProxyPerCycle,657);assert.equal(value.after.tokenProxyPerDay,15768);assert.equal(value.staticPromptProxyReductionPercent,94.78);assert.equal(value.operationalMonitorsChanged,false);
 const bad=baseline();bad.after.token_proxy_per_cycle=700;await json(f.sourcePaths.baseline,bad);assert.equal((await f.snapshot()).automationCost.baseline.status,'invalid');
});

test('release and expiry never prove restoration of a paused job',async t=>{
 const f=await fixture(t);const id=await request(f);await response(f,id,'paused');await json(path.join(f.sourcePaths.coordination,'releases',id+'-released.json'),{id,manager:'kalshi',at:'2026-10-13T20:20:00Z',detail:'Work ended.'});
 const view=(await f.snapshot()).resourceLeases;assert.equal(view.currentLease,null);assert.equal(view.leaseSourceStatus,'available');const record=view.records[0];assert.equal(record.state,'released');assert.equal(record.expired,true);assert.equal(record.restorationVerified,false);assert.equal(record.needsRestoration,true);
});

test('owning restored report or exact independent receipt verifies saved restoration',async t=>{
 const f=await fixture(t);const id=await request(f);await response(f,id,'paused');await json(path.join(f.sourcePaths.coordination,'RESTORATION.json'),{request_id:id,manager:'nfl',checked_at:'2026-10-13T20:30:00Z',enabled:true,state:'Ready'});
 let record=(await f.snapshot()).resourceLeases.records[0];assert.equal(record.restorationVerified,true);assert.equal(record.state,'restored');assert.equal(record.needsRestoration,false);
 await response(f,id,'paused','2026-10-13T20:40:00Z');record=(await f.snapshot()).resourceLeases.records[0];assert.equal(record.restorationVerified,false);assert.equal(record.needsRestoration,true);
 await response(f,id,'restored','2026-10-13T20:50:00Z');assert.equal((await f.snapshot()).resourceLeases.records[0].restorationVerified,true);
});

test('agreed and declined stages survive history parsing before expiry',async t=>{
 const f=await fixture(t);const id=await request(f);await response(f,id,'agreed');let result=await supportSnapshot({now:'2026-10-13T20:15:00Z',sourcePaths:{...f.sourcePaths,currentLease:path.join(f.root,'missing-lease.json'),inventory:path.join(f.root,'missing-inventory.json'),baseline:path.join(f.root,'missing-baseline.json')}});assert.equal(result.resourceLeases.records[0].state,'agreed');
 await response(f,id,'declined','2026-10-13T20:12:00Z');result=await supportSnapshot({now:'2026-10-13T20:15:00Z',sourcePaths:f.sourcePaths});assert.equal(result.resourceLeases.records[0].state,'declined');
});

test('current heavy lease validates owner and policy separately from historical requests',async t=>{
 const f=await fixture(t);await request(f);
 const source={schema_version:1,updated_at:THEN,policy:{max_concurrent_heavy_jobs:1,protected_work:['forecast capture'],coordination_desk:'read-only-desk'},active_lease:{lease_id:'heavy1',project:'Kalshi',task_id:'W-03',owner_chat:lanes[0].managerId,started_at:'2026-10-13T21:00:00Z',expires_at:'2026-10-14T01:00:00Z',resource_class:'memory',release_check:'Verify owner checkpoint'}};
 await json(f.sourcePaths.currentLease,source);let view=(await f.snapshot()).resourceLeases;assert.equal(view.leaseSourceStatus,'available');assert.equal(view.currentLease.id,'heavy1');assert.equal(view.records.length,1);assert.equal(view.policy.maxConcurrentHeavyJobs,1);
 source.active_lease.owner_chat=lanes[1].managerId;await json(f.sourcePaths.currentLease,source);view=(await f.snapshot()).resourceLeases;assert.equal(view.leaseSourceStatus,'invalid');assert.equal(view.currentLease,null);assert.equal(view.records.length,1);
});

test('support reader does not modify sources and rejects invalid now',async t=>{
 const f=await fixture(t);await automation(f,'team');const before=await fs.readFile(f.sourcePaths.inventory,'utf8');await f.snapshot();assert.equal(await fs.readFile(f.sourcePaths.inventory,'utf8'),before);await assert.rejects(supportSnapshot({now:'2026-02-30T00:00:00Z',sourcePaths:f.sourcePaths}));
});
