import { existsSync } from 'node:fs';
import { readFile, writeFile, readdir, stat, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { DATA_DIR } from './db.js';
import { getCliStatus } from './models.js';

const SETTINGS_FILE = join(DATA_DIR, 'settings.json');

export const VIEWPORTS = {
  desktop: { id: 'desktop', name: 'Desktop (1280×800)', width: 1280, height: 800 },
  compact: { id: 'compact', name: 'Compacto (1024×720)', width: 1024, height: 720 },
  mobile: { id: 'mobile', name: 'Celular (390×844)', width: 390, height: 844 },
};

export const STREAM_QUALITIES = {
  low: { id: 'low', name: 'Econômica', quality: 55, everyNthFrame: 3 },
  balanced: { id: 'balanced', name: 'Equilibrada', quality: 72, everyNthFrame: 2 },
  high: { id: 'high', name: 'Alta', quality: 86, everyNthFrame: 1 },
};

export const DEFAULT_SETTINGS = {
  general: {
    userName: 'João',
    theme: 'dark', // 'system' | 'dark' | 'light'
    density: 'normal', // 'normal' | 'compact'
    fontSize: 'medium', // 'small' | 'medium' | 'large'
    sendKey: 'enter', // 'enter' | 'ctrl-enter'
    defaultAi: 'claude',
    defaultMode: 'default',
    defaultEffort: 'medium',
  },
  browser: {
    enabled: true,
    autoOpenPanel: true,
    mode: 'embedded', // 'embedded' (headless) | 'window' (headed)
    executable: 'auto', // 'auto' | 'chrome' | 'edge' | 'brave'
    viewport: 'desktop',
    quality: 'balanced',
    persistProfile: true,
    autoAllowRead: true, // permite leitura (snapshot/screenshot/scroll) sem pedir aprovação toda vez
  },
  agent: {
    systemPrompt: '',
    showTokens: true,
    claudeAiConnectors: false, // conectores da conta claude.ai custam ~15 mil tokens por chamada
    webSearch: { claude: true, gemini: true, chatgpt: true }, // pesquisa na web por CLI
  },
  voice: {
    replacements: [],
  },
  remote: {
    enabled: false,
    token: '',
  },
  slashCommands: [],
};

const pick = (val, allowed, fallback) => (allowed.includes(val) ? val : fallback);
const bool = (val, fallback) => (typeof val === 'boolean' ? val : fallback);
const str = (val, fallback, max = 4000) => (typeof val === 'string' ? val.slice(0, max) : fallback);

export function normalizeSlashCommands(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const slug = String(item.cmd || '').trim().replace(/^\/+/, '').toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (!slug || slug.length > 32) continue;
    const cmd = `/${slug}`;
    if (seen.has(cmd)) continue;
    const template = String(item.template || '').slice(0, 4000);
    if (!template.trim()) continue;
    seen.add(cmd);
    out.push({
      cmd,
      desc: String(item.desc || '').trim().slice(0, 120) || 'Prompt personalizado',
      template,
    });
    if (out.length >= 50) break;
  }
  return out;
}

export function normalizeVoiceReplacements(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const from = String(item.from || '').trim().slice(0, 80);
    const to = String(item.to || '').trim().slice(0, 80);
    if (!from || !to) continue;
    const key = from.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ from, to });
    if (out.length >= 80) break;
  }
  return out;
}

export function normalizeSettings(raw = {}) {
  const g = raw?.general || {};
  const b = raw?.browser || {};
  const a = raw?.agent || {};
  const v = raw?.voice || {};
  const r = raw?.remote || {};
  return {
    general: {
      userName: str(g.userName, DEFAULT_SETTINGS.general.userName, 60).trim() || DEFAULT_SETTINGS.general.userName,
      theme: pick(g.theme, ['system', 'dark', 'light'], DEFAULT_SETTINGS.general.theme),
      density: pick(g.density, ['normal', 'compact'], DEFAULT_SETTINGS.general.density),
      fontSize: pick(g.fontSize, ['small', 'medium', 'large'], DEFAULT_SETTINGS.general.fontSize),
      sendKey: pick(g.sendKey, ['enter', 'ctrl-enter'], DEFAULT_SETTINGS.general.sendKey),
      defaultAi: pick(g.defaultAi, ['claude', 'gemini', 'chatgpt'], DEFAULT_SETTINGS.general.defaultAi),
      defaultMode: pick(g.defaultMode, ['default', 'acceptEdits', 'turbo', 'plan'], DEFAULT_SETTINGS.general.defaultMode),
      defaultEffort: pick(g.defaultEffort, ['low', 'medium', 'high', 'xhigh'], DEFAULT_SETTINGS.general.defaultEffort),
    },
    browser: {
      enabled: bool(b.enabled, DEFAULT_SETTINGS.browser.enabled),
      autoOpenPanel: bool(b.autoOpenPanel, DEFAULT_SETTINGS.browser.autoOpenPanel),
      mode: pick(b.mode, ['embedded', 'window'], DEFAULT_SETTINGS.browser.mode),
      executable: pick(b.executable, ['auto', 'chrome', 'edge', 'brave'], DEFAULT_SETTINGS.browser.executable),
      viewport: pick(b.viewport, Object.keys(VIEWPORTS), DEFAULT_SETTINGS.browser.viewport),
      quality: pick(b.quality, Object.keys(STREAM_QUALITIES), DEFAULT_SETTINGS.browser.quality),
      persistProfile: bool(b.persistProfile, DEFAULT_SETTINGS.browser.persistProfile),
      autoAllowRead: bool(b.autoAllowRead, DEFAULT_SETTINGS.browser.autoAllowRead),
    },
    agent: {
      systemPrompt: str(a.systemPrompt, DEFAULT_SETTINGS.agent.systemPrompt, 4000),
      showTokens: bool(a.showTokens, DEFAULT_SETTINGS.agent.showTokens),
      claudeAiConnectors: bool(a.claudeAiConnectors, DEFAULT_SETTINGS.agent.claudeAiConnectors),
      webSearch: Object.fromEntries(Object.keys(DEFAULT_SETTINGS.agent.webSearch).map(k => [k, bool(a.webSearch?.[k], true)])),
    },
    voice: {
      replacements: normalizeVoiceReplacements(v.replacements),
    },
    remote: {
      enabled: bool(r.enabled, DEFAULT_SETTINGS.remote.enabled),
      token: str(r.token, DEFAULT_SETTINGS.remote.token, 128).trim(),
    },
    slashCommands: normalizeSlashCommands(raw?.slashCommands),
  };
}

let cached = null;

export async function getSettings() {
  if (cached) return cached;
  try {
    const raw = JSON.parse(await readFile(SETTINGS_FILE, 'utf8'));
    cached = normalizeSettings(raw);
  } catch {
    cached = normalizeSettings({});
  }
  return cached;
}

export async function updateSettings(patch = {}) {
  const cur = await getSettings();
  const merged = normalizeSettings({
    general: { ...cur.general, ...(patch.general || {}) },
    browser: { ...cur.browser, ...(patch.browser || {}) },
    agent: { ...cur.agent, ...(patch.agent || {}) },
    voice: { ...cur.voice, ...(patch.voice || {}) },
    remote: { ...cur.remote, ...(patch.remote || {}) },
    slashCommands: patch.slashCommands !== undefined ? patch.slashCommands : cur.slashCommands,
  });
  cached = merged;
  await writeFile(SETTINGS_FILE, JSON.stringify(merged, null, 2), 'utf8');
  return merged;
}

async function dirSize(dir) {
  let total = 0;
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const e of entries) {
      const full = join(dir, e.name);
      if (e.isDirectory()) total += await dirSize(full);
      else total += (await stat(full).catch(() => ({ size: 0 }))).size;
    }
  } catch {}
  return total;
}

export async function getSystemInfo(browserStatus) {
  const dbSize = (await stat(join(DATA_DIR, 'hub.db')).catch(() => ({ size: 0 }))).size;
  const uploadsSize = await dirSize(join(DATA_DIR, 'uploads'));
  const profileSize = await dirSize(join(DATA_DIR, 'browser-profile'));
  const appProfileSize = await dirSize(join(DATA_DIR, 'navegador'));
  return {
    node: process.version,
    platform: process.platform,
    dataDir: DATA_DIR,
    clis: getCliStatus(),
    browsers: browserStatus?.detected || [],
    storage: {
      dbBytes: dbSize,
      uploadsBytes: uploadsSize,
      profileBytes: profileSize,
      appProfileBytes: appProfileSize,
    },
  };
}

const CACHE_SUBDIRS = [
  'Cache', 'Code Cache', 'GPUCache', 'GrShaderCache', 'GraphiteDawnCache',
  'ShaderCache', 'DawnGraphiteCache', 'DawnWebGPUCache',
  join('Default', 'Cache'), join('Default', 'Code Cache'), join('Default', 'GPUCache'),
  join('Default', 'Service Worker', 'CacheStorage'),
];

// Limpa apenas caches pesados do Chromium sem apagar cookies ou logins salvos.
export async function clearBrowserCaches() {
  let freedBytes = 0;
  let removed = 0;
  for (const base of ['browser-profile', 'navegador']) {
    const root = join(DATA_DIR, base);
    for (const sub of CACHE_SUBDIRS) {
      const target = join(root, sub);
      const sz = await dirSize(target);
      if (sz > 0) {
        try {
          await rm(target, { recursive: true, force: true });
          freedBytes += sz;
          removed++;
        } catch {}
      }
    }
  }
  return { freedBytes, removed };
}

export async function clearUploads() {
  const dir = join(DATA_DIR, 'uploads');
  let removed = 0;
  try {
    const entries = await readdir(dir);
    for (const name of entries) {
      await rm(join(dir, name), { recursive: true, force: true });
      removed++;
    }
  } catch {}
  return { removed };
}
