import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { DATA_DIR } from './db.js';
import { CLAUDE_BIN, GEMINI_BIN, cleanEnv } from './models.js';

const SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,60}$/i;
const PLUGIN_NAME_RE = /^[a-z0-9][a-z0-9._@:/-]{0,120}$/i;
const HTTP_RE = /^https?:\/\/\S+$/i;

export const CONNECTOR_PRESETS = [
  {
    id: 'playwright',
    name: 'playwright',
    label: 'Playwright (Navegador)',
    description: 'Controla navegador real para testar telas, clicar e ler páginas.',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@playwright/mcp@latest'],
  },
  {
    id: 'context7',
    name: 'context7',
    label: 'Context7 (Documentação)',
    description: 'Consulta documentação atualizada de bibliotecas e frameworks.',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@upstash/context7-mcp'],
  },
  {
    id: 'filesystem',
    name: 'filesystem',
    label: 'Filesystem (Pasta extra)',
    description: 'Dá acesso estruturado a uma pasta específica fora do projeto.',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-filesystem', 'C:\\dev'],
  },
  {
    id: 'github',
    name: 'github',
    label: 'GitHub',
    description: 'Lê issues, pull requests e repositórios (requer GITHUB_PERSONAL_ACCESS_TOKEN).',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-github'],
    envKeys: ['GITHUB_PERSONAL_ACCESS_TOKEN'],
  },
  {
    id: 'sqlite',
    name: 'sqlite',
    label: 'SQLite local',
    description: 'Consulta bancos SQLite locais com ferramentas MCP.',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-sqlite', '--db-path', 'caminho/do/banco.db'],
  },
];

function getPaths(opts = {}) {
  const home = opts.home || homedir();
  const dataDir = opts.dataDir || DATA_DIR;
  return {
    home,
    dataDir,
    connectorsFile: join(dataDir, 'connectors.json'),
    claudeMcpRuntimeFile: join(dataDir, 'mcp-claude.json'),
    claudeSkillsDir: join(home, '.claude', 'skills'),
    geminiSkillsDir: join(home, '.gemini', 'config', 'skills'),
    geminiLegacySkillsDir: join(home, '.gemini', 'skills'),
    claudeJsonFile: join(home, '.claude.json'),
    geminiMcpFile: join(home, '.gemini', 'config', 'mcp_config.json'),
  };
}

function readJsonSafe(file, fallback) {
  try {
    if (!existsSync(file)) return fallback;
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function runCli(bin, args, timeoutMs = 15000) {
  return new Promise(resolvePromise => {
    execFile(bin, args, { env: cleanEnv(), timeout: timeoutMs, windowsHide: true, encoding: 'utf8', maxBuffer: 2_000_000 },
      (err, stdout, stderr) => {
        resolvePromise({
          ok: !err,
          code: err?.code ?? 0,
          stdout: String(stdout || ''),
          stderr: String(stderr || err?.message || ''),
        });
      });
  });
}

// ---------- CONECTORES (MCP) ----------

function sanitizeKv(obj) {
  const out = {};
  if (!obj || typeof obj !== 'object') return out;
  for (const [k, v] of Object.entries(obj)) {
    const key = String(k || '').trim();
    if (!key) continue;
    out[key] = String(v ?? '');
  }
  return out;
}

function normalizeConnector(input) {
  const name = String(input.name || '').trim();
  if (!SLUG_RE.test(name)) throw new Error('Nome do conector inválido (use letras, números, hífen ou ponto).');
  const transport = ['stdio', 'http', 'sse'].includes(input.transport) ? input.transport : 'stdio';
  const targets = Array.isArray(input.targets)
    ? [...new Set(input.targets.filter(t => t === 'claude' || t === 'gemini'))]
    : ['claude', 'gemini'];
  if (!targets.length) throw new Error('Escolha ao menos uma IA (Claude ou Antigravity).');

  const base = {
    name,
    transport,
    targets,
    enabled: input.enabled !== false,
    onDemand: Boolean(input.onDemand),
    description: String(input.description || '').trim().slice(0, 180),
  };

  if (transport === 'stdio') {
    const command = String(input.command || '').trim();
    if (!command) throw new Error('Informe o comando do conector (ex.: npx, node, uvx).');
    const args = Array.isArray(input.args)
      ? input.args.map(a => String(a)).filter(Boolean)
      : String(input.args || '').trim().split(/\s+/).filter(Boolean);
    return { ...base, command, args, env: sanitizeKv(input.env) };
  }

  const url = String(input.url || '').trim();
  if (!HTTP_RE.test(url)) throw new Error('Informe uma URL válida começando com http:// ou https://.');
  return { ...base, url, headers: sanitizeKv(input.headers) };
}

function loadHubConnectors(opts = {}) {
  const { connectorsFile } = getPaths(opts);
  const raw = readJsonSafe(connectorsFile, []);
  return Array.isArray(raw) ? raw : [];
}

function saveHubConnectors(list, opts = {}) {
  const { dataDir, connectorsFile } = getPaths(opts);
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(connectorsFile, JSON.stringify(list, null, 2), 'utf8');
}

function listExternalConnectors(opts = {}) {
  const { claudeJsonFile, geminiMcpFile } = getPaths(opts);
  const out = [];

  const claudeCfg = readJsonSafe(claudeJsonFile, {});
  if (claudeCfg?.mcpServers && typeof claudeCfg.mcpServers === 'object') {
    for (const [name, cfg] of Object.entries(claudeCfg.mcpServers)) {
      out.push({
        name,
        source: 'claude-cli',
        transport: cfg.url ? (cfg.type || 'http') : 'stdio',
        command: cfg.command || '',
        args: Array.isArray(cfg.args) ? cfg.args : [],
        url: cfg.url || '',
        enabled: true,
        targets: ['claude'],
      });
    }
  }

  const gemCfg = readJsonSafe(geminiMcpFile, {});
  if (gemCfg?.mcpServers && typeof gemCfg.mcpServers === 'object') {
    for (const [name, cfg] of Object.entries(gemCfg.mcpServers)) {
      out.push({
        name,
        source: 'antigravity-cli',
        transport: cfg.serverUrl || cfg.url ? 'http' : 'stdio',
        command: cfg.command || '',
        args: Array.isArray(cfg.args) ? cfg.args : [],
        url: cfg.serverUrl || cfg.url || '',
        enabled: cfg.disabled !== true,
        targets: ['gemini'],
      });
    }
  }

  return out;
}

export function listConnectors(opts = {}) {
  const hub = loadHubConnectors(opts).map(c => ({
    ...c,
    source: 'hub',
    envKeys: Object.keys(c.env || {}),
    headerKeys: Object.keys(c.headers || {}),
  }));
  const external = listExternalConnectors(opts);
  return { hub, external, presets: CONNECTOR_PRESETS };
}

export function upsertConnector(input, opts = {}) {
  const item = normalizeConnector(input);
  const list = loadHubConnectors(opts);
  const idx = list.findIndex(c => c.name.toLowerCase() === item.name.toLowerCase());
  if (idx >= 0) {
    // Se enviou env/headers vazios ao editar só enabled/args, preserva se não veio explicitamente
    list[idx] = { ...list[idx], ...item };
  } else {
    list.push(item);
  }
  saveHubConnectors(list, opts);
  return item;
}

export function toggleConnector(name, enabled, opts = {}) {
  const list = loadHubConnectors(opts);
  const item = list.find(c => c.name.toLowerCase() === String(name || '').toLowerCase());
  if (!item) return null;
  item.enabled = Boolean(enabled);
  saveHubConnectors(list, opts);
  return item;
}

export function deleteConnector(name, opts = {}) {
  const list = loadHubConnectors(opts);
  const next = list.filter(c => c.name.toLowerCase() !== String(name || '').toLowerCase());
  if (next.length === list.length) return false;
  saveHubConnectors(next, opts);
  return true;
}

const BROWSER_INTENT_RE = /(?:^|\s)@(?:browser|navegador|hub-browser)\b|https?:\/\/\S+|\b(?:localhost|127\.0\.0\.1):\d+|\b(?:navegador|browser|screenshot|print da tela|abrir (?:o |um )?site|acessar (?:o |um )?site|entrar no site|testar no navegador|p[aá]gina web)\b/i;

function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function shouldAttachMcp(connector, { message = '', history = [] } = {}) {
  if (!connector?.onDemand) return true;
  const userTexts = [
    ...(Array.isArray(history) ? history.filter(m => m?.role === 'user').map(m => String(m.content || '')) : []),
    String(message || ''),
  ].filter(Boolean);
  if (!userTexts.length) return false;
  const combined = userTexts.join('\n');
  const mentionRe = new RegExp(`(?:^|\\s)@${escapeRegex(connector.name)}(?:\\b|$)`, 'i');
  if (mentionRe.test(combined)) return true;
  if (connector.matchPattern instanceof RegExp && connector.matchPattern.test(combined)) return true;
  if (connector.name === 'hub-browser' && BROWSER_INTENT_RE.test(combined)) return true;
  return false;
}

/**
 * Retorna a configuração de MCP pronta para injetar na sessão do CLI escolhido.
 * - Claude: escreve data/mcp-claude.json e devolve { configPath, count }
 * - Gemini (agy ACP): devolve { servers: [...] } no formato esperado por session/new
 */
export function getMcpForModel(model, opts = {}) {
  const extra = Array.isArray(opts.extraServers) ? opts.extraServers : [];
  const active = [
    ...loadHubConnectors(opts).filter(c => c.enabled !== false && (c.targets || ['claude', 'gemini']).includes(model)),
    ...extra,
  ].filter(c => shouldAttachMcp(c, opts));
  if (!active.length) return { configPath: null, servers: [], count: 0 };

  if (model === 'claude') {
    const mcpServers = {};
    for (const c of active) {
      if (c.transport === 'stdio') {
        mcpServers[c.name] = {
          command: c.command,
          args: c.args || [],
          ...(c.env && Object.keys(c.env).length ? { env: c.env } : {}),
        };
      } else {
        mcpServers[c.name] = {
          type: c.transport,
          url: c.url,
          ...(c.headers && Object.keys(c.headers).length ? { headers: c.headers } : {}),
        };
      }
    }
    const { dataDir, claudeMcpRuntimeFile } = getPaths(opts);
    mkdirSync(dataDir, { recursive: true });
    const safeRunId = typeof opts.runId === 'string' ? opts.runId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) : '';
    const configPath = safeRunId ? join(dataDir, `mcp-claude-${safeRunId}.json`) : claudeMcpRuntimeFile;
    writeFileSync(configPath, JSON.stringify({ mcpServers }, null, 2), 'utf8');
    const cleanup = safeRunId ? () => { try { rmSync(configPath, { force: true }); } catch {} } : () => {};
    return { configPath, servers: [], count: active.length, cleanup };
  }

  // Formato ACP (agy session/new mcpServers)
  const servers = active.map(c => {
    if (c.transport === 'stdio') {
      return {
        name: c.name,
        command: c.command,
        args: c.args || [],
        env: Object.entries(c.env || {}).map(([name, value]) => ({ name, value })),
      };
    }
    return {
      type: c.transport,
      name: c.name,
      url: c.url,
      headers: Object.entries(c.headers || {}).map(([name, value]) => ({ name, value })),
    };
  });
  return { configPath: null, servers, count: servers.length };
}

// ---------- SKILLS (SKILL.md) ----------

export function parseSkillFrontmatter(content = '') {
  const m = String(content).match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return { name: '', description: '', body: String(content).trim() };
  const fm = m[1];
  const body = m[2].trim();
  const get = key => {
    const line = fm.match(new RegExp(`^${key}:\\s*(.*)$`, 'm'));
    if (!line) return '';
    return line[1].trim().replace(/^["']|["']$/g, '');
  };
  return { name: get('name'), description: get('description'), body };
}

export function buildSkillMarkdown({ name, description, body }) {
  const safeName = String(name || '').replace(/[\r\n]+/g, ' ').trim();
  const safeDesc = String(description || '').replace(/[\r\n]+/g, ' ').trim();
  const quote = s => (/[:#[\]{},&*!?|>'"%@`]/.test(s) ? JSON.stringify(s) : s);
  return `---\nname: ${quote(safeName)}\ndescription: ${quote(safeDesc)}\n---\n\n${String(body || '').trim()}\n`;
}

function scanSkillsDir(dir, scope) {
  if (!dir || !existsSync(dir)) return [];
  const items = [];
  let entries = [];
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  for (const ent of entries) {
    if (!ent.isDirectory() || ent.name.startsWith('.') || ent.name === 'synced') continue;
    const skillFile = join(dir, ent.name, 'SKILL.md');
    if (!existsSync(skillFile)) continue;
    try {
      const raw = readFileSync(skillFile, 'utf8');
      const parsed = parseSkillFrontmatter(raw);
      items.push({
        slug: ent.name,
        name: parsed.name || ent.name,
        description: parsed.description || '',
        scope,
        path: skillFile,
      });
    } catch {}
  }
  return items;
}

export function listSkills({ projectPath, ...opts } = {}) {
  const p = getPaths(opts);
  const found = [
    ...scanSkillsDir(p.claudeSkillsDir, 'claude'),
    ...scanSkillsDir(p.geminiSkillsDir, 'gemini'),
    ...scanSkillsDir(p.geminiLegacySkillsDir, 'gemini'),
    ...(projectPath ? scanSkillsDir(join(projectPath, '.claude', 'skills'), 'project') : []),
    ...(projectPath ? scanSkillsDir(join(projectPath, '.agents', 'skills'), 'project') : []),
  ];

  const bySlug = new Map();
  for (const item of found) {
    const key = `${item.scope === 'project' ? 'project:' : 'global:'}${item.slug.toLowerCase()}`;
    if (!bySlug.has(key)) {
      bySlug.set(key, {
        slug: item.slug,
        name: item.name,
        description: item.description,
        scopes: [item.scope],
        paths: { [item.scope]: item.path },
      });
    } else {
      const cur = bySlug.get(key);
      if (!cur.scopes.includes(item.scope)) cur.scopes.push(item.scope);
      if (!cur.description && item.description) cur.description = item.description;
      cur.paths[item.scope] = cur.paths[item.scope] || item.path;
    }
  }
  return [...bySlug.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}

function skillTargetDirs(targets, projectPath, opts = {}) {
  const p = getPaths(opts);
  const dirs = [];
  if (targets.includes('claude')) dirs.push({ scope: 'claude', dir: p.claudeSkillsDir });
  if (targets.includes('gemini')) dirs.push({ scope: 'gemini', dir: p.geminiSkillsDir });
  if (targets.includes('project')) {
    if (!projectPath || !existsSync(projectPath)) throw new Error('Selecione um projeto válido para salvar a skill no projeto.');
    dirs.push({ scope: 'project', dir: join(projectPath, '.claude', 'skills') });
    dirs.push({ scope: 'project', dir: join(projectPath, '.agents', 'skills') });
  }
  return dirs;
}

export function readSkill({ slug, scope, projectPath, ...opts } = {}) {
  if (!SLUG_RE.test(String(slug || ''))) throw new Error('Slug de skill inválido.');
  const p = getPaths(opts);
  const candidates = [];
  if (scope === 'project' && projectPath) {
    candidates.push(join(projectPath, '.claude', 'skills', slug, 'SKILL.md'));
    candidates.push(join(projectPath, '.agents', 'skills', slug, 'SKILL.md'));
  }
  if (!scope || scope === 'claude') candidates.push(join(p.claudeSkillsDir, slug, 'SKILL.md'));
  if (!scope || scope === 'gemini') {
    candidates.push(join(p.geminiSkillsDir, slug, 'SKILL.md'));
    candidates.push(join(p.geminiLegacySkillsDir, slug, 'SKILL.md'));
  }
  for (const file of candidates) {
    if (existsSync(file)) {
      const raw = readFileSync(file, 'utf8');
      const parsed = parseSkillFrontmatter(raw);
      return { slug, name: parsed.name || slug, description: parsed.description, body: parsed.body, raw, path: file };
    }
  }
  return null;
}

export function saveSkill({ slug, name, description, body, raw, targets = ['claude', 'gemini'], projectPath, ...opts } = {}) {
  const cleanSlug = String(slug || name || '')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!SLUG_RE.test(cleanSlug)) throw new Error('Nome/slug da skill inválido (use letras, números e hífen).');
  const validTargets = Array.isArray(targets) ? targets.filter(t => ['claude', 'gemini', 'project'].includes(t)) : [];
  if (!validTargets.length) throw new Error('Escolha onde salvar a skill (Claude, Antigravity ou Projeto).');

  let content;
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = parseSkillFrontmatter(raw);
    content = parsed.name ? raw : buildSkillMarkdown({ name: name || cleanSlug, description: description || '', body: raw });
  } else {
    if (!String(body || '').trim()) throw new Error('Escreva as instruções da skill.');
    content = buildSkillMarkdown({ name: name || cleanSlug, description: description || '', body });
  }

  const dirs = skillTargetDirs(validTargets, projectPath, opts);
  const written = [];
  for (const { scope, dir } of dirs) {
    const targetDir = resolve(dir, cleanSlug);
    if (!targetDir.startsWith(resolve(dir) + sep)) throw new Error('Caminho de skill inválido.');
    mkdirSync(targetDir, { recursive: true });
    const file = join(targetDir, 'SKILL.md');
    writeFileSync(file, content, 'utf8');
    written.push({ scope, path: file });
  }
  return { slug: cleanSlug, written };
}

export function deleteSkill({ slug, scopes = ['claude', 'gemini'], projectPath, ...opts } = {}) {
  if (!SLUG_RE.test(String(slug || ''))) throw new Error('Slug de skill inválido.');
  const p = getPaths(opts);
  const dirs = [];
  if (scopes.includes('claude')) dirs.push(p.claudeSkillsDir);
  if (scopes.includes('gemini')) dirs.push(p.geminiSkillsDir, p.geminiLegacySkillsDir);
  if (scopes.includes('project') && projectPath) dirs.push(join(projectPath, '.claude', 'skills'), join(projectPath, '.agents', 'skills'));

  let removed = 0;
  for (const base of dirs) {
    const targetDir = resolve(base, slug);
    if (!targetDir.startsWith(resolve(base) + sep)) continue;
    if (existsSync(targetDir) && statSync(targetDir).isDirectory()) {
      rmSync(targetDir, { recursive: true, force: true });
      removed++;
    }
  }
  return removed > 0;
}

// ---------- PLUGINS (Claude Code + Antigravity) ----------

export function parseClaudePlugins(stdout = '') {
  const plugins = [];
  let section = 'installed';
  let current = null;
  for (const rawLine of String(stdout).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^Installed plugins:/i.test(line)) { section = 'installed'; continue; }
    if (/^Synced from/i.test(line)) { section = 'synced'; continue; }
    if (/^Built-in plugins:/i.test(line)) { section = 'builtin'; continue; }
    const item = line.match(/^[>•\-]\s+(.+)$/);
    if (item) {
      current = {
        ai: 'claude',
        id: item[1].trim(),
        name: item[1].trim(),
        section,
        version: '',
        scope: '',
        enabled: true,
        components: '',
      };
      plugins.push(current);
      continue;
    }
    if (!current) continue;
    const ver = line.match(/^Version:\s*(.+)$/i);
    if (ver) { current.version = ver[1].trim(); continue; }
    const sc = line.match(/^Scope:\s*(.+)$/i);
    if (sc) { current.scope = sc[1].trim(); continue; }
    const st = line.match(/^Status:\s*(.+)$/i);
    if (st) { current.enabled = /enabled|loaded/i.test(st[1]); continue; }
  }
  return plugins;
}

export function parseAgyPlugins(stdout = '') {
  const plugins = [];
  let current = null;
  for (const rawLine of String(stdout).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || /^Installed plugins:/i.test(line) || /^No plugins/i.test(line)) continue;
    const item = line.match(/^-\s+([^\s(]+)\s*\(([^)]+)\)/);
    if (item) {
      const meta = item[2].split(',').map(s => s.trim());
      current = {
        ai: 'gemini',
        id: item[1].trim(),
        name: item[1].trim(),
        section: 'installed',
        enabled: meta[0] === 'enabled',
        version: meta[1] || '',
        source: '',
        components: '',
      };
      plugins.push(current);
      continue;
    }
    if (!current) continue;
    const src = line.match(/^Source:\s*(.+)$/i);
    if (src) { current.source = src[1].trim(); continue; }
    const comp = line.match(/^Components:\s*(.+)$/i);
    if (comp) { current.components = comp[1].trim(); continue; }
  }
  return plugins;
}

export async function listPlugins() {
  const [claudeRes, agyRes] = await Promise.all([
    runCli(CLAUDE_BIN, ['plugin', 'list'], 10000),
    runCli(GEMINI_BIN, ['plugin', 'list'], 10000),
  ]);
  return {
    claude: claudeRes.ok ? parseClaudePlugins(claudeRes.stdout) : [],
    gemini: agyRes.ok ? parseAgyPlugins(agyRes.stdout) : [],
    errors: {
      claude: claudeRes.ok ? null : (claudeRes.stderr || 'Claude CLI indisponível'),
      gemini: agyRes.ok ? null : (agyRes.stderr || 'Antigravity CLI indisponível'),
    },
  };
}

export async function togglePlugin({ ai, name, enabled }) {
  if (!['claude', 'gemini'].includes(ai)) throw new Error('IA inválida.');
  const cleanName = String(name || '').trim();
  if (!PLUGIN_NAME_RE.test(cleanName)) throw new Error('Nome de plugin inválido.');
  const bin = ai === 'claude' ? CLAUDE_BIN : GEMINI_BIN;
  const action = enabled ? 'enable' : 'disable';
  const res = await runCli(bin, ['plugin', action, cleanName], 15000);
  if (!res.ok) throw new Error(res.stderr.trim() || res.stdout.trim() || `Falha ao ${enabled ? 'ativar' : 'desativar'} plugin.`);
  return { ok: true, output: res.stdout.trim() };
}

export async function installPlugin({ ai, spec }) {
  if (!['claude', 'gemini'].includes(ai)) throw new Error('IA inválida.');
  const cleanSpec = String(spec || '').trim();
  if (!cleanSpec || cleanSpec.startsWith('-') || /[\r\n\0]/.test(cleanSpec)) {
    throw new Error('Informe um nome, repositório ou caminho válido para o plugin.');
  }
  const bin = ai === 'claude' ? CLAUDE_BIN : GEMINI_BIN;
  const res = await runCli(bin, ['plugin', 'install', cleanSpec], 45000);
  if (!res.ok) throw new Error(res.stderr.trim() || res.stdout.trim() || 'Falha ao instalar plugin.');
  return { ok: true, output: res.stdout.trim() };
}

export async function uninstallPlugin({ ai, name }) {
  if (!['claude', 'gemini'].includes(ai)) throw new Error('IA inválida.');
  const cleanName = String(name || '').trim();
  if (!PLUGIN_NAME_RE.test(cleanName)) throw new Error('Nome de plugin inválido.');
  const bin = ai === 'claude' ? CLAUDE_BIN : GEMINI_BIN;
  const res = await runCli(bin, ['plugin', 'uninstall', cleanName], 20000);
  if (!res.ok) throw new Error(res.stderr.trim() || res.stdout.trim() || 'Falha ao remover plugin.');
  return { ok: true, output: res.stdout.trim() };
}
