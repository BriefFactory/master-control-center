'use strict';
// Deterministic local observations only. This module never executes a source helper.
const fs = require('node:fs/promises');
const path = require('node:path');
const { lanes, CALLER_THREAD, applicationRoot } = require('./config.cjs');

const DEFAULT_PATHS = Object.freeze({
  capabilities: 'C:/Users/Example/.codex/integration-receipts/fair-price-tools-20261011/capabilities.json',
  tradingAcceptance: 'C:/Users/Example/.codex/trading-research/receipts/acceptance.json',
  integrations: path.join(applicationRoot(), 'data', 'integration-receipts.json'),
  automations: 'C:/Users/Example/.codex/automations',
  coordination: 'C:/ExampleProjects/kalshi/portfolio/coordination',
  actualUsage: path.join(applicationRoot(), 'data', 'portfolio-usage-v1.json'),
  inventory: 'C:/Users/Example/Documents/ChatGPT/VP/TOOL_INVENTORY.json',
  currentLease: 'C:/Users/Example/Documents/ChatGPT/VP/RESOURCE_LEASE.json',
  baseline: 'C:/Users/Example/Documents/ChatGPT/VP/metrics/automation_baseline_2026-10-13.json',
});
const LIMIT = 1024 * 1024;
const normalizePath = value => String(value || '').replace(/\\/g, '/').replace(/\/$/, '').toLowerCase();
const roster = new Map(lanes.flatMap(lane => lane.members.map(([id]) => [id, lane.id])));
const MANAGER_AUTOMATIONS=Object.freeze({kalshi:'kalshi-team-follow-up',cfb:'cfb-team-follow-up',nfl:'nfl-team-follow-up',prop:'prop-firm-bot-mnq-harness-completion-watch'});
function validDate(value) {
  if(typeof value!=='string')return false;
  const parts=value.match(/^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)(?:\.\d+)?(?:Z|([+-])(\d\d):(\d\d))$/);
  if(!parts)return false;
  const [year,month,day,hour,minute,second]=parts.slice(1,7).map(Number);
  const leap=year%4===0&&(year%100!==0||year%400===0);
  const days=[31,leap?29:28,31,30,31,30,31,31,30,31,30,31];
  return month>=1&&month<=12&&day>=1&&day<=days[month-1]&&hour<=23&&minute<=59&&second<=59
    &&(!parts[7]||(Number(parts[8])<=23&&Number(parts[9])<=59))&&Number.isFinite(Date.parse(value));
}
const iso = value => validDate(value) ? new Date(value).toISOString() : null;

function safeText(value, max = 600) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
    .replace(/\b(?:sk-[\w-]{12,}|gh[pousr]_[\w]{12,}|Bearer\s+[^\s,;]+)/gi, '[credential removed]')
    .replace(/\b(?:[A-Z_]*(?:API_KEY|TOKEN|PASSWORD|SECRET))\s*[:=]\s*["']?[^\s,"';]+/gi, '[credential removed]')
    .replace(/(https?:\/\/)[^/@\s]+:[^/@\s]+@/gi, '$1[credential removed]@').slice(0, max);
}

async function readText(file) {
  const handle=await fs.open(file,'r');
  try{
    const before=await handle.stat();
    if(!before.isFile() || before.size>LIMIT)throw new Error('Source is not a bounded regular file.');
    const chunks=[];let total=0;
    while(total<=LIMIT){
      const buffer=Buffer.allocUnsafe(Math.min(65536,LIMIT+1-total));
      const {bytesRead}=await handle.read(buffer,0,buffer.length,null);
      if(bytesRead===0)break;
      total+=bytesRead;
      if(total>LIMIT)throw new Error('Source exceeds the byte budget.');
      chunks.push(buffer.subarray(0,bytesRead));
    }
    const after=await handle.stat();
    if(before.size!==after.size || before.mtimeMs!==after.mtimeMs || before.ctimeMs!==after.ctimeMs || total!==after.size)throw new Error('Source changed during the read.');
    return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,total)).replace(/^\uFEFF/,'');
  }finally{await handle.close();}
}
async function readJson(file) { return JSON.parse(await readText(file)); }
function sourceError(file, error) {
  return { source: file, code: error.code === 'ENOENT' ? 'missing' : 'unreadable-or-invalid', message: error.code === 'ENOENT' ? 'Source file is missing.' : 'Source could not be read or validated.' };
}
async function listFiles(folder, extension, errors) {
  try {
    const entries = await fs.readdir(folder, { withFileTypes: true });
    const files = entries.filter(e => e.isFile() && e.name.endsWith(extension)).sort((a,b) => a.name.localeCompare(b.name));
    if (files.length > 1000) errors.push({ source: folder, code: 'bounded', message: 'Only the first 1,000 records were read.' });
    return files.slice(0, 1000).map(e => path.join(folder, e.name));
  } catch (error) { errors.push(sourceError(folder, error)); return []; }
}

// The installed automation files use root-level TOML scalar strings and string arrays.
// Parse only those allowlisted fields; no full prompts/configuration leave this module.
function tomlValue(raw) {
  raw = raw.trim();
  if (raw.startsWith('"""') && raw.endsWith('"""')) {
    let text = raw.slice(3, -3).replace(/^\r?\n/, '');
    text = text.replace(/\\\r?\n\s*/g, '');
    return JSON.parse('"' + text.replace(/\r/g, '').replace(/\n/g, '\\n').replace(/(?<!\\)"/g, '\\"') + '"');
  }
  if (raw.startsWith("'''") && raw.endsWith("'''")) return raw.slice(3,-3).replace(/^\r?\n/, '');
  if (raw.startsWith("'")) {
    const match = raw.match(/^'([^']*)'\s*(?:#.*)?$/s); if (!match) throw new Error('Invalid string'); return match[1];
  }
  if (raw.startsWith('"')) {
    const match = raw.match(/^("(?:[^"\\]|\\.)*")\s*(?:#.*)?$/s); if (!match) throw new Error('Invalid string'); return JSON.parse(match[1]);
  }
  if (raw.startsWith('[')) {
    const match = raw.match(/^\[([\s\S]*)\]\s*(?:#.*)?$/); if (!match) throw new Error('Invalid array');
    const values = match[1].match(/"(?:[^"\\]|\\.)*"|'[^']*'/g) || [];
    const residual = match[1].replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, '').replace(/[\s,]/g,'');
    if (residual) throw new Error('Invalid array'); return values.map(tomlValue);
  }
  throw new Error('Unsupported allowed field value');
}
function parseAutomation(text) {
  const fields = new Set(['id','kind','name','status','prompt','rrule','target_thread_id','project_id','cwd','cwds','model','reasoning_effort','reasoningEffort']);
  const output = {};
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  let root = true;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.startsWith('[')) { root = false; continue; }
    if (!root) continue;
    const match = line.match(/^([a-zA-Z_]+)\s*=\s*(.*)$/); if (!match || !fields.has(match[1])) continue;
    if (Object.hasOwn(output, match[1])) throw new Error('Duplicate allowed field');
    let raw = match[2];
    const delimiter = raw.startsWith('"""') ? '"""' : raw.startsWith("'''") ? "'''" : null;
    if (delimiter) {
      while (raw.indexOf(delimiter, 3) < 0 && i + 1 < lines.length) raw += '\n' + lines[++i];
    } else if (raw.startsWith('[')) {
      while (!raw.includes(']') && i + 1 < lines.length) raw += '\n' + lines[++i];
    }
    output[match[1]] = tomlValue(raw);
  }
  return output;
}

function laneForAutomation(value) {
  if (roster.has(value.target_thread_id)) return roster.get(value.target_thread_id);
  if (value.target_thread_id === CALLER_THREAD) return 'control-center';
  const project = lanes.find(lane => value.project_id === lane.projectId);
  if (project) return project.id;
  return lanes.find(lane => [value.cwd, ...(Array.isArray(value.cwds) ? value.cwds : [])].some(cwd => {
    const current = normalizePath(cwd), root = normalizePath(lane.root);
    return current === root || current.startsWith(root + '/');
  }))?.id || null;
}

function scheduleRate(rule) {
  if (typeof rule !== 'string') return null;
  const parts = rule.replace(/^RRULE:/, '').toUpperCase().split(';');
  const values = {};
  for (const part of parts) {
    const match = part.match(/^([A-Z]+)=([^=]+)$/); if (!match || Object.hasOwn(values,match[1])) return null;
    values[match[1]] = match[2];
  }
  if (Object.keys(values).some(key => !['FREQ','INTERVAL','BYDAY','BYHOUR','BYMINUTE','BYSECOND'].includes(key))) return null;
  const interval = values.INTERVAL ? Number(values.INTERVAL) : 1;
  if (!Number.isSafeInteger(interval) || interval <= 0) return null;
  const unit = { SECONDLY:86400, MINUTELY:1440, HOURLY:24 }[values.FREQ];
  if (unit) return Object.keys(values).some(key => !['FREQ','INTERVAL'].includes(key)) ? null : unit / interval;
  if (!['DAILY','WEEKLY'].includes(values.FREQ)) return null;
  let times = 1;
  for (const [key,max] of [['BYHOUR',23],['BYMINUTE',59],['BYSECOND',59]]) {
    if (!values[key]) continue;
    const items = values[key].split(',');
    if (items.some(item => !/^\d+$/.test(item) || Number(item) > max)) return null;
    times *= new Set(items.map(Number)).size;
  }
  let days = values.FREQ === 'WEEKLY' ? 1 : 7;
  if (values.BYDAY) {
    const items = values.BYDAY.split(',');
    if (items.some(item => !['MO','TU','WE','TH','FR','SA','SU'].includes(item))) return null;
    days = new Set(items).size;
    if (values.FREQ === 'DAILY' && interval !== 1) return null;
  }
  return times * days / 7 / interval;
}

async function automationSnapshot(paths, now) {
  const errors = [], records = [], sourcePaths = [paths.automations];
  try {
    const directories = (await fs.readdir(paths.automations, { withFileTypes: true })).filter(e => e.isDirectory()).sort((a,b) => a.name.localeCompare(b.name));
    if (directories.length > 250) errors.push({ source: paths.automations, code:'bounded', message:'Only the first 250 automation folders were read.' });
    for (const directory of directories.slice(0,250)) {
      const source = path.join(paths.automations, directory.name, 'automation.toml');
      try {
        const value = parseAutomation(await readText(source));
        const laneId = laneForAutomation(value); if (!laneId) continue;
        sourcePaths.push(source);
        if (['id','name','status'].some(key=>typeof value[key]!=='string'||!value[key].trim()) || typeof value.prompt !== 'string') throw new Error('Missing allowed field');
        const nominal = scheduleRate(value.rrule);
        const status = safeText(value.status,40);
        const rate = status === 'PAUSED' ? 0 : status === 'ACTIVE' ? nominal : null;
        const promptCharacters = [...value.prompt].length;
        records.push({ id:safeText(value.id,100), name:safeText(value.name,180), status, model:typeof value.model === 'string' ? safeText(value.model,100) : null,
          reasoningEffort:typeof (value.reasoning_effort ?? value.reasoningEffort) === 'string' ? safeText(value.reasoning_effort ?? value.reasoningEffort,40) : null,
          promptCharacters, promptTokensProxy:promptCharacters / 4, scheduledRunsPerDayProxy:rate,
          promptTokensPerDayProxy:rate === null ? null : rate * promptCharacters / 4,
          nominalRunsPerDayProxy:nominal, laneId, source, ruleSupported:nominal !== null,
          isManagerHeartbeat:value.kind==='heartbeat' && MANAGER_AUTOMATIONS[laneId]===value.id && lanes.find(lane=>lane.id===laneId)?.managerId===value.target_thread_id
            && (laneId!=='prop' || value.name==='Prop Firm Bot team follow-through'),
          proxyNote:'Static prompt characters / 4, multiplied by average scheduled opportunities. Not observed runs, tokens, savings or cost. Models absent from the file remain unknown.',
        });
      } catch (error) { errors.push({...sourceError(paths.automations,error),message:'An automation source could not be read or scoped; no unrelated record was included.'}); }
    }
  } catch (error) { errors.push(sourceError(paths.automations,error)); }
  const unknown = records.some(r => r.scheduledRunsPerDayProxy === null);
  const knownRuns = records.reduce((sum,r) => sum + (r.scheduledRunsPerDayProxy || 0),0);
  const knownTokens = records.reduce((sum,r) => sum + (r.promptTokensPerDayProxy || 0),0);
  const managerRecords=records.filter(record=>record.isManagerHeartbeat);
  const missingManagerLaneIds=lanes.filter(lane=>!managerRecords.some(record=>record.laneId===lane.id)).map(lane=>lane.id);
  const managerUnknown=missingManagerLaneIds.length>0 || managerRecords.some(record=>record.promptTokensPerDayProxy===null);
  const managerKnownTokens=managerRecords.reduce((sum,record)=>sum+(record.promptTokensPerDayProxy || 0),0);
  return { status:errors.length ? (records.length ? 'partial':'unavailable') : 'available', sourcePaths, generatedAt:now,
    scope:'All portfolio-related automation configurations; includes operational monitors. This total is not the four-manager baseline scope.',
    managerRecords,managerScope:'The four named general team follow-up heartbeats at their configured manager chats. Operational monitors are excluded.',
    managerTotals:{status:managerUnknown?'partial':'available',automationCount:managerRecords.length,missingManagerLaneIds,
      promptCharacters:managerRecords.reduce((sum,record)=>sum+record.promptCharacters,0),promptTokensProxy:managerRecords.reduce((sum,record)=>sum+record.promptTokensProxy,0),
      scheduledRunsPerDayProxy:managerUnknown?null:managerRecords.reduce((sum,record)=>sum+(record.scheduledRunsPerDayProxy || 0),0),
      promptTokensPerDayProxy:managerUnknown?null:managerKnownTokens,knownPromptTokensPerDayProxy:managerKnownTokens},
    records, errors, totals:{ automationCount:records.length, activeCount:records.filter(r => r.status === 'ACTIVE').length,
      pausedCount:records.filter(r => r.status === 'PAUSED').length, unsupportedScheduleCount:records.filter(r => !r.ruleSupported).length,
      promptCharacters:records.reduce((sum,r) => sum+r.promptCharacters,0), promptTokensProxy:records.reduce((sum,r) => sum+r.promptTokensProxy,0),
      scheduledRunsPerDayProxy:unknown || errors.length ? null : knownRuns,
      promptTokensPerDayProxy:unknown || errors.length ? null : knownTokens, knownPromptTokensPerDayProxy:knownTokens },
    actualUsage:await usageSnapshot(paths.actualUsage,now),baseline:await baselineSnapshot(paths.baseline,now),
  };
}

async function usageSnapshot(source, now) {
  const empty = { status:'unavailable', sourcePaths:[source], generatedAt:null, records:[], tokens:null, inputTokens:null, outputTokens:null,
    cacheReadInputTokens:null, cost:null, aggregationStatus:'unavailable', message:'No validated actual-usage receipt supplied. Prompt proxies never become actual tokens or dollars.', errors:[] };
  let value;
  try { value = await readJson(source); } catch (error) { return { ...empty, status:error.code === 'ENOENT' ? 'unavailable':'invalid', errors:[sourceError(source,error)] }; }
  try {
    if (value.schema_version !== 1 || !validDate(value.generated_at) || Date.parse(value.generated_at) > Date.parse(now) || !Array.isArray(value.measurements) || value.measurements.length===0 || value.measurements.length > 1000) throw new Error('Invalid usage schema');
    const ids = new Set();
    const records = value.measurements.map(item => {
      const lane = lanes.find(lane => item.project === lane.id || normalizePath(item.project) === normalizePath(lane.root));
      const integer = number => Number.isSafeInteger(number) && number >= 0;
      if (!lane || typeof item.id !== 'string' || !item.id.trim() || ids.has(item.id) || typeof item.source !== 'string' || !item.source.trim()
        || !validDate(item.period_start) || !validDate(item.period_end) || Date.parse(item.period_start) >= Date.parse(item.period_end)
        || Date.parse(item.period_end) > Date.parse(value.generated_at) || !integer(item.input_tokens) || !integer(item.output_tokens)
        || !Number.isSafeInteger(item.input_tokens + item.output_tokens)
        || (item.cache_read_input_tokens !== undefined && (!integer(item.cache_read_input_tokens) || item.cache_read_input_tokens > item.input_tokens))
        || (item.model !== undefined && (typeof item.model !== 'string' || !item.model.trim()))) throw new Error('Invalid measurement');
      ids.add(item.id);
      return { id:safeText(item.id,100), source:safeText(item.source,240), project:lane.id, periodStart:iso(item.period_start), periodEnd:iso(item.period_end),
        inputTokens:item.input_tokens, outputTokens:item.output_tokens, cacheReadInputTokens:item.cache_read_input_tokens ?? null,
        totalTokens:item.input_tokens + item.output_tokens, model:item.model ? safeText(item.model,100) : null };
    });
    const overlaps = records.some((record,i) => records.slice(i+1).some(other => record.project === other.project
      && Date.parse(record.periodStart) < Date.parse(other.periodEnd) && Date.parse(other.periodStart) < Date.parse(record.periodEnd)));
    const inputTokens = records.reduce((sum,r) => sum+r.inputTokens,0), outputTokens = records.reduce((sum,r) => sum+r.outputTokens,0);
    if (!Number.isSafeInteger(inputTokens+outputTokens)) throw new Error('Unsafe totals');
    return { ...empty, status:overlaps ? 'partial':'available', generatedAt:iso(value.generated_at), records,
      tokens:overlaps ? null:inputTokens+outputTokens, inputTokens:overlaps ? null:inputTokens, outputTokens:overlaps ? null:outputTokens,
      cacheReadInputTokens:overlaps || records.some(r => r.cacheReadInputTokens === null) ? null : records.reduce((sum,r) => sum+r.cacheReadInputTokens,0),
      aggregationStatus:overlaps ? 'overlapping-periods':'validated-nonoverlapping',
      message:overlaps ? 'Supplied measurement periods overlap within a project. Records are shown; totals are withheld.' : 'Explicit supplied usage measurements validated. Tokens are reported evidence, not independently measured here. Dollar cost is not supplied.',
      errors:overlaps ? [{source,code:'overlapping-periods',message:'Overlapping project periods cannot be safely summed.'}] : [] };
  } catch { return {...empty,status:'invalid',message:'Actual-usage receipt failed strict validation. No totals or records were accepted.',errors:[{source,code:'invalid-usage',message:'Invalid schema, project, provenance, timestamp, count or cache relationship.'}]}; }
}

function projectFor(value) {
  return lanes.find(lane => value === lane.id || normalizePath(value) === normalizePath(lane.root)
    || String(value).toLowerCase() === lane.label.replace(/ Team$/,'').toLowerCase()) || null;
}
function projectIds(items) {
  if (!Array.isArray(items)) return [];
  return [...new Set(items.map(item => typeof item === 'string' ? item : item?.cwd || item?.root || item?.project)
    .map(value => projectFor(value)?.id).filter(Boolean))];
}
function inventoryRecord(id,label,value,source,checkedAt,now,extra = {}) {
  const state = typeof value?.state === 'string' ? value.state : '';
    const operational = /NOT_OPERATIONAL|AWAITING|UNAVAILABLE|FAILED|BLOCKED|UNSUPPORTED/.test(state) ? false : /OPERATIONAL|PASSED/.test(state) ? true : null;
  const installed = value?.installed === false ? false : value?.sourceInstalled === true || Boolean(state || value?.version || value?.revision) ? true : null;
  const adoptedProjects = projectIds(value?.adopted_projects || value?.adoptedProjects);
  return {id,label,installed,operational,adoptedProjects,configuredProjects:projectIds(value?.prepared_local_projects || value?.discovery_verified_projects),
    blocker:operational === false ? safeText(value?.diagnostic || value?.runtime?.message || 'The saved receipt records an availability limitation.') : operational === null ? 'Operational acceptance is not recorded.' : null,
    checkedAt:iso(checkedAt),source,verificationMode:'saved-receipt',stale:!validDate(checkedAt) || Date.parse(now)-Date.parse(checkedAt)>86400000,
    availabilityState:safeText(state || 'not recorded',220),adoptionStatus:adoptedProjects.length ? 'recorded':'unavailable',
    adoptionNote:'Configuration and discovery show availability, not actual project adoption or use. Current runtime was not probed.',...extra};
}
async function installationInventorySnapshot(paths,now) {
  const sourcePaths=[paths.capabilities,paths.tradingAcceptance,paths.integrations],records=[],errors=[];
  try {
    const value=await readJson(paths.capabilities);
    for(const [id,label] of [['ecc','ECC workflows'],['agent_reach','Agent Reach'],['api_anything','API Anything'],['exa','Exa research'],['gbrain','gbrain project memory'],['trading_research','Offline trading research']]) {
      if(value[id] && typeof value[id]==='object') records.push(inventoryRecord(id,label,value[id],paths.capabilities,value[id].checked_utc || value.checked_utc,now));
    }
    for(const [id,valueChannel] of Object.entries(value.agent_reach?.channels || {})) {
      if(!/^[a-z_]{1,40}$/.test(id))continue;
      records.push(inventoryRecord(`agent-reach-${id}`,`Agent Reach · ${id.replace(/_/g,' ')}`,valueChannel,paths.capabilities,valueChannel.actual_check?.checked_utc || value.checked_utc,now));
    }
  } catch(error){errors.push(sourceError(paths.capabilities,error));}
  try {
    const value=await readJson(paths.tradingAcceptance);
    if(!value.versions || typeof value.versions!=='object')throw new Error('Invalid acceptance');
    const configuredProjects=projectIds((value.discovery || []).filter(record=>record.enabled===true));
    for(const [id,label] of [['vectorbt','VectorBT'],['hftbacktest','Hftbacktest'],['kalshimarketmaker','KalshiMarketMaker']]) {
      if(value.versions[id])records.push(inventoryRecord(id,label,value,paths.tradingAcceptance,value.checked_utc,now,{configuredProjects,acceptanceScope:'Offline synthetic tests only; no strategy or live readiness claim.'}));
    }
  } catch(error){errors.push(sourceError(paths.tradingAcceptance,error));}
  try {
    const value=await readJson(paths.integrations);
    if(!value.integrations || typeof value.integrations!=='object')throw new Error('Invalid integrations');
    for(const [id,label] of [['bolt','Bolt DIY'],['opsiforce','Opsiforce']]) {
      const integration=value.integrations[id];if(!integration)continue;
      records.push(inventoryRecord(id,label,integration,paths.integrations,value.checkedAt,now,{installed:integration.sourceInstalled===true,operational:typeof integration.runtime?.passed==='boolean'?integration.runtime.passed:null,
        availabilityState:integration.runtime?.passed===true?'Saved runtime acceptance passed':integration.sourceInstalled===true?'Source installed; runtime not accepted':'Not recorded',
        blocker:integration.runtime?.passed===true?null:safeText(integration.runtime?.message || 'Runtime acceptance unavailable.')}));
    }
  } catch(error){errors.push(sourceError(paths.integrations,error));}
  return {status:errors.length?(records.length?'partial':'unavailable'):'available',sourcePaths,checkedAt:now,records,errors};
}

async function leaseHistorySnapshot(paths,now) {
  const sourcePaths=[paths.coordination],records=[],errors=[];
  const requestFiles=await listFiles(path.join(paths.coordination,'requests'),'.json',errors);
  const responseFiles=await listFiles(path.join(paths.coordination,'responses'),'.json',errors);
  const releaseFiles=await listFiles(path.join(paths.coordination,'releases'),'.json',errors);
  async function events(files){const output=[];for(const source of files){try{const value=await readJson(source);if(!value.id || !validDate(value.at) || Date.parse(value.at)>Date.parse(now))throw new Error('Invalid event');output.push({...value,source});}catch(error){errors.push(sourceError(source,error));}}return output;}
  const responses=await events(responseFiles), releases=await events(releaseFiles);
  const restorationPath=path.join(paths.coordination,'RESTORATION.json');let restoration=null;
  try{restoration=await readJson(restorationPath);sourcePaths.push(restorationPath);}catch(error){if(error.code!=='ENOENT')errors.push(sourceError(restorationPath,error));}
  const managerIds=new Set(['kalshi','prop_firm','cfb','nfl']);
  const allowedStates=new Set(['requested','agreed','deferred','paused','declined','restored']);
  for(const source of requestFiles){
    try{
      const request=await readJson(source);
      if(!request.id || !managerIds.has(request.sender) || !managerIds.has(request.recipient) || request.sender===request.recipient || !validDate(request.created_at) || !validDate(request.expires_at) || Date.parse(request.created_at)>Date.parse(now) || Date.parse(request.expires_at)<=Date.parse(request.created_at) || typeof request.reason!=='string')throw new Error('Invalid request');
      const outcomes=responses.filter(event=>event.id===request.id && event.manager===request.recipient && allowedStates.has(event.state) && Date.parse(event.at)>=Date.parse(request.created_at)).sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
      const outcome=outcomes.at(-1);
      const release=releases.filter(event=>event.id===request.id && event.manager===request.sender && Date.parse(event.at)>=Date.parse(request.created_at)).sort((a,b)=>Date.parse(a.at)-Date.parse(b.at)).at(-1);
      const independent=restoration?.request_id===request.id && restoration.manager===request.recipient && validDate(restoration.checked_at)
        && Date.parse(restoration.checked_at)>=Date.parse(request.created_at) && Date.parse(restoration.checked_at)<=Date.parse(now) && restoration.enabled===true && ['Ready','Running'].includes(restoration.state)
        && !outcomes.some(event=>event.state==='paused' && Date.parse(event.at)>Date.parse(restoration.checked_at));
      const restorationVerified=outcome?.state==='restored' || Boolean(independent);
      const expired=Date.parse(request.expires_at)<=Date.parse(now);
      const state=restorationVerified?'restored':release?'released':expired?'expired':outcome?.state || 'requested';
      const everPaused=outcomes.some(event=>event.state==='paused');
      const needsRestoration=everPaused && !restorationVerified && Boolean(expired || release);
      const evidencePaths=[source,...outcomes.map(event=>event.source),...(release?[release.source]:[]),...(independent?[restorationPath]:[])];
      records.push({id:safeText(request.id,100),sender:request.sender,recipient:request.recipient,state,reason:safeText(request.reason),
        createdAt:iso(request.created_at),expiresAt:iso(request.expires_at),restorationVerified,latestResponseState:outcome?.state || null,
        releaseRecorded:Boolean(release),expired,needsRestoration,evidencePaths,
        restorationBasis:outcome?.state==='restored'?'Owning-manager restored report':independent?'Request-bound independent saved task check':null,
        detail:safeText(outcome?.detail || release?.detail || 'No owning-manager outcome recorded.'),
        restorationNote:'Expiry or release ends a dispatch hold; it never proves a disabled job was restored. These are saved reports, not a current process check.'});
      sourcePaths.push(...evidencePaths);
    }catch(error){errors.push(sourceError(source,error));}
  }
  return{status:errors.length?(records.length?'partial':'unavailable'):'available',sourcePaths:[...new Set(sourcePaths)],checkedAt:now,records,errors};
}

async function baselineSnapshot(source,now) {
  const empty={status:'unavailable',sourcePaths:[source],generatedAt:null,method:null,before:null,after:null,staticPromptProxyReductionPercent:null,operationalMonitorsChanged:null,errors:[],
    cycleManagerCount:4,cycleDefinition:'One cycle includes all four manager prompts; runs per day count individual manager wakeups.',
    note:'Reported static prompt proxies only. Per-prompt rounding is not fully documented. These are not actual token, billing, or measured savings records.'};
  let value;
  try{value=await readJson(source);}catch(error){return{...empty,status:error.code==='ENOENT'?'unavailable':'invalid',errors:[sourceError(source,error)]};}
  try{
    if(value.schema_version!==1 || !validDate(value.measured_at) || Date.parse(value.measured_at)>Date.parse(now) || typeof value.method!=='string'
      || typeof value.operational_monitors_changed!=='boolean' || !Number.isFinite(value.static_prompt_proxy_reduction_percent)
      || value.static_prompt_proxy_reduction_percent < -100 || value.static_prompt_proxy_reduction_percent > 100)throw new Error('Invalid baseline');
    function period(item,label){
      if(!item || typeof item.cadence!=='string' || ['runs_per_day','prompt_chars_per_cycle','token_proxy_per_cycle','token_proxy_per_day'].some(key=>!Number.isFinite(item[key]) || item[key]<0))throw new Error('Invalid baseline period');
      const roundingDifference=item.token_proxy_per_cycle-item.prompt_chars_per_cycle/4;
      if(roundingDifference<0 || roundingDifference>=4 || Math.abs(item.runs_per_day/4*item.token_proxy_per_cycle-item.token_proxy_per_day)>0.000001)throw new Error('Contradictory four-manager proxy arithmetic');
      return{cadence:safeText(item.cadence,100),runsPerDay:item.runs_per_day,promptCharsPerCycle:item.prompt_chars_per_cycle,tokenProxyPerCycle:item.token_proxy_per_cycle,tokenProxyPerDay:item.token_proxy_per_day};
    }
    const before=period(value.before,'Before'),after=period(value.after,'After');
    return{...empty,status:'available',generatedAt:iso(value.measured_at),method:safeText(value.method),before,after,
      staticPromptProxyReductionPercent:value.static_prompt_proxy_reduction_percent,operationalMonitorsChanged:value.operational_monitors_changed};
  }catch{return{...empty,status:'invalid',errors:[{source,code:'invalid-baseline',message:'The supplied static baseline has an invalid schema, timestamp, count or four-manager arithmetic.'}]};}
}

async function inventorySnapshot(paths,now) {
  const supplemental=await installationInventorySnapshot(paths,now);
  const empty={status:'unavailable',sourcePaths:[paths.inventory],checkedAt:now,records:[],errors:[],installationReceipts:supplemental,
    note:'Authoritative saved inventory only; no live probes. Missing or invalid inventory never falls back to inferred operational or adoption status.'};
  let value;
  try{value=await readJson(paths.inventory);}catch(error){return{...empty,status:error.code==='ENOENT'?'unavailable':'invalid',errors:[sourceError(paths.inventory,error)]};}
  try{
    if(value.schema_version!==1 || !validDate(value.checked_at) || Date.parse(value.checked_at)>Date.parse(now) || !Array.isArray(value.items) || value.items.length>200)throw new Error('Invalid inventory');
    const seen=new Set();
    const semantics={operational:[true,true],operational_but_oversized:[true,true],operational_isolated:[true,true],operational_read_only:[true,true],operational_with_quota:[true,true],operational_with_data_gate:[true,true],operational_when_started:[true,null],
      partially_operational_by_channel:[true,null],synthetic_only:[true,null],configured:[null,null],source_only_not_operational:[true,false],not_installed:[false,false]};
    const records=value.items.map(item=>{
      if(!item || typeof item.name!=='string' || !item.name.trim() || seen.has(item.name) || typeof item.kind!=='string' || !item.kind.trim() || typeof item.state!=='string' || !item.state.trim()
        || (item.adoption!==undefined && (!Array.isArray(item.adoption) || item.adoption.some(project=>typeof project!=='string' || !projectFor(project)))))throw new Error('Invalid inventory record');
      seen.add(item.name);
      const [installed,operational]=semantics[item.state] || [null,null];
      const adoptedProjects=projectIds(item.adoption);
      return{id:item.name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/-$/,''),label:safeText(item.name,150),kind:safeText(item.kind,80),installed,operational,
        adoptedProjects,configuredProjects:[],blocker:item.state==='operational_when_started'?'Only available when explicitly started; not verified running.':operational===true?null:operational===false?'The inventory records that this tool is not operational.':'Operational availability has conditions or is not recorded; see the exact inventory state.',
        checkedAt:iso(value.checked_at),source:paths.inventory,verificationMode:'saved-receipt',stale:Date.parse(now)-Date.parse(value.checked_at)>86400000,
        availabilityState:safeText(item.state,150),adoptionStatus:item.adoption===undefined?'unavailable':'recorded',adoptionNote:'Adoption is the explicit owner inventory statement. Configured, partial and synthetic states never become unconditional operational acceptance.',
        version:typeof item.version==='string'?safeText(item.version,100):null,revision:typeof item.revision==='string'?safeText(item.revision,100):null,
        decision:typeof item.decision==='string'?safeText(item.decision,200):null};
    });
    return{...empty,status:'available',checkedAt:iso(value.checked_at),records,enabledPluginCount:Number.isSafeInteger(value.enabled_plugin_count)&&value.enabled_plugin_count>=0?value.enabled_plugin_count:null};
  }catch{return{...empty,status:'invalid',errors:[{source:paths.inventory,code:'invalid-inventory',message:'Authoritative inventory has an invalid schema, timestamp, duplicate tool or project adoption.'}]};}
}

async function leaseSnapshot(paths,now) {
  const history=await leaseHistorySnapshot(paths,now);
  const empty={...history,currentLease:null,policy:null,leaseSourceStatus:'unavailable',leaseSource:paths.currentLease,leaseSourceCheckedAt:null,
    sourcePaths:[paths.currentLease,...history.sourcePaths],leaseErrors:[],
    note:'The current heavy-work lease and historical pause requests are separate sources. This view controls neither.'};
  let value;
  try{value=await readJson(paths.currentLease);}catch(error){return{...empty,status:'partial',leaseSourceStatus:error.code==='ENOENT'?'unavailable':'invalid',leaseErrors:[sourceError(paths.currentLease,error)]};}
  try{
    if(value.schema_version!==1 || !validDate(value.updated_at) || Date.parse(value.updated_at)>Date.parse(now) || !value.policy
      || !Number.isSafeInteger(value.policy.max_concurrent_heavy_jobs) || value.policy.max_concurrent_heavy_jobs<1
      || !Array.isArray(value.policy.protected_work) || value.policy.protected_work.some(item=>typeof item!=='string')
      || typeof value.policy.coordination_desk!=='string' || !Object.hasOwn(value,'active_lease'))throw new Error('Invalid lease policy');
    let currentLease=null;
    if(value.active_lease!==null){
      const lease=value.active_lease,project=projectFor(lease?.project);
      if(!project || ['lease_id','task_id','owner_chat','resource_class','release_check'].some(key=>typeof lease[key]!=='string' || !lease[key].trim())
        || roster.get(lease.owner_chat)!==project.id || !validDate(lease.started_at) || !validDate(lease.expires_at)
        || Date.parse(lease.started_at)>=Date.parse(lease.expires_at) || Date.parse(lease.started_at)>Date.parse(value.updated_at))throw new Error('Invalid active lease');
      currentLease={id:safeText(lease.lease_id,100),project:project.id,projectLabel:safeText(lease.project,100),taskId:safeText(lease.task_id,100),ownerChat:lease.owner_chat,
        startedAt:iso(lease.started_at),expiresAt:iso(lease.expires_at),resourceClass:safeText(lease.resource_class,100),releaseCheck:safeText(lease.release_check),expired:Date.parse(lease.expires_at)<=Date.parse(now)};
    }
    return{...empty,currentLease,policy:{maxConcurrentHeavyJobs:value.policy.max_concurrent_heavy_jobs,protectedWork:value.policy.protected_work.map(item=>safeText(item,150)),coordinationDesk:safeText(value.policy.coordination_desk,500)},
      leaseSourceStatus:'available',leaseSourceCheckedAt:iso(value.updated_at)};
  }catch{return{...empty,status:'partial',leaseSourceStatus:'invalid',leaseErrors:[{source:paths.currentLease,code:'invalid-current-lease',message:'Current lease has an invalid schema, policy, project owner or timestamp. No active-lease claim accepted.'}]};}
}

async function supportSnapshot({now=new Date().toISOString(),sourcePaths={}}={}) {
  const checkedAt=now instanceof Date?now.toISOString():now;
  if(!validDate(checkedAt))throw new Error('Provide a valid timestamp.');
  const paths={...DEFAULT_PATHS,...sourcePaths};
  const [automationCost,toolInventory,resourceLeases]=await Promise.all([automationSnapshot(paths,checkedAt),inventorySnapshot(paths,checkedAt),leaseSnapshot(paths,checkedAt)]);
  return {automationCost,toolInventory,resourceLeases};
}
module.exports={supportSnapshot,DEFAULT_PATHS};
