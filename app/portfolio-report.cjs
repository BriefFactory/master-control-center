const value=input=>input===null||input===undefined?'Not recorded':typeof input==='object'?JSON.stringify(input):String(input);
const text=input=>value(input).replace(/[<>]/g,character=>character==='<'?'&lt;':'&gt;');
function portfolioMarkdown(portfolio,{laneId}={}){
 if(!portfolio)return '\n## Portfolio projection\n\nUnavailable. No status inferred from chats.\n';
 let md='\n## Portfolio projection\n\nChecked '+text(portfolio.checkedAt)+'. These are generated task-state claims, not worker health or execution authority.\n\n';
 for(const project of (portfolio.projects||[]).filter(p=>!laneId||p.id===laneId)){
  md+='### '+text(project.label)+'\n\nSource '+text(project.sourcePath)+'\n\nRead state: '+text(project.status)+'; source task health: '+text(project.health)+'; generated '+text(project.generatedAt)+'; bytes '+text(project.byteCount)+'; viewer freshness '+text(project.staleAfterSeconds)+' seconds.\n\n';
  if(project.errors?.length)md+='Source warnings: '+project.errors.map(text).join(' · ')+'\n\n';
  for(const task of project.tasks||[])md+='- '+text(task.taskId)+' — '+text(task.state)+'; owner '+text(task.ownerChat)+'; next '+text(task.nextAction)+'; native authority gate '+text(task.authorityGate)+(project.status==='stale'?' [historical stale observation]':'')+'\n';
  md+='\n';
 }
 const cost=portfolio.automationCost||{};
 md+='## Automation cost proxy\n\n'+text(cost.status)+'. Static prompt characters / 4 and schedule-derived opportunities are proxies, not observed runs, actual usage or billing.\n\n';
 md+='Four-manager config scope: '+text(cost.managerTotals?.status)+'; characters per four-manager cycle '+text(cost.managerTotals?.promptCharacters)+'; token proxy per cycle '+text(cost.managerTotals?.promptTokensProxy)+'; daily token proxy '+text(cost.managerTotals?.promptTokensPerDayProxy)+'.\n\n';
 for(const record of cost.records||[])md+='- '+text(record.name)+' — '+text(record.status)+'; prompt characters '+text(record.promptCharacters)+'; token proxy '+text(record.promptTokensProxy)+'; daily proxy '+text(record.promptTokensPerDayProxy)+'; source '+text(record.source)+'\n';
 const actual=cost.actualUsage||{};
 md+='\nExplicitly supplied actual usage: '+text(actual.status)+'. '+text(actual.message)+'. Aggregation: '+text(actual.aggregationStatus)+'.\n\n';
 for(const record of actual.records||[])md+='- Supplied '+text(record.id)+'; project '+text(record.project)+'; period '+text(record.periodStart)+' to '+text(record.periodEnd)+'; input tokens '+text(record.inputTokens)+'; output tokens '+text(record.outputTokens)+'; cache-read input tokens '+text(record.cacheReadInputTokens)+'; provenance '+text(record.source)+'\n';
 md+='\n## Tool inventory\n\nAuthoritative saved inventory: '+text(portfolio.toolInventory?.status)+'. Installation, conditional operational verification and explicit adoption remain separate.\n\n';
 for(const tool of portfolio.toolInventory?.records||[])md+='- '+text(tool.label)+'; native availability '+text(tool.availabilityState)+'; installed '+text(tool.installed)+'; recorded operational '+text(tool.operational)+'; adopted '+text(tool.adoptedProjects)+'; blocker '+text(tool.blocker)+'; source '+text(tool.source)+'\n';
 const leases=portfolio.resourceLeases||{};
 md+='\n## Shared resource leases\n\nCurrent lease source '+text(leases.leaseSourceStatus)+'; current lease '+text(leases.currentLease)+'. No lease recorded is not proof of available machine resources.\n\n';
 for(const lease of leases.records||[])md+='- '+text(lease.id)+'; '+text(lease.sender)+' to '+text(lease.recipient)+'; state '+text(lease.state)+'; response '+text(lease.latestResponseState)+'; release recorded '+text(lease.releaseRecorded)+'; expired '+text(lease.expired)+'; restoration verified '+text(lease.restorationVerified)+'\n';
 return md+'\nRelease and expiry do not establish restoration. This report changes no resource, schedule or trading control.\n';
}
module.exports={portfolioMarkdown};
