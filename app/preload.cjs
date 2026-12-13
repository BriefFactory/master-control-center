const {contextBridge,ipcRenderer}=require('electron');
const invoke=(name,args)=>ipcRenderer.invoke('desk:'+name,args);
contextBridge.exposeInMainWorld('desk',Object.freeze({
 getSnapshot:()=>invoke('getSnapshot'),refresh:()=>invoke('refresh'),getThread:id=>invoke('getThread',id),
 sendTask:args=>invoke('sendTask',args),openChat:id=>invoke('openChat',id),moveChat:args=>invoke('moveChat',args),
 openPath:args=>invoke('openPath',args),exportReport:args=>invoke('exportReport',args),integration:args=>invoke('integration',args),
 createChat:args=>invoke('createChat',args),
 onSnapshot(callback){const listener=(_event,snapshot)=>callback(snapshot);ipcRenderer.on('desk:snapshot',listener);return ()=>ipcRenderer.removeListener('desk:snapshot',listener);}
}));
