const net = require('node:net');
const fs = require('node:fs/promises');
const {randomUUID} = require('node:crypto');

// Same length-prefixed protocol as the installed Codex app-tools MCP adapter.
// Windows applies the pipe owner's access controls; no credentials are copied.
class CodexBridge {
  constructor({callerThreadId, pipePath}) {
    this.callerThreadId = callerThreadId;
    this.pipePath = pipePath;
    this.pending = new Map();
    this.nextId = 1;
    this.buffer = Buffer.alloc(0);
    this.tools = new Map();
  }
  async connect() {
    if (this.socket && !this.socket.destroyed) return;
    if (this.connecting) return this.connecting;
    this.connecting = this._connect().finally(() => { this.connecting = null; });
    return this.connecting;
  }
  async _connect() {
    if (!this.callerThreadId) throw new Error('Configure a local caller thread before enabling the Codex connection.');
    const candidates = [process.env.CODEX_APP_TOOLS_PIPE_PATH, this.pipePath].filter(Boolean);
    // Discover only the installed desktop app's known pipe prefix. No process memory or tokens.
    try { for (const p of await fs.readdir('\\\\.\\pipe\\')) if (/^codex-app-tools-[a-f0-9-]+$/i.test(p)) candidates.push('\\\\.\\pipe\\' + p); } catch {}
    let last;
    for (const candidate of [...new Set(candidates)]) {
      try {
        const socket = await new Promise((resolve, reject) => {
          const s = net.createConnection(candidate);
          const timer = setTimeout(() => {s.destroy(); reject(new Error('Codex connection timed out'));}, 2500);
          s.once('error', e => {clearTimeout(timer); reject(e);});
          s.once('connect', () => {clearTimeout(timer); resolve(s);});
        });
        this.socket = socket; this.buffer = Buffer.alloc(0); this.pipePath = candidate;
        socket.on('data', b => this.receive(b));
        socket.on('error', e => this.disconnect(e,socket));
        socket.on('close', () => this.disconnect(new Error('Codex desktop disconnected'),socket));
        return;
      } catch(e) {last = e;}
    }
    throw new Error('Open Codex on this Windows account to connect the teams. ' + (last?.code || 'Desktop pipe unavailable.'));
  }
  receive(chunk) {
    this.buffer = Buffer.concat([this.buffer,chunk]);
    while(this.buffer.length >= 4) {
      const n = this.buffer.readUInt32LE(0);
      if(n > 8 * 1024 * 1024) {this.close(); return;}
      if(this.buffer.length < n + 4) return;
      let response;
      try {response = JSON.parse(this.buffer.subarray(4,n+4).toString('utf8'));} catch {this.close(); return;}
      this.buffer = this.buffer.subarray(n+4);
      const p = this.pending.get(Number(response.id)); if(!p) continue;
      this.pending.delete(Number(response.id)); clearTimeout(p.timer);
      if(response.error) p.reject(new Error(response.error.message)); else p.resolve(response.result);
    }
  }
  disconnect(error,socket) {
    if(socket&&socket!==this.socket)return;
    this.socket = null; this.tools.clear(); this.buffer = Buffer.alloc(0);
    for(const p of this.pending.values()) {clearTimeout(p.timer);p.reject(error);}
    this.pending.clear();
  }
  async request(method,params,timeout=15000) {
    await this.connect();
    const id = this.nextId++;
    const payload=Buffer.from(JSON.stringify({id,jsonrpc:'2.0',method,params}));
    const frame=Buffer.alloc(payload.length+4);frame.writeUInt32LE(payload.length,0);payload.copy(frame,4);
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{this.pending.delete(id);reject(new Error('Codex did not confirm the request in time. Check the destination chat before retrying.'));},timeout);
      this.pending.set(id,{resolve,reject,timer});
      this.socket.write(frame,e=>{if(e){clearTimeout(timer);this.pending.delete(id);reject(e);}});
    });
  }
  async catalogue() {
    const r = await this.request('tools/list',{threadStartKind:'all'});
    this.tools = new Map(r.tools.map(t=>[t.name,t]));
    return r.tools;
  }
  async call(name,args={}) {
    if(!this.tools.size) await this.catalogue();
    const tool=this.tools.get(name); if(!tool) throw new Error('Codex does not expose '+name+' on this installation.');
    const r=await this.request('tools/call',{arguments:args,callerSource:'codex',callId:'mcc-'+randomUUID(),hostId:'local',namespace:tool.namespace,threadId:this.callerThreadId,tool:tool.name,turnId:'mcc-user-'+randomUUID()});
    if(!r.success) {const e=new Error((r.contentItems || []).filter(x=>x.type==='inputText').map(x=>x.text).join('\n')||'Codex rejected this request.');e.rejected=true;throw e;}
    const texts=(r.contentItems || []).filter(x=>x.type==='inputText').map(x=>x.text);
    for(const text of texts) {try {return JSON.parse(text);} catch {}}
    return {message:texts.join('\n')};
  }
  close() {const s=this.socket;this.disconnect(new Error('Control center closed'));s?.destroy();}
}
module.exports={CodexBridge};
