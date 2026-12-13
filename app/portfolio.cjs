const fs=require('node:fs/promises');
const path=require('node:path');
const {TextDecoder}=require('node:util');
const schema=require('./schemas/portfolio-state-v1.schema.json');
const {lanes}=require('./config.cjs');
const MAX_BYTES=16000;
const DEFAULT_MAX_AGE_SECONDS=21600;
const definitions=[
 {id:'kalshi',sourcePath:'C:/ExampleProjects/kalshi/portfolio/generated/portfolio_state_v1.json',roots:['C:/ExampleProjects/kalshi'],names:['kalshi','kalshiteam']},
 {id:'prop',sourcePath:'C:/ExampleProjects/prop/project/generated/portfolio_state_v1.json',roots:['C:/ExampleProjects/prop'],names:['prop','propfirm','propfirmbot','fairpricebot']},
 {id:'cfb',sourcePath:'C:/ExampleProjects/cfb/project/generated/portfolio_state_v1.json',roots:['C:/ExampleProjects/cfb'],names:['cfb','cfbmodel','cfblane07','ncaafootballpredictionmodel','ncaafootballpredictionmodelcfb','lane07','lane07ncaafootballpredictionmodel']},
 {id:'nfl',sourcePath:'C:/ExampleProjects/nfl-manager/project/generated/portfolio_state_v1.json',roots:['C:/ExampleProjects/nfl'],names:['nfl','nflprops','nfllane06','nflplayerprops','lane06','lane06nflplayerprops']}
].map(d=>({...d,label:lanes.find(l=>l.id===d.id).label,projectId:lanes.find(l=>l.id===d.id).projectId}));
function iso(value){if(typeof value!=='string')return false;const parts=value.match(/^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)(?:\.\d+)?(?:Z|([+-])(\d\d):(\d\d))$/);if(!parts)return false;const [year,month,day,hour,minute,second]=parts.slice(1,7).map(Number),leap=year%4===0&&(year%100!==0||year%400===0),days=[31,leap?29:28,31,30,31,30,31,31,30,31,30,31];return month>=1&&month<=12&&day>=1&&day<=days[month-1]&&hour<=23&&minute<=59&&second<=59&&(!parts[7]||(Number(parts[8])<=23&&Number(parts[9])<=59))&&Number.isFinite(Date.parse(value));}
const typeOf=value=>value===null?'null':Array.isArray(value)?'array':Number.isInteger(value)?'integer':typeof value;
function validateSchema(value,rule=schema,at='$',errors=[]) {
 if(rule.oneOf){const passes=rule.oneOf.filter(candidate=>validateSchema(value,candidate,at,[]).length===0);if(passes.length!==1)errors.push(at+' must match exactly one permitted shape.');return errors;}
 if(Object.hasOwn(rule,'const')&&value!==rule.const)errors.push(at+' must be '+rule.const+'.');
 if(rule.enum&&!rule.enum.includes(value))errors.push(at+' has an unsupported value.');
 const kind=typeOf(value),types=Array.isArray(rule.type)?rule.type:[rule.type];
 if(rule.type&&!types.includes(kind)&&!(kind==='integer'&&types.includes('number'))){errors.push(at+' has the wrong type.');return errors;}
 if(kind==='string'){
  if(rule.minLength!==undefined&&value.length<rule.minLength)errors.push(at+' is empty or too short.');
  if(rule.maxLength!==undefined&&value.length>rule.maxLength)errors.push(at+' exceeds its length limit.');
  if(rule.format==='date-time'&&!iso(value))errors.push(at+' must be an ISO timestamp with a timezone.');
 }
 if(kind==='integer'||kind==='number'){
  if(rule.minimum!==undefined&&value<rule.minimum)errors.push(at+' is below its minimum.');
  if(rule.maximum!==undefined&&value>rule.maximum)errors.push(at+' exceeds its maximum.');
 }
 if(kind==='array'){
  if(rule.minItems!==undefined&&value.length<rule.minItems)errors.push(at+' has too few items.');
  if(rule.maxItems!==undefined&&value.length>rule.maxItems)errors.push(at+' has too many items.');
  if(rule.items)value.forEach((item,index)=>validateSchema(item,rule.items,`${at}[${index}]`,errors));
 }
 if(kind==='object'){
  if(rule.maxProperties!==undefined&&Object.keys(value).length>rule.maxProperties)errors.push(at+' has too many properties.');
  for(const key of rule.required||[])if(!Object.hasOwn(value,key))errors.push(at+'.'+key+' is required.');
  for(const [key,child]of Object.entries(rule.properties||{}))if(Object.hasOwn(value,key))validateSchema(value[key],child,at+'.'+key,errors);
 }
 return errors;
}
const rootKey=value=>typeof value==='string'?path.win32.normalize(value).replace(/[\\/]+$/,'').toLowerCase():'';
function validateState(value,definition,{now=Date.now(),byteCount=Buffer.byteLength(JSON.stringify(value)||'','utf8')}={}) {
 const errors=validateSchema(value);
 if(byteCount>=MAX_BYTES)errors.push(`Adapter must remain below ${MAX_BYTES} UTF-8 bytes.`);
 if(errors.length)return errors;
 const projectName=typeof value.project==='string'?value.project:value.project.name;
 const identity=projectName.toLowerCase().replace(/[^a-z0-9]/g,'');
 if(!definition.names.includes(identity))errors.push('Project identity does not match this configured adapter.');
 if(typeof value.project==='object'&&value.project.id!==definition.projectId)errors.push('Structured project ID does not match this configured project.');
 if(!definition.roots.some(root=>rootKey(root)===rootKey(value.canonical_root)))errors.push('Canonical root does not match this configured project.');
 if(Date.parse(value.generated_at)>now+300000)errors.push('Generation timestamp is more than five minutes in the future.');
 const seen=new Set();for(const task of value.tasks){if(seen.has(task.task_id))errors.push('Duplicate task ID: '+task.task_id);seen.add(task.task_id);if(task.updated_at&&Date.parse(task.updated_at)>Date.parse(value.generated_at)+300000)errors.push('Task update is later than the adapter generation time: '+task.task_id);}
 return errors.slice(0,20);
}
function countsFor(tasks){const counts={active:0,review:0,blocked:0,needsMike:0,queued:0,accepted:0};for(const task of tasks){counts[task.state]++;if(task.authorityRequired===true)counts.needsMike++;}return counts;}
function healthFor(tasks){const c=countsFor(tasks);return c.needsMike?'needs_mike':c.blocked?'blocked':c.review?'review':c.active?'working':c.queued?'queued':'no_active_work';}
function requiresMike(gate){if(typeof gate==='string')return gate.trim().toLowerCase()==='mike'?true:['none','manager'].includes(gate.trim().toLowerCase())?false:null;if(gate&&typeof gate==='object')return ['owner','authority','required_authority','decision_owner','who'].some(key=>typeof gate[key]==='string'&&gate[key].trim().toLowerCase()==='mike')?true:null;return null;}
function normalizeTask(task){return {taskId:task.task_id,revision:task.revision??null,state:task.state,ownerChat:task.owner_chat??null,reviewerChat:task.reviewer_chat??null,nextAction:task.next_action??null,blocker:task.blocker??null,evidenceRefs:task.evidence_refs??null,sourceCommitOrHash:task.source_commit_or_hash??null,updatedAt:task.updated_at??null,waitCursor:task.wait_cursor??null,model:task.model??null,reasoningEffort:task.reasoning_effort??null,authorityGate:task.authority_required??null,authorityRequired:requiresMike(task.authority_required)};}
async function readProject(definition,{now=Date.now(),sourcePath=definition.sourcePath}={}) {
 const empty={id:definition.id,label:definition.label,sourcePath,status:'missing',generatedAt:null,canonicalRoot:null,registeredRoot:null,health:'unknown',counts:countsFor([]),tasks:[],errors:[],sourceFiles:[],characterCount:null,byteCount:null,staleAfterSeconds:DEFAULT_MAX_AGE_SECONDS};
 try {
  // One bounded read from a stable file handle survives an atomic publisher
  // rename without mixing size metadata from one generation with another.
  const handle=await fs.open(sourcePath,'r');let buffer,byteCount;
  try{buffer=Buffer.alloc(MAX_BYTES+1);const read=await handle.read(buffer,0,buffer.length,0);byteCount=read.bytesRead;}finally{await handle.close();}
  if(byteCount>=MAX_BYTES)return {...empty,status:'invalid',byteCount,errors:[`Adapter must remain below ${MAX_BYTES} UTF-8 bytes.`]};
  let text;try{text=new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(0,byteCount)).replace(/^\uFEFF/,'');}catch{return {...empty,status:'invalid',byteCount,errors:['Adapter is not valid UTF-8.']};}let value;
  try{value=JSON.parse(text);}catch{return {...empty,status:'invalid',errors:['Adapter is not valid JSON.']};}
  const errors=validateState(value,definition,{now,byteCount});
  if(errors.length)return {...empty,status:'invalid',characterCount:text.length,byteCount,errors};
  const tasks=value.tasks.map(normalizeTask),staleAfterSeconds=value.max_age_seconds||DEFAULT_MAX_AGE_SECONDS;
  const stale=now-Date.parse(value.generated_at)>staleAfterSeconds*1000;
  return {...empty,status:stale?'stale':'ready',generatedAt:value.generated_at,canonicalRoot:value.canonical_root,registeredRoot:value.registered_root??null,health:stale?'unknown':healthFor(tasks),counts:stale?countsFor([]):countsFor(tasks),tasks,sourceFiles:value.source_files,characterCount:text.length,byteCount,staleAfterSeconds,errors:stale?['Adapter is older than its freshness window; its tasks are historical observations, not current portfolio status.']:[]};
 }catch(error){return {...empty,status:error.code==='ENOENT'?'missing':'error',errors:[error.code==='ENOENT'?'Generated adapter is not present. Ask this project manager to publish its adapter.':String(error.message).slice(0,500)]};}
}
async function portfolioSnapshot({now=Date.now(),sourcePaths={},support}={}) {
 if(!Number.isFinite(now))throw new Error('Portfolio validation requires a finite timestamp in milliseconds.');
 const projects=await Promise.all(definitions.map(d=>readProject(d,{now,sourcePath:sourcePaths[d.id]||d.sourcePath})));
 const healthCounts={working:0,review:0,blocked:0,needs_mike:0,queued:0,no_active_work:0,unknown:0};projects.forEach(project=>healthCounts[project.health]++);
 let supported={};try{supported=await (support||require('./portfolio-support.cjs').supportSnapshot)({now:new Date(now).toISOString()});}catch(error){supported={automationCost:{status:'error',records:[],totals:null,actualUsage:{status:'unavailable',records:[],message:'The support inputs could not be validated; no actual usage is available.'},errors:[String(error.message).slice(0,500)]},toolInventory:{status:'error',records:[],errors:['Support inventory could not be read.']},resourceLeases:{status:'error',records:[],leaseSourceStatus:'error',errors:['Resource leases could not be read.']}};}
 return {checkedAt:new Date(now).toISOString(),projects,healthCounts,...supported};
}
module.exports={definitions,schema,validateSchema,validateState,readProject,countsFor,healthFor,portfolioSnapshot,normalizeTask,requiresMike,MAX_BYTES,DEFAULT_MAX_AGE_SECONDS};
