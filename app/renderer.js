'use strict';

// Only the context-isolated preload can read sources or perform desktop actions.
const state = { snapshot: null, view: 'overview', laneId: null, filter: 'all', search: '', detail: null, detailTab: 'summary', detailData: null, modal: null, busy: false, focusBeforeOverlay: null };
const $ = (selector) => document.querySelector(selector);
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const icon = (name) => `<svg class="icon" aria-hidden="true"><use href="#i-${esc(name)}"/></svg>`;
const list = (value) => Array.isArray(value) ? value : [];
const lanes = () => list(state.snapshot?.lanes);
const selectedLanes = () => state.laneId ? lanes().filter((lane) => lane.id === state.laneId) : lanes();
const laneFor = (agentId) => lanes().find((lane) => list(lane.agents).some((agent) => agent.id === agentId));
const allAgents = () => lanes().flatMap((lane, index) => list(lane.agents).map((agent) => ({ ...agent, lane, colorIndex: index })));
const selectedAgents = () => allAgents().filter((agent) => !state.laneId || agent.lane.id === state.laneId);
const dateValue = (value) => { const n = new Date(value).getTime(); return Number.isFinite(n) ? n : null; };
const formatTime = (value, full = false) => { if (!dateValue(value)) return 'Time unavailable'; return new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', ...(full ? { month: 'short', day: 'numeric' } : {}), hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(new Date(value)); };
const age = (value) => { const n = dateValue(value); if (!n) return 'No dated update'; const seconds = Math.max(0, Math.round((Date.now() - n) / 1000)); if (seconds < 60) return 'Just now'; if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`; if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`; return `${Math.floor(seconds / 86400)}d ago`; };
const isStale = () => !dateValue(state.snapshot?.checkedAt) || Date.now() - dateValue(state.snapshot.checkedAt) > 30000;
const initials = (value) => String(value || '?').split(/[\s\-_]+/).filter(Boolean).slice(0, 2).map((word) => word[0]).join('').toUpperCase();
const laneInitials = (lane, index) => ['K', 'PF', 'CFB', 'NFL'][index] || initials(lane.label);
const statusName = (agent) => agent.statusLabel || ({ working: 'Working', waiting: 'Standing by', attention: 'Needs you', unavailable: 'Unavailable', unknown: 'Unknown' }[agent.status] || 'Unknown');
const statusPill = (agent) => `<span class="status-pill ${esc(['working','waiting','attention','unavailable','unknown'].includes(agent.status) ? agent.status : 'unknown')}"><span class="status-dot"></span>${esc(statusName(agent))}</span>`;
const workLabel = (agent) => agent.status === 'attention' ? 'Needs your answer' : agent.status === 'working' ? 'Working on' : 'Latest update';
const recent = (agents) => agents.flatMap((agent) => list(agent.recentlyCompleted).map((item) => ({ ...item, agent }))).sort((a, b) => (dateValue(b.at) || 0) - (dateValue(a.at) || 0));
const empty = (title, description, name = 'chat') => `<div class="empty-state">${icon(name)}<strong>${esc(title)}</strong>${esc(description)}</div>`;
const button = (action, label, name, classes = '') => `<button class="button ${classes}" data-action="${esc(action)}">${name ? icon(name) : ''}${esc(label)}</button>`;
const taskState = (value) => ({running:'In progress',in_progress:'In progress',working:'In progress',active:'In progress',assigned:'Assigned',queued:'Queued',ready:'Ready',ready_for_review:'Ready for review',review:'In review',blocked:'Blocked',hold:'On hold',accepted:'Accepted',completed:'Reported complete',complete:'Reported complete',done:'Reported complete',merged:'Merged',cancelled:'Cancelled',archived:'Archived',unknown:'Not recorded'}[String(value || '').toLowerCase()] || String(value || 'Not recorded').replace(/_/g,' '));
const isAccepted = (task) => /^(accepted|merged)$/.test(task.state || '');
const briefText = (text) => String(text || '').replace(/^\s*[-*]\s+/gm,'').replace(/\s+/g,' ').trim();
function queueItems() { return selectedLanes().flatMap(lane => list(lane.tasks).map(task => ({...task,lane,owner:list(lane.agents).find(agent=>agent.id===task.ownerId)}))); }
function nextMoves() {
  const answers=selectedAgents().filter(agent=>agent.status==='attention').map(agent=>({agent,lane:agent.lane,title:'Chat needs attention',text:agent.needsAttention||agent.workingOn,kind:'answer'}));
  const tasks=queueItems().filter(task=>/review|blocked|hold/.test(task.state || '')).map(task=>({agent:task.owner,lane:task.lane,title:`${task.id} · ${taskState(task.state)}`,text:task.blocker||task.nextAction||task.title,kind:/review/.test(task.state)?'review':'blocked'}));
  return [...answers,...tasks];
}
function rememberFocus() {
  const active = document.activeElement;
  if (!active || active === document.body) return () => {};
  let selector = active.id ? `#${CSS.escape(active.id)}` : '';
  if (!selector) {
    const attributes = Array.from(active.attributes || []).filter((item) => item.name.startsWith('data-'));
    if (attributes.length) selector = attributes.map((item) => `[${item.name}="${CSS.escape(item.value)}"]`).join('');
    const scope = active.closest('#main-nav,#lane-nav,#agents-grid,#editor-content,.editor-tabs,.agent-watchlist,.workspace-toolbar,.topbar,.desktopbar,.drawer,.modal,.instruction-console');
    if (selector && scope) selector = (scope.id ? `#${CSS.escape(scope.id)}` : `.${CSS.escape(scope.classList[0])}`) + ' ' + selector;
  }
  return () => { if (selector) document.querySelector(selector)?.focus({ preventScroll: true }); };
}
function syncOverlayFocus() { $('.app-shell').inert = Boolean(state.detail || state.modal); const drawer = $('.drawer'); if (drawer) drawer.inert = Boolean(state.modal); }

function renderNavigation() {
  const nav = [{ id: 'overview', label: 'Workspace', icon: 'grid' }, { id: 'queue', label: 'Saved work queue', icon: 'route' }, { id: 'activity', label: 'Change log', icon: 'pulse' }, { id: 'reports', label: 'Team reports', icon: 'report' }, { id: 'integrations', label: 'Workspaces', icon: 'layers' }, { id: 'portfolio-health', label: 'Portfolio health', icon: 'health' }, { id: 'automation-cost', label: 'Automation cost proxy', icon: 'meter' }, { id: 'tool-inventory', label: 'Tool inventory', icon: 'tools' }, { id: 'resource-leases', label: 'Resource leases', icon: 'lease' }];
  $('#main-nav').innerHTML = nav.map((item) => `<button class="nav-item ${state.view === item.id && (!state.laneId||item.id==='queue') ? 'selected' : ''}" data-view="${item.id}" aria-label="${item.label}" title="${item.label}" ${state.view === item.id && (!state.laneId||item.id==='queue') ? 'aria-current="page"' : ''}>${icon(item.icon)}${item.label}${item.id === 'activity' ? '<span class="nav-count">LIVE</span>' : ''}</button>`).join('');
  $('#lane-nav').innerHTML = lanes().map((lane, index) => `<button class="nav-item ${state.laneId === lane.id ? 'selected' : ''}" data-lane="${esc(lane.id)}" ${state.laneId === lane.id ? 'aria-current="page"' : ''}><span class="lane-glyph color-${index % 4}">${String(index+1).padStart(2,'0')}</span>${esc(lane.label)}<span class="nav-arrow">›</span></button>`).join('');
  $('#team-total').textContent = String(lanes().length).padStart(2, '0');
  const lane = lanes().find((item) => item.id === state.laneId);
  $('#breadcrumb-title').textContent = lane?.label || nav.find((item) => item.id === state.view)?.label || 'Overview';
}

function renderConnection() {
  const connected = state.snapshot?.connection?.connected;
  const stale = isStale();
  const text = connected ? stale ? 'Update delayed' : 'Live connection' : 'Connection unavailable';
  $('#connection-indicator').className = `connection-indicator ${!connected || stale ? 'offline' : ''}`;
  $('#connection-indicator').innerHTML = `<span class="status-dot"></span>${text}`;
  $('#footer-status').textContent = connected && !stale ? 'Local observer connected' : 'Showing available evidence';
  $('#updated-label').textContent = state.snapshot?.checkedAt ? `Checked ${formatTime(state.snapshot.checkedAt)}` : 'Waiting for first update';
  $('#clock').textContent = formatTime(new Date().toISOString());
}

function pageHeader(title, subtitle, eyebrow = 'LIVE TEAM STATUS', actions = true) {
  return `<div class="page-header"><div><div class="eyebrow"><span class="tiny-dot"></span>${esc(eyebrow)}</div><h1>${esc(title)}</h1><p class="page-subtitle">${esc(subtitle)}</p></div>${actions ? `<div class="header-actions">${button('export', 'Export report', 'download', 'quiet')}${button('move-chat', 'Organize a chat', 'route', 'quiet')}</div>` : ''}</div>`;
}

function connectionBanner() {
  if (state.snapshot?.connection?.connected && !isStale()) return '';
  return `<div class="status-banner">${icon('alert')}<div><strong>${state.snapshot?.connection?.connected ? 'The latest update is delayed.' : 'The live chat connection needs attention.'}</strong> ${esc(state.snapshot?.connection?.message || 'Previously read information stays visible. A fresh source check is needed before relying on these statuses.')}${state.snapshot?.connection?.lastSuccessAt ? ` Last successful check: ${esc(formatTime(state.snapshot.connection.lastSuccessAt, true))}.` : ''}</div></div>`;
}

function filterAgents() {
  return selectedAgents().filter(agent => (state.filter === 'all' || (state.filter === 'attention' ? agent.status === 'attention' || agent.needsAttention : state.filter === 'unknown' ? ['unknown','unavailable'].includes(agent.status) : agent.status === state.filter)) && `${agent.title} ${agent.role} ${agent.workingOn} ${agent.lane.label}`.toLowerCase().includes(state.search.toLowerCase()));
}
function renderOverview() {
  const agents=selectedAgents(),active=agents.filter(a=>a.status==='working').length,blocked=agents.filter(a=>a.needsAttention||a.status==='attention').length;
  return connectionBanner()+`<div class="workspace-toolbar"><div class="layout-name">${icon('grid')}<strong>${state.laneId?esc(selectedLanes()[0]?.label):'Team workspace'}</strong><span>${agents.length} chats · ${active} working · ${blocked} blockers</span></div><div class="status-filters">${[['all','All'],['working','Working'],['attention','Blockers'],['waiting','Idle'],['unknown','Unknown']].map(([id,label])=>`<button data-filter="${id}" class="filter-button ${state.filter===id?'selected':''}" aria-pressed="${state.filter===id}">${label}</button>`).join('')}</div><label class="search-box">${icon('search')}<input id="agent-search" type="search" aria-label="Search agents and current work" placeholder="Search agents or work" value="${esc(state.search)}"></label></div><div class="operation-layout ${state.watchlistHidden?'watchlist-hidden':''}"><section class="team-panes ${state.laneId?'single-lane':''}" id="agents-grid" aria-label="Existing team chats">${renderAgentCards()}</section><div class="workspace-divider" role="separator" tabindex="0" aria-label="Resize watchlist" aria-orientation="vertical" aria-valuemin="220" aria-valuemax="420" aria-valuenow="${state.watchlistWidth||280}"></div><aside class="agent-watchlist" aria-label="All24-agent watchlist"><header class="watchlist-header"><strong>Agent watchlist</strong><span>${allAgents().length}</span><button class="icon-button" data-action="toggle-watchlist" aria-label="Hide watchlist" title="Hide watchlist">${icon('close')}</button></header><div class="watchlist-columns"><span>Agent / team</span><span>Chat state</span></div><div class="watchlist-body">${renderWatchlist()}</div><footer class="watchlist-footer">Chat state, not bot health.<br>Source check ${esc(formatTime(state.snapshot?.checkedAt))}</footer></aside></div>`;
}
function sourceIssue(lane) {
  const bound=new Set(list(lane.tasks).map(task=>task.source).filter(source=>typeof source==='string'));
  const sources=list(lane.sources).filter(source=>typeof source==='object'&&(lane.id==='prop'?/[/\\]WORK_QUEUE\.md$/i.test(source.path||''):!bound.size||bound.has(source.path)));
  const issue=sources.find(s=>/missing|unavailable|error|partial|failed|not found/i.test(`${s.status||''} ${s.state||''}`));
  if(issue)return `<span class="pane-source source-warning" title="${esc([issue.path,issue.description||issue.message].filter(Boolean).join('\n'))}">Queue ${esc(issue.status||issue.state)}</span>`;
  const latest=sources.sort((a,b)=>(dateValue(b.updatedAt)||0)-(dateValue(a.updatedAt)||0))[0];
  return `<span class="pane-source" title="${esc(latest?.path||'No task source found')}\nUpdated ${esc(formatTime(latest?.updatedAt,true))}">Queue ${esc(latest?.updatedAt?age(latest.updatedAt):'undated')}</span>`;
}
function renderAgentCards() {
  const matches=filterAgents();if(!matches.length)return empty('No matching chats','Change the search or choose All.');
  return selectedLanes().map(lane=>{
    const agents=matches.filter(a=>a.lane.id===lane.id);if(!agents.length)return '';
    const active=list(lane.agents).filter(a=>a.status==='working').length;
    return `<section class="team-pane lane-${esc(lane.id)}" data-team-pane="${esc(lane.id)}"><header class="pane-header"><div><span class="pane-index">${String(lanes().findIndex(l=>l.id===lane.id)+1).padStart(2,'0')}</span><button class="pane-title" data-lane="${esc(lane.id)}">${esc(String(lane.label).replace(/ Team$/,''))}</button><span class="pane-live"><span class="status-dot ${active?'running':''}"></span>${active} working</span></div><button class="icon-button" data-lane="${esc(lane.id)}" aria-label="Focus ${esc(lane.label)}" title="Focus team · Ctrl+${lanes().findIndex(l=>l.id===lane.id)+1}">${icon('external')}</button></header><div class="pane-column-head"><span>Agent</span><span>Latest work</span>${sourceIssue(lane)}</div><div class="pane-agents">${agents.map(renderAgentEntry).join('')}</div></section>`;
  }).join('');
}
function compactStatus(agent) { return {working:'Working',waiting:'Idle',attention:'Needs answer',unknown:'Unknown',unavailable:'Unavailable'}[agent.status]||'Unknown'; }
function renderAgentEntry(agent) {
  const task=list(agent.tasks).find(t=>!/accepted|complete|done|cancelled/i.test(t.state||''));
  const issue=typeof agent.needsAttention==='string'?agent.needsAttention:task?.blocker;
  const foot=agent.detailError?'Source read failed':issue?`${agent.status==='attention'?'Needs your answer':'Waiting on'}: ${issue}`:task?taskState(task.state):'';
  const changed=Date.now()-(state.changedAgents?.get(agent.id)||0)<8000;
  return `<button class="agent-card ${state.selectedAgentId===agent.id?'selected':''} ${agent.detailError?'source-failed':''} ${changed?'just-updated':''}" data-select-agent="${esc(agent.id)}" aria-label="Inspect ${esc(agent.title)}" aria-pressed="${state.selectedAgentId===agent.id}" title="${esc([agent.workingOn,foot].filter(Boolean).join('\n\n'))}"><strong class="entry-role">${esc(agent.role||agent.title)}${agent.detailError||issue?`<span class="entry-flag">${icon('alert')} ${agent.detailError?'Read failed':agent.status==='attention'?'Needs attention':'Waiting'}</span>`:''}</strong><div class="entry-copy"><p class="entry-work">${esc(briefText(agent.workingOn||task?.title||'Current work not reported.'))}</p><p class="entry-footnote ${issue||agent.detailError?'attention-text':''}">${esc(foot)}</p></div><div class="entry-status"><span class="compact-state ${esc(agent.status||'unknown')}" title="${esc(statusName(agent))}"><span class="status-dot"></span>${esc(compactStatus(agent))}</span><time title="${esc(formatTime(agent.lastUpdate,true))}">${esc(age(agent.lastUpdate))}</time></div></button>`;
}
function renderWatchlist() {
  return lanes().map(lane=>`<section class="watchlist-group"><button class="watchlist-team" data-lane="${esc(lane.id)}">${esc(String(lane.label).replace(/ Team$/,''))}</button>${list(lane.agents).map(a=>`<button class="watch-agent ${state.selectedAgentId===a.id?'selected':''}" data-select-agent="${esc(a.id)}" title="${esc(a.title)}" aria-label="Select ${esc(a.title)}"><span>${esc(a.role||a.title)}</span><span class="compact-state ${esc(a.status||'unknown')}"><span class="status-dot"></span>${esc(compactStatus(a))}</span></button>`).join('')}</section>`).join('');
}
function renderEditor() {
  const tab=state.editorTab||'activity';const agent=allAgents().find(a=>a.id===state.selectedAgentId)||allAgents()[0];if(agent&&!state.selectedAgentId)state.selectedAgentId=agent.id;
  document.querySelectorAll('[data-editor-tab]').forEach(button=>{button.classList.toggle('selected',button.dataset.editorTab===tab);button.setAttribute('aria-pressed',String(button.dataset.editorTab===tab));});
  let html='';
  if(tab==='source') html=agent?`<div class="source-editor"><div class="source-editor-title"><span class="inspector-team">${esc(String(agent.lane.label).replace(/ Team$/,''))}</span><strong>${esc(agent.role)}</strong><span class="compact-state ${esc(agent.status)}">${esc(statusName(agent))}</span><button class="text-button" data-agent="${esc(agent.id)}">Read messages ${icon('external')}</button><button class="text-button" data-open-chat="${esc(agent.id)}">Open in Codex ${icon('chat')}</button></div><div class="inspector-columns"><section><h3>${esc(workLabel(agent))}</h3><p>${esc(agent.workingOn||'No current work report is available.')}</p>${agent.needsAttention?`<p class="inspector-blocker"><strong>${agent.status==='attention'?'Needs attention':'Waiting on'}:</strong> ${esc(agent.needsAttention)}</p>`:''}${list(agent.tasks).slice(0,2).map(task=>`<p class="inspector-task"><strong>${esc(task.id)}</strong> · ${esc(taskState(task.state))}<br>${esc(task.nextAction||task.title)}</p>`).join('')}<span class="source-meta ${agent.detailError?'attention-text':''}">${agent.detailError?`Read failed: ${esc(agent.detailError)}`:`Messages checked ${esc(formatTime(agent.detailCheckedAt,true))}`}</span></section><section><h3>Latest final report</h3><p>${esc(list(agent.recentlyCompleted)[0]?.text||'No final report was found in the available messages.')}</p>${agent.recentlyCompleted?.[0]?.at?`<span class="source-meta">Reported ${esc(formatTime(agent.recentlyCompleted[0].at,true))}</span>`:''}<span class="inspector-footnote">Finished work is accepted separately in the saved queue.</span></section></div></div>`:empty('No agent source yet','Select a chat after the source connection is available.');
  else if(tab==='report') {
    const lane=agent?.lane||selectedLanes()[0],roster=list(lane?.agents),last=recent(roster)[0],blocked=roster.filter(a=>a.needsAttention||a.status==='attention');
    html=lane?`<div class="report-editor"><div><strong>${esc(lane.label)} · latest final report</strong><p>${esc(last?.text||'No final report recorded.')}</p></div><div><strong>Reported blockers (${blocked.length})</strong>${blocked.length?blocked.map(a=>`<p><b>${esc(a.role)}:</b> ${esc(a.needsAttention||a.workingOn)}</p>`).join(''):'<p>No blocker reported in the available records.</p>'}</div><button class="button quiet small" data-export-lane="${esc(lane.id)}">${icon('download')}Export</button></div>`:empty('No team records yet','Team reports appear when sources are read.');
  } else if(tab==='next') {
    const moves=nextMoves();html=`<div class="next-moves">${moves.length?moves.map(move=>`<article class="next-move"><span class="move-kind ${move.kind}">${esc(move.kind==='answer'?'Chat attention':move.kind==='review'?'Review ready':'Waiting')}</span><div><strong>${esc(String(move.lane.label).replace(/ Team$/,''))} / ${esc(move.agent?.role||'Owner not recorded')}</strong><p>${esc(move.title)} · ${esc(move.text)}</p></div>${move.agent?`<button class="text-button" data-agent="${esc(move.agent.id)}">Inspect ${icon('arrow')}</button>`:''}</article>`).join(''):'<p class="muted">No review or blocker appears in the available queue. Unknown chat activity remains unknown.</p>'}</div>`;
  } else if(tab==='instructions') html=`<div class="instruction-editor">${icon('send')}<div><strong>Send a task to an existing chat</strong><p>The selected team and recipient below are the exact destination. Your instruction is reviewed before one send.</p></div><button class="text-button" data-action="new-chat">New lane chat</button><button class="text-button" data-action="move-chat">Organize chat</button></div>`;
  else {const seen=new Set();html=`<div class="activity-tape">${getActivity().filter(item=>{if(seen.has(item.agentId))return false;seen.add(item.agentId);return true;}).slice(0,12).map(item=>{const a=allAgents().find(a=>a.id===item.agentId),lane=lanes().find(l=>l.id===item.laneId);return `<button class="tape-row" data-select-agent="${esc(item.agentId||'')}" title="${esc(item.text||item.title)}"><time>${esc(formatTime(item.at))}</time><strong>${esc(lane?.label||'Source')} / ${esc(a?.role||item.title)}</strong><span>${esc(briefText(item.text||item.title||'Visible update'))}</span></button>`;}).join('')||'<p class="muted">No dated public updates available yet.</p>'}</div>`;}
  $('#editor-content').innerHTML=html;
}
function selectAgent(id) {
  const agent=allAgents().find(a=>a.id===id);if(!agent)return;
  const changed=state.selectedAgentId!==id||state.editorTab!=='source';
  state.selectedAgentId=id;state.editorTab='source';state.consoleLaneId=agent.lane.id;state.consoleAgentId=id;if(changed)$('#editor-content').scrollTop=0;render();
}
function focusTeam(laneId){state.laneId=laneId;state.view='overview';state.filter='all';state.search='';if(laneId){const lane=lanes().find(l=>l.id===laneId);state.consoleLaneId=laneId;state.consoleAgentId=lane?.managerId||'';state.selectedAgentId=state.consoleAgentId;$('#editor-content').scrollTop=0;}$('#main-content').scrollTop=0;render();}
function initWorkspaceLayout() {
  try {state.watchlistWidth=Math.min(420,Math.max(220,Number(localStorage.getItem('mcc.watchlistWidth'))||280));state.watchlistHidden=localStorage.getItem('mcc.watchlistHidden')==='true';}catch{state.watchlistWidth=280;}
  try{state.dockHeight=Number(localStorage.getItem('mcc.dockHeight'))||192;}catch{state.dockHeight=192;}
  applyDockHeight();
  applyWorkspaceWidth();
}
function applyWorkspaceWidth() {document.documentElement.style.setProperty('--watchlist-width',`${state.watchlistWidth||280}px`);}
function applyDockHeight(){state.dockHeight=Math.min(Math.min(480,window.innerHeight*.55),Math.max(156,state.dockHeight||192));document.documentElement.style.setProperty('--dock-height',`${Math.round(state.dockHeight)}px`);$('.editor-resizer')?.setAttribute('aria-valuenow',String(Math.round(state.dockHeight)));$('.editor-resizer')?.setAttribute('aria-valuemax',String(Math.floor(Math.min(480,window.innerHeight*.55))));}
function saveWorkspaceLayout() {try{localStorage.setItem('mcc.watchlistWidth',String(state.watchlistWidth||280));localStorage.setItem('mcc.watchlistHidden',String(Boolean(state.watchlistHidden)));localStorage.setItem('mcc.dockHeight',String(Math.round(state.dockHeight||192)));}catch{}}

function renderInstructionConsole() {
  const lane=lanes().find(item=>item.id===state.consoleLaneId)||lanes().find(item=>item.id===state.laneId)||lanes()[0];
  if(!lane){$('#console-lane').innerHTML='<option>No team source</option>';$('#console-agent').innerHTML='<option>No recipient available</option>';return;}
  state.consoleLaneId=lane.id;
  const roster=list(lane.agents);
  if(!roster.some(agent=>agent.id===state.consoleAgentId))state.consoleAgentId=lane.managerId||roster[0]?.id||'';
  $('#console-lane').innerHTML=lanes().map(item=>`<option value="${esc(item.id)}" ${item.id===lane.id?'selected':''}>${esc(item.label)}</option>`).join('');
  $('#console-agent').innerHTML=roster.map(agent=>`<option value="${esc(agent.id)}" ${agent.id===state.consoleAgentId?'selected':''}>${esc(agent.role||agent.title)}</option>`).join('');
}

function getActivity() { return list(state.snapshot?.activity).filter((item) => !state.laneId || item.laneId === state.laneId).sort((a, b) => (dateValue(b.at) || 0) - (dateValue(a.at) || 0)); }
function renderActivityRows(items) {
  if (!items.length) return empty('No dated activity is available yet', 'New chat updates will appear here as the local observer reads them.', 'pulse');
  return `<div class="activity-panel">${items.map((item) => {
    const lane = lanes().find((entry) => entry.id === item.laneId); const agent = allAgents().find((entry) => entry.id === item.agentId);
    return `<div class="activity-row"><span class="activity-marker ${esc(['completed','final','final_answer'].includes(item.phase) ? 'completed' : item.phase === 'attention' ? 'attention' : '')}">${icon(['completed','final','final_answer'].includes(item.phase) ? 'report' : item.phase === 'attention' ? 'alert' : 'chat')}</span><div class="activity-copy"><div class="activity-meta">${item.agentId ? `<button class="text-button" data-agent="${esc(item.agentId)}">${esc(agent?.title || item.title || 'Agent update')}</button>` : `<span>${esc(item.title || 'Team update')}</span>`}<span>·</span><span>${esc(lane?.label || 'Local source')}</span></div><p class="activity-title">${esc(item.text || item.title || 'Update available')}</p></div><time class="activity-time" title="${esc(formatTime(item.at,true))}">${esc(age(item.at))}</time></div>`;
  }).join('')}</div>`;
}

function renderActivityPage() { return pageHeader('The change log', 'The latest visible updates from your agents, in their own words.', 'LIVE ACTIVITY') + connectionBanner() + `<div class="activity-controls"><label for="activity-lane" class="hint">Show</label><select id="activity-lane"><option value="">All teams</option>${lanes().map((lane) => `<option value="${esc(lane.id)}" ${state.laneId === lane.id ? 'selected' : ''}>${esc(lane.label)}</option>`).join('')}</select><span class="hint">${getActivity().length} available updates · newest first</span></div>` + renderActivityRows(getActivity().slice(0, 100)) + `<p class="evidence-note">${icon('clock')}Times are shown in Eastern time. This is visible chat activity, with private reasoning and raw command text excluded.</p>`; }

function renderReports() {
  return pageHeader('Team reports', 'A short report for every team: what’s happening, recent reports, and what needs you.', 'TEAM REPORTS', false) + `<div class="header-actions">${button('export', 'Save all team reports', 'download', 'primary')}</div><p class="evidence-note">${icon('report')}Final reports may describe completed work, blockers, or partial progress. The task registry records acceptance separately.</p>` + connectionBanner() + `<div class="report-grid">${selectedLanes().map((lane,index) => {
    const agents = list(lane.agents), completed = recent(agents).slice(0,4), working = agents.filter((agent) => agent.status === 'working'), attention = agents.filter((agent) => agent.needsAttention || agent.status === 'attention');
    return `<article class="report-card"><h2><span class="lane-glyph color-${index % 4}">${esc(laneInitials(lane,index))}</span>${esc(lane.label)}</h2><div class="report-section"><h3>What’s happening</h3><ul class="report-list">${working.length ? working.slice(0,4).map((agent) => `<li><strong>${esc(agent.role || agent.title)}:</strong> ${esc(agent.workingOn || 'The chat is active; a current assignment has not been reported.')}</li>`).join('') : '<li>No roster chat is currently observed working.</li>'}</ul></div><div class="report-section"><h3>Recent reports</h3><ul class="report-list">${completed.length ? completed.map((item) => `<li>${esc(item.text)}<small>${esc(item.agent.role || item.agent.title)} · ${esc(formatTime(item.at,true))}</small></li>`).join('') : '<li>No recent final report is present in the available records.</li>'}</ul></div><div class="report-section"><h3>Reported blockers</h3><ul class="report-list">${attention.length ? attention.map((agent) => `<li>${esc(agent.title)}: ${esc(typeof agent.needsAttention === 'string' ? agent.needsAttention : agent.workingOn || 'Open the chat to review the reported issue.')}</li>`).join('') : '<li>No agent has reported a blocker in the available records.</li>'}</ul></div><button class="button small" data-export-lane="${esc(lane.id)}">${icon('download')}Save this report</button> <button class="button small quiet" data-lane="${esc(lane.id)}">See the team ${icon('arrow')}</button></article>`;
  }).join('')}</div>` + renderDispatches();
}
function renderDispatches() { const items = list(state.snapshot?.dispatches); if (!items.length) return ''; return `<section class="dispatch-list"><div class="section-heading"><h2>Tasks sent from this desk</h2><span class="hint">Delivery receipts</span></div>${items.slice(0,15).map((item) => `<div class="dispatch-item"><strong>${esc(item.status || 'Recorded')}</strong> · ${esc(item.message || item.prompt || item.title || 'Task submission')}<small>${esc(item.agentId || item.threadId || '')} · ${esc(formatTime(item.at || item.createdAt,true))}</small></div>`).join('')}</section>`; }

function renderIntegrations() {
  const items = list(state.snapshot?.integrations);
  return pageHeader('Local workspaces', 'Local installations and their actual availability, in one place.', 'CONNECTED TOOLS', false) + `<p class="evidence-note">${icon('layers')}These controls apply to the local tool installations. Team workers and trading systems keep their own controls.</p>` + `<div class="integrations-grid">${items.length ? items.map((item) => `<article class="integration-card"><div class="integration-heading"><span class="integration-emblem">${esc(initials(item.label))}</span><h2>${esc(item.label)}</h2><span class="status-pill ${/running|ready|connected/i.test(item.status || '') ? 'working' : 'waiting'}"><span class="status-dot"></span>${esc(item.status || 'Not checked')}</span></div><p>${esc(item.description || 'Local integration')}</p><div class="integration-detail">${esc(item.detail || 'No additional installation details recorded.')}${item.path ? `<div class="lane-root">${esc(item.path)}</div>` : ''}</div><div class="integration-actions">${(item.id === 'opsiforce' ? ['open','folder'] : ['open','start','stop','folder']).map((action) => `<button class="button small ${action === 'open' ? '' : 'quiet'}" data-integration="${esc(item.id)}" data-integration-action="${action}">${icon(action === 'folder' ? 'folder' : action === 'open' ? 'external' : action === 'start' ? 'pulse' : 'close')}${action === 'open' && item.id === 'opsiforce' ? 'Open official guide' : {open:'Open',start:'Start locally',stop:'Stop',folder:'Files'}[action]}</button>`).join('')}</div></article>`).join('') : empty('No integrations are recorded yet', 'Installation details will appear after the local setup is checked.', 'layers')}</div>`;
}
function renderTask(task) { const owner=allAgents().find(a=>a.id===task.ownerId);return `<article class="task-card"><small>${esc(task.id || 'Assignment')} · ${esc(owner?.role || 'Owner not recorded')}</small><div class="task-card-top"><h3>${esc(task.title || task.id || 'Recorded task')}</h3><span class="task-state" title="Recorded state: ${esc(task.state)}">${esc(taskState(task.state))}</span></div>${task.blocker ? `<p><strong>Waiting on:</strong> ${esc(task.blocker)}</p>` : ''}${task.nextAction ? `<p><strong>Next step:</strong> ${esc(task.nextAction)}</p>` : ''}${list(task.evidence).length ? `<p><strong>Evidence:</strong> ${list(task.evidence).map((item) => esc(typeof item === 'string' ? item : item.title || item.path || item.text || '')).join(' · ')}</p>` : ''}<small>Source: ${esc(typeof task.source === 'string' ? task.source : task.source?.path || 'Team task registry')} · ${esc(formatTime(task.updatedAt,true))}</small></article>`; }
function renderQueue() {
  const items=queueItems().filter(task=>state.queueFilter==='all'||!state.queueFilter||(state.queueFilter==='accepted'?isAccepted(task):state.queueFilter==='review'?/review/.test(task.state):state.queueFilter==='blocked'?/blocked|hold/.test(task.state):!/(accepted|complete|done|merged|archived|cancelled)/.test(task.state)));
  return connectionBanner()+`<div class="queue-heading"><div class="eyebrow">SAVED TEAM WORK</div><h1>Work queue</h1><p>Who owns each assignment, its saved status, and what happens next.</p><div class="queue-controls"><label>Team <select id="queue-lane"><option value="">All four teams</option>${lanes().map(l=>`<option value="${esc(l.id)}" ${state.laneId===l.id?'selected':''}>${esc(l.label)}</option>`).join('')}</select></label><label>Show <select id="queue-filter">${[['all','All saved work'],['open','Open assignments'],['review','Ready for review'],['blocked','Blocked / on hold'],['accepted','Accepted / merged']].map(([id,label])=>`<option value="${id}" ${(!state.queueFilter&&id==='all')||state.queueFilter===id?'selected':''}>${label}</option>`).join('')}</select></label><span>${items.length} saved records</span>${button('export','Export report','download','quiet')}</div></div><p class="queue-evidence">Queue status comes from the team’s saved records. Chat activity and final reports are separate. ${selectedLanes().map(l=>`${esc(l.label)}: ${sourceIssue(l)}`).join(' · ')}</p>${items.length?`<div class="queue-table-wrap"><table class="queue-table"><thead><tr><th>Team / assignment</th><th>Owner</th><th>Work / next step</th><th>Saved state</th></tr></thead><tbody>${items.map(task=>`<tr class="${isAccepted(task)?'accepted-record':''}"><td><span class="queue-team">${esc(String(task.lane.label).replace(/ Team$/,''))}</span><strong>${esc(task.id)}</strong><time title="${esc(formatTime(task.updatedAt,true))}">${esc(age(task.updatedAt))}</time></td><td>${task.owner?`<button class="text-button" data-agent="${esc(task.owner.id)}">${esc(task.owner.role)} ${icon('external')}</button>`:'<span class="muted">Owner not recorded</span>'}</td><td><p class="queue-title">${esc(task.title)}</p>${task.blocker?`<p class="queue-blocker"><b>Waiting on:</b> ${esc(task.blocker)}</p>`:''}${task.nextAction?`<p class="queue-next"><b>Next:</b> ${esc(task.nextAction)}</p>`:''}<details class="queue-source"><summary>Source & evidence</summary><p>${esc(task.source)} · ${esc(formatTime(task.updatedAt,true))}</p>${list(task.evidence).map(e=>`<p>${esc(e)}</p>`).join('')||'<p>No evidence path recorded.</p>'}</details></td><td><span class="queue-state ${/review/.test(task.state)?'review':/blocked|hold/.test(task.state)?'blocked':isAccepted(task)?'accepted':''}" title="Recorded state: ${esc(task.state)}">${esc(taskState(task.state))}</span></td></tr>`).join('')}</tbody></table></div>`:empty('No matching saved work','Choose a different filter. If a queue is unavailable, its assignments cannot be counted.','report')}`;
}
function renderSource(source) { if (typeof source === 'string') return `<div class="source-row">${esc(source)}</div>`; return `<div class="source-row"><strong>${esc(source.label || source.kind || source.path || 'Local source')}</strong> · ${esc(source.status || source.state || 'Read available records')}<br>${esc(source.path || source.detail || source.message || '')}${source.updatedAt || source.lastModifiedAt || source.at ? `<br>Source update: ${esc(formatTime(source.updatedAt || source.lastModifiedAt || source.at,true))}` : ''}</div>`; }

const portfolioViewIds = ['portfolio-health','automation-cost','tool-inventory','resource-leases'];
const portfolioHealthNames = {working:'Work in progress',review:'Awaiting review',blocked:'Blocked',needs_mike:'Needs Mike',queued:'Queued',no_active_work:'No active work',unknown:'Unknown'};
const portfolioStateNames = {ready:'Current source',missing:'Source missing',invalid:'Source invalid',stale:'Source stale',error:'Source read failed'};
const portfolioTaskNames = {queued:'Queued',active:'In progress',review:'In review',blocked:'Blocked',accepted:'Accepted in source'};
const portfolioSource = () => state.snapshot?.portfolio;
const portValue = (value, fallback = 'Unavailable') => value === null || value === undefined || value === '' ? fallback : typeof value === 'object' ? JSON.stringify(value) : String(value);
const portNumber = (value) => Number.isFinite(value) && value >= 0 ? new Intl.NumberFormat('en-US',{maximumFractionDigits:2}).format(value) : 'Unavailable';
const portDate = (value) => dateValue(value) ? new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'}).format(new Date(value)) : 'Time unavailable';
const portBoolean = (value, yes = 'Yes', no = 'No') => value === true ? yes : value === false ? no : 'Not recorded';
function portfolioDetails(id, title, content) { return `<details class="portfolio-details" data-portfolio-detail="${esc(id)}"><summary>${esc(title)}</summary>${content}</details>`; }
function portfolioPaths(paths) { return list(paths).length ? list(paths).map(path=>`<p class="portfolio-path">${esc(portValue(path))}</p>`).join('') : '<p class="portfolio-muted">No source path was supplied.</p>'; }
function portfolioErrors(errors) { return list(errors).length ? `<ul class="portfolio-errors">${list(errors).map(error=>`<li>${esc(portValue(error))}</li>`).join('')}</ul>` : ''; }
function portfolioHeader(title, description, section) {
  return `<header class="portfolio-heading"><div><h1>${esc(title)}</h1><p>${esc(description)}</p></div><span class="portfolio-check">Source check<br>${esc(portDate(section?.checkedAt || portfolioSource()?.checkedAt))}</span></header>`;
}
function portfolioSectionNotes(id, section, explanation) {
  return `<div class="portfolio-note">${esc(explanation)}</div>${portfolioDetails(id+'-sources','Source paths and read errors',portfolioPaths(section?.sourcePaths)+portfolioErrors(section?.errors))}`;
}
function guardedPortfolioProject(project) {
  const current=project.status==='ready';
  const tasks=current||project.status==='stale'?list(project.tasks):[];
  const explicitAuthority=tasks.some(task=>task.authorityRequired===true);
  const knownHealth=Object.hasOwn(portfolioHealthNames,project.health);
  const health=current&&knownHealth&&(project.health!=='needs_mike'||explicitAuthority)?project.health:'unknown';
  return { ...project, current, health, tasks };
}
function portfolioProjectFacts(project) {
  return `<div class="portfolio-project-facts"><div><span>Canonical project root</span><p class="portfolio-path">${esc(portValue(project.canonicalRoot,'Not supplied'))}</p></div><div><span>Registered project root</span><p class="portfolio-path">${esc(portValue(project.registeredRoot,'Not supplied'))}</p></div><div><span>Portfolio status file</span><p class="portfolio-path">${esc(portValue(project.sourcePath,'Not supplied'))}</p></div><div><span>Generated</span><p>${esc(portDate(project.generatedAt))} · stale after ${esc(portValue(project.staleAfterSeconds))} seconds</p></div><div><span>Source size / strict budget</span><p>${portNumber(project.byteCount)} UTF-8 bytes · ${portNumber(project.characterCount)} characters. Portfolio source budget is less than 16,000 UTF-8 bytes.</p></div></div>${portfolioErrors(project.errors)}${portfolioDetails('project-files-'+project.id,'Underlying source files',portfolioPaths(project.sourceFiles))}`;
}
function renderPortfolioHealth() {
  const source=portfolioSource(),projects=list(source?.projects).map(guardedPortfolioProject);
  const current=projects.filter(project=>project.current),unknown=projects.filter(project=>project.health==='unknown');
  const selected=state.portfolioProjectId?projects.filter(project=>project.id===state.portfolioProjectId):projects;
  let html=`<section class="portfolio-view">${portfolioHeader('Portfolio health','Task health claimed by each project’s portfolio file. Worker and trading health are separate.',source)}`;
  if(!projects.length)return html+empty('Portfolio status sources are unavailable','No portfolio health is inferred from chat activity or the saved work queue.')+'</section>';
  html+=`<div class="portfolio-controls"><span>${projects.length} project sources · ${current.length} current · ${unknown.length} unknown</span><label>Project <select id="portfolio-project-filter"><option value="">All projects</option>${projects.map(project=>`<option value="${esc(project.id)}" ${state.portfolioProjectId===project.id?'selected':''}>${esc(project.label)}</option>`).join('')}</select></label></div><div class="portfolio-table-wrap"><table class="portfolio-table portfolio-health-table"><thead><tr><th scope="col">Project / source</th><th scope="col">Source task health</th><th scope="col">In progress</th><th scope="col">Review</th><th scope="col">Blocked</th><th scope="col">Needs Mike</th><th scope="col">Queued</th><th scope="col">Accepted</th><th scope="col">Source time</th></tr></thead><tbody>${selected.map(project=>`<tr><td><strong>${esc(project.label)}</strong><span class="portfolio-state ${project.current?'ready':'unknown'}">${esc(portfolioStateNames[project.status]||'Source state unknown')}</span><span class="portfolio-path">${esc(portValue(project.sourcePath,'Status path not supplied'))}</span></td><td><span class="portfolio-health ${esc(project.health)}">${esc(portfolioHealthNames[project.health])}</span>${!project.current?'<small>Current task counts unavailable</small>':''}</td>${['active','review','blocked','needsMike','queued','accepted'].map(key=>`<td class="portfolio-number">${project.current?portNumber(key==='needsMike'?project.tasks.filter(task=>task.authorityRequired===true).length:project.counts?.[key]):'—'}</td>`).join('')}<td><time>${esc(portDate(project.generatedAt))}</time><small>${esc(age(project.generatedAt))}</small></td></tr>`).join('')}</tbody></table></div><p class="portfolio-note">“Needs Mike” appears only when a current actionable task explicitly records that his authority is required. Missing, invalid, failed, and stale sources remain unknown; they do not contribute current task counts.</p>`;
  html+=selected.map(project=>`<section class="portfolio-project"><header><h2>${esc(project.label)}</h2><span>${esc(portfolioStateNames[project.status]||'Source state unknown')}</span></header>${portfolioDetails('project-'+project.id,'Source identity, timestamps, and errors',portfolioProjectFacts(project))}${project.status==='stale'?'<p class="portfolio-warning">Cached tasks from a stale source are shown below for context. Their states and counts are not current.</p>':''}${project.tasks.length?renderPortfolioTasks(project):`<div class="portfolio-empty">${project.current?'No tasks recorded in this source.':'No current tasks can be read from this source.'}</div>`}</section>`).join('');
  return html+'</section>';
}
function renderPortfolioTasks(project) {
  return `<div class="portfolio-table-wrap"><table class="portfolio-table portfolio-task-table"><thead><tr><th scope="col">Task / revision</th><th scope="col">State / authority</th><th scope="col">Owner / reviewer chat</th><th scope="col">Next step / blocker</th><th scope="col">Evidence / model / cursor</th></tr></thead><tbody>${project.tasks.map(task=>`<tr class="${project.status==='stale'?'portfolio-cached':''}"><td><strong>${esc(portValue(task.taskId,'Task ID unavailable'))}</strong><small>Revision ${esc(portValue(task.revision,'not supplied'))}${project.status==='stale'?' · cached':''}</small><time>${esc(portDate(task.updatedAt))}</time></td><td><span class="portfolio-task-state">${esc(portfolioTaskNames[task.state]||'Unknown')}</span><p>Native authority gate: <span class="portfolio-native-gate">${esc(portValue(task.authorityGate,'Not recorded'))}</span></p><small>Mike explicitly required: ${esc(portBoolean(task.authorityRequired))}</small></td><td><p><span class="portfolio-label">Owner</span>${esc(portValue(task.ownerChat,'Not recorded'))}</p><p><span class="portfolio-label">Reviewer</span>${esc(portValue(task.reviewerChat,'Not recorded'))}</p></td><td><p>${esc(portValue(task.nextAction,'Next step not recorded'))}</p>${task.blocker?`<p class="portfolio-blocker"><b>Waiting on:</b> ${esc(portValue(task.blocker.summary,'Summary not recorded'))}<br><span>Blocker owner: ${esc(portValue(task.blocker.owner,'Not recorded'))}</span></p>`:''}</td><td>${portfolioDetails('task-'+project.id+'-'+task.taskId+'-'+task.revision,'Evidence and execution metadata',`<p>Source commit or hash: <span class="portfolio-path">${esc(portValue(task.sourceCommitOrHash,'Not supplied'))}</span></p><p>Model: ${esc(portValue(task.model))}<br>Reasoning effort: ${esc(portValue(task.reasoningEffort))}<br>Wait cursor: <span class="portfolio-path">${esc(portValue(task.waitCursor,'Not supplied'))}</span></p>${portfolioPaths(task.evidenceRefs)}`)}</td></tr>`).join('')}</tbody></table></div>`;
}
function renderAutomationCost() {
  const section=portfolioSource()?.automationCost,records=list(section?.records),totals=section?.totals,actual=section?.actualUsage;
  const actualTotals=actual?.status==='available'&&actual?.aggregationStatus==='validated-nonoverlapping'?actual:null;
  const actualRecords=['available','partial'].includes(actual?.status)?list(actual.records):[];
  let html=`<section class="portfolio-view">${portfolioHeader('Automation cost proxy','Saved prompt size and supported cadence estimates. These are proxies, not measured usage or charges.',section)}${portfolioSectionNotes('automation',section,'Prompt token proxy = character count ÷ 4. Cadence and daily estimates are unavailable for unsupported schedules. Paused automations do not imply current runs.')}`;
  html+=renderAutomationBaseline(section?.baseline);
  html+=renderManagerAutomationScope(section);
  html+=`<div class="portfolio-table-wrap"><table class="portfolio-table portfolio-summary-table"><thead><tr><th>Saved prompt characters</th><th>Prompt tokens proxy (chars ÷ 4)</th><th>Runs/day proxy</th><th>Prompt tokens/day proxy</th><th>Known supported subset/day</th></tr></thead><tbody><tr>${[totals?.promptCharacters,totals?.promptTokensProxy,totals?.scheduledRunsPerDayProxy,totals?.promptTokensPerDayProxy,totals?.knownPromptTokensPerDayProxy].map(value=>`<td>${portNumber(value)}</td>`).join('')}</tr></tbody></table></div>`;
  html+=records.length?`<div class="portfolio-table-wrap"><table class="portfolio-table"><thead><tr><th>Name / project</th><th>Saved state</th><th>Model / effort</th><th>Characters</th><th>Tokens proxy</th><th>Runs/day proxy</th><th>Tokens/day proxy</th><th>Source / limitations</th></tr></thead><tbody>${records.map(record=>`<tr><td><strong>${esc(portValue(record.name,record.id))}</strong><small>${esc(portValue(record.laneId,'Project not recorded'))}</small></td><td>${esc(portValue(record.status,'Not recorded'))}</td><td>${esc(portValue(record.model))}<small>${esc(portValue(record.reasoningEffort))}</small></td>${[record.promptCharacters,record.promptTokensProxy,record.scheduledRunsPerDayProxy,record.promptTokensPerDayProxy].map(value=>`<td class="portfolio-number">${portNumber(value)}</td>`).join('')}<td>${record.ruleSupported===false?'<p class="portfolio-warning">Cadence unavailable</p>':''}<p>${esc(portValue(record.proxyNote,'Estimate from saved configuration only.'))}</p>${portfolioDetails('automation-'+record.id,'Configuration source',portfolioPaths([record.source]))}</td></tr>`).join('')}</tbody></table></div>`:empty('No automation proxy records available','Source read failures and missing fields remain unavailable.');
  html+=`<section class="portfolio-section"><header><h2>Explicitly supplied actual usage</h2><span>${esc(portValue(actual?.status,'unavailable'))}</span></header><p class="portfolio-note">${esc(portValue(actual?.message,'No actual usage source was supplied.'))}</p><div class="portfolio-table-wrap"><table class="portfolio-table portfolio-summary-table"><thead><tr><th>Input tokens</th><th>Output tokens</th><th>Cache read input tokens</th><th>Total tokens</th><th>Cost supplied</th><th>Aggregation</th></tr></thead><tbody><tr>${[actualTotals?.inputTokens,actualTotals?.outputTokens,actualTotals?.cacheReadInputTokens,actualTotals?.tokens].map(value=>`<td>${portNumber(value)}</td>`).join('')}<td>${actualTotals?.cost===null||actualTotals?.cost===undefined?'Unavailable':esc(portValue(actualTotals.cost))}</td><td>${esc(portValue(actual?.aggregationStatus))}</td></tr></tbody></table></div>${portfolioDetails('actual-usage-sources','Actual usage sources and errors',portfolioPaths(actual?.sourcePaths)+portfolioErrors(actual?.errors))}`;
  if(actualRecords.length)html+=`<div class="portfolio-table-wrap"><table class="portfolio-table"><thead><tr><th>Usage record / project</th><th>Period (Eastern time)</th><th>Input</th><th>Output</th><th>Cache read input</th><th>Total</th><th>Model / provenance</th></tr></thead><tbody>${actualRecords.map(record=>`<tr><td><strong>${esc(portValue(record.id))}</strong><small>${esc(portValue(record.project))}</small></td><td>${esc(portDate(record.periodStart))}<br>through ${esc(portDate(record.periodEnd))}</td>${[record.inputTokens,record.outputTokens,record.cacheReadInputTokens,record.totalTokens].map(value=>`<td class="portfolio-number">${portNumber(value)}</td>`).join('')}<td>${esc(portValue(record.model))}<p class="portfolio-path">${esc(portValue(record.source))}</p></td></tr>`).join('')}</tbody></table></div>`;
  return html+'</section></section>';
}
function renderToolInventory() {
  const section=portfolioSource()?.toolInventory,records=list(section?.records);
  let html=`<section class="portfolio-view">${portfolioHeader('Tool inventory','Installation, saved operational verification, and explicit project adoption are separate records.',section)}${portfolioSectionNotes('tools',section,'Saved receipts describe earlier verification. They do not establish fresh operational health or adoption by a project.')}`;
  html+=records.length?`<div class="portfolio-table-wrap"><table class="portfolio-table"><thead><tr><th>Tool</th><th>Installed</th><th>Operational evidence</th><th>Adopted projects</th><th>Configured / prepared projects</th><th>Recorded blocker</th><th>Verification / source</th></tr></thead><tbody>${records.map(record=>`<tr><td><strong>${esc(portValue(record.label,record.id))}</strong><small>${esc(portValue(record.availabilityState,'Availability not recorded'))}</small></td><td>${esc(portBoolean(record.installed,'Installed','Not installed'))}</td><td>${esc(portBoolean(record.operational,'Recorded operational','Recorded unavailable'))}${record.stale===true?'<small class="portfolio-warning">Receipt stale</small>':''}<small>Saved receipt · ${esc(portDate(record.checkedAt))}</small></td><td>${list(record.adoptedProjects).length?list(record.adoptedProjects).map(project=>`<p>${esc(portValue(project))}</p>`).join(''):'<span class="portfolio-muted">No adoption evidence recorded</span>'}<small>${esc(portValue(record.adoptionNote,'Adoption not verified.'))}</small></td><td>${list(record.configuredProjects).length?list(record.configuredProjects).map(project=>`<p>${esc(portValue(project))}</p>`).join(''):'<span class="portfolio-muted">None recorded</span>'}</td><td>${esc(portValue(record.blocker,'No blocker recorded'))}</td><td><span>${esc(portValue(record.verificationMode,'Not verified'))}</span>${portfolioDetails('tool-'+record.id,'Saved receipt source',portfolioPaths([record.source]))}</td></tr>`).join('')}</tbody></table></div>`:empty('No tool inventory records available','Missing receipts do not establish installation or operational availability.');
  html+=renderInstallationReceipts(section?.installationReceipts);
  return html+'</section>';
}
function renderResourceLeases() {
  const section=portfolioSource()?.resourceLeases,records=list(section?.records);
  let html=`<section class="portfolio-view">${portfolioHeader('Resource leases','Recorded requests, responses, expiry, and restoration evidence. This view makes no resource changes.',section)}${portfolioSectionNotes('leases',section,'A request is not an agreement. Release and expiry do not establish restored resources; restoration is verified only when explicitly recorded.')}`;
  html+=renderCurrentResourceLease(section);
  html+='<section class="portfolio-section"><header><h2>Recorded request history</h2><span>Requests and responses are separate from the current heavy-resource lease.</span></header>';
  html+=records.length?`<div class="portfolio-table-wrap"><table class="portfolio-table portfolio-lease-table"><thead><tr><th>Lease / participants</th><th>Recorded state</th><th>Latest response</th><th>Reason / detail</th><th>Created / expires</th><th>Release / expiry</th><th>Restoration</th><th>Evidence</th></tr></thead><tbody>${records.map(record=>`<tr><td><strong>${esc(portValue(record.id))}</strong><p><span class="portfolio-label">Sender</span>${esc(portValue(record.sender))}</p><p><span class="portfolio-label">Recipient</span>${esc(portValue(record.recipient))}</p></td><td><span class="portfolio-lease-state">${esc(portValue(record.state,'Not recorded').replace(/_/g,' '))}</span></td><td>${esc(portValue(record.latestResponseState,'No response recorded').replace(/_/g,' '))}</td><td><p>${esc(portValue(record.reason,'Reason not recorded'))}</p>${record.detail?`<p class="portfolio-muted">${esc(record.detail)}</p>`:''}</td><td><time>${esc(portDate(record.createdAt))}</time><small>Expires ${esc(portDate(record.expiresAt))}</small></td><td><p>Release: ${esc(portBoolean(record.releaseRecorded,'Recorded','Not recorded'))}</p><p>Expired: ${esc(portBoolean(record.expired))}</p></td><td>${record.restorationVerified===true?'<span class="portfolio-verified">Verified in source</span>':'<span class="portfolio-warning">Not verified</span>'}<small>Restoration needed: ${esc(portBoolean(record.needsRestoration))}</small></td><td>${portfolioDetails('lease-'+record.id,'Evidence paths',portfolioPaths(record.evidencePaths))}</td></tr>`).join('')}</tbody></table></div>`:empty('No resource lease records available','This does not establish that a resource request was agreed, released, or restored.');
  return html+'</section></section>';
}

function renderPortfolioView() { return state.view==='portfolio-health'?renderPortfolioHealth():state.view==='automation-cost'?renderAutomationCost():state.view==='tool-inventory'?renderToolInventory():renderResourceLeases(); }

function renderAutomationBaseline(baseline) {
  if(!baseline)return '';
  const rows=[['Before',baseline.before],['After',baseline.after]];
  return `<section class="portfolio-section"><header><h2>Source-reported automation baseline</h2><span>${esc(portValue(baseline.status))}</span></header><p class="portfolio-note">${esc(portValue(baseline.method,'Calculation method unavailable'))} ${esc(portValue(baseline.cycleDefinition,'Cycle definition unavailable'))}</p><div class="portfolio-table-wrap"><table class="portfolio-table"><thead><tr><th>Baseline</th><th>Saved cadence</th><th>Individual wakes/day</th><th>Characters/cycle</th><th>Token proxy/cycle</th><th>Token proxy/day</th></tr></thead><tbody>${rows.map(([label,record])=>`<tr><td>${label}</td><td>${esc(portValue(record?.cadence))}</td>${[record?.runsPerDay,record?.promptCharsPerCycle,record?.tokenProxyPerCycle,record?.tokenProxyPerDay].map(value=>`<td class="portfolio-number">${portNumber(value)}</td>`).join('')}</tr>`).join('')}</tbody></table></div><p class="portfolio-note">Static prompt proxy reduction: ${baseline.staticPromptProxyReductionPercent===null||baseline.staticPromptProxyReductionPercent===undefined?'Unavailable':esc(portNumber(baseline.staticPromptProxyReductionPercent))+'%'} · Operational monitors changed: ${esc(portBoolean(baseline.operationalMonitorsChanged))}. These are source-reported prompt estimates, not measured token savings.</p>${portfolioDetails('automation-baseline','Baseline provenance and read errors',portfolioPaths(baseline.sourcePaths)+portfolioErrors(baseline.errors))}</section>`;
}
function renderManagerAutomationScope(section) {
  if(!section?.managerTotals)return '';
  const totals=section.managerTotals,records=list(section.managerRecords);
  return `<section class="portfolio-section"><header><h2>Current manager heartbeat subset</h2><span>${esc(portValue(totals.status))}</span></header><p class="portfolio-note">${esc(portValue(section.managerScope,'Manager-only scope was not supplied.'))}</p>${list(totals.missingManagerLaneIds).length?`<p class="portfolio-warning">Manager sources missing: ${list(totals.missingManagerLaneIds).map(id=>esc(portValue(id))).join(', ')}. Supported subset estimates do not cover the missing managers.</p>`:''}<div class="portfolio-table-wrap"><table class="portfolio-table portfolio-summary-table"><thead><tr><th>Manager automations recorded</th><th>Prompt characters</th><th>Prompt tokens proxy</th><th>Runs/day proxy</th><th>Tokens/day proxy</th><th>Known supported subset/day</th></tr></thead><tbody><tr>${[totals.automationCount,totals.promptCharacters,totals.promptTokensProxy,totals.scheduledRunsPerDayProxy,totals.promptTokensPerDayProxy,totals.knownPromptTokensPerDayProxy].map(value=>`<td>${portNumber(value)}</td>`).join('')}</tr></tbody></table></div>${records.length?`<div class="portfolio-table-wrap"><table class="portfolio-table"><thead><tr><th>Manager heartbeat / project</th><th>Saved state</th><th>Characters</th><th>Tokens proxy</th><th>Runs/day proxy</th><th>Tokens/day proxy</th></tr></thead><tbody>${records.map(record=>`<tr><td><strong>${esc(portValue(record.name,record.id))}</strong><small>${esc(portValue(record.laneId))}</small></td><td>${esc(portValue(record.status))}</td>${[record.promptCharacters,record.promptTokensProxy,record.scheduledRunsPerDayProxy,record.promptTokensPerDayProxy].map(value=>`<td class="portfolio-number">${portNumber(value)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`:''}</section><h2 class="portfolio-scope-heading">All recorded automation configurations</h2><p class="portfolio-note">${esc(portValue(section.scope,'Configuration scope not supplied.'))}</p>`;
}
function renderInstallationReceipts(section) {
  if(!section)return '';
  return `<section class="portfolio-section"><header><h2>Supplemental installation receipts</h2><span>${esc(portValue(section.status))}</span></header><p class="portfolio-note">These earlier checks do not replace the authoritative tool inventory or establish project adoption.</p>${portfolioDetails('installation-receipts','Installation receipt sources and errors',portfolioPaths(section.sourcePaths)+portfolioErrors(section.errors))}${list(section.records).length?`<div class="portfolio-table-wrap"><table class="portfolio-table"><thead><tr><th>Tool</th><th>Installed</th><th>Earlier verification</th><th>Native availability / blocker</th><th>Receipt</th></tr></thead><tbody>${list(section.records).map(record=>`<tr><td>${esc(portValue(record.label,record.id))}</td><td>${esc(portBoolean(record.installed,'Installed','Not installed'))}</td><td>${esc(portBoolean(record.operational,'Recorded operational','Recorded unavailable'))}<small>${esc(portDate(record.checkedAt))}${record.stale?' · stale':''}</small></td><td>${esc(portValue(record.availabilityState))}<p>${esc(portValue(record.blocker,'No blocker recorded'))}</p></td><td class="portfolio-path">${esc(portValue(record.source))}</td></tr>`).join('')}</tbody></table></div>`:'<p class="portfolio-empty">No installation receipt records were supplied.</p>'}</section>`;
}
function renderCurrentResourceLease(section) {
  if(!section)return '';
  const lease=section.leaseSourceStatus==='available'?section.currentLease:null;
  return `<section class="portfolio-section"><header><h2>Current heavy-resource lease</h2><span>${esc(portValue(section.leaseSourceStatus,'unavailable'))}</span></header><p class="portfolio-note">Recorded maximum concurrent heavy jobs: ${portNumber(section.policy?.maxConcurrentHeavyJobs)} · Coordination desk: ${esc(portValue(section.policy?.coordinationDesk))}</p>${lease?`<div class="portfolio-table-wrap"><table class="portfolio-table"><thead><tr><th>Lease / project</th><th>Task / owner chat</th><th>Resource class</th><th>Start / expiry</th><th>Release check</th><th>Expired</th></tr></thead><tbody><tr><td><strong>${esc(portValue(lease.id))}</strong><small>${esc(portValue(lease.project))}</small></td><td>${esc(portValue(lease.taskId))}<p>${esc(portValue(lease.ownerChat))}</p></td><td>${esc(portValue(lease.resourceClass))}</td><td>${esc(portDate(lease.startedAt))}<small>Expires ${esc(portDate(lease.expiresAt))}</small></td><td>${esc(portValue(lease.releaseCheck,'Not recorded'))}</td><td>${esc(portBoolean(lease.expired))}</td></tr></tbody></table></div>`:`<p class="portfolio-empty">${section.leaseSourceStatus==='available'?'No current lease is recorded in the supplied lease source.':'The current lease source is unavailable or invalid; current ownership is unknown.'}</p>`}${portfolioDetails('current-lease-source','Lease source and protected work',portfolioPaths([section.leaseSource])+`<p>Source checked ${esc(portDate(section.leaseSourceCheckedAt))}</p>`+portfolioPaths(section.policy?.protectedWork))}</section>`;
}

function render() {
  if (!state.snapshot) return;
  const restoreFocus = rememberFocus();
  renderNavigation(); renderConnection(); renderInstructionConsole();
  const focused = document.activeElement?.id;
  const selection = focused === 'agent-search' ? { start: document.activeElement.selectionStart, end: document.activeElement.selectionEnd } : null;
  const main = $('#main-content'); const scroll = main.scrollTop;
  const paneScrolls=Array.from(document.querySelectorAll('.pane-agents')).map(el=>({lane:el.closest('[data-team-pane]').dataset.teamPane,top:el.scrollTop}));
  const editorScroll=$('#editor-content').scrollTop,watchScroll=$('.watchlist-body')?.scrollTop||0;
  const openSources=Array.from(document.querySelectorAll('.queue-source[open]')).map(el=>el.closest('tr').querySelector('td strong').textContent);
  const openPortfolioDetails=Array.from(document.querySelectorAll('[data-portfolio-detail][open]')).map(el=>el.dataset.portfolioDetail);
  main.className = portfolioViewIds.includes(state.view) ? 'document-view portfolio-document' : state.view === 'overview' ? 'canvas-view' : 'document-view';
  main.innerHTML = portfolioViewIds.includes(state.view) ? renderPortfolioView() : state.view === 'queue' ? renderQueue() : state.view === 'activity' ? renderActivityPage() : state.view === 'reports' ? renderReports() : state.view === 'integrations' ? renderIntegrations() : renderOverview();
  main.scrollTop = scroll;
  renderEditor();
  $('#editor-content').scrollTop=editorScroll;if($('.watchlist-body'))$('.watchlist-body').scrollTop=watchScroll;
  paneScrolls.forEach(({lane,top})=>{const pane=document.querySelector(`[data-team-pane="${CSS.escape(lane)}"] .pane-agents`);if(pane)pane.scrollTop=top;});
  document.querySelectorAll('.queue-source').forEach(el=>{if(openSources.includes(el.closest('tr').querySelector('td strong').textContent))el.open=true;});
  document.querySelectorAll('[data-portfolio-detail]').forEach(el=>{if(openPortfolioDetails.includes(el.dataset.portfolioDetail))el.open=true;});
  if (focused === 'agent-search') { $('#agent-search')?.focus(); if (selection && $('#agent-search')?.type !== 'search') $('#agent-search').setSelectionRange(selection.start,selection.end); }
  if (state.detail) renderDrawer();
  restoreFocus();
}

function currentAgent() {
  const agent = allAgents().find((item) => item.id === state.detail);
  const detail = state.detailData?.agent;
  if (!agent) return detail;
  if (detail && (dateValue(detail.detailCheckedAt) || 0) > (dateValue(agent.detailCheckedAt) || 0)) {
    return { ...agent, ...detail, ...(agent.detailError ? { detailError: agent.detailError, status: agent.status, statusLabel: agent.statusLabel } : {}) };
  }
  return agent;
}
function renderDrawer() {
  const agent = currentAgent(); if (!agent) return;
  const restoreFocus = rememberFocus();
  const previousScroll = $('.drawer-content')?.scrollTop || 0;
  const lane = laneFor(agent.id);
  const content = state.detailTab === 'messages' ? renderMessages(agent) : state.detailTab === 'tasks' ? (list(agent.tasks).length ? `<div class="task-list">${list(agent.tasks).map(renderTask).join('')}</div>` : empty('No agent task record found', 'The shared team registry and chat may contain more context.', 'report')) : `<section class="drawer-section"><h3>${workLabel(agent)}</h3><p>${esc(agent.workingOn || 'No current assignment found in the available records.')}</p></section>${agent.needsAttention ? `<section class="drawer-section"><h3>${agent.status === 'attention' ? 'Needs your answer' : 'Waiting on'}</h3><div class="attention-callout">${esc(typeof agent.needsAttention === 'string' ? agent.needsAttention : 'This agent has reported an issue. Read the messages or open the chat to review it.')}</div></section>` : ''}<section class="drawer-section"><h3>Recent reports</h3>${list(agent.recentlyCompleted).length ? list(agent.recentlyCompleted).slice(0,12).map((item) => `<div class="completion-item">${icon('report')}<div><p>${esc(item.text)}</p><small>${esc(formatTime(item.at,true))}</small></div></div>`).join('') : '<p>No recent final report was found.</p>'}</section><section class="drawer-section"><h3>Source & freshness</h3><p>Last visible agent update: ${esc(formatTime(agent.lastUpdate,true))}</p><p>Last message read: ${esc(formatTime(agent.detailCheckedAt,true))}${agent.detailError ? `<br><span class="stale-label">Latest read failed: ${esc(agent.detailError)}. These messages may be outdated.</span>` : ''} </p><p class="lane-root">${esc(typeof agent.source === 'string' ? agent.source : agent.source?.path || 'Local Codex chat records')}${lane?.root ? `<br>${esc(lane.root)}` : ''}</p></section><p class="evidence-note">${icon('report')}Final chat reports can describe finished work, blockers, or a partial result. Accepted task status comes from the task registry and the team’s validation.</p>`;
  $('#drawer-root').innerHTML = `<div class="drawer-backdrop" data-action="close-drawer"></div><aside class="drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-title"><div class="drawer-header"><div class="drawer-topline"><span class="agent-avatar color-${lanes().findIndex((item) => item.id === lane?.id) % 4}">${esc(initials(agent.role || agent.title))}</span><div><h2 id="drawer-title">${esc(agent.title)}</h2><p class="drawer-subtitle">${esc(agent.role || 'Team agent')} · ${esc(lane?.label || 'Local chat')}</p></div><button class="icon-button" data-action="close-drawer" aria-label="Close agent details">${icon('close')}</button></div><div class="drawer-context">${statusPill(agent)}<span>${esc(age(agent.lastUpdate))}</span></div></div><div class="drawer-tabs" role="tablist" aria-label="Agent information">${[['summary','Work summary'],['messages','Messages'],['tasks','Tasks']].map(([id,label]) => `<button class="drawer-tab ${state.detailTab === id ? 'selected' : ''}" data-detail-tab="${id}" role="tab" aria-selected="${state.detailTab === id}">${label}</button>`).join('')}</div><div class="drawer-content">${content}</div><div class="drawer-footer"><button class="button" data-open-chat="${esc(agent.id)}">${icon('external')}Open in Codex</button><button class="button primary" data-compose-agent="${esc(agent.id)}">${icon('send')}Give them a task</button></div></aside>`;
  $('.drawer-content').scrollTop = previousScroll;
  syncOverlayFocus(); restoreFocus();
}
function renderMessages(agent) {
  if (!state.detailData) return `<div class="loading-inline"><span class="loading-ring"></span>Reading the visible conversation…</div>`;
  const messages = list(state.detailData.messages).length ? list(state.detailData.messages) : list(agent.messages);
  return `<p class="evidence-note">${icon('chat')}Visible messages only. Private reasoning and raw terminal commands are excluded.</p>${messages.length ? messages.map((item) => `<article class="message-item"><div class="message-meta"><strong>${esc(({user:'You',assistant:'Agent',commentary:'Agent update',final:'Agent result',final_answer:'Agent result'}[item.phase || item.role]) || item.phase || 'Chat update')}</strong><time>${esc(formatTime(item.at,true))}</time></div><div class="message-text">${esc(item.text || item.content || '')}</div></article>`).join('') : empty('No visible messages available', 'Open the chat in Codex for its full conversation.')}`;
}

async function openAgent(id) {
  if (!allAgents().some((agent) => agent.id === id)) { toast('This chat is not in the current team roster.',true); return; }
  state.focusBeforeOverlay = document.activeElement; state.detail = id; state.detailTab = 'summary'; state.detailData = null; renderDrawer();
  $('.drawer [data-action="close-drawer"]')?.focus();
  try { const data = await window.desk.getThread(id); if (state.detail === id) { state.detailData = data || {}; renderDrawer(); } } catch(error) { if (state.detail === id) { state.detailData = {messages:[]}; toast(`Could not read the chat: ${safeError(error)}`,true); renderDrawer(); } }
}
function closeDrawer() { state.detail = null; state.detailData = null; $('#drawer-root').innerHTML = ''; syncOverlayFocus(); state.focusBeforeOverlay?.focus?.(); }
function safeError(error) { return String(error?.message || 'The desktop action could not be completed.').slice(0,1000); }
let toastTimeout;
function toast(message,error=false) { $('#toast-root').innerHTML = `<div class="toast ${error ? 'error' : ''}">${esc(message)}</div>`; clearTimeout(toastTimeout); toastTimeout=setTimeout(() => $('#toast-root').innerHTML='',error?10000:6500); }

function openComposer(agentId) {
  const agent = allAgents().find((item) => item.id === agentId);
  const lane = agent?.lane || lanes().find((item) => item.id === state.laneId) || lanes()[0];
  state.focusBeforeOverlay = document.activeElement;
  state.modal = {type:'compose',step:'edit',laneId:lane?.id || '',agentId:agent?.id || lane?.managerId || list(lane?.agents)[0]?.id || '',prompt:'',requestId:crypto.randomUUID()};
  renderModal(); $('#task-prompt')?.focus();
}
function openMove() { state.focusBeforeOverlay=document.activeElement; state.modal={type:'move',threadId:'',laneId:state.laneId || lanes()[0]?.id || ''}; renderModal(); $('#move-thread')?.focus(); }
function closeModal() { if (state.busy) return; state.modal=null; $('#modal-root').innerHTML=''; syncOverlayFocus(); state.focusBeforeOverlay?.focus?.(); }
function modalShell(title,description,content,actions) { return `<div class="modal-backdrop"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-header"><h2 id="modal-title">${esc(title)}</h2><button class="icon-button" data-action="close-modal" aria-label="Close dialog" ${state.busy?'disabled':''}>${icon('close')}</button></div><p class="modal-description">${esc(description)}</p>${content}<div class="modal-actions">${actions}</div></section></div>`; }
function renderModal() { const restoreFocus=rememberFocus(); renderModalContent(); syncOverlayFocus(); restoreFocus(); if(!$('.modal')?.contains(document.activeElement)) $('.modal button:not(:disabled)')?.focus(); }
function renderModalContent() {
  const modal=state.modal; if(!modal)return;
  const lane=lanes().find((item)=>item.id===modal.laneId); const agent=list(lane?.agents).find((item)=>item.id===modal.agentId);
  if(modal.type==='create') { renderCreateModal(lane); return; }
  if(modal.type==='move') {
    $('#modal-root').innerHTML=modalShell('Put a chat with the right team.','This changes how the chat is organized in Codex. Its execution folder and running work stay where they are.',`<label class="field"><span>Which chat?</span><select id="move-thread"><option value="">Choose an existing chat…</option>${list(state.snapshot?.allChats).map((chat)=>`<option value="${esc(chat.id)}" ${modal.threadId===chat.id?'selected':''}>${esc(chat.title)}${chat.cwd?` · ${esc(chat.cwd)}`:''}</option>`).join('')}</select></label><label class="field"><span>Organize under this team</span><select id="move-lane">${lanes().map((item)=>`<option value="${esc(item.id)}" ${item.id===modal.laneId?'selected':''}>${esc(item.label)}</option>`).join('')}</select></label><div class="attention-callout">Sidebar organization only. Moving a chat does not transfer its files, working directory, workers, or permissions to the new lane.</div>`,`${button('close-modal','Cancel',null,'quiet')}<button class="button primary" data-action="confirm-move" ${!modal.threadId||state.busy?'disabled':''}>${icon('route')}${state.busy?'Organizing…':'Organize this chat'}</button>`); return;
  }
  const recipient=`<div class="recipient-card">${icon('send')}<div><strong>${esc(lane?.label || 'Choose a team')} → ${esc(agent?.title || 'Choose an agent')}</strong><p>Existing Codex chat: ${esc(agent?.id || 'No recipient selected')}</p></div></div>`;
  if(modal.step==='receipt') { const receipt=modal.receipt || {}; const uncertain=!['sent','delivered','accepted','queued','success'].includes(String(receipt.status).toLowerCase()); $('#modal-root').innerHTML=modalShell('Your task delivery receipt.','This receipt describes delivery to the chat. The agent’s reply will appear in its activity and messages.',recipient+`<div class="receipt ${uncertain?'uncertain':''}"><strong>${esc(receipt.status || 'Delivery uncertain')}</strong><br>${esc(receipt.message || 'No confirmed delivery result was returned. Check the chat before sending again.')}<small>Request ${esc(modal.requestId)}${receipt.id?` · Receipt ${esc(receipt.id)}`:''}</small></div>${uncertain?'<p class="delivery-note">No automatic retry was made. Open the recipient chat to check whether your instruction arrived.</p>':''}`,`<button class="button" data-open-chat="${esc(modal.agentId)}">${icon('external')}Open recipient chat</button>${button('close-modal','Done',null,'primary')}`); return; }
  if(modal.step==='review') { $('#modal-root').innerHTML=modalShell('Review before you send.','The exact instruction below will go to this existing chat. It may start work in that chat’s current project.',recipient+`<div class="review-prompt">${esc(modal.prompt)}</div><p class="delivery-note">You are sending a task to the selected agent. It is sent once; the desk will show the delivery result.</p>`,`${button('edit-task','Back to editing',null,'quiet')}<button class="button primary" data-action="send-task" ${state.busy?'disabled':''}>${icon('send')}${state.busy?'Sending once…':'Send this task'}</button>`); return; }
  $('#modal-root').innerHTML=modalShell('What should the team do next?','Choose the exact person and write your instruction in plain English. Nothing is sent until you review it.',`<div class="form-row"><label class="field"><span>Team</span><select id="task-lane">${lanes().map((item)=>`<option value="${esc(item.id)}" ${item.id===modal.laneId?'selected':''}>${esc(item.label)}</option>`).join('')}</select></label><label class="field"><span>Send to</span><select id="task-agent">${list(lane?.agents).map((item)=>`<option value="${esc(item.id)}" ${item.id===modal.agentId?'selected':''}>${esc(item.role || item.title)}${item.role?` · ${esc(item.title)}`:''}</option>`).join('')}</select></label></div>${recipient}<label class="field"><span>Your instruction</span><textarea id="task-prompt" maxlength="12000" placeholder="For example: Give me a plain-English update on the work you finished today, anything blocking you, and your next step.">${esc(modal.prompt)}</textarea><small>Use the team’s project manager for work that involves several agents.</small></label>${typeof window.desk.createChat === 'function' ? '<button class="text-button" data-action="new-chat">Start a separate lane chat →</button>' : ''}`,`${button('close-modal','Cancel',null,'quiet')}<button class="button primary" data-action="review-task" ${!agent||!modal.prompt.trim()?'disabled':''}>Review task ${icon('arrow')}</button>`);
}

function renderCreateModal(lane) {
  const modal=state.modal;
  const destination=`<div class="recipient-card">${icon('folder')}<div><strong>New chat in ${esc(lane?.label || 'Choose a team')}</strong><p>${esc(lane?.root || 'Project folder unavailable')}</p></div></div>`;
  if(modal.step==='receipt') {
    const receipt=modal.receipt||{};
    $('#modal-root').innerHTML=modalShell('Your new chat request.', 'The creation result is shown below. Check Codex for the chat’s replies and progress.', destination+`<div class="receipt ${receipt.status==='uncertain'?'uncertain':''}"><strong>${esc(receipt.status || 'Unconfirmed')}</strong><br>${esc(receipt.message || 'Check Codex before creating another chat.')}${receipt.threadId?`<small>Chat ${esc(receipt.threadId)}</small>`:''}</div>`,`${receipt.threadId?`<button class="button" data-open-chat="${esc(receipt.threadId)}">${icon('external')}Open new chat</button>`:''}${button('close-modal','Done',null,'primary')}`);
    return;
  }
  if(modal.step==='review') {
    $('#modal-root').innerHTML=modalShell('Review this new lane chat.', 'This creates an additional project chat and sends the opening instruction once.', destination+`<div class="drawer-section"><h3>Chat title</h3><p>${esc(modal.title)}</p></div><div class="review-prompt">${esc(modal.prompt)}</div><p class="delivery-note">This is an additional chat outside the existing six-agent roster. It starts in the selected project.</p>`,`${button('edit-task','Back to editing',null,'quiet')}<button class="button primary" data-action="create-chat" ${state.busy?'disabled':''}>${icon('chat')}${state.busy?'Creating once…':'Create chat & send'}</button>`);
    return;
  }
  $('#modal-root').innerHTML=modalShell('Start a separate lane chat.', 'Use this for a new conversation in a selected project. For an existing team assignment, send a task to a roster agent.',`<label class="field"><span>Project team</span><select id="new-chat-lane">${lanes().map((item)=>`<option value="${esc(item.id)}" ${item.id===modal.laneId?'selected':''}>${esc(item.label)}</option>`).join('')}</select></label>${destination}<label class="field"><span>Short chat title</span><input id="new-chat-title" maxlength="120" value="${esc(modal.title || '')}" placeholder="Give this conversation a clear name"></label><label class="field"><span>Opening instruction</span><textarea id="task-prompt" maxlength="12000" placeholder="What should this new chat work on?">${esc(modal.prompt)}</textarea></label>`,`${button('existing-task','Use an existing agent',null,'quiet')}<button class="button primary" data-action="review-new-chat" ${!lane||!modal.title?.trim()||!modal.prompt.trim()?'disabled':''}>Review new chat ${icon('arrow')}</button>`);
}
async function submitNewChat() {
  const modal=state.modal;if(modal?.type!=='create'||modal.step!=='review'||state.busy)return;
  state.busy=true;renderModal();
  try {
    const result=await window.desk.createChat({laneId:modal.laneId,title:modal.title.trim(),prompt:modal.prompt.trim()});
    const threadId=result?.threadId || result?.thread?.id;
    modal.receipt={threadId,status:threadId?'Created':result?.clientThreadId?'Setting up':'uncertain',message:result?.message || (threadId?'Codex created this project chat with your opening request.':result?.clientThreadId?'Codex accepted the new chat and is setting it up. Check the app for its progress.':'A chat identifier was not confirmed. Check Codex before creating another chat.')};
  } catch(error){modal.receipt={status:'uncertain',message:`Creation could not be confirmed: ${safeError(error)}. Check Codex before trying again.`};}
  state.busy=false;modal.step='receipt';renderModal();
  try{acceptSnapshot(await window.desk.getSnapshot());}catch{}
}

async function submitTask() {
  const modal=state.modal;if(!modal||modal.step!=='review'||state.busy)return;
  state.busy=true;renderModal();
  try { const result=await window.desk.sendTask({laneId:modal.laneId,agentId:modal.agentId,prompt:modal.prompt,requestId:modal.requestId}); modal.receipt=result||{status:'uncertain',message:'No delivery confirmation returned. Check the recipient chat.'}; } catch(error){modal.receipt={status:'uncertain',message:`Delivery could not be confirmed: ${safeError(error)}. Check the recipient chat before sending again.`};}
  state.busy=false;modal.step='receipt';renderModal();
  try { acceptSnapshot(await window.desk.getSnapshot()); } catch { /* The receipt remains visible even when refresh is unavailable. */ }
}
async function doAction(action) {
  try {
    if(action==='close-drawer')return closeDrawer();
    if(action==='close-modal')return closeModal();
    if(action==='compose')return openComposer(state.consoleAgentId);
    if(action==='new-chat'){const laneId=state.modal?.laneId;state.modal={type:'create',step:'edit',laneId:laneId||state.consoleLaneId||state.laneId||lanes()[0]?.id||'',title:'',prompt:''};renderModal();$('#new-chat-title')?.focus();return;}
    if(action==='existing-task')return openComposer();
    if(action==='review-new-chat'){if(state.modal?.title?.trim()&&state.modal.prompt.trim()){state.modal.step='review';renderModal();}return;}
    if(action==='create-chat')return submitNewChat();
    if(action==='toggle-watchlist'){state.watchlistHidden=!state.watchlistHidden;saveWorkspaceLayout();render();return;}
    if(action==='move-chat')return openMove();
    if(action==='review-task'){if(state.modal?.prompt.trim()){state.modal.step='review';renderModal();}return;}
    if(action==='edit-task'){state.modal.step='edit';renderModal();return;}
    if(action==='send-task')return submitTask();
    if(action==='confirm-move'){const modal=state.modal;if(!modal?.threadId||state.busy)return;state.busy=true;renderModal();try{const result=await window.desk.moveChat({threadId:modal.threadId,laneId:modal.laneId});toast(result?.message||'Chat organization updated. The execution folder is unchanged.');state.busy=false;closeModal();acceptSnapshot(await window.desk.getSnapshot());}catch(error){state.busy=false;renderModal();toast(safeError(error),true);}return;}
    if(action==='open-folder'){if(state.laneId)await window.desk.openPath({laneId:state.laneId,kind:'folder'});return;}
    if(action==='export'){const result=await window.desk.exportReport(state.laneId?{laneId:state.laneId}:{});toast(`Report saved${result?.path?` to ${result.path}`:''}.`);return;}
  } catch(error){toast(safeError(error),true);}
}

document.addEventListener('click',async(event)=>{
  const target=event.target.closest('button,[data-action]');if(!target||target.disabled)return;
  if(target.dataset.action)return doAction(target.dataset.action);
  if(target.dataset.view){state.view=target.dataset.view;state.laneId=null;state.filter='all';state.search='';$('#main-content').scrollTop=0;render();return;}
  if(target.dataset.lane){focusTeam(target.dataset.lane);return;}
  if(target.dataset.filter){state.filter=target.dataset.filter;render();return;}
  if(target.dataset.editorTab){state.editorTab=target.dataset.editorTab;const restore=rememberFocus();renderEditor();$('#editor-content').scrollTop=0;restore();return;}
  if(target.dataset.selectAgent){
    const id=target.dataset.selectAgent,now=performance.now();
    // Snapshot rendering replaces row nodes; count clicks by stable agent ID
    // so a genuine double click still opens details after the first selection.
    const second=target.matches('.agent-card')&&event.detail>0&&state.lastCardClick?.id===id&&now-state.lastCardClick.at<500;
    state.lastCardClick=target.matches('.agent-card')&&event.detail>0?{id,at:now}:null;
    selectAgent(id);if(second){state.lastCardClick=null;return openAgent(id);}return;
  }
  if(target.dataset.agent){selectAgent(target.dataset.agent);return openAgent(target.dataset.agent);}
  if(target.dataset.detailTab){state.detailTab=target.dataset.detailTab;renderDrawer();return;}
  if(target.dataset.composeAgent)return openComposer(target.dataset.composeAgent);
  try {
    if(target.dataset.openChat){await window.desk.openChat(target.dataset.openChat);return;}
    if(target.dataset.exportLane){const result=await window.desk.exportReport({laneId:target.dataset.exportLane});toast(`Team report saved${result?.path?` to ${result.path}`:''}.`);return;}
    if(target.dataset.integration){target.disabled=true;const result=await window.desk.integration({id:target.dataset.integration,action:target.dataset.integrationAction});toast(result?.message||`${target.dataset.integrationAction==='start'?'Local tool start requested':target.dataset.integrationAction==='stop'?'Local tool stop requested':'Tool opened'}.`);acceptSnapshot(await window.desk.getSnapshot());}
  } catch(error){toast(safeError(error),true);}finally{target.disabled=false;}
});
document.addEventListener('input',(event)=>{
  if(event.target.id==='agent-search'){state.search=event.target.value;$('#agents-grid').innerHTML=renderAgentCards();}
  if(event.target.id==='task-prompt'&&state.modal){state.modal.prompt=event.target.value;const review=$('[data-action="review-task"]');if(review)review.disabled=!state.modal.prompt.trim()||!state.modal.agentId;const newReview=$('[data-action="review-new-chat"]');if(newReview)newReview.disabled=!state.modal.prompt.trim()||!state.modal.title?.trim();}
  if(event.target.id==='new-chat-title'&&state.modal){state.modal.title=event.target.value;const review=$('[data-action="review-new-chat"]');if(review)review.disabled=!state.modal.prompt.trim()||!state.modal.title.trim();}
});
document.addEventListener('change',(event)=>{
  if(event.target.id==='portfolio-project-filter'){state.portfolioProjectId=event.target.value||null;render();}
  if(event.target.id==='queue-lane'){state.laneId=event.target.value||null;$('#main-content').scrollTop=0;render();}
  if(event.target.id==='queue-filter'){state.queueFilter=event.target.value;$('#main-content').scrollTop=0;render();}
  if(event.target.id==='console-lane'){state.consoleLaneId=event.target.value;state.consoleAgentId='';const restore=rememberFocus();renderInstructionConsole();restore();}
  if(event.target.id==='console-agent')state.consoleAgentId=event.target.value;
  if(event.target.id==='activity-lane'){state.laneId=event.target.value||null;render();}
  if(event.target.id==='new-chat-lane'&&state.modal){state.modal.laneId=event.target.value;renderModal();$('#new-chat-lane')?.focus();}
  if(event.target.id==='task-lane'&&state.modal){state.modal.laneId=event.target.value;const lane=lanes().find((item)=>item.id===state.modal.laneId);state.modal.agentId=lane?.managerId||list(lane?.agents)[0]?.id||'';renderModal();$('#task-lane')?.focus();}
  if(event.target.id==='task-agent'&&state.modal){state.modal.agentId=event.target.value;renderModal();$('#task-agent')?.focus();}
  if(event.target.id==='move-thread'&&state.modal){state.modal.threadId=event.target.value;const confirm=$('[data-action="confirm-move"]');if(confirm)confirm.disabled=!state.modal.threadId;}
  if(event.target.id==='move-lane'&&state.modal)state.modal.laneId=event.target.value;
});
document.addEventListener('keydown',(event)=>{
  if(event.key==='Escape'){if(state.modal){closeModal();}else if(state.detail){closeDrawer();}return;}
  if(event.key==='Tab'&&(state.modal||state.detail)){
    const overlay=state.modal?$('.modal'):$('.drawer');const focusable=Array.from(overlay?.querySelectorAll('button:not(:disabled),input,select,textarea,[tabindex="0"]')||[]);if(!focusable.length)return;
    const first=focusable[0],last=focusable[focusable.length-1];if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
  }
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'&&!state.modal&&!state.detail){event.preventDefault();if(state.view!=='overview'){state.view='overview';render();}$('#agent-search')?.focus();}
  if((event.ctrlKey||event.metaKey)&&!state.modal&&!state.detail&&/^[0-4]$/.test(event.key)){event.preventDefault();focusTeam(event.key==='0'?null:lanes()[Number(event.key)-1]?.id||null);}
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='n'&&!state.modal&&!state.detail){event.preventDefault();openComposer(state.consoleAgentId);}
});

function acceptSnapshot(snapshot){if(!snapshot||typeof snapshot!=='object')return;const previous=new Map(allAgents().map(a=>[a.id,a]));state.changedAgents=state.changedAgents||new Map();list(snapshot.lanes).forEach(l=>list(l.agents).forEach(a=>{const old=previous.get(a.id);if(old&&(a.workingOn!==old.workingOn||a.lastUpdate!==old.lastUpdate))state.changedAgents.set(a.id,Date.now());}));state.snapshot=snapshot;if(state.laneId&&!lanes().some((lane)=>lane.id===state.laneId))state.laneId=null;render();}
$('#refresh-button').addEventListener('click',async()=>{const button=$('#refresh-button');button.disabled=true;try{acceptSnapshot(await window.desk.refresh());toast('Latest available records checked.');}catch(error){toast(safeError(error),true);}finally{button.disabled=false;}});
async function init(){
  if(!window.desk){$('#main-content').innerHTML=empty('Open this app from the desktop launcher','The secure local desktop connection is needed to read your teams.','alert');$('#connection-indicator').textContent='Desktop connection missing';return;}
  try{acceptSnapshot(await window.desk.getSnapshot());}catch(error){$('#main-content').innerHTML=empty('Could not read the local workspace',safeError(error),'alert');toast(safeError(error),true);}
  if(typeof window.desk.onSnapshot==='function')window.desk.onSnapshot(acceptSnapshot);
  setInterval(()=>{renderConnection();},1000);
}
document.addEventListener('pointerdown',event=>{if(event.target.closest('.workspace-divider')){event.preventDefault();state.resizing=true;state.resizeRight=$('.operation-layout').getBoundingClientRect().right;document.body.classList.add('resizing');}});
document.addEventListener('pointermove',event=>{if(state.resizing){state.watchlistWidth=Math.min(420,Math.max(220,state.resizeRight-event.clientX));applyWorkspaceWidth();$('.workspace-divider')?.setAttribute('aria-valuenow',String(Math.round(state.watchlistWidth)));}});
document.addEventListener('pointerup',()=>{if(state.resizing){state.resizing=false;document.body.classList.remove('resizing');saveWorkspaceLayout();}});
document.addEventListener('keydown',event=>{if(event.target.matches('.workspace-divider')&&['ArrowLeft','ArrowRight'].includes(event.key)){event.preventDefault();state.watchlistWidth=Math.min(420,Math.max(220,(state.watchlistWidth||280)+(event.key==='ArrowLeft'?12:-12)));applyWorkspaceWidth();event.target.setAttribute('aria-valuenow',String(state.watchlistWidth));saveWorkspaceLayout();}});
document.addEventListener('pointerdown',event=>{const divider=event.target.closest('.editor-resizer');if(divider){event.preventDefault();state.resizingDock=true;state.dockStartY=event.clientY;state.dockStartHeight=state.dockHeight||192;document.body.classList.add('resizing-dock');divider.setPointerCapture(event.pointerId);}});
document.addEventListener('pointermove',event=>{if(state.resizingDock){state.dockHeight=state.dockStartHeight+state.dockStartY-event.clientY;applyDockHeight();}});
function finishDockResize(){if(state.resizingDock){state.resizingDock=false;document.body.classList.remove('resizing-dock');saveWorkspaceLayout();}}
document.addEventListener('pointerup',finishDockResize);
document.addEventListener('pointercancel',finishDockResize);
document.addEventListener('keydown',event=>{if(event.target.matches('.editor-resizer')&&['ArrowUp','ArrowDown','Home','End'].includes(event.key)){event.preventDefault();state.dockHeight=event.key==='Home'?156:event.key==='End'?480:(state.dockHeight||192)+(event.key==='ArrowUp'?20:-20);applyDockHeight();saveWorkspaceLayout();}});
window.addEventListener('resize',applyDockHeight);
initWorkspaceLayout();
init();
