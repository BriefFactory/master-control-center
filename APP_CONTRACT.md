# Master Control Center implementation contract

All new app files belong to C:/ExampleProjects/control-center. Existing team projects are read-only inputs. No worker, trading, model, schedule or project source changes. Explicit app task submissions are human-authored instructions to the selected existing chat. Tests must never send messages to a real team.

Renderer uses only window.desk (context-isolated Electron preload):
- getSnapshot(): Promise<snapshot>
- refresh(): Promise<snapshot>
- getThread(id): Promise<{agent,messages,turns}> normalized messages only, no private reasoning or raw command strings
- sendTask({laneId,agentId,prompt,requestId}): Promise<{id,status,message}>; selected existing roster chat only; no automatic sends; no retries on uncertain delivery
- openChat(id): Promise result
- moveChat({threadId,laneId}): Promise result; changes Codex sidebar/project organization only, never changes execution directory; UI must say this
- openPath({laneId,kind}): kind folder or reports
- exportReport({laneId?}): Promise<{path}> saves readable local Markdown
- integration({id,action}): actions open, start, stop, folder
- onSnapshot(callback): unsubscribe function

snapshot: {checkedAt,connection:{connected,message,lastSuccessAt},lanes:[{id,label,root,color,managerId,agents:[],tasks:[],sources:[]}],activity:[],allChats:[],integrations:[],dispatches:[]}
The snapshot additionally includes `portfolio`: a validated read-only projection of the four generated adapter files plus scoped automation proxies, explicitly supplied usage, saved tool inventory and resource leases. It adds no IPC methods or write authority. Missing/invalid/stale inputs stay unknown. The six-hour adapter freshness threshold is a viewer policy, separate from native project status and scheduling. See docs/PORTFOLIO.md and docs/PORTFOLIO_SUPPORT.md for exact schemas, paths and distinctions.
agent: {id,title,role,status,statusLabel,workingOn,lastUpdate,recentlyCompleted:[{text,at}],needsAttention,messageCount,messages:[{id,text,phase,at}],tasks:[],source}
status: working, waiting, attention, unavailable, unknown. source states are chat activity and task registry separately, never bot operational health. Do not invent completion or acceptance. allChats has id,title,cwd,status.
task: {id,title,ownerId,state,blocker,nextAction,source,evidence:[],updatedAt}. integrations have id,label,status,description,path,url,detail.
activity: {id,agentId,laneId,title,text,at,phase}. Dates ISO, display America/New_York. Refresh every 5 seconds; read details bounded and cached. Stale data must be marked. No LLM calls for dashboard refresh.

UI: premium desktop operations desk with overview, four lanes and six people each, plain-English reports, activity feed, searchable/filterable agent grid, detail panel with messages/finished work/tasks, command composer with exact recipient and delivery receipt, local integrations view, reports/export. Accessible keyboard/focus. Electron secure local file renderer; CSP, no remote scripts; escape untrusted text. No fake agents, demo metrics or invented results.
