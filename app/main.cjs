const {app,BrowserWindow,ipcMain,Menu,shell,dialog}=require('electron');
const path=require('node:path');
const fs=require('node:fs/promises');
const {CodexBridge}=require('./bridge.cjs');
const {DeskController}=require('./controller.cjs');
const {CALLER_THREAD,laneById}=require('./config.cjs');
const root=app.isPackaged?path.resolve(process.resourcesPath,'../../..'):path.resolve(__dirname,'..');
let window,workspaceWindow,controller,bridge,integrations,timer,closing=false;
if(!app.requestSingleInstanceLock()&&!process.argv.includes('--smoke'))app.quit();
app.on('second-instance',()=>{if(window){if(window.isMinimized())window.restore();window.show();window.focus();}});
app.setName('Master Control Center');
app.whenReady().then(async()=>{
 await fs.mkdir(path.join(root,'data'),{recursive:true});
 let config={callerThreadId:CALLER_THREAD};
 try {config={...config,...JSON.parse(await fs.readFile(path.join(root,'data/bridge-config.json'),'utf8'))};}catch{}
 bridge=new CodexBridge(config);
 const {Integrations}=require('./integrations.cjs');
 const desktopShell={...shell,openExternal:async url=>{
  if(url!=='http://127.0.0.1:5178')return shell.openExternal(url);
  if(workspaceWindow&&!workspaceWindow.isDestroyed()){workspaceWindow.show();workspaceWindow.focus();return;}
  workspaceWindow=new BrowserWindow({width:1380,height:960,minWidth:960,minHeight:680,title:'Bolt Workspace · Master Control Center',backgroundColor:'#10141a',show:!process.argv.includes('--test-hidden'),autoHideMenuBar:true,webPreferences:{contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true,partition:'persist:master-control-bolt'}});
  workspaceWindow.webContents.setWindowOpenHandler(({url:target})=>{if(/^https:\/\//.test(target))shell.openExternal(target);return {action:'deny'};});
  workspaceWindow.webContents.on('will-navigate',(event,target)=>{if(new URL(target).origin!=='http://127.0.0.1:5178'){event.preventDefault();if(/^https:\/\//.test(target))shell.openExternal(target);}});
  workspaceWindow.webContents.session.setPermissionRequestHandler((_wc,_p,callback)=>callback(false));
  await workspaceWindow.loadURL(url);
 }};
 integrations=new Integrations({root,shell:desktopShell});
 controller=new DeskController({bridge,root,integrations});await controller.init();
 window=new BrowserWindow({width:1530,height:1000,minWidth:1060,minHeight:740,title:'Master Control Center',icon:path.join(__dirname,'assets/desk-icon.png'),backgroundColor:'#131722',autoHideMenuBar:true,show:!process.argv.includes('--smoke')&&!process.argv.includes('--test-hidden'),webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true}});
 window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
 window.webContents.on('will-navigate',(event,url)=>{if(url!==window.webContents.getURL())event.preventDefault();});
 window.webContents.session.setPermissionRequestHandler((_webContents,_permission,callback)=>callback(false));
 window.webContents.session.setPermissionCheckHandler(()=>false);
 Menu.setApplicationMenu(Menu.buildFromTemplate([
  {label:'File',submenu:[{label:'Export team report',click:()=>controller.exportReport().then(r=>shell.openPath(r.path)).catch(e=>dialog.showErrorBox('Report failed',e.message))},{type:'separator'},{role:'quit'}]},
  {label:'Edit',submenu:[{role:'undo'},{role:'redo'},{type:'separator'},{role:'cut'},{role:'copy'},{role:'paste'},{role:'selectAll'}]},
  {label:'View',submenu:[{role:'reload'},{role:'resetZoom'},{role:'zoomIn'},{role:'zoomOut'},{role:'togglefullscreen'}]}
 ]));
 const register=(name,fn)=>ipcMain.handle('desk:'+name,async(event,args)=>{
  if(event.sender!==window.webContents||event.senderFrame!==window.webContents.mainFrame)throw new Error('Only the local desktop window can use these controls.');
  return fn(args);
 });
 register('getSnapshot',()=>controller.snapshot||controller.refresh());
 register('refresh',()=>controller.refresh());
 register('getThread',id=>controller.getThread(id));
 register('sendTask',args=>controller.sendTask(args));
 register('openChat',id=>controller.openChat(id));
 register('moveChat',args=>controller.moveChat(args));
 register('openPath',async({laneId,kind})=>{const lane=laneById(laneId);if(!['folder','reports'].includes(kind))throw new Error('Unknown folder shortcut.');const result=await shell.openPath(kind==='reports'?path.join(lane.root,lane.reports):lane.root);if(result)throw new Error(result);return {message:'Folder opened.'};});
 register('exportReport',args=>controller.exportReport(args||{}));
 register('integration',args=>integrations.action(args));
 register('createChat',async({laneId,title,prompt})=>{
  const lane=laneById(laneId);if(typeof title!=='string'||!title.trim()||title.length>120)throw new Error('Give the chat a short title.');
  if(typeof prompt!=='string'||!prompt.trim()||prompt.length>12000)throw new Error('Write an opening request.');
  // UI-created chats are explicitly requested by the human at this button; no automatic team multiplication.
  const result=await bridge.call('create_thread',{title:title.trim(),prompt:prompt.trim(),model:'gpt-6.1-sol',thinking:'medium',target:{type:'project',projectId:lane.projectId,environment:{type:'local'}}});
  const id=result.threadId||result.thread?.id;if(id)controller.createdChats.add(id);return result;
 });
 await window.loadFile(path.join(__dirname,'index.html'));
 async function update(){try{const s=await controller.refresh();if(!window.isDestroyed())window.webContents.send('desk:snapshot',s);}catch(e){await fs.appendFile(path.join(root,'data/app-errors.log'),new Date().toISOString()+' '+e.message+'\n').catch(()=>{});}}
 await update();timer=setInterval(update,5000);
 if(process.argv.includes('--smoke')){
  window.webContents.setBackgroundThrottling(false);
  await window.webContents.executeJavaScript(`new Promise((resolve,reject)=>{const started=Date.now();function ready(){if(document.querySelectorAll('.agent-card').length===24){document.querySelector('.agent-card').getBoundingClientRect();setTimeout(resolve,300);return;}if(Date.now()-started>30000){reject(new Error('The smoke capture never received the populated24-chat interface.'));return;}setTimeout(ready,100);}ready();})`);
  const screenshot=await window.webContents.capturePage();await fs.writeFile(path.join(root,'validation/desktop-smoke.png'),screenshot.toPNG());
  await fs.writeFile(path.join(root,'validation/desktop-smoke.json'),JSON.stringify({at:new Date().toISOString(),connection:controller.snapshot.connection,lanes:controller.snapshot.lanes.map(l=>({label:l.label,agents:l.agents.length,tasks:l.tasks.length})),integrations:controller.snapshot.integrations},null,2));
  app.quit();
 }
 window.on('closed',()=>{clearInterval(timer);app.quit();});
}).catch(e=>{dialog.showErrorBox('Master Control Center could not open',e.message);app.quit();});
app.on('before-quit',event=>{if(closing)return;closing=true;event.preventDefault();clearInterval(timer);bridge?.close();Promise.resolve(integrations?.stop()).finally(()=>app.quit());});
