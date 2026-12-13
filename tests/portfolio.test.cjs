const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const sample=require('./fixtures/portfolio-state-v1.valid.json');
const {definitions,validateState,readProject,portfolioSnapshot,normalizeTask,requiresMike,healthFor}=require('../app/portfolio.cjs');
const {portfolioMarkdown}=require('../app/portfolio-report.cjs');
const now=Date.parse('2026-10-13T22:01:00Z');
const copy=()=>structuredClone(sample);
async function fixture(t,value=copy()){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'mcc-portfolio-test-'));
 t.after(async()=>{const resolved=path.resolve(root);assert.ok(resolved.startsWith(path.resolve(os.tmpdir())+path.sep)&&path.basename(resolved).startsWith('mcc-portfolio-test-'));await fs.rm(resolved,{recursive:true,force:true});});
 const file=path.join(root,'portfolio_state_v1.json');await fs.writeFile(file,JSON.stringify(value));return {root,file};
}
test('schema accepts the shared native authority gates without weakening them',()=>{
 assert.deepEqual(validateState(copy(),definitions[0],{now}),[]);
 const normalized=sample.tasks.map(normalizeTask);assert.equal(healthFor(normalized),'needs_mike');
 assert.deepEqual(normalized[2].authorityGate,{owner:'Mike',gate:'data_purchase'});assert.equal(normalized[2].authorityRequired,true);
 assert.equal(requiresMike('trading'),null);assert.equal(requiresMike('credentials'),null);assert.equal(requiresMike('manager'),false);assert.equal(requiresMike('mike'),true);
});
test('unknown optional fields stay null rather than zero, success or permission',()=>{
 const task=normalizeTask({task_id:'unknown-context',state:'queued'});
 for(const field of ['revision','ownerChat','reviewerChat','nextAction','evidenceRefs','sourceCommitOrHash','updatedAt','model','reasoningEffort','authorityGate','authorityRequired'])assert.equal(task[field],null);
});
test('native records below the byte budget do not face invented task-count caps',()=>{
 const value=copy();value.tasks=Array.from({length:41},(_,index)=>({task_id:'T-'+index,state:'active',evidence_refs:null}));assert.ok(Buffer.byteLength(JSON.stringify(value))<5000);assert.deepEqual(validateState(value,definitions[0],{now}),[]);assert.equal(normalizeTask(value.tasks[0]).evidenceRefs,null);
});
test('NFL reads the manager adapter but only accepts its canonical runtime identity',()=>{
 const value=copy();value.project='NFL';value.canonical_root='C:/ExampleProjects/nfl-manager';assert.ok(validateState(value,definitions[3],{now}).length);value.canonical_root='C:/ExampleProjects/nfl';value.registered_root='C:/Users/Example/Documents/lane-06-nfl-player-props';assert.deepEqual(validateState(value,definitions[3],{now}),[]);
});
test('observed producer names and structured known project ID bind to the same canonical identities',()=>{
 const kalshi=copy();kalshi.project={id:definitions[0].projectId,name:'Kalshi'};assert.deepEqual(validateState(kalshi,definitions[0],{now}),[]);kalshi.project.id=definitions[3].projectId;assert.ok(validateState(kalshi,definitions[0],{now}).length);
 for(const [id,name]of [['nfl','NFL Props'],['cfb','CFB Model']]){const def=definitions.find(d=>d.id===id),value=copy();value.project=name;value.canonical_root=def.roots[0];assert.deepEqual(validateState(value,def,{now}),[]);}
});
test('invalid version, state, canonical identity and duplicate task IDs fail closed',()=>{
 for(const mutate of [v=>v.schema_version=2,v=>v.tasks[0].state='success',v=>v.canonical_root='E:/another-project',v=>v.project='NFL',v=>v.tasks[1].task_id=v.tasks[0].task_id]){
  const value=copy();mutate(value);assert.ok(validateState(value,definitions[0],{now}).length);
 }
});
test('timestamp timezone and temporal contradictions are rejected',()=>{
 for(const mutate of [v=>v.generated_at='2026-10-13 22:00',v=>v.generated_at='2026-10-14T22:00:00Z',v=>v.tasks[0].updated_at='2026-10-14T22:00:00Z']){
  const value=copy();mutate(value);assert.ok(validateState(value,definitions[0],{now}).length);
 }
});
test('impossible calendar dates cannot normalize into apparently valid source timestamps',()=>{
 for(const stamp of ['2026-09-31T22:00:00Z','2026-02-29T22:00:00Z','2026-10-13T24:00:00Z']){const value=copy();value.generated_at=stamp;value.tasks=[];assert.ok(validateState(value,definitions[0],{now}).some(error=>error.includes('ISO timestamp')));}
});
test('UTF-8 byte budget is enforced independently of character count',async t=>{
 const value=copy();value.extra='🧪'.repeat(4000);assert.ok(JSON.stringify(value).length<16000);assert.ok(Buffer.byteLength(JSON.stringify(value))>16000);
 const {file}=await fixture(t,value);const result=await readProject(definitions[0],{now,sourcePath:file});assert.equal(result.status,'invalid');assert.equal(result.health,'unknown');assert.deepEqual(result.tasks,[]);assert.match(result.errors.join(' '),/UTF-8 bytes/);
});
test('fresh valid adapter yields recorded task health without reading its evidence paths',async t=>{
 const {file}=await fixture(t);const result=await readProject(definitions[0],{now,sourcePath:file});assert.equal(result.status,'ready');assert.equal(result.health,'needs_mike');assert.equal(result.counts.active,1);assert.equal(result.counts.review,1);assert.equal(result.counts.needsMike,1);assert.equal(result.tasks.length,3);
});
test('stale adapter retains explicit historical records but contributes no current health',async t=>{
 const value=copy();value.generated_at='2026-10-12T22:00:00Z';value.tasks[0].updated_at=null;
 const {file}=await fixture(t,value);const result=await readProject(definitions[0],{now,sourcePath:file});assert.equal(result.status,'stale');assert.equal(result.health,'unknown');assert.equal(result.counts.active,0);assert.equal(result.tasks.length,3);assert.match(result.errors.join(' '),/historical/);
});
test('missing, malformed and invalid UTF-8 sources cannot inherit chat status',async t=>{
 const {root,file}=await fixture(t);let result=await readProject(definitions[0],{now,sourcePath:path.join(root,'missing.json')});assert.equal(result.status,'missing');assert.equal(result.health,'unknown');
 await fs.writeFile(file,'{');result=await readProject(definitions[0],{now,sourcePath:file});assert.equal(result.status,'invalid');assert.deepEqual(result.tasks,[]);
 await fs.writeFile(file,Buffer.from([0xff,0xff]));result=await readProject(definitions[0],{now,sourcePath:file});assert.equal(result.status,'invalid');assert.match(result.errors.join(' '),/UTF-8/);
});
test('four fixed adapter identities aggregate health deterministically without network work',async t=>{
 const {root}=await fixture(t);const paths={};const states=['active','review','blocked','queued'];
 for(let i=0;i<definitions.length;i++){const definition=definitions[i],value=copy();value.project=definition.names[0];value.canonical_root=definition.roots[0];value.tasks=[{task_id:'FIXTURE-'+i,state:states[i],authority_required:i===3?'mike':'none'}];paths[definition.id]=path.join(root,definition.id+'.json');await fs.writeFile(paths[definition.id],JSON.stringify(value));}
 let supportCalls=0;const result=await portfolioSnapshot({now,sourcePaths:paths,support:async()=>{supportCalls++;return {automationCost:{status:'unavailable'}};}});
 assert.deepEqual(result.healthCounts,{working:1,review:1,blocked:1,needs_mike:1,queued:0,no_active_work:0,unknown:0});assert.equal(supportCalls,1);assert.equal(result.projects.length,4);
 await fs.unlink(paths.cfb);const next=await portfolioSnapshot({now,sourcePaths:paths,support:async()=>({})});assert.equal(next.healthCounts.unknown,1);assert.equal(next.projects.find(p=>p.id==='cfb').tasks.length,0);
});
test('support receives an ISO clock and errors cannot supply invented actual usage',async t=>{
 const {root}=await fixture(t);const missing=Object.fromEntries(definitions.map(def=>[def.id,path.join(root,def.id+'.json')]));
 const result=await portfolioSnapshot({now,sourcePaths:missing,support:async options=>{assert.equal(options.now,'2026-10-13T22:01:00.000Z');throw Error('Fixture support failure');}});
 assert.equal(result.healthCounts.unknown,4);assert.equal(result.automationCost.status,'error');assert.equal(result.automationCost.actualUsage.status,'unavailable');assert.deepEqual(result.automationCost.actualUsage.records,[]);
 await assert.rejects(portfolioSnapshot({now:NaN}),/finite timestamp/);
});
test('export labels static proxies, exact native gates and unavailable actual usage separately',()=>{
 const report=portfolioMarkdown({checkedAt:'2026-10-13T22:01:00Z',projects:[{id:'kalshi',label:'Kalshi',status:'ready',health:'needs_mike',tasks:sample.tasks.map(normalizeTask)}],automationCost:{status:'available',records:[{name:'Fixture heartbeat',promptTokensProxy:123,promptTokensPerDayProxy:2952}],actualUsage:{status:'unavailable',records:[]}},toolInventory:{status:'unavailable',records:[]},resourceLeases:{leaseSourceStatus:'available',currentLease:null,records:[]}});
 assert.match(report,/Static prompt characters \/ 4/);assert.match(report,/native authority gate \{"owner":"Mike","gate":"data_purchase"\}/);assert.match(report,/supplied actual usage: unavailable/);assert.match(report,/No lease recorded is not proof/);assert.ok(!report.includes('input tokens 123'));
});
