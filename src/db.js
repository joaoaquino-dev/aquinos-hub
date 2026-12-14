import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const DATA_DIR = process.env.HUB_DATA || join(import.meta.dirname, '..', 'data');
mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(join(DATA_DIR, 'hub.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    path TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS conversations (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    model TEXT NOT NULL,
    claude_session TEXT,
    gemini_session TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY,
    conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    model TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`);
// Bancos de versões anteriores
const addColumn = (table, col, type) => {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
};
addColumn('projects', 'instructions', "TEXT NOT NULL DEFAULT ''");
addColumn('projects', 'check_cmd', "TEXT NOT NULL DEFAULT ''");
addColumn('conversations', 'gemini_session', 'TEXT');
addColumn('conversations', 'project_id', 'INTEGER REFERENCES projects(id) ON DELETE CASCADE');
addColumn('conversations', 'source', 'TEXT');
addColumn('conversations', 'source_id', 'TEXT');
addColumn('conversations', 'pinned', 'INTEGER NOT NULL DEFAULT 0');
addColumn('conversations', 'archived', 'INTEGER NOT NULL DEFAULT 0');
addColumn('messages', 'tools', 'TEXT'); // JSON: ações que o agente fez naquela resposta
addColumn('messages', 'meta', 'TEXT'); // JSON: modelo que respondeu e tokens gastos
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_conversations_source ON conversations(source, source_id) WHERE source IS NOT NULL AND source_id IS NOT NULL');

const s = {
  projects: db.prepare('SELECT id, name, path, instructions, check_cmd FROM projects ORDER BY name COLLATE NOCASE'),
  project: db.prepare('SELECT id, name, path, instructions, check_cmd FROM projects WHERE id = ?'),
  projectByPath: db.prepare(
    process.platform === 'win32'
      ? 'SELECT id, name, path, instructions, check_cmd FROM projects WHERE path = ? COLLATE NOCASE'
      : 'SELECT id, name, path, instructions, check_cmd FROM projects WHERE path = ?',
  ),
  addProject: db.prepare('INSERT INTO projects (name, path) VALUES (?, ?)'),
  renameProject: db.prepare('UPDATE projects SET name = ? WHERE id = ?'),
  updateProjectInstructions: db.prepare('UPDATE projects SET instructions = ? WHERE id = ?'),
  updateProjectCheckCmd: db.prepare('UPDATE projects SET check_cmd = ? WHERE id = ?'),
  lastConvByProject: db.prepare(`SELECT id, title, model, project_id, updated_at
    FROM conversations WHERE project_id = ? AND archived = 0
    ORDER BY updated_at DESC, id DESC LIMIT 1`),
  lastMessagesOfConv: db.prepare(`SELECT id, role, content, model, tools, meta, created_at
    FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 4`),
  removeProject: db.prepare('DELETE FROM projects WHERE id = ?'),
  list: db.prepare('SELECT id, title, model, project_id, pinned, archived, updated_at FROM conversations ORDER BY pinned DESC, updated_at DESC, id DESC'),
  get: db.prepare('SELECT * FROM conversations WHERE id = ?'),
  bySource: db.prepare('SELECT id FROM conversations WHERE source = ? AND source_id = ?'),
  byClaudeSession: db.prepare('SELECT id FROM conversations WHERE claude_session = ?'),
  byGeminiSession: db.prepare('SELECT id FROM conversations WHERE gemini_session = ?'),
  messages: db.prepare('SELECT id, role, content, model, tools, meta, created_at FROM messages WHERE conversation_id = ? ORDER BY id'),
  getMessage: db.prepare('SELECT id, conversation_id, role, content, model, tools, meta, created_at FROM messages WHERE id = ? AND conversation_id = ?'),
  lastUserMessage: db.prepare("SELECT id, conversation_id, role, content, model, tools, meta, created_at FROM messages WHERE conversation_id = ? AND role = 'user' ORDER BY id DESC LIMIT 1"),
  updateMessageContent: db.prepare('UPDATE messages SET content = ? WHERE id = ? AND conversation_id = ?'),
  updateMessageMeta: db.prepare('UPDATE messages SET meta = ? WHERE id = ? AND conversation_id = ?'),
  deleteMessagesAfter: db.prepare('DELETE FROM messages WHERE conversation_id = ? AND id > ?'),
  clearSessions: db.prepare('UPDATE conversations SET claude_session = NULL, gemini_session = NULL WHERE id = ?'),
  create: db.prepare('INSERT INTO conversations (title, model, project_id) VALUES (?, ?, ?)'),
  createImported: db.prepare(`INSERT INTO conversations
    (title, model, project_id, claude_session, gemini_session, source, source_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP), COALESCE(?, CURRENT_TIMESTAMP))`),
  touch: db.prepare('UPDATE conversations SET model = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'),
  rename: db.prepare('UPDATE conversations SET title = ? WHERE id = ?'),
  pin: db.prepare('UPDATE conversations SET pinned = ? WHERE id = ?'),
  archive: db.prepare('UPDATE conversations SET archived = ? WHERE id = ?'),
  move: db.prepare('UPDATE conversations SET project_id = ? WHERE id = ?'),
  setSession: {
    claude: db.prepare('UPDATE conversations SET claude_session = ? WHERE id = ?'),
    gemini: db.prepare('UPDATE conversations SET gemini_session = ? WHERE id = ?'),
  },
  addMessage: db.prepare('INSERT INTO messages (conversation_id, role, content, model, tools, meta) VALUES (?, ?, ?, ?, ?, ?)'),
  addImportedMessage: db.prepare(`INSERT INTO messages
    (conversation_id, role, content, model, tools, meta, created_at)
    VALUES (?, ?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP))`),
  remove: db.prepare('DELETE FROM conversations WHERE id = ?'),
  // shortcut: LIKE varre tudo; trocar por FTS5 se o histórico ficar lento
  search: db.prepare(`SELECT c.id, c.title, c.model, c.project_id, c.archived, c.updated_at,
      (SELECT m.content FROM messages m WHERE m.conversation_id = c.id AND m.content LIKE :q ESCAPE '\\' ORDER BY m.id DESC LIMIT 1) AS snippet
    FROM conversations c
    WHERE c.title LIKE :q ESCAPE '\\' OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.content LIKE :q ESCAPE '\\')
    ORDER BY c.updated_at DESC, c.id DESC LIMIT 30`),
  artifactMessages: db.prepare(`SELECT m.id, m.conversation_id, m.content, m.created_at, c.title AS conversation_title
    FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    WHERE m.role = 'assistant' AND (m.content LIKE '%\`\`\`%' OR m.content LIKE '%~~~%')
    ORDER BY m.id DESC LIMIT 200`),
};

export const listProjects = () => s.projects.all();
export const getProject = id => s.project.get(id);
export const normalizeProjectPath = p => (
  process.platform === 'win32' && typeof p === 'string'
    ? p.replace(/^[a-z]:/, m => m.toUpperCase())
    : p
);
export function addProject(name, path) {
  const normalized = normalizeProjectPath(path);
  return s.projectByPath.get(normalized) || s.project.get(Number(s.addProject.run(name, normalized).lastInsertRowid));
}
export const renameProject = (id, name) => s.renameProject.run(name, id).changes > 0;
export const updateProjectInstructions = (id, instructions) => s.updateProjectInstructions.run(instructions, id).changes > 0;
export const updateProjectCheckCmd = (id, checkCmd) => s.updateProjectCheckCmd.run(String(checkCmd || '').trim(), id).changes > 0;
export const removeProject = id => s.removeProject.run(id).changes > 0;

export function getProjectsResume() {
  const result = {};
  for (const p of s.projects.all()) {
    const conv = s.lastConvByProject.get(p.id);
    if (!conv) continue;
    const msgs = s.lastMessagesOfConv.all(conv.id).map(m => ({
      ...m,
      tools: m.tools ? JSON.parse(m.tools) : [],
      meta: m.meta ? JSON.parse(m.meta) : null,
    }));
    const lastUser = msgs.find(m => m.role === 'user');
    const lastAssistant = msgs.find(m => m.role === 'assistant');
    const touchedFiles = [];
    const seen = new Set();
    for (const m of msgs) {
      for (const t of (m.tools || [])) {
        const fp = t?.input?.file_path || t?.input?.path || t?.input?.filePath;
        if (typeof fp === 'string' && fp.trim() && !seen.has(fp)) {
          seen.add(fp);
          touchedFiles.push(fp);
          if (touchedFiles.length >= 4) break;
        }
      }
      if (touchedFiles.length >= 4) break;
    }
    const rawSnippet = (lastAssistant?.content || lastUser?.content || '').replace(/\s+/g, ' ').trim();
    result[p.id] = {
      conversationId: conv.id,
      title: conv.title,
      model: conv.model,
      updatedAt: conv.updated_at,
      lastPrompt: (lastUser?.content || '').replace(/\s+/g, ' ').trim().slice(0, 110),
      lastSummary: rawSnippet.slice(0, 140),
      touchedFiles,
    };
  }
  return result;
}

export const listConversations = () => s.list.all();
export const listArtifactMessages = () => s.artifactMessages.all();
export function searchConversations(text) {
  const term = String(text || '').trim();
  if (!term) return [];
  const rows = s.search.all({ q: `%${term.replace(/[\\%_]/g, '\\$&')}%` });
  return rows.map(r => {
    if (!r.snippet) return r;
    const i = r.snippet.toLowerCase().indexOf(term.toLowerCase());
    const start = Math.max(0, i - 40);
    return { ...r, snippet: (start ? '…' : '') + r.snippet.slice(start, start + 140).replace(/\s+/g, ' ') };
  });
}
export const getConversation = id => s.get.get(id);
export const getMessages = id => s.messages.all(id).map(m => ({ ...m, tools: m.tools ? JSON.parse(m.tools) : [], meta: m.meta ? JSON.parse(m.meta) : null }));
export const createConversation = (title, model, projectId = null) => Number(s.create.run(title, model, projectId).lastInsertRowid);
export const touchConversation = (id, model) => s.touch.run(model, id);
export const renameConversation = (id, title) => s.rename.run(title, id).changes > 0;
export const pinConversation = (id, pinned) => s.pin.run(pinned ? 1 : 0, id).changes > 0;
export const archiveConversation = (id, archived) => s.archive.run(archived ? 1 : 0, id).changes > 0;
export const moveConversation = (id, projectId = null) => s.move.run(projectId, id).changes > 0;
export const getMessage = (conversationId, messageId) => s.getMessage.get(messageId, conversationId);
export const updateMessageMeta = (conversationId, messageId, meta) =>
  s.updateMessageMeta.run(meta ? JSON.stringify(meta) : null, messageId, conversationId).changes > 0;
export const setSession = (id, model, session) => s.setSession[model].run(session, id);
export const clearSessions = id => s.clearSessions.run(id).changes > 0;
export const addMessage = (id, role, content, model = null, tools = null, meta = null) =>
  Number(s.addMessage.run(id, role, content, model, tools?.length ? JSON.stringify(tools) : null, meta ? JSON.stringify(meta) : null).lastInsertRowid);
export const deleteConversation = id => s.remove.run(id).changes > 0;

// Rebobina a conversa para editar uma mensagem do usuário: atualiza o texto, apaga tudo depois e zera as sessões dos CLIs.
export function rewindForEdit(conversationId, messageId, content) {
  db.exec('BEGIN');
  try {
    const msg = s.getMessage.get(messageId, conversationId);
    if (!msg || msg.role !== 'user') { db.exec('ROLLBACK'); return null; }
    s.updateMessageContent.run(content, messageId, conversationId);
    s.deleteMessagesAfter.run(conversationId, messageId);
    s.clearSessions.run(conversationId);
    const history = getMessages(conversationId).filter(m => m.id < messageId);
    db.exec('COMMIT');
    return { message: { ...msg, content }, history };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// Rebobina a conversa para regenerar a última resposta: apaga o que veio após a última fala do usuário e zera as sessões dos CLIs.
export function rewindForRegenerate(conversationId) {
  db.exec('BEGIN');
  try {
    const msg = s.lastUserMessage.get(conversationId);
    if (!msg) { db.exec('ROLLBACK'); return null; }
    s.deleteMessagesAfter.run(conversationId, msg.id);
    s.clearSessions.run(conversationId);
    const history = getMessages(conversationId).filter(m => m.id < msg.id);
    db.exec('COMMIT');
    return { message: msg, history };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// Ramifica (fork) uma conversa copiando o histórico até upToMessageId (inclusive), sem sessões de CLI.
export function forkConversation(conversationId, upToMessageId) {
  db.exec('BEGIN');
  try {
    const conv = s.get.get(conversationId);
    const target = conv ? s.getMessage.get(upToMessageId, conversationId) : null;
    if (!conv || !target) { db.exec('ROLLBACK'); return null; }
    const suffix = ' (ramificação)';
    const baseTitle = conv.title.endsWith(suffix) ? conv.title.slice(0, -suffix.length) : conv.title;
    const newTitle = `${baseTitle.slice(0, 120 - suffix.length)}${suffix}`;
    const newId = Number(s.create.run(newTitle, conv.model, conv.project_id).lastInsertRowid);
    const msgs = s.messages.all(conversationId).filter(m => m.id <= upToMessageId);
    for (const m of msgs) {
      s.addImportedMessage.run(newId, m.role, m.content, m.model, m.tools, m.meta, m.created_at);
    }
    db.exec('COMMIT');
    return { id: newId, title: newTitle, model: conv.model, project_id: conv.project_id };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// Cria uma nova conversa limpa a partir do resumo de uma conversa existente (sem sessões de CLI).
export function createCompactedConversation(sourceConvId, summary) {
  db.exec('BEGIN');
  try {
    const conv = s.get.get(sourceConvId);
    if (!conv) { db.exec('ROLLBACK'); return null; }
    const suffix = ' (resumo)';
    const baseTitle = conv.title.endsWith(suffix) ? conv.title.slice(0, -suffix.length) : conv.title;
    const newTitle = `${baseTitle.slice(0, 120 - suffix.length)}${suffix}`;
    const newId = Number(s.create.run(newTitle, conv.model, conv.project_id).lastInsertRowid);
    s.addMessage.run(newId, 'user', `Continuação resumida da conversa "${conv.title}".`, null, null, null);
    s.addMessage.run(newId, 'assistant', summary, conv.model, null, JSON.stringify({ compactedFrom: sourceConvId }));
    db.exec('COMMIT');
    return { id: newId, title: newTitle, model: conv.model, project_id: conv.project_id };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export const hasImportedConversation = (source, sourceId) => Boolean(source && sourceId && s.bySource.get(source, sourceId));
export const hasSession = (model, sessionId) => {
  if (!sessionId) return false;
  if (model === 'claude') return Boolean(s.byClaudeSession.get(sessionId));
  if (model === 'gemini') return Boolean(s.byGeminiSession.get(sessionId));
  return false;
};

export function importConversation({
  title,
  model,
  projectId = null,
  source,
  sourceId,
  claudeSession = null,
  geminiSession = null,
  createdAt = null,
  updatedAt = null,
  messages = [],
}) {
  if (hasImportedConversation(source, sourceId)) return { id: null, duplicate: true };
  if (claudeSession && hasSession('claude', claudeSession)) return { id: null, duplicate: true };
  if (geminiSession && hasSession('gemini', geminiSession)) return { id: null, duplicate: true };
  db.exec('BEGIN');
  try {
    const res = s.createImported.run(
      title,
      model,
      projectId,
      claudeSession,
      geminiSession,
      source,
      sourceId,
      createdAt,
      updatedAt || createdAt,
    );
    const id = Number(res.lastInsertRowid);
    for (const m of messages) {
      s.addImportedMessage.run(
        id,
        m.role,
        m.content,
        m.model ?? null,
        m.tools?.length ? JSON.stringify(m.tools) : null,
        m.meta ? JSON.stringify(m.meta) : null,
        m.createdAt ?? createdAt ?? null,
      );
    }
    db.exec('COMMIT');
    return { id, duplicate: false };
  } catch (err) {
    db.exec('ROLLBACK');
    if (String(err.message || '').includes('UNIQUE constraint failed')) return { id: null, duplicate: true };
    throw err;
  }
}
