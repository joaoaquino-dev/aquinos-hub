import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import * as defaultDb from './db.js';
import { isZip, listZipEntries, readZipEntry } from './zip.js';

const AGY_SUBDIRS = ['antigravity', 'antigravity-cli', 'antigravity-acp', 'antigravity-ide'];
const TAKEOUT_GAP_MS = 30 * 60 * 1000; // 30 min entre turnos para iniciar nova conversa

// ---------- utilitários ----------

export function toSqlTimestamp(input) {
  if (input == null || input === '') return null;
  let s = String(input).trim();
  if (!s || s.startsWith('0001-01-01')) return null;
  // Formato Antigravity: "2026-11-10 00:22:58.9971432+00:00" → trunca fração para ms e troca espaço por T
  s = s.replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})(?:\.(\d+))?/, (_, d, t, frac) =>
    `${d}T${t}${frac ? '.' + frac.slice(0, 3) : ''}`);
  const ms = typeof input === 'number' ? input : Date.parse(s);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
}

function makeTitle(text, fallback = 'Conversa importada') {
  const clean = String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return fallback;
  return clean.length > 80 ? clean.slice(0, 77).trimEnd() + '…' : clean;
}

function sha256(str) {
  return createHash('sha256').update(str).digest('hex');
}

function isScratchOrTemp(p, scratchDir) {
  const norm = resolve(p).toLowerCase();
  if (scratchDir && norm === resolve(scratchDir).toLowerCase()) return true;
  if (norm.startsWith(resolve(tmpdir()).toLowerCase())) return true;
  if (norm.includes('\\scratch-workspaces\\') || norm.includes('/scratch-workspaces/')) return true;
  if (norm.endsWith('\\data\\workspace') || norm.endsWith('/data/workspace')) return true;
  return false;
}

function resolveProjectId(cwd, dbApi, scratchDir) {
  if (!cwd || typeof cwd !== 'string') return null;
  const trimmed = cwd.trim();
  if (!trimmed) return null;
  try {
    const full = resolve(trimmed);
    if (isScratchOrTemp(full, scratchDir)) return null;
    if (!existsSync(full) || !statSync(full).isDirectory()) return null;
    const proj = dbApi.addProject(basename(full) || full, full);
    return proj?.id ?? null;
  } catch {
    return null;
  }
}

function toolSummary(name, input) {
  if (!input || typeof input !== 'object') return '';
  const raw = input.command || input.CommandLine || input.file_path || input.path || input.Path
    || input.pattern || input.query || input.url || input.description || '';
  return String(raw).split('\n')[0].trim().slice(0, 160);
}

const HTML_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  mdash: '—', ndash: '–', hellip: '…', laquo: '«', raquo: '»',
};

function decodeEntities(s) {
  return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code) => {
    if (code[0] === '#') {
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return HTML_ENTITIES[code.toLowerCase()] ?? m;
  });
}

export function htmlToMarkdown(html) {
  if (!html) return '';
  let s = String(html);
  // Preserva blocos <pre><code>...</code></pre>
  s = s.replace(/<pre[^>]*>\s*<code[^>]*>([\s\S]*?)<\/code>\s*<\/pre>/gi, (_, code) =>
    `\n\`\`\`\n${decodeEntities(code.replace(/<[^>]+>/g, '')).trimEnd()}\n\`\`\`\n`);
  s = s.replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, (_, code) =>
    `\`${decodeEntities(code.replace(/<[^>]+>/g, ''))}\``);
  s = s.replace(/<(strong|b)[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**');
  s = s.replace(/<(em|i)[^>]*>([\s\S]*?)<\/\1>/gi, '*$2*');
  s = s.replace(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href, text) => {
    const label = decodeEntities(text.replace(/<[^>]+>/g, '')).trim();
    return label && label !== href ? `[${label}](${href})` : href;
  });
  s = s.replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_, lvl, t) => `\n${'#'.repeat(Number(lvl))} ${t}\n`);
  s = s.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, '\n- $1');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<\/(p|div|section|article|tr|blockquote|ul|ol)>/gi, '\n\n');
  s = s.replace(/<[^>]+>/g, '');
  s = decodeEntities(s);
  s = s.replace(/\r\n/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
  return s.trim();
}

// ---------- (a) Claude Code (.jsonl em ~/.claude/projects) ----------

const CLAUDE_INTERNAL_RE = /^\s*<(?:command-name|command-message|local-command-caveat|local-command-stdout|system-reminder)[\s>]/i;

export function parseClaudeCodeSession(jsonlText, fallbackId = '') {
  const lines = String(jsonlText || '').split('\n');
  let sessionId = fallbackId;
  let cwd = null;
  let customTitle = null;
  let createdAt = null;
  let updatedAt = null;
  const messages = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let obj;
    try { obj = JSON.parse(trimmed); } catch { continue; }

    if (obj.sessionId && !sessionId) sessionId = obj.sessionId;
    if (obj.cwd && !cwd) cwd = obj.cwd;
    if (obj.timestamp) {
      const ts = toSqlTimestamp(obj.timestamp);
      if (ts) {
        if (!createdAt) createdAt = ts;
        updatedAt = ts;
      }
    }
    if (obj.type === 'custom-title' && obj.customTitle) customTitle = obj.customTitle;
    if (obj.type === 'summary' && obj.summary && !customTitle) customTitle = obj.summary;
    if (obj.isSidechain || obj.isMeta) continue;

    if (obj.type === 'user' && obj.message) {
      const c = obj.message.content;
      let text = '';
      if (typeof c === 'string') text = c;
      else if (Array.isArray(c)) {
        text = c.filter(b => b && b.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n');
      }
      text = text.trim();
      if (!text || CLAUDE_INTERNAL_RE.test(text)) continue;
      messages.push({ role: 'user', content: text, createdAt: toSqlTimestamp(obj.timestamp) });
    } else if (obj.type === 'assistant' && obj.message) {
      const c = obj.message.content;
      const texts = [];
      const tools = [];
      if (typeof c === 'string' && c.trim()) texts.push(c.trim());
      else if (Array.isArray(c)) {
        for (const b of c) {
          if (!b) continue;
          if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) texts.push(b.text.trim());
          else if (b.type === 'tool_use' && b.name) {
            tools.push({ name: b.name, title: toolSummary(b.name, b.input), status: 'done' });
          }
        }
      }
      if (!texts.length && !tools.length) continue;
      const u = obj.message.usage;
      const meta = obj.message.model ? {
        modelId: obj.message.model,
        ...(u ? { usage: { input: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0), output: u.output_tokens || 0 } } : {}),
      } : null;

      const prev = messages[messages.length - 1];
      if (prev && prev.role === 'assistant') {
        if (texts.length) prev.content = prev.content ? `${prev.content}\n\n${texts.join('\n\n')}` : texts.join('\n\n');
        if (tools.length) prev.tools = [...(prev.tools || []), ...tools];
        if (meta) {
          if (prev.meta?.usage && meta.usage) {
            prev.meta = {
              modelId: meta.modelId || prev.meta.modelId,
              usage: { input: prev.meta.usage.input + meta.usage.input, output: prev.meta.usage.output + meta.usage.output },
            };
          } else prev.meta = meta;
        }
      } else {
        messages.push({
          role: 'assistant',
          content: texts.join('\n\n'),
          model: 'claude',
          tools,
          meta,
          createdAt: toSqlTimestamp(obj.timestamp),
        });
      }
    }
  }

  const firstUser = messages.find(m => m.role === 'user')?.content || '';
  return {
    sessionId,
    cwd,
    title: makeTitle(customTitle || firstUser, 'Sessão Claude Code'),
    createdAt,
    updatedAt,
    messages,
  };
}

function listClaudeCodeFiles(claudeDir) {
  if (!existsSync(claudeDir)) return [];
  const files = [];
  for (const entry of readdirSync(claudeDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const sub = join(claudeDir, entry.name);
    let items;
    try { items = readdirSync(sub, { withFileTypes: true }); } catch { continue; }
    for (const f of items) {
      if (f.isFile() && f.name.endsWith('.jsonl')) {
        files.push({ dirName: entry.name, fileName: f.name, fullPath: join(sub, f.name) });
      }
    }
  }
  return files;
}

export async function importClaudeCode({
  claudeDir = join(homedir(), '.claude', 'projects'),
  dbApi = defaultDb,
  scratchDir = join(defaultDb.DATA_DIR, 'workspace'),
  onProgress = () => {},
} = {}) {
  const result = { source: 'claude-code', total: 0, imported: 0, duplicates: 0, skipped: 0, failed: 0, issues: [] };
  if (!existsSync(claudeDir)) {
    result.issues.push({ item: claudeDir, reason: 'Pasta de projetos do Claude Code não encontrada' });
    return result;
  }
  const files = listClaudeCodeFiles(claudeDir);
  result.total = files.length;

  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const fallbackId = f.fileName.replace(/\.jsonl$/i, '');
    try {
      const raw = readFileSync(f.fullPath, 'utf8');
      const parsed = parseClaudeCodeSession(raw, fallbackId);
      if (!parsed.messages.length || !parsed.messages.some(m => m.role === 'user')) {
        result.skipped++;
        result.issues.push({ item: `${f.dirName}/${f.fileName}`, reason: 'Sessão sem mensagens de conversa (vazia ou apenas comando interno)' });
      } else {
        const projectId = resolveProjectId(parsed.cwd, dbApi, scratchDir);
        const res = dbApi.importConversation({
          title: parsed.title,
          model: 'claude',
          projectId,
          source: 'claude-code',
          sourceId: parsed.sessionId || fallbackId,
          claudeSession: parsed.sessionId || fallbackId,
          createdAt: parsed.createdAt,
          updatedAt: parsed.updatedAt,
          messages: parsed.messages,
        });
        if (res.duplicate) result.duplicates++;
        else result.imported++;
      }
    } catch (err) {
      result.failed++;
      result.issues.push({ item: `${f.dirName}/${f.fileName}`, reason: err.message });
    }
    onProgress({ current: i + 1, total: files.length, imported: result.imported, duplicates: result.duplicates, failed: result.failed, skipped: result.skipped, label: f.dirName });
  }
  return result;
}

// ---------- (b) Export oficial do Claude app (conversations.json ou .zip) ----------

function extractClaudeExportText(msg) {
  const parts = [];
  if (typeof msg.text === 'string' && msg.text.trim()) parts.push(msg.text.trim());
  const tools = [];
  if (Array.isArray(msg.content)) {
    const blockTexts = [];
    for (const b of msg.content) {
      if (!b) continue;
      if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) blockTexts.push(b.text.trim());
      else if (b.type === 'tool_use' && b.name) tools.push({ name: b.name, title: toolSummary(b.name, b.input), status: 'done' });
    }
    if (!parts.length && blockTexts.length) parts.push(blockTexts.join('\n\n'));
  }
  if (Array.isArray(msg.attachments) && msg.attachments.length) {
    const names = msg.attachments.map(a => a.file_name || a.name).filter(Boolean);
    if (names.length) parts.push(`📎 ${names.join(', ')}`);
  }
  return { content: parts.join('\n\n').trim(), tools };
}

export async function importClaudeExport({
  buffer,
  filename = 'conversations.json',
  dbApi = defaultDb,
  onProgress = () => {},
} = {}) {
  const result = { source: 'claude-export', total: 0, imported: 0, duplicates: 0, skipped: 0, failed: 0, issues: [] };
  let jsonBuf = buffer;

  if (isZip(buffer) || /\.zip$/i.test(filename)) {
    const entries = listZipEntries(buffer);
    const target = entries.find(e => /(^|\/)conversations\.json$/i.test(e.name));
    if (!target) {
      throw new Error('Arquivo conversations.json não encontrado dentro do ZIP do Claude.');
    }
    jsonBuf = readZipEntry(buffer, target);
  }

  let data;
  try {
    data = JSON.parse(jsonBuf.toString('utf8'));
  } catch {
    throw new Error('Não foi possível ler o JSON. Envie o conversations.json ou o ZIP de "Exportar dados" do Claude.');
  }
  if (!Array.isArray(data)) {
    throw new Error('Formato inesperado: esperado um array de conversas em conversations.json.');
  }

  result.total = data.length;
  for (let i = 0; i < data.length; i++) {
    const conv = data[i];
    const label = conv?.name || conv?.uuid || `#${i + 1}`;
    try {
      const rawMsgs = Array.isArray(conv?.chat_messages) ? conv.chat_messages : [];
      const messages = [];
      for (const m of rawMsgs) {
        const role = m?.sender === 'human' ? 'user' : m?.sender === 'assistant' ? 'assistant' : null;
        if (!role) continue;
        const { content, tools } = extractClaudeExportText(m);
        if (!content && !tools.length) continue;
        messages.push({
          role,
          content,
          model: role === 'assistant' ? 'claude' : null,
          tools,
          createdAt: toSqlTimestamp(m.created_at),
        });
      }
      if (!messages.length) {
        result.skipped++;
        result.issues.push({ item: label, reason: 'Conversa sem mensagens' });
      } else {
        const firstUser = messages.find(m => m.role === 'user')?.content || '';
        const sourceId = conv.uuid || sha256(`${conv.created_at || ''}|${conv.name || ''}|${firstUser}`);
        const res = dbApi.importConversation({
          title: makeTitle(conv.name || firstUser, 'Conversa do Claude'),
          model: 'claude',
          projectId: null,
          source: 'claude-export',
          sourceId,
          createdAt: toSqlTimestamp(conv.created_at),
          updatedAt: toSqlTimestamp(conv.updated_at || conv.created_at),
          messages,
        });
        if (res.duplicate) result.duplicates++;
        else result.imported++;
      }
    } catch (err) {
      result.failed++;
      result.issues.push({ item: label, reason: err.message });
    }
    if (i % 5 === 0 || i === data.length - 1) {
      onProgress({ current: i + 1, total: data.length, imported: result.imported, duplicates: result.duplicates, failed: result.failed, skipped: result.skipped, label });
    }
  }
  return result;
}

// ---------- (c) Antigravity local (~/.gemini/antigravity*) ----------

function cleanUserRequest(text) {
  let s = String(text || '').trim();
  const match = s.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i);
  if (match) s = match[1].trim();
  return s;
}

export function parseAntigravityTranscript(jsonlText) {
  const lines = String(jsonlText || '').split('\n');
  const messages = [];
  let createdAt = null;
  let updatedAt = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let obj;
    try { obj = JSON.parse(trimmed); } catch { continue; }

    const ts = toSqlTimestamp(obj.created_at);
    if (ts) {
      if (!createdAt) createdAt = ts;
      updatedAt = ts;
    }

    if (obj.type === 'USER_INPUT') {
      const content = cleanUserRequest(obj.content);
      if (!content) continue;
      messages.push({ role: 'user', content, createdAt: ts });
    } else if (obj.type === 'PLANNER_RESPONSE') {
      const text = typeof obj.content === 'string' ? obj.content.trim() : '';
      const tools = Array.isArray(obj.tool_calls)
        ? obj.tool_calls.filter(t => t && (t.name || t.tool)).map(t => ({
            name: t.name || t.tool,
            title: toolSummary(t.name || t.tool, t.args || t.arguments || t.input),
            status: 'done',
          }))
        : [];
      if (!text && !tools.length) continue;

      const meta = (obj.model || obj.input_tokens || obj.output_tokens) ? {
        modelId: obj.model || null,
        ...((obj.input_tokens || obj.output_tokens) ? {
          usage: { input: (obj.input_tokens || 0) + (obj.cache_read_tokens || 0), output: obj.output_tokens || 0 },
        } : {}),
      } : null;

      const prev = messages[messages.length - 1];
      if (prev && prev.role === 'assistant') {
        if (text) prev.content = prev.content ? `${prev.content}\n\n${text}` : text;
        if (tools.length) prev.tools = [...(prev.tools || []), ...tools];
        if (meta) {
          if (prev.meta?.usage && meta.usage) {
            prev.meta = {
              modelId: meta.modelId || prev.meta.modelId,
              usage: { input: prev.meta.usage.input + meta.usage.input, output: prev.meta.usage.output + meta.usage.output },
            };
          } else prev.meta = meta;
        }
      } else {
        messages.push({ role: 'assistant', content: text, model: 'gemini', tools, meta, createdAt: ts });
      }
    }
  }

  return { createdAt, updatedAt, messages };
}

function readAgySummaries(baseDir) {
  const map = new Map();
  const dbPath = join(baseDir, 'conversation_summaries.db');
  if (!existsSync(dbPath)) return map;
  let sdb;
  try {
    sdb = new DatabaseSync(dbPath, { readOnly: true, readBigInts: true });
    const rows = sdb.prepare('SELECT conversation_id, title, workspace_uris, parent_conversation_id, last_modified_time FROM conversation_summaries').all();
    for (const r of rows) {
      if (!r.conversation_id) continue;
      map.set(String(r.conversation_id), {
        title: r.title ? String(r.title) : '',
        workspaceUris: r.workspace_uris ? String(r.workspace_uris) : '',
        parentId: r.parent_conversation_id ? String(r.parent_conversation_id) : '',
        updatedAt: r.last_modified_time ? String(r.last_modified_time) : '',
      });
    }
  } catch {
    // banco bloqueado ou versão diferente: seguimos sem metadados extras
  } finally {
    try { sdb?.close(); } catch {}
  }
  return map;
}

function parseWorkspacePath(workspaceUris) {
  if (!workspaceUris) return null;
  try {
    const arr = JSON.parse(workspaceUris);
    if (!Array.isArray(arr) || !arr.length) return null;
    const uri = String(arr[0]);
    if (uri.startsWith('file://')) return fileURLToPath(uri);
    return uri;
  } catch {
    return null;
  }
}

function discoverAntigravity(geminiDir) {
  const summaries = new Map();
  const transcripts = new Map(); // id -> { id, path, origin }
  const pbOnly = new Set();
  const dirsFound = [];

  for (const sub of AGY_SUBDIRS) {
    const base = join(geminiDir, sub);
    if (!existsSync(base)) continue;
    dirsFound.push(base);
    for (const [id, info] of readAgySummaries(base)) {
      if (!summaries.has(id) || (!summaries.get(id).title && info.title)) summaries.set(id, info);
    }
    const brainDir = join(base, 'brain');
    if (existsSync(brainDir)) {
      for (const entry of readdirSync(brainDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const tp = join(brainDir, entry.name, '.system_generated', 'logs', 'transcript.jsonl');
        if (existsSync(tp) && !transcripts.has(entry.name)) {
          transcripts.set(entry.name, { id: entry.name, path: tp, origin: sub });
        }
      }
    }
    const convDir = join(base, 'conversations');
    if (existsSync(convDir)) {
      for (const f of readdirSync(convDir)) {
        if (!f.endsWith('.pb')) continue;
        const id = f.slice(0, -3);
        pbOnly.add(id);
      }
    }
  }
  for (const id of transcripts.keys()) pbOnly.delete(id);
  // Remove subagentes da contagem de pbOnly
  for (const id of [...pbOnly]) {
    if (summaries.get(id)?.parentId) pbOnly.delete(id);
  }
  return { dirsFound, summaries, transcripts: [...transcripts.values()], pbOnly: [...pbOnly] };
}

export async function importAntigravity({
  geminiDir = join(homedir(), '.gemini'),
  dbApi = defaultDb,
  scratchDir = join(defaultDb.DATA_DIR, 'workspace'),
  onProgress = () => {},
} = {}) {
  const result = { source: 'antigravity', total: 0, imported: 0, duplicates: 0, skipped: 0, failed: 0, issues: [] };
  const { dirsFound, summaries, transcripts, pbOnly } = discoverAntigravity(geminiDir);
  if (!dirsFound.length) {
    result.issues.push({ item: geminiDir, reason: 'Nenhuma pasta local do Antigravity encontrada em ~/.gemini' });
    return result;
  }

  const total = transcripts.length + pbOnly.length;
  result.total = total;

  for (let i = 0; i < transcripts.length; i++) {
    const item = transcripts[i];
    const meta = summaries.get(item.id);
    const label = meta?.title || item.id.slice(0, 8);
    try {
      if (meta?.parentId) {
        result.skipped++;
        result.issues.push({ item: label, reason: 'Subagente interno do Antigravity (ignorado)' });
      } else {
        const raw = readFileSync(item.path, 'utf8');
        const parsed = parseAntigravityTranscript(raw);
        if (!parsed.messages.length || !parsed.messages.some(m => m.role === 'user')) {
          result.skipped++;
          result.issues.push({ item: label, reason: 'Conversa do Antigravity sem mensagens do usuário' });
        } else {
          const firstUser = parsed.messages.find(m => m.role === 'user')?.content || '';
          const wsPath = parseWorkspacePath(meta?.workspaceUris);
          const projectId = resolveProjectId(wsPath, dbApi, scratchDir);
          const res = dbApi.importConversation({
            title: makeTitle(meta?.title || firstUser, 'Conversa do Antigravity'),
            model: 'gemini',
            projectId,
            source: 'antigravity',
            sourceId: item.id,
            geminiSession: item.id,
            createdAt: parsed.createdAt || toSqlTimestamp(meta?.updatedAt),
            updatedAt: parsed.updatedAt || toSqlTimestamp(meta?.updatedAt),
            messages: parsed.messages,
          });
          if (res.duplicate) result.duplicates++;
          else result.imported++;
        }
      }
    } catch (err) {
      result.failed++;
      result.issues.push({ item: label, reason: err.message });
    }
    onProgress({ current: i + 1, total, imported: result.imported, duplicates: result.duplicates, failed: result.failed, skipped: result.skipped, label });
  }

  for (let j = 0; j < pbOnly.length; j++) {
    const id = pbOnly[j];
    const title = summaries.get(id)?.title || id.slice(0, 8);
    result.skipped++;
    result.issues.push({ item: title, reason: 'Sem transcript.jsonl (apenas arquivo binário .pb do Antigravity)' });
    onProgress({ current: transcripts.length + j + 1, total, imported: result.imported, duplicates: result.duplicates, failed: result.failed, skipped: result.skipped, label: title });
  }

  return result;
}

// ---------- (d) Google Takeout do Gemini Apps (Minha Atividade JSON/HTML ou .zip) ----------

const PROMPT_PREFIX_RE = /^(?:Prompted|Prompt:|Comando:|Solicitou|Você perguntou|Asked|Perguntou)\s+/i;

function cleanTakeoutPrompt(title) {
  return String(title || '').replace(PROMPT_PREFIX_RE, '').trim();
}

export function parseTakeoutJson(jsonText) {
  const data = JSON.parse(jsonText);
  if (!Array.isArray(data)) throw new Error('JSON do Google Takeout inválido: esperado um array.');
  const turns = [];
  let ignored = 0;

  for (const item of data) {
    if (!item || typeof item !== 'object') { ignored++; continue; }
    const isGemini = /gemini/i.test(String(item.header || ''))
      || (Array.isArray(item.products) && item.products.some(p => /gemini/i.test(String(p))))
      || PROMPT_PREFIX_RE.test(String(item.title || ''));
    if (!isGemini) { ignored++; continue; }

    const prompt = cleanTakeoutPrompt(item.title);
    if (!prompt) { ignored++; continue; }

    const htmlParts = Array.isArray(item.safeHtmlItem) ? item.safeHtmlItem.map(x => htmlToMarkdown(x?.html)).filter(Boolean) : [];
    const response = htmlParts.join('\n\n') || (typeof item.description === 'string' ? item.description.trim() : '');
    const timeMs = Date.parse(item.time || '');
    turns.push({
      prompt,
      response,
      timeMs: Number.isFinite(timeMs) ? timeMs : null,
      sqlTime: toSqlTimestamp(item.time),
    });
  }
  return { turns, ignored };
}

const PT_MONTHS = {
  jan: 0, fev: 1, mar: 2, abr: 3, mai: 4, jun: 5, jul: 6, ago: 7, set: 8, out: 9, nov: 10, dez: 11,
  feb: 1, apr: 3, may: 4, aug: 7, sep: 8, oct: 9, dec: 11,
};

function parseTakeoutDate(str) {
  const s = String(str || '').trim();
  if (!s) return null;
  const direct = Date.parse(s);
  if (Number.isFinite(direct)) return direct;
  // PT-BR: "15 de mai. de 2025, 14:20:00 BRT" ou "15 de maio de 2025 14:20:00"
  const m = s.match(/(\d{1,2})\s+de\s+([a-zç]+)\.?\s+de\s+(\d{4})[,\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?/i);
  if (m) {
    const mon = PT_MONTHS[m[2].slice(0, 3).toLowerCase()];
    if (mon !== undefined) {
      return Date.UTC(Number(m[3]), mon, Number(m[1]), Number(m[4]), Number(m[5]), Number(m[6] || 0));
    }
  }
  return null;
}

export function parseTakeoutHtml(htmlText) {
  const chunks = String(htmlText || '').split(/<div[^>]+class="[^"]*outer-cell[^"]*"[^>]*>/i).slice(1);
  const turns = [];
  let ignored = 0;

  for (const chunk of chunks) {
    const cellMatch = chunk.match(/<div[^>]+class="[^"]*content-cell[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
    if (!cellMatch) { ignored++; continue; }
    const inner = cellMatch[1];
    // Separa por <br> de nível superior: normalmente linha 1 = prompt, linha 2 = data, restante = resposta
    const parts = inner.split(/<br\s*\/?>/i).map(p => p.trim()).filter(Boolean);
    if (!parts.length) { ignored++; continue; }

    const firstLine = htmlToMarkdown(parts[0]);
    const prompt = cleanTakeoutPrompt(firstLine);
    if (!prompt) { ignored++; continue; }

    let timeMs = null;
    const responseParts = [];
    for (let k = 1; k < parts.length; k++) {
      const plain = decodeEntities(parts[k].replace(/<[^>]+>/g, '')).trim();
      if (timeMs === null && /\d{4}/.test(plain) && /\d{1,2}:\d{2}/.test(plain) && plain.length < 60) {
        const parsed = parseTakeoutDate(plain);
        if (parsed !== null) { timeMs = parsed; continue; }
      }
      const md = htmlToMarkdown(parts[k]);
      if (md) responseParts.push(md);
    }

    turns.push({
      prompt,
      response: responseParts.join('\n\n').trim(),
      timeMs,
      sqlTime: timeMs !== null ? toSqlTimestamp(timeMs) : null,
    });
  }
  return { turns, ignored };
}

function groupTakeoutTurns(turns) {
  // Ordena cronologicamente (itens sem data ficam no fim na ordem original)
  const sorted = turns.map((t, idx) => ({ ...t, idx })).sort((a, b) => {
    if (a.timeMs != null && b.timeMs != null) return a.timeMs - b.timeMs;
    if (a.timeMs != null) return -1;
    if (b.timeMs != null) return 1;
    return a.idx - b.idx;
  });

  const groups = [];
  let current = null;
  for (const t of sorted) {
    const startNew = !current
      || (current.lastTimeMs != null && t.timeMs != null && (t.timeMs - current.lastTimeMs) > TAKEOUT_GAP_MS)
      || (current.lastTimeMs == null && t.timeMs == null && current.turns.length >= 1);
    if (startNew) {
      current = { turns: [t], firstTimeMs: t.timeMs, lastTimeMs: t.timeMs };
      groups.push(current);
    } else {
      current.turns.push(t);
      if (t.timeMs != null) current.lastTimeMs = t.timeMs;
    }
  }
  return groups;
}

export async function importGeminiTakeout({
  buffer,
  filename = 'Minha Atividade.json',
  dbApi = defaultDb,
  onProgress = () => {},
} = {}) {
  const result = { source: 'gemini-takeout', total: 0, imported: 0, duplicates: 0, skipped: 0, failed: 0, issues: [] };
  let contentBuf = buffer;
  let effectiveName = filename;

  if (isZip(buffer) || /\.zip$/i.test(filename)) {
    const entries = listZipEntries(buffer);
    const candidates = entries.filter(e =>
      /(gemini|atividade|activity)/i.test(e.name) && /\.(json|html?)$/i.test(e.name));
    // Prefere JSON do Gemini Apps
    const target = candidates.find(e => /gemini/i.test(e.name) && /\.json$/i.test(e.name))
      || candidates.find(e => /\.json$/i.test(e.name))
      || candidates.find(e => /gemini/i.test(e.name) && /\.html?$/i.test(e.name))
      || candidates[0];
    if (!target) {
      throw new Error('Arquivo "Minha Atividade" (JSON ou HTML) do Gemini Apps não encontrado dentro do ZIP.');
    }
    contentBuf = readZipEntry(buffer, target);
    effectiveName = target.name;
  }

  const text = contentBuf.toString('utf8');
  const trimmed = text.trimStart();
  const isJson = /\.json$/i.test(effectiveName) || trimmed.startsWith('[') || trimmed.startsWith('{');
  const parsed = isJson ? parseTakeoutJson(text) : parseTakeoutHtml(text);

  if (parsed.ignored > 0) {
    result.issues.push({ item: effectiveName, reason: `${parsed.ignored} registro(s) ignorados (fora do Gemini Apps ou sem prompt)` });
  }
  if (!parsed.turns.length) {
    result.issues.push({ item: effectiveName, reason: 'Nenhum prompt do Gemini Apps encontrado neste arquivo' });
    return result;
  }

  const groups = groupTakeoutTurns(parsed.turns);
  result.total = groups.length;

  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    const first = g.turns[0];
    const last = g.turns[g.turns.length - 1];
    const title = makeTitle(first.prompt, 'Conversa do Gemini');
    try {
      const messages = [];
      for (const t of g.turns) {
        messages.push({ role: 'user', content: t.prompt, createdAt: t.sqlTime });
        if (t.response) messages.push({ role: 'assistant', content: t.response, model: 'gemini', createdAt: t.sqlTime });
      }
      const sourceId = sha256(`${first.sqlTime || ''}|${first.prompt}|${g.turns.length}`).slice(0, 32);
      const res = dbApi.importConversation({
        title,
        model: 'gemini',
        projectId: null,
        source: 'gemini-takeout',
        sourceId,
        createdAt: first.sqlTime,
        updatedAt: last.sqlTime || first.sqlTime,
        messages,
      });
      if (res.duplicate) result.duplicates++;
      else result.imported++;
    } catch (err) {
      result.failed++;
      result.issues.push({ item: title, reason: err.message });
    }
    if (i % 5 === 0 || i === groups.length - 1) {
      onProgress({ current: i + 1, total: groups.length, imported: result.imported, duplicates: result.duplicates, failed: result.failed, skipped: result.skipped, label: title });
    }
  }
  return result;
}

// ---------- scan rápido das fontes locais ----------

export function scanLocalSources({
  claudeDir = join(homedir(), '.claude', 'projects'),
  geminiDir = join(homedir(), '.gemini'),
} = {}) {
  const claudeFiles = listClaudeCodeFiles(claudeDir);
  const agy = discoverAntigravity(geminiDir);
  return {
    claudeCode: {
      found: existsSync(claudeDir),
      path: claudeDir,
      sessions: claudeFiles.length,
    },
    antigravity: {
      found: agy.dirsFound.length > 0,
      paths: agy.dirsFound,
      sessions: agy.transcripts.length,
      binaryOnly: agy.pbOnly.length,
    },
  };
}
