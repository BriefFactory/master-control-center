'use strict';

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const { spawn } = require('node:child_process');

const BOLT_URL = 'http://127.0.0.1:5178';
const REPOS = Object.freeze({
  bolt: { label: 'Bolt DIY · app building workspace', directory: 'bolt.diy', url: 'https://github.com/stackblitz-labs/bolt.diy' },
  opsiforce: { label: 'Opsiforce · infrastructure platform', directory: 'opsiforce', url: 'https://github.com/SimaDevelopment/opsiforce' },
});

function probe(timeout = 1500) {
  return new Promise(resolve => {
    const request = http.get(`${BOLT_URL}/api/health`, { timeout }, response => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { if (body.length < 65536) body += chunk.slice(0, 65536 - body.length); });
      response.on('end', () => {
        try { resolve(response.statusCode === 200 && JSON.parse(body).status === 'healthy'); }
        catch { resolve(false); }
      });
      response.on('error', () => resolve(false));
    });
    request.on('timeout', () => request.destroy());
    request.on('error', () => resolve(false));
  });
}

function portFree() {
  return new Promise(resolve => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen(5178, '127.0.0.1', () => server.close(() => resolve(true)));
  });
}

class Integrations {
  constructor({ root, shell }) {
    this.root = path.resolve(root);
    this.shell = shell;
    this.child = null;
    this.starting = false;
    this.lastError = '';
  }

  receipt() {
    try { return JSON.parse(fs.readFileSync(path.join(this.root, 'data', 'integration-receipts.json'), 'utf8')); }
    catch { return { integrations: {} }; }
  }

  async snapshot() {
    const receipt = this.receipt();
    const child = this.child;
    const running = Boolean(child && child.exitCode === null && !child.killed && await probe());
    return Object.entries(REPOS).map(([id, spec]) => {
      const folder = path.join(this.root, 'vendor', spec.directory);
      const installed = fs.existsSync(path.join(folder, 'package.json'));
      const saved = receipt.integrations?.[id] || {};
      const ready = id === 'bolt' && saved.build?.passed && fs.existsSync(path.join(folder, 'build', 'client'));
      const status = id === 'opsiforce' ? (installed ? 'Needs infrastructure' : 'Source missing')
        : running ? 'Running locally' : this.starting ? 'Starting locally' : this.lastError ? 'Needs attention' : ready ? 'Ready to start' : installed ? 'Source installed' : 'Source missing';
      return {
        id, label: spec.label, status, path: folder,
        url: id === 'bolt' && running ? BOLT_URL : spec.url,
        description: id === 'bolt'
          ? 'Build apps in a separate local workspace. Open starts Bolt on this computer; choosing a model and sending prompts is up to you.'
          : 'Source installed. Its full platform needs a Linux Kubernetes stack; the platform is not running on this Windows computer.',
        detail: id === 'bolt'
          ? [saved.commit ? `Pinned source: ${saved.commit.slice(0, 12)}. MIT license.` : '', running ? `Available only at ${BOLT_URL}.` : ready ? 'Build passed. The control center can start and stop its own local process.' : saved.build?.message || 'Dependencies or build need attention.', this.lastError, 'No provider keys copied, no model requests sent, and no team chats connected automatically.'].filter(Boolean).join(' ')
          : `Pinned source: ${(saved.commit || 'unknown').slice(0, 12)}. AGPL-3.0 license. ${saved.runtime?.message || 'Kubernetes prerequisites have not been verified.'} The source folder and official guide are available.`,
      };
    });
  }

  async action({ id, action } = {}) {
    if (!Object.hasOwn(REPOS, id) || !['start', 'stop', 'open', 'folder'].includes(action)) {
      throw new Error('Choose a listed integration and a supported action.');
    }
    const spec = REPOS[id];
    if (action === 'folder') {
      const error = await this.shell.openPath(path.join(this.root, 'vendor', spec.directory));
      if (error) throw new Error('The source folder could not be opened.');
      return { ok: true, message: 'Source folder opened.' };
    }
    if (id === 'opsiforce') {
      if (action === 'open') {
        await this.shell.openExternal(spec.url);
        return { ok: true, message: 'Official Opsiforce guide opened. Its runtime still needs infrastructure.' };
      }
      return { ok: false, message: 'Opsiforce is source-installed only. Starting its cluster would require separate Linux/Kubernetes infrastructure setup.' };
    }
    if (action === 'stop') return this.stop();
    const result = await this.start();
    if (action === 'open' && result.ok) await this.shell.openExternal(BOLT_URL);
    return result;
  }

  async start() {
    if (this.starting) return { ok: false, message: 'Bolt is already starting. Please wait a moment.' };
    if (this.child && this.child.exitCode === null && !this.child.killed) {
      return { ok: await probe(), message: 'Bolt already has a local process managed by this control center.' };
    }
    const receipt = this.receipt();
    const folder = path.join(this.root, 'vendor', 'bolt.diy');
    const executable = receipt.nodePath;
    const vite = path.join(folder, 'node_modules', 'vite', 'bin', 'vite.js');
    if (!receipt.integrations?.bolt?.build?.passed || !fs.existsSync(vite) || !executable || !path.isAbsolute(executable) || !/^node(?:\.exe)?$/i.test(path.basename(executable)) || !fs.existsSync(executable)) {
      return { ok: false, message: 'Bolt needs a successful local build and a verified Node installation. See the integration report.' };
    }
    this.starting = true;
    this.lastError = '';
    try {
      if (!await portFree()) return { ok: false, message: 'Port 5178 is already occupied. That process was left untouched.' };
      const environment = {};
      for (const key of ['SystemRoot', 'SYSTEMROOT', 'WINDIR', 'PATH', 'Path', 'TEMP', 'TMP', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'HOME']) {
        if (process.env[key]) environment[key] = process.env[key];
      }
      environment.NODE_ENV = 'production';
      environment.CLOUDFLARE_CF_FETCH_ENABLED = 'false';
      environment.WRANGLER_SEND_METRICS = 'false';
      const child = spawn(executable, [vite, 'preview', '--host', '127.0.0.1', '--port', '5178', '--strictPort'], {
        cwd: folder, env: environment, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], shell: false,
      });
      this.child = child;
      const logDir = path.join(this.root, 'data', 'integration-logs');
      fs.mkdirSync(logDir, { recursive: true });
      const log = fs.createWriteStream(path.join(logDir, 'bolt.log'), { flags: 'a' });
      log.on('error', () => {});
      child.stdout.pipe(log, { end: false });
      child.stderr.pipe(log, { end: false });
      child.once('error', () => { this.lastError = 'Bolt could not start. See its local log in data/integration-logs.'; });
      child.once('close', code => {
        log.end();
        if (this.child === child) {
          this.child = null;
          if (code !== 0) this.lastError ||= 'Bolt stopped unexpectedly. See its local log in data/integration-logs.';
        }
      });
      const deadline = Date.now() + 60000;
      while (Date.now() < deadline && this.child === child && child.exitCode === null) {
        if (await probe(5000)) return { ok: true, message: `Bolt is running locally at ${BOLT_URL}.` };
        await new Promise(resolve => setTimeout(resolve, 500));
      }
      await this.stop();
      this.lastError = 'Bolt did not become ready in 60 seconds. See its local log in data/integration-logs.';
      return { ok: false, message: this.lastError };
    } finally { this.starting = false; }
  }

  async stop() {
    const child = this.child;
    if (!child || child.exitCode !== null) return { ok: true, message: 'Bolt has no process owned by this control center.' };
    this.child = null;
    if (process.platform === 'win32') {
      const stopped = await new Promise(resolve => {
        if (!Number.isInteger(child.pid) || child.pid <= 0) return resolve(true);
        const killer = spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, shell: false, stdio: 'ignore' });
        const timeout = setTimeout(() => { killer.kill(); resolve(false); }, 10000);
        killer.once('error', () => { clearTimeout(timeout); resolve(false); });
        killer.once('close', code => { clearTimeout(timeout); resolve(code === 0 || child.exitCode !== null); });
      });
      if (!stopped) {
        this.child = child;
        this.lastError = 'Bolt could not be stopped. Its local process is still tracked by this control center.';
        return { ok: false, message: this.lastError };
      }
    } else { child.kill('SIGTERM'); }
    this.lastError = '';
    return { ok: true, message: 'Stopped the Bolt process started by this control center.' };
  }
}

module.exports = { Integrations };
