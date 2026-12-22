import { spawn, execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DATA_DIR } from './db.js';
import { getSettings, VIEWPORTS, STREAM_QUALITIES } from './settings.js';

const PROFILE_DIR = join(DATA_DIR, 'browser-profile');

const BROWSER_CANDIDATES = [
  { id: 'chrome', name: 'Google Chrome', rel: 'Google\\Chrome\\Application\\chrome.exe' },
  { id: 'edge', name: 'Microsoft Edge', rel: 'Microsoft\\Edge\\Application\\msedge.exe' },
  { id: 'brave', name: 'Brave', rel: 'BraveSoftware\\Brave-Browser\\Application\\brave.exe' },
];

export function detectBrowsers() {
  const bases = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean);
  const found = [];
  for (const c of BROWSER_CANDIDATES) {
    for (const base of bases) {
      const full = join(base, c.rel);
      if (existsSync(full)) {
        found.push({ id: c.id, name: c.name, path: full });
        break;
      }
    }
  }
  return found;
}

export function normalizeUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return 'about:blank';
  if (/^(https?|about|file):/i.test(s)) return s;
  if (/^(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(s)) return `http://${s}`;
  if (/^[^\s]+\.[^\s]+$/.test(s)) return `https://${s}`;
  return `https://www.google.com/search?q=${encodeURIComponent(s)}`;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

export function buildLaunchArgs({ port, profileDir, viewport, mode = 'embedded', url = 'about:blank', platform = process.platform }) {
  const args = [
    `--remote-debugging-port=${port}`,
    '--remote-debugging-address=127.0.0.1',
    `--user-data-dir=${profileDir}`,
    `--window-size=${viewport.width},${viewport.height}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-features=Translate',
  ];
  if (platform === 'win32') args.push('--do-not-de-elevate');
  if (mode === 'embedded') args.push('--headless=new');
  args.push(normalizeUrl(url));
  return args;
}

function killPid(pid) {
  if (!pid) return;
  if (process.platform === 'win32') execFile('taskkill', ['/pid', String(pid), '/T', '/F'], () => {});
  else try { process.kill(pid, 'SIGKILL'); } catch {}
}

function killOrphanProfile(profileDir) {
  if (process.platform !== 'win32' || !existsSync(join(profileDir, 'lockfile'))) {
    return Promise.resolve(false);
  }
  const escaped = profileDir.replace(/'/g, "''").replace(/\\/g, '\\\\');
  const script = `Get-CimInstance Win32_Process -Filter "CommandLine LIKE '%--user-data-dir=%${escaped}%' AND NOT CommandLine LIKE '%--type=%'" -ErrorAction SilentlyContinue | ForEach-Object { $_.ProcessId }`;
  return new Promise(resolve => {
    execFile('powershell.exe', ['-NoProfile', '-Command', script], { windowsHide: true, timeout: 5000 }, async (err, stdout) => {
      if (err || !stdout) return resolve(false);
      const pids = stdout.split(/\r?\n/).map(s => Number(s.trim())).filter(n => Number.isInteger(n) && n > 0);
      if (!pids.length) return resolve(false);
      for (const pid of pids) killPid(pid);
      await sleep(350);
      resolve(true);
    });
  });
}

const KEY_DEFS = {
  Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
  Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
  Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
  Backspace: { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 },
  Delete: { key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 },
  PageUp: { key: 'PageUp', code: 'PageUp', windowsVirtualKeyCode: 33 },
  PageDown: { key: 'PageDown', code: 'PageDown', windowsVirtualKeyCode: 34 },
  Home: { key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 },
  End: { key: 'End', code: 'End', windowsVirtualKeyCode: 35 },
  Space: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' },
};

const SNAPSHOT_SCRIPT = `(() => {
  const MAX_REFS = 100;
  const sel = 'a[href], button, input, textarea, select, [role="button"], [role="link"], [role="textbox"], [role="tab"], [role="menuitem"], [contenteditable="true"]';
  const els = [...document.querySelectorAll(sel)];
  const clip = (t, n) => String(t || '').replace(/\\s+/g, ' ').trim().slice(0, n);
  const labelOf = el => {
    const aria = el.getAttribute('aria-label');
    if (aria) return clip(aria, 80);
    const by = el.getAttribute('aria-labelledby');
    if (by) {
      const t = clip(by.split(/\\s+/).map(i => document.getElementById(i)?.innerText || '').join(' '), 80);
      if (t) return t;
    }
    if (el.labels && el.labels.length) return clip([...el.labels].map(l => l.innerText).join(' '), 80);
    return clip(el.getAttribute('placeholder') || el.getAttribute('title') || '', 80);
  };
  const items = [];
  let idx = 0;
  for (const el of els) {
    if (idx >= MAX_REFS) break;
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || '').toLowerCase();
    const isFile = tag === 'input' && type === 'file';
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    const hidden = rect.width < 2 || rect.height < 2 || style.visibility === 'hidden' || style.display === 'none';
    if (hidden && !isFile) continue; // campo de arquivo escondido continua na lista: é por ele que o upload acontece
    const ref = 'e' + (++idx);
    el.setAttribute('data-hub-ref', ref);
    const role = el.getAttribute('role') || '';
    const isButtonInput = tag === 'input' && ['submit', 'button', 'reset'].includes(type);
    const isField = (tag === 'input' || tag === 'textarea' || tag === 'select') && !isButtonInput;
    const label = isButtonInput ? clip(el.value, 80) : isField ? labelOf(el) : clip(el.getAttribute('aria-label') || el.getAttribute('title') || el.innerText, 80);
    const desc = tag + (type ? '[' + type + ']' : role ? '[' + role + ']' : '');
    const flags = [];
    if (isField) {
      if (el.required || el.getAttribute('aria-required') === 'true') flags.push('obrigatório');
      if (el.disabled) flags.push('desativado');
      if (type === 'checkbox' || type === 'radio') flags.push(el.checked ? 'marcado' : 'desmarcado');
      else if (isFile) flags.push('arquivo=' + (el.files && el.files.length ? [...el.files].map(f => f.name).join(',') : 'nenhum') + (hidden ? ' (campo escondido)' : ''));
      else if (tag === 'select') {
        const cur = el.selectedOptions[0];
        flags.push('valor="' + clip(cur ? cur.text : '', 60) + '"');
        flags.push('opções=[' + [...el.options].slice(0, 15).map(o => clip(o.text, 40)).join(' | ') + ']');
      } else if (type === 'password') flags.push(el.value ? 'valor=(preenchido)' : 'valor=(vazio)');
      else flags.push('valor="' + clip(el.value, 60) + '"');
    }
    items.push('[' + ref + '] ' + desc + (label ? ' "' + label + '"' : '') + (flags.length ? ' ' + flags.join(' ') : ''));
  }
  const text = (document.body?.innerText || '').replace(/\\n{3,}/g, '\\n\\n').trim().slice(0, 3500);
  return {
    url: location.href,
    title: document.title || '',
    elements: items,
    text,
  };
})()`;

const sleep = ms => new Promise(r => setTimeout(r, ms));

class BrowserManager {
  constructor() {
    this.proc = null;
    this.port = null;
    this.ws = null;
    this.nextId = 0;
    this.pending = new Map();
    this.subscribers = new Set(); // fn(event, data)
    this.starting = null;
    this.tempProfile = null;
    this.state = {
      running: false,
      mode: 'embedded',
      browserName: null,
      url: 'about:blank',
      title: '',
      loading: false,
      viewport: { width: 1280, height: 800 },
      aiActive: false,
      currentAction: null,
      history: [],
    };
    this.lastFrame = null;
    this.aiTimer = null;
    this.consoleErrors = [];
    this.networkErrors = [];
    this._requests = new Map();
  }

  subscribe(fn) {
    this.subscribers.add(fn);
    return () => this.subscribers.delete(fn);
  }

  broadcast(event, data) {
    for (const fn of this.subscribers) {
      try { fn(event, data); } catch {}
    }
  }

  getStatus() {
    return {
      ...this.state,
      hasFrame: Boolean(this.lastFrame),
      detected: detectBrowsers().map(({ id, name }) => ({ id, name })),
    };
  }

  markAction(label, detail = '', opts = {}) {
    const entry = {
      label,
      detail: String(detail || '').slice(0, 140),
      url: this.state.url,
      x: opts.x ?? null,
      y: opts.y ?? null,
      byAi: opts.byAi !== false,
      ts: Date.now(),
    };
    this.state.currentAction = entry;
    if (entry.byAi) {
      this.state.aiActive = true;
      clearTimeout(this.aiTimer);
      this.aiTimer = setTimeout(() => {
        this.state.aiActive = false;
        this.state.currentAction = null;
        this.broadcast('state', this.getStatus());
      }, 4500);
    }
    this.state.history = [entry, ...this.state.history].slice(0, 30);
    this.broadcast('action', entry);
    this.broadcast('state', this.getStatus());
  }

  async ensureStarted(opts = {}) {
    if (this.state.running && this.ws?.readyState === 1) return this.getStatus();
    if (this.starting) return this.starting;
    this.starting = this._start(opts).finally(() => { this.starting = null; });
    return this.starting;
  }

  async _start(opts = {}) {
    const settings = await getSettings();
    const cfg = settings.browser;
    const detected = detectBrowsers();
    if (!detected.length) {
      throw new Error('Nenhum navegador Chromium encontrado (Chrome, Edge ou Brave).');
    }
    const chosen = (cfg.executable !== 'auto' && detected.find(b => b.id === cfg.executable)) || detected[0];
    const mode = opts.mode || cfg.mode || 'embedded';
    const vp = VIEWPORTS[cfg.viewport] || VIEWPORTS.desktop;
    const qual = STREAM_QUALITIES[cfg.quality] || STREAM_QUALITIES.balanced;

    const port = await getFreePort();
    let profileDir;
    if (cfg.persistProfile) {
      profileDir = PROFILE_DIR;
      this.tempProfile = null;
      await mkdir(profileDir, { recursive: true });
      await killOrphanProfile(profileDir);
    } else {
      profileDir = join(tmpdir(), `aquinos-hub-browser-${Date.now()}`);
      this.tempProfile = profileDir;
      await mkdir(profileDir, { recursive: true });
    }

    const args = buildLaunchArgs({ port, profileDir, viewport: vp, mode, url: opts.url || 'about:blank' });

    const proc = spawn(chosen.path, args, { windowsHide: true, stdio: 'ignore' });
    this.proc = proc;
    this.port = port;
    proc.on('exit', () => {
      if (this.proc === proc) this._resetState();
    });

    const target = await this._waitForTarget(port, 12000);
    await this._connectWs(target.webSocketDebuggerUrl);

    this.state.running = true;
    this.state.mode = mode;
    this.state.browserName = chosen.name;
    this.state.viewport = { width: vp.width, height: vp.height };
    this.state.url = target.url || 'about:blank';
    this.state.title = target.title || '';

    await this.cdp('Page.enable');
    await this.cdp('Runtime.enable');
    await this.cdp('Network.enable').catch(() => {});
    await this.cdp('Emulation.setDeviceMetricsOverride', {
      width: vp.width,
      height: vp.height,
      deviceScaleFactor: 1,
      mobile: cfg.viewport === 'mobile',
    });
    await this.cdp('Page.startScreencast', {
      format: 'jpeg',
      quality: qual.quality,
      maxWidth: vp.width,
      maxHeight: vp.height,
      everyNthFrame: qual.everyNthFrame,
    });

    this.broadcast('state', this.getStatus());
    // Captura frame inicial para a tela não ficar preta em about:blank
    this._captureOnce().catch(() => {});
    return this.getStatus();
  }

  async _waitForTarget(port, timeoutMs) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (!this.proc || this.proc.exitCode !== null) {
        throw new Error('O navegador encerrou antes de iniciar o protocolo de depuração.');
      }
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json/list`);
        if (res.ok) {
          const list = await res.json();
          const page = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
          if (page) return page;
        }
      } catch {}
      await sleep(200);
    }
    throw new Error('Tempo esgotado aguardando o navegador iniciar.');
  }

  _connectWs(url) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      this.ws = ws;
      ws.addEventListener('open', () => resolve());
      ws.addEventListener('error', err => reject(new Error(err?.message || 'Erro ao conectar no CDP')));
      ws.addEventListener('close', () => {
        for (const p of this.pending.values()) p.reject(new Error('Conexão com o navegador encerrada'));
        this.pending.clear();
        if (this.ws === ws) this._resetState();
      });
      ws.addEventListener('message', ev => {
        let msg;
        try { msg = JSON.parse(String(ev.data)); } catch { return; }
        if (msg.id != null) {
          const p = this.pending.get(msg.id);
          if (!p) return;
          this.pending.delete(msg.id);
          if (msg.error) p.reject(new Error(msg.error.message || 'Erro CDP'));
          else p.resolve(msg.result);
          return;
        }
        this._onCdpEvent(msg.method, msg.params || {});
      });
    });
  }

  _onCdpEvent(method, params) {
    if (method === 'Page.screencastFrame') {
      this.cdp('Page.screencastFrameAck', { sessionId: params.sessionId }).catch(() => {});
      const frame = {
        data: params.data,
        width: params.metadata?.deviceWidth || this.state.viewport.width,
        height: params.metadata?.deviceHeight || this.state.viewport.height,
        ts: Date.now(),
      };
      this.lastFrame = frame;
      this.broadcast('frame', frame);
      return;
    }
    if (method === 'Page.frameStartedLoading') {
      this.state.loading = true;
      this.broadcast('state', this.getStatus());
    } else if (method === 'Page.frameStoppedLoading' || method === 'Page.loadEventFired') {
      this.state.loading = false;
      this._refreshTitle().catch(() => {});
    } else if (method === 'Page.frameNavigated' && !params.frame?.parentId) {
      this.state.url = params.frame.url || this.state.url;
      this.consoleErrors = [];
      this.networkErrors = [];
      this._requests.clear();
      this.broadcast('state', this.getStatus());
    } else if (method === 'Runtime.consoleAPICalled') {
      const level = params.type;
      if (level === 'error' || level === 'warning') {
        const text = (params.args || [])
          .map(a => a.value != null ? String(a.value) : (a.description || a.type || ''))
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 240);
        if (text) {
          this.consoleErrors.push({ level, text, ts: Date.now() });
          if (this.consoleErrors.length > 25) this.consoleErrors.shift();
        }
      }
    } else if (method === 'Runtime.exceptionThrown') {
      const d = params.exceptionDetails || {};
      const text = (d.exception?.description || d.text || 'Exceção não tratada').replace(/\s+/g, ' ').trim().slice(0, 240);
      this.consoleErrors.push({ level: 'exception', text, ts: Date.now() });
      if (this.consoleErrors.length > 25) this.consoleErrors.shift();
    } else if (method === 'Network.requestWillBeSent') {
      if (params.requestId && params.request?.url) {
        this._requests.set(params.requestId, { url: params.request.url, method: params.request.method || 'GET' });
        if (this._requests.size > 200) {
          const firstKey = this._requests.keys().next().value;
          this._requests.delete(firstKey);
        }
      }
    } else if (method === 'Network.responseReceived') {
      const status = params.response?.status;
      if (status >= 400) {
        const reqInfo = this._requests.get(params.requestId);
        const url = String(params.response?.url || reqInfo?.url || '').slice(0, 180);
        this.networkErrors.push({
          method: reqInfo?.method || 'GET',
          status,
          url,
          ts: Date.now(),
        });
        if (this.networkErrors.length > 25) this.networkErrors.shift();
      }
    } else if (method === 'Network.loadingFailed') {
      if (!params.canceled) {
        const reqInfo = this._requests.get(params.requestId);
        const url = String(reqInfo?.url || '').slice(0, 180);
        this.networkErrors.push({
          method: reqInfo?.method || 'GET',
          status: 0,
          error: String(params.errorText || 'falha de rede').slice(0, 100),
          url,
          ts: Date.now(),
        });
        if (this.networkErrors.length > 25) this.networkErrors.shift();
      }
    }
  }

  async _refreshTitle() {
    if (!this.state.running || this.ws?.readyState !== 1) return;
    try {
      const res = await this.cdp('Runtime.evaluate', { expression: '({ title: document.title, url: location.href })', returnByValue: true });
      const val = res?.result?.value;
      if (val) {
        this.state.title = val.title || '';
        this.state.url = val.url || this.state.url;
        this.broadcast('state', this.getStatus());
      }
    } catch {}
  }

  async _captureOnce() {
    if (!this.state.running || this.ws?.readyState !== 1) return null;
    const res = await this.cdp('Page.captureScreenshot', { format: 'jpeg', quality: 72 });
    if (res?.data) {
      this.lastFrame = {
        data: res.data,
        width: this.state.viewport.width,
        height: this.state.viewport.height,
        ts: Date.now(),
      };
      this.broadcast('frame', this.lastFrame);
      return res.data;
    }
    return null;
  }

  cdp(method, params = {}, timeoutMs = 15000) {
    if (!this.ws || this.ws.readyState !== 1) return Promise.reject(new Error('Navegador não está conectado'));
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timeout em ${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: v => { clearTimeout(timer); resolve(v); },
        reject: e => { clearTimeout(timer); reject(e); },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  _resetState() {
    clearTimeout(this.aiTimer);
    this.proc = null;
    this.port = null;
    this.ws = null;
    this.lastFrame = null;
    this.consoleErrors = [];
    this.networkErrors = [];
    this._requests.clear();
    this.state.running = false;
    this.state.loading = false;
    this.state.aiActive = false;
    this.state.currentAction = null;
    this.broadcast('state', this.getStatus());
    if (this.tempProfile) {
      const dir = this.tempProfile;
      this.tempProfile = null;
      rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }

  async stop() {
    const pid = this.proc?.pid;
    try { this.ws?.close(); } catch {}
    if (pid) killPid(pid);
    this._resetState();
    return this.getStatus();
  }

  async clearProfile() {
    await this.stop();
    await sleep(300);
    await rm(PROFILE_DIR, { recursive: true, force: true });
    return { ok: true };
  }

  async navigate(rawUrl, { byAi = true } = {}) {
    await this.ensureStarted();
    const url = normalizeUrl(rawUrl);
    this.markAction('Abrindo página', url, { byAi });
    this.state.loading = true;
    this.broadcast('state', this.getStatus());
    await this.cdp('Page.navigate', { url });
    // Aguarda carregamento básico (até 8s)
    const start = Date.now();
    await sleep(400);
    while (this.state.loading && Date.now() - start < 8000) await sleep(200);
    await this._refreshTitle();
    await this._captureOnce().catch(() => {});
    return this.snapshot({ byAi: false, silent: true });
  }

  async snapshot({ byAi = true, silent = false } = {}) {
    await this.ensureStarted();
    if (!silent) this.markAction('Inspecionando página', this.state.url, { byAi });
    const res = await this.cdp('Runtime.evaluate', { expression: SNAPSHOT_SCRIPT, returnByValue: true });
    const val = res?.result?.value || { url: this.state.url, title: this.state.title, elements: [], text: '' };
    this.state.url = val.url || this.state.url;
    this.state.title = val.title || this.state.title;
    this.broadcast('state', this.getStatus());
    return {
      ...val,
      consoleErrors: this.consoleErrors.slice(-15),
      networkErrors: this.networkErrors.slice(-15),
    };
  }

  async _resolvePoint({ ref, selector, x, y }) {
    if (typeof x === 'number' && typeof y === 'number') return { x, y, label: `(${Math.round(x)}, ${Math.round(y)})` };
    const sel = ref ? `[data-hub-ref="${String(ref).replace(/"/g, '')}"]` : selector;
    if (!sel) throw new Error('Informe ref, selector ou coordenadas x/y');
    const expr = `(() => {
      const el = document.querySelector(${JSON.stringify(sel)});
      if (!el) return null;
      el.scrollIntoView({ block: 'center', inline: 'center' });
      const r = el.getBoundingClientRect();
      const label = (el.getAttribute('aria-label') || el.innerText || el.getAttribute('placeholder') || el.tagName).replace(/\\s+/g, ' ').trim().slice(0, 60);
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, label };
    })()`;
    const res = await this.cdp('Runtime.evaluate', { expression: expr, returnByValue: true });
    const pt = res?.result?.value;
    if (!pt) throw new Error(`Elemento não encontrado: ${ref || selector}`);
    return pt;
  }

  async click({ ref, selector, x, y, button = 'left' }, { byAi = true } = {}) {
    await this.ensureStarted();
    const pt = await this._resolvePoint({ ref, selector, x, y });
    this.markAction('Clicando', pt.label || ref || selector, { byAi, x: pt.x, y: pt.y });
    await this.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y });
    await this.cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button, clickCount: 1 });
    await this.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button, clickCount: 1 });
    await sleep(300);
    await this._refreshTitle();
    await this._captureOnce().catch(() => {});
    return { ok: true, x: Math.round(pt.x), y: Math.round(pt.y), label: pt.label, url: this.state.url, title: this.state.title };
  }

  async type({ ref, selector, text = '', clear = false, pressEnter = false }, { byAi = true } = {}) {
    await this.ensureStarted();
    let pt = null;
    if (ref || selector) {
      pt = await this._resolvePoint({ ref, selector });
      await this.cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
      await this.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
    }
    this.markAction('Digitando', String(text).slice(0, 50), { byAi, x: pt?.x, y: pt?.y });
    if (clear) {
      await this.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'a', code: 'KeyA', modifiers: 2, windowsVirtualKeyCode: 65 });
      await this.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', modifiers: 2, windowsVirtualKeyCode: 65 });
      await this.pressKey('Backspace', { byAi: false, silent: true });
    }
    if (text) await this.cdp('Input.insertText', { text: String(text) });
    if (pressEnter) await this.pressKey('Enter', { byAi: false, silent: true });
    await sleep(250);
    await this._captureOnce().catch(() => {});
    return { ok: true, url: this.state.url, title: this.state.title };
  }

  async pressKey(key, { byAi = true, silent = false } = {}) {
    await this.ensureStarted();
    if (!silent) this.markAction('Tecla', key, { byAi });
    const def = KEY_DEFS[key] || { key: String(key), text: String(key).length === 1 ? String(key) : undefined };
    await this.cdp('Input.dispatchKeyEvent', { type: def.text ? 'keyDown' : 'rawKeyDown', ...def });
    await this.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: def.key, code: def.code, windowsVirtualKeyCode: def.windowsVirtualKeyCode });
    await sleep(150);
    return { ok: true };
  }

  async scroll({ direction = 'down', amount = 500, x, y }, { byAi = true } = {}) {
    await this.ensureStarted();
    const px = x ?? this.state.viewport.width / 2;
    const py = y ?? this.state.viewport.height / 2;
    const dy = direction === 'up' ? -Math.abs(amount) : Math.abs(amount);
    this.markAction('Rolando página', direction === 'up' ? 'para cima' : 'para baixo', { byAi });
    await this.cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: px, y: py, deltaX: 0, deltaY: dy });
    await sleep(200);
    await this._captureOnce().catch(() => {});
    return { ok: true };
  }

  async back({ byAi = true } = {}) {
    await this.ensureStarted();
    const { currentIndex, entries } = await this.cdp('Page.getNavigationHistory');
    if (currentIndex > 0) {
      this.markAction('Voltando', entries[currentIndex - 1].url, { byAi });
      await this.cdp('Page.navigateToHistoryEntry', { entryId: entries[currentIndex - 1].id });
      await sleep(400);
      await this._refreshTitle();
    }
    return { ok: true, url: this.state.url, title: this.state.title };
  }

  async forward({ byAi = false } = {}) {
    await this.ensureStarted();
    const { currentIndex, entries } = await this.cdp('Page.getNavigationHistory');
    if (currentIndex < entries.length - 1) {
      this.markAction('Avançando', entries[currentIndex + 1].url, { byAi });
      await this.cdp('Page.navigateToHistoryEntry', { entryId: entries[currentIndex + 1].id });
      await sleep(400);
      await this._refreshTitle();
    }
    return { ok: true, url: this.state.url, title: this.state.title };
  }

  async reload({ byAi = false } = {}) {
    await this.ensureStarted();
    this.markAction('Recarregando', this.state.url, { byAi });
    await this.cdp('Page.reload');
    await sleep(500);
    await this._refreshTitle();
    return { ok: true, url: this.state.url, title: this.state.title };
  }

  async screenshot({ byAi = true } = {}) {
    await this.ensureStarted();
    this.markAction('Capturando tela', this.state.url, { byAi });
    const data = await this._captureOnce();
    return { data, mimeType: 'image/jpeg', url: this.state.url, title: this.state.title };
  }

  async wait({ ms = 1000, selector, text }, { byAi = true } = {}) {
    await this.ensureStarted();
    const limit = Math.min(Math.max(Number(ms) || 1000, 100), 15000);
    this.markAction('Aguardando', selector || text || `${limit}ms`, { byAi });
    if (!selector && !text) {
      await sleep(limit);
      return { ok: true };
    }
    const start = Date.now();
    while (Date.now() - start < limit) {
      const expr = selector
        ? `Boolean(document.querySelector(${JSON.stringify(selector)}))`
        : `(document.body?.innerText || '').includes(${JSON.stringify(text)})`;
      const res = await this.cdp('Runtime.evaluate', { expression: expr, returnByValue: true });
      if (res?.result?.value) return { ok: true, found: true };
      await sleep(250);
    }
    return { ok: false, found: false };
  }

  // PDF de um HTML numa aba temporária (a página que o usuário vê não muda). Sem scripts e sem rede: o HTML não lê arquivo
  // local nem carrega nada de fora; imagens precisam estar embutidas (data:).
  async printPdf(html, { byAi = true } = {}) {
    await this.ensureStarted();
    this.markAction('Gerando PDF', '', { byAi });
    const base = `http://127.0.0.1:${this.port}`;
    const tab = await (await fetch(`${base}/json/new?about:blank`, { method: 'PUT' })).json();
    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((ok, no) => { ws.addEventListener('open', ok); ws.addEventListener('error', () => no(new Error('Não consegui abrir a aba do PDF'))); });
    let n = 0;
    const pending = new Map();
    ws.addEventListener('message', ev => {
      const m = JSON.parse(String(ev.data));
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result);
    });
    const rpc = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++n;
      const t = setTimeout(() => { pending.delete(id); reject(new Error(`Timeout em ${method}`)); }, 30000);
      pending.set(id, { resolve: v => { clearTimeout(t); resolve(v); }, reject: e => { clearTimeout(t); reject(e); } });
      ws.send(JSON.stringify({ id, method, params }));
    });
    try {
      await rpc('Emulation.setScriptExecutionDisabled', { value: true });
      await rpc('Network.enable');
      await rpc('Network.setBlockedURLs', { urls: ['http://*', 'https://*', 'file://*', 'ftp://*', 'ws://*', 'wss://*'] });
      await rpc('Page.enable');
      const { frameTree } = await rpc('Page.getFrameTree');
      await rpc('Page.setDocumentContent', { frameId: frameTree.frame.id, html: String(html) });
      await sleep(400); // imagens data: e fontes do sistema assentam
      const { data } = await rpc('Page.printToPDF', { printBackground: true, preferCSSPageSize: true, paperWidth: 8.27, paperHeight: 11.69, marginTop: 0.4, marginBottom: 0.4, marginLeft: 0.4, marginRight: 0.4 });
      return Buffer.from(data, 'base64');
    } finally {
      try { ws.close(); } catch {}
      fetch(`${base}/json/close/${tab.id}`).catch(() => {});
    }
  }

  _selector({ ref, selector }) {
    const sel = ref ? '[data-hub-ref="' + String(ref).replace(/"/g, '') + '"]' : selector;
    if (!sel) throw new Error('Informe ref ou selector');
    return sel;
  }

  async select({ ref, selector, value, label }, { byAi = true } = {}) {
    await this.ensureStarted();
    const sel = this._selector({ ref, selector });
    const want = String(label ?? value ?? '').trim().toLowerCase();
    if (!want) throw new Error('Informe value ou label da opção');
    this.markAction('Escolhendo opção', want, { byAi });
    const expr = '(() => {' +
      'const el = document.querySelector(' + JSON.stringify(sel) + ');' +
      "if (!el || el.tagName !== 'SELECT') return { error: 'elemento não é um <select>' };" +
      'const opts = [...el.options];' +
      'let j = opts.findIndex(o => o.value.toLowerCase() === ' + JSON.stringify(want) + ' || o.text.trim().toLowerCase() === ' + JSON.stringify(want) + ');' +
      'if (j < 0) j = opts.findIndex(o => o.text.trim().toLowerCase().includes(' + JSON.stringify(want) + '));' +
      "if (j < 0) return { error: 'opção não encontrada', options: opts.map(o => o.text.trim()).slice(0, 30) };" +
      "if (opts[j].disabled) return { error: 'opção desativada' };" +
      'el.selectedIndex = j;' +
      "el.dispatchEvent(new Event('input', { bubbles: true }));" +
      "el.dispatchEvent(new Event('change', { bubbles: true }));" +
      'return { selected: opts[j].text.trim() };' +
      '})()';
    const res = await this.cdp('Runtime.evaluate', { expression: expr, returnByValue: true });
    const val = res?.result?.value;
    if (!val) throw new Error('Elemento não encontrado: ' + (ref || selector));
    if (val.error) throw new Error(val.error + (val.options ? ': ' + val.options.join(' | ') : ''));
    return { ok: true, ...val };
  }

  // Quem chama já validou os caminhos e obteve a aprovação do usuário (server.js).
  async uploadFiles({ ref, selector, files }, { byAi = true } = {}) {
    await this.ensureStarted();
    const sel = this._selector({ ref, selector });
    this.markAction('Anexando arquivo', files.map(f => f.split(/[\\/]/).pop()).join(', '), { byAi });
    const found = await this.cdp('Runtime.evaluate', { expression: 'document.querySelector(' + JSON.stringify(sel) + ')', returnByValue: false });
    const objectId = found?.result?.objectId;
    if (!objectId) throw new Error('Elemento não encontrado: ' + (ref || selector));
    const check = await this.cdp('Runtime.callFunctionOn', { objectId, returnByValue: true,
      functionDeclaration: "function () { return this.tagName === 'INPUT' && this.type === 'file' ? { multiple: this.multiple } : null; }" });
    const info = check?.result?.value;
    if (!info) throw new Error('Elemento não é um campo de arquivo (input type=file)');
    if (files.length > 1 && !info.multiple) throw new Error('Este campo aceita só um arquivo');
    await this.cdp('DOM.setFileInputFiles', { objectId, files });
    return { ok: true, attached: files.map(f => f.split(/[\\/]/).pop()) };
  }

  async evaluate(expression, { byAi = true } = {}) {
    await this.ensureStarted();
    this.markAction('Executando script', String(expression).slice(0, 60), { byAi });
    const res = await this.cdp('Runtime.evaluate', { expression: String(expression), returnByValue: true, awaitPromise: true });
    if (res?.exceptionDetails) throw new Error(res.exceptionDetails.text || 'Erro ao executar script');
    const val = res?.result?.value;
    const text = typeof val === 'string' ? val : JSON.stringify(val ?? null);
    return { result: String(text).slice(0, 4000) };
  }
}

export const browser = new BrowserManager();

const cleanup = () => { browser.stop().catch(() => {}); };
process.on('exit', cleanup);
process.on('SIGINT', () => { cleanup(); process.exit(0); });
process.on('SIGTERM', () => { cleanup(); process.exit(0); });
