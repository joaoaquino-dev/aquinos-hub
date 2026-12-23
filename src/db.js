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
    chatgpt_session TEXT,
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
  CREATE TABLE IF NOT EXISTS duels (
    id INTEGER PRIMARY KEY,
    project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
    prompt TEXT NOT NULL,
    winner_model TEXT NOT NULL,
    loser_model TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  -- Memória compartilhada entre as IAs: notas do projeto e resumo de cada conversa.
  -- O nível global continua em ~/.aquino/perfil.md (fonte única, ver src/profile.js).
  CREATE TABLE IF NOT EXISTS memories (
    id INTEGER PRIMARY KEY,
    scope TEXT NOT NULL CHECK (scope IN ('project', 'conversation')),
    project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
    conversation_id INTEGER UNIQUE REFERENCES conversations(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    model TEXT,
    upto_message_id INTEGER,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  -- Arquivos locais que o agente escreveu (ou que o usuário confirmou) numa conversa; só estes podem ser abertos pelo app.
  CREATE TABLE IF NOT EXISTS conversation_files (
    id INTEGER PRIMARY KEY,
    conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    path_key TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'tool',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (conversation_id, path_key)
  );
`);
// Bancos de versões anteriores
const addColumn = (table, col, type) => {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
};
addColumn('projects', 'instructions', "TEXT NOT NULL DEFAULT ''");
addColumn('projects', 'check_cmd', "TEXT NOT NULL DEFAULT ''");
addColumn('conversations', 'gemini_session', 'TEXT');
addColumn('conversations', 'chatgpt_session', 'TEXT');
addColumn('conversations', 'project_id', 'INTEGER REFERENCES projects(id) ON DELETE CASCADE');
addColumn('conversations', 'source', 'TEXT');
addColumn('conversations', 'source_id', 'TEXT');
addColumn('conversations', 'pinned', 'INTEGER NOT NULL DEFAULT 0');
addColumn('conversations', 'archived', 'INTEGER NOT NULL DEFAULT 0');
addColumn('conversations', 'parent_id', 'INTEGER REFERENCES conversations(id) ON DELETE SET NULL');
addColumn('conversations', 'parent_message_id', 'INTEGER');
addColumn('messages', 'tools', 'TEXT'); // JSON: ações que o agente fez naquela resposta
addColumn('messages', 'meta', 'TEXT'); // JSON: modelo que respondeu e tokens gastos
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_conversations_source ON conversations(source, source_id) WHERE source IS NOT NULL AND source_id IS NOT NULL');

// ---- Memória central: índice de busca (FTS5) mantido por triggers ----
// Toda escrita em messages/memories atualiza o índice na mesma transação, então editar, apagar, rebobinar e apagar conversa
// nunca deixam texto antigo para trás. Só SQL puro nos triggers: outro processo (versão antiga do app) escreve sem quebrar. Segredos são mascarados na saída (memory-search.js).
addColumn('conversations', 'memory_off', 'INTEGER NOT NULL DEFAULT 0');
db.exec(`
  CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(text, kind UNINDEXED, conv UNINDEXED, role UNINDEXED, tokenize = 'unicode61 remove_diacritics 2');
  CREATE TABLE IF NOT EXISTS memory_facts (
    id INTEGER PRIMARY KEY,
    layer TEXT NOT NULL CHECK (layer IN ('professional', 'global', 'project', 'temporary')),
    project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'current' CHECK (status IN ('current', 'paused', 'historical')),
    source TEXT NOT NULL DEFAULT 'user',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at TEXT
  );
  CREATE TRIGGER IF NOT EXISTS mem_msg_ai AFTER INSERT ON messages WHEN NEW.role IN ('user', 'assistant') BEGIN
    INSERT INTO memory_fts (rowid, text, kind, conv, role)
    SELECT NEW.id, substr(NEW.content, 1, 6000), 'm', NEW.conversation_id, NEW.role
    WHERE length(trim(NEW.content)) >= 3 AND NOT EXISTS (SELECT 1 FROM conversations WHERE id = NEW.conversation_id AND memory_off = 1);
  END;
  CREATE TRIGGER IF NOT EXISTS mem_msg_au AFTER UPDATE OF content ON messages WHEN NEW.role IN ('user', 'assistant') BEGIN
    DELETE FROM memory_fts WHERE rowid = OLD.id AND kind = 'm';
    INSERT INTO memory_fts (rowid, text, kind, conv, role)
    SELECT NEW.id, substr(NEW.content, 1, 6000), 'm', NEW.conversation_id, NEW.role
    WHERE length(trim(NEW.content)) >= 3 AND NOT EXISTS (SELECT 1 FROM conversations WHERE id = NEW.conversation_id AND memory_off = 1);
  END;
  CREATE TRIGGER IF NOT EXISTS mem_msg_ad AFTER DELETE ON messages BEGIN
    DELETE FROM memory_fts WHERE rowid = OLD.id AND kind = 'm';
  END;
  CREATE TRIGGER IF NOT EXISTS mem_mem_ai AFTER INSERT ON memories BEGIN
    INSERT INTO memory_fts (rowid, text, kind, conv, role)
    SELECT -NEW.id, substr(NEW.content, 1, 6000), CASE NEW.scope WHEN 'project' THEN 'n' ELSE 's' END, NEW.conversation_id, NULL
    WHERE length(trim(NEW.content)) >= 3 AND NOT EXISTS (SELECT 1 FROM conversations WHERE id = NEW.conversation_id AND memory_off = 1);
  END;
  CREATE TRIGGER IF NOT EXISTS mem_mem_au AFTER UPDATE OF content ON memories BEGIN
    DELETE FROM memory_fts WHERE rowid = -OLD.id AND kind IN ('n', 's');
    INSERT INTO memory_fts (rowid, text, kind, conv, role)
    SELECT -NEW.id, substr(NEW.content, 1, 6000), CASE NEW.scope WHEN 'project' THEN 'n' ELSE 's' END, NEW.conversation_id, NULL
    WHERE length(trim(NEW.content)) >= 3 AND NOT EXISTS (SELECT 1 FROM conversations WHERE id = NEW.conversation_id AND memory_off = 1);
  END;
  CREATE TRIGGER IF NOT EXISTS mem_mem_ad AFTER DELETE ON memories BEGIN
    DELETE FROM memory_fts WHERE rowid = -OLD.id AND kind IN ('n', 's');
  END;
  CREATE TRIGGER IF NOT EXISTS mem_conv_toggle AFTER UPDATE OF memory_off ON conversations BEGIN
    DELETE FROM memory_fts WHERE conv = NEW.id;
    INSERT INTO memory_fts (rowid, text, kind, conv, role)
    SELECT id, substr(content, 1, 6000), 'm', conversation_id, role FROM messages
    WHERE NEW.memory_off = 0 AND conversation_id = NEW.id AND role IN ('user', 'assistant') AND length(trim(content)) >= 3;
    INSERT INTO memory_fts (rowid, text, kind, conv, role)
    SELECT -id, substr(content, 1, 6000), 's', conversation_id, NULL FROM memories
    WHERE NEW.memory_off = 0 AND conversation_id = NEW.id AND length(trim(content)) >= 3;
  END;
`);

export function rebuildMemoryIndex() {
  db.exec('BEGIN');
  try {
    db.exec(`
      DELETE FROM memory_fts;
      INSERT INTO memory_fts (rowid, text, kind, conv, role)
        SELECT id, substr(content, 1, 6000), 'm', conversation_id, role FROM messages
        WHERE role IN ('user', 'assistant') AND length(trim(content)) >= 3
          AND conversation_id NOT IN (SELECT id FROM conversations WHERE memory_off = 1);
      INSERT INTO memory_fts (rowid, text, kind, conv, role)
        SELECT -id, substr(content, 1, 6000), CASE scope WHEN 'project' THEN 'n' ELSE 's' END, conversation_id, NULL FROM memories
        WHERE length(trim(content)) >= 3
          AND (conversation_id IS NULL OR conversation_id NOT IN (SELECT id FROM conversations WHERE memory_off = 1));
    `);
    db.exec('COMMIT');
  } catch (err) { db.exec('ROLLBACK'); throw err; }
  return memoryIndexStats();
}
export const memoryIndexStats = () => ({ ...db.prepare("SELECT COUNT(*) AS docs, COUNT(DISTINCT conv) AS conversations FROM memory_fts").get(),
  excluded: db.prepare('SELECT COUNT(*) AS n FROM conversations WHERE memory_off = 1').get().n });
// Primeira subida com histórico e índice vazio (ou banco antigo): constrói uma vez.
if (db.prepare('SELECT COUNT(*) AS n FROM memory_fts').get().n === 0 && db.prepare('SELECT COUNT(*) AS n FROM messages').get().n > 0) rebuildMemoryIndex();

const s = {
  projects: db.prepare('SELECT id, name, path, instructions, check_cmd FROM projects ORDER BY name COLLATE NOCASE'),
  project: db.prepare('SELECT id, name, path, instructions, check_cmd FROM projects WHERE id = ?'),
  projectByPath: db.prepare(
    process.platform === 'win32'
      ? 'SELECT id, name, path, instructions, check_cmd FROM projects WHERE path = ? COLLATE NOCASE'
      : 'SELECT id, name, path, instructions, check_cmd FROM projects WHERE path = ?',
  ),
  addProject: db.prepare('INSERT INTO projects (name, path) VALUES (?, ?)'),
  updateProjectPath: db.prepare('UPDATE projects SET path = ? WHERE id = ?'),
  renameProject: db.prepare('UPDATE projects SET name = ? WHERE id = ?'),
  updateProjectInstructions: db.prepare('UPDATE projects SET instructions = ? WHERE id = ?'),
  updateProjectCheckCmd: db.prepare('UPDATE projects SET check_cmd = ? WHERE id = ?'),
  lastConvByProject: db.prepare(`SELECT id, title, model, project_id, updated_at
    FROM conversations WHERE project_id = ? AND archived = 0
    ORDER BY updated_at DESC, id DESC LIMIT 1`),
  lastMessagesOfConv: db.prepare(`SELECT id, role, content, model, tools, meta, created_at
    FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 4`),
  removeProject: db.prepare('DELETE FROM projects WHERE id = ?'),
  list: db.prepare('SELECT id, title, model, project_id, pinned, archived, parent_id, updated_at, memory_off FROM conversations ORDER BY pinned DESC, updated_at DESC, id DESC'),
  get: db.prepare('SELECT * FROM conversations WHERE id = ?'),
  childrenOf: db.prepare('SELECT id, title, model, parent_id, parent_message_id, updated_at FROM conversations WHERE parent_id = ? ORDER BY id'),
  recordDuel: db.prepare('INSERT INTO duels (project_id, prompt, winner_model, loser_model) VALUES (?, ?, ?, ?)'),
  duelStats: db.prepare('SELECT winner_model, COUNT(*) AS wins FROM duels GROUP BY winner_model'),
  recentDuels: db.prepare('SELECT id, project_id, prompt, winner_model, loser_model, created_at FROM duels ORDER BY id DESC LIMIT 10'),
  projectToolMessages: db.prepare(`SELECT m.id, m.conversation_id, m.model, m.tools, c.title,
      (SELECT u.content FROM messages u WHERE u.conversation_id = m.conversation_id AND u.role = 'user' AND u.id < m.id ORDER BY u.id DESC LIMIT 1) AS prompt
    FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    WHERE c.project_id = ? AND m.role = 'assistant' AND m.tools IS NOT NULL
    ORDER BY m.id DESC LIMIT 80`),
  bySource: db.prepare('SELECT id FROM conversations WHERE source = ? AND source_id = ?'),
  byClaudeSession: db.prepare('SELECT id FROM conversations WHERE claude_session = ?'),
  byGeminiSession: db.prepare('SELECT id FROM conversations WHERE gemini_session = ?'),
  byChatgptSession: db.prepare('SELECT id FROM conversations WHERE chatgpt_session = ?'),
  messages: db.prepare('SELECT id, role, content, model, tools, meta, created_at FROM messages WHERE conversation_id = ? ORDER BY id'),
  getMessage: db.prepare('SELECT id, conversation_id, role, content, model, tools, meta, created_at FROM messages WHERE id = ? AND conversation_id = ?'),
  lastUserMessage: db.prepare("SELECT id, conversation_id, role, content, model, tools, meta, created_at FROM messages WHERE conversation_id = ? AND role = 'user' ORDER BY id DESC LIMIT 1"),
  updateMessageContent: db.prepare('UPDATE messages SET content = ? WHERE id = ? AND conversation_id = ?'),
  updateMessageMeta: db.prepare('UPDATE messages SET meta = ? WHERE id = ? AND conversation_id = ?'),
  deleteMessagesAfter: db.prepare('DELETE FROM messages WHERE conversation_id = ? AND id > ?'),
  clearSessions: db.prepare('UPDATE conversations SET claude_session = NULL, gemini_session = NULL, chatgpt_session = NULL WHERE id = ?'),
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
    chatgpt: db.prepare('UPDATE conversations SET chatgpt_session = ? WHERE id = ?'),
  },
  addMessage: db.prepare('INSERT INTO messages (conversation_id, role, content, model, tools, meta) VALUES (?, ?, ?, ?, ?, ?)'),
  addImportedMessage: db.prepare(`INSERT INTO messages
    (conversation_id, role, content, model, tools, meta, created_at)
    VALUES (?, ?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP))`),
  remove: db.prepare('DELETE FROM conversations WHERE id = ?'),
  // shortcut: LIKE varre tudo; trocar por FTS5 se o histórico ficar lento
  // Uma varredura só em messages (a versão anterior varria duas vezes por conversa: ~1,2 s com 3 mil mensagens).
  search: db.prepare(`WITH hit AS (SELECT conversation_id, MAX(id) AS mid FROM messages WHERE content LIKE :q ESCAPE '\\' GROUP BY conversation_id)
    SELECT c.id, c.title, c.model, c.project_id, c.archived, c.updated_at,
      (SELECT content FROM messages WHERE id = hit.mid) AS snippet
    FROM conversations c LEFT JOIN hit ON hit.conversation_id = c.id
    WHERE c.title LIKE :q ESCAPE '\\' OR hit.mid IS NOT NULL
    ORDER BY c.updated_at DESC, c.id DESC LIMIT 30`),
  artifactMessages: db.prepare(`SELECT m.id, m.conversation_id, m.content, m.created_at, c.title AS conversation_title
    FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    WHERE m.role = 'assistant' AND (m.content LIKE '%\`\`\`%' OR m.content LIKE '%~~~%')
    ORDER BY m.id DESC LIMIT 200`),
  memProjectNotes: db.prepare(`SELECT id, project_id, content, model, created_at, updated_at
    FROM memories WHERE scope = 'project' AND project_id IS ? ORDER BY id`),
  // Resumos seguem o projeto ATUAL da conversa (mover a conversa leva o resumo junto).
  memSummaries: db.prepare(`SELECT m.id, m.conversation_id, m.content, m.model, m.upto_message_id, m.updated_at, c.title
    FROM memories m JOIN conversations c ON c.id = m.conversation_id
    WHERE m.scope = 'conversation' AND c.project_id IS ? AND m.conversation_id IS NOT ?
    ORDER BY m.updated_at DESC, m.id DESC LIMIT ?`),
  memSummaryOf: db.prepare("SELECT id, content, model, upto_message_id, updated_at FROM memories WHERE scope = 'conversation' AND conversation_id = ?"),
  memAddNote: db.prepare("INSERT INTO memories (scope, project_id, content, model) VALUES ('project', ?, ?, ?)"),
  memUpsertSummary: db.prepare(`INSERT INTO memories (scope, conversation_id, content, model, upto_message_id)
    VALUES ('conversation', ?, ?, ?, ?)
    ON CONFLICT(conversation_id) DO UPDATE SET content = excluded.content, model = excluded.model,
      upto_message_id = excluded.upto_message_id, updated_at = CURRENT_TIMESTAMP`),
  memUpdate: db.prepare('UPDATE memories SET content = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'),
  memRemove: db.prepare('DELETE FROM memories WHERE id = ?'),
  fileUpsert: db.prepare(`INSERT INTO conversation_files (conversation_id, path, path_key, source) VALUES (?, ?, ?, ?)
    ON CONFLICT(conversation_id, path_key) DO UPDATE SET updated_at = CURRENT_TIMESTAMP, path = excluded.path`),
  fileByKey: db.prepare('SELECT * FROM conversation_files WHERE conversation_id = ? AND path_key = ?'),
  fileGet: db.prepare('SELECT * FROM conversation_files WHERE id = ?'),
  fileList: db.prepare('SELECT * FROM conversation_files WHERE conversation_id = ? ORDER BY updated_at, id'),
  memCountAfter: db.prepare('SELECT COUNT(*) AS n, MAX(id) AS last FROM messages WHERE conversation_id = ? AND id > ?'),
};

// ---- Arquivos da conversa ----
export function registerFile(convId, path, pathKey, source = 'tool') {
  s.fileUpsert.run(convId, path, pathKey, source);
  return s.fileByKey.get(convId, pathKey);
}
export const findFile = (convId, pathKey) => s.fileByKey.get(convId, pathKey);
export const getFile = id => s.fileGet.get(id);
export const listFiles = convId => s.fileList.all(convId);

// ---- Memória central: busca, fatos e controles ----
// Resultado bruto da busca: já com data, título e projeto da origem. `match` vem de buildMatchQuery().
export function searchMemoryRaw(match, limit = 60) {
  return db.prepare(`
    SELECT memory_fts.rowid AS rid, memory_fts.kind AS kind, memory_fts.conv AS conv, memory_fts.role AS role,
      bm25(memory_fts) AS rank, snippet(memory_fts, 0, '', '', '…', 40) AS snippet,
      COALESCE(m.created_at, mm.updated_at) AS at, COALESCE(c.project_id, mm.project_id) AS project_id, c.title AS title
    FROM memory_fts
    LEFT JOIN messages m ON memory_fts.kind = 'm' AND m.id = memory_fts.rowid
    LEFT JOIN memories mm ON memory_fts.kind IN ('s', 'n') AND mm.id = -memory_fts.rowid
    LEFT JOIN conversations c ON c.id = memory_fts.conv
    WHERE memory_fts MATCH ? ORDER BY rank LIMIT ?`).all(match, limit);
}
export const setMemoryOff = (id, off) => db.prepare('UPDATE conversations SET memory_off = ? WHERE id = ?').run(off ? 1 : 0, id).changes > 0;
export const listFacts = ({ projectId = null, all = false } = {}) => db.prepare(`
  SELECT * FROM memory_facts WHERE ${all ? '1' : "(layer IN ('professional', 'global', 'temporary') OR (layer = 'project' AND project_id = ?)) AND status IN ('current', 'paused') AND (expires_at IS NULL OR expires_at > CURRENT_TIMESTAMP)"}
  ORDER BY layer, id`).all(...(all ? [] : [projectId ?? -1]));
export function addFact({ layer, text, status = 'current', projectId = null, expiresAt = null, source = 'user' }) {
  return Number(db.prepare('INSERT INTO memory_facts (layer, project_id, text, status, expires_at, source) VALUES (?, ?, ?, ?, ?, ?)').run(layer, projectId, text, status, expiresAt, source).lastInsertRowid);
}
export const updateFact = (id, { text, status }) => db.prepare('UPDATE memory_facts SET text = COALESCE(?, text), status = COALESCE(?, status), updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(text ?? null, status ?? null, id).changes > 0;
export const removeFact = id => db.prepare('DELETE FROM memory_facts WHERE id = ?').run(id).changes > 0;
// Resumo gerado antes de uma edição ou rebobinação já não descreve a conversa: apaga (o índice acompanha por trigger).
const dropStaleSummary = (convId, keptUpToId) => db.prepare("DELETE FROM memories WHERE scope = 'conversation' AND conversation_id = ? AND upto_message_id > ?").run(convId, keptUpToId);

// ---- Memória compartilhada ----
export const listProjectNotes = projectId => s.memProjectNotes.all(projectId ?? null);
export const listSummaries = (projectId, { exceptConversationId = null, limit = 50 } = {}) =>
  s.memSummaries.all(projectId ?? null, exceptConversationId, limit);
export const getSummary = convId => s.memSummaryOf.get(convId);
export const addProjectNote = (projectId, content, model = null) => Number(s.memAddNote.run(projectId ?? null, content, model).lastInsertRowid);
export const saveSummary = (convId, content, model, uptoMessageId) => s.memUpsertSummary.run(convId, content, model, uptoMessageId);
export const updateMemory = (id, content) => s.memUpdate.run(content, id).changes > 0;
export const removeMemory = id => s.memRemove.run(id).changes > 0;
// Mensagens novas desde o último resumo (para não resumir a mesma coisa duas vezes).
export const messagesSince = (convId, afterId = 0) => s.memCountAfter.get(convId, afterId || 0);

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
export const updateProjectPath = (id, path) => s.updateProjectPath.run(path, id).changes > 0;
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

export function recordDuel({ projectId = null, prompt, winnerModel, loserModel }) {
  return Number(s.recordDuel.run(projectId, String(prompt || '').slice(0, 1000), winnerModel, loserModel).lastInsertRowid);
}

export function getDuelStats() {
  const rows = s.duelStats.all();
  const wins = { claude: 0, gemini: 0 };
  let total = 0;
  for (const r of rows) {
    if (r.winner_model === 'claude' || r.winner_model === 'gemini') wins[r.winner_model] = Number(r.wins);
    total += Number(r.wins);
  }
  return { total, wins, recent: s.recentDuels.all() };
}

export function getConversationTree(convId) {
  let root = s.get.get(convId);
  if (!root) return null;
  const seen = new Set([root.id]);
  while (root.parent_id && !seen.has(root.parent_id)) {
    const up = s.get.get(root.parent_id);
    if (!up) break;
    seen.add(up.id);
    root = up;
  }
  const nodes = [];
  const queue = [{ id: root.id, depth: 0 }];
  const visited = new Set();
  while (queue.length && nodes.length < 40) {
    const { id, depth } = queue.shift();
    if (visited.has(id)) continue;
    visited.add(id);
    const c = s.get.get(id);
    if (!c) continue;
    nodes.push({
      id: c.id,
      title: c.title,
      model: c.model,
      parentId: c.parent_id || null,
      updatedAt: c.updated_at,
      depth,
      current: c.id === convId,
    });
    for (const ch of s.childrenOf.all(c.id)) {
      queue.push({ id: ch.id, depth: depth + 1 });
    }
  }
  return { rootId: root.id, currentId: convId, nodes };
}

export function findAgentEditsForFile(projectId, relPath) {
  if (!projectId || !relPath) return [];
  const norm = String(relPath).replaceAll('\\', '/').toLowerCase();
  const rows = s.projectToolMessages.all(projectId);
  const out = [];
  for (const r of rows) {
    let tools = [];
    try { tools = JSON.parse(r.tools); } catch { continue; }
    const snippets = [];
    for (const t of tools) {
      const inp = t?.input || {};
      const fp = String(inp.file_path || inp.path || inp.Path || inp.TargetFile || '').replaceAll('\\', '/').toLowerCase();
      if (!fp || (!fp.endsWith(norm) && fp !== norm)) continue;
      if (typeof inp.new_string === 'string') snippets.push(inp.new_string);
      if (typeof inp.Replacement === 'string') snippets.push(inp.Replacement);
      if (typeof inp.content === 'string') snippets.push(inp.content);
      if (typeof inp.Content === 'string') snippets.push(inp.Content);
      const list = Array.isArray(inp.edits) ? inp.edits : Array.isArray(inp.Edits) ? inp.Edits : [];
      for (const ed of list) {
        if (typeof ed?.new_string === 'string') snippets.push(ed.new_string);
        if (typeof ed?.Replacement === 'string') snippets.push(ed.Replacement);
      }
    }
    if (snippets.length) {
      out.push({
        model: r.model || 'claude',
        convId: r.conversation_id,
        title: r.title,
        prompt: String(r.prompt || '').replace(/\s+/g, ' ').trim().slice(0, 140),
        snippets,
      });
    }
  }
  return out;
}

// Rebobina a conversa para editar uma mensagem do usuário: atualiza o texto, apaga tudo depois e zera as sessões dos CLIs.
export function rewindForEdit(conversationId, messageId, content) {
  db.exec('BEGIN');
  try {
    const msg = s.getMessage.get(messageId, conversationId);
    if (!msg || msg.role !== 'user') { db.exec('ROLLBACK'); return null; }
    s.updateMessageContent.run(content, messageId, conversationId);
    s.deleteMessagesAfter.run(conversationId, messageId);
    dropStaleSummary(conversationId, messageId - 1);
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
    dropStaleSummary(conversationId, msg.id);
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
    db.prepare('UPDATE conversations SET parent_id = ?, parent_message_id = ? WHERE id = ?').run(conversationId, upToMessageId, newId);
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
  if (model === 'chatgpt') return Boolean(s.byChatgptSession.get(sessionId));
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

// Tarefas agendadas: um prompt que o servidor roda sozinho no horário (modo plano, só leitura).
db.exec(`
  CREATE TABLE IF NOT EXISTS schedules (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    prompt TEXT NOT NULL,
    model TEXT NOT NULL,
    variant TEXT NOT NULL DEFAULT '',
    run_at INTEGER NOT NULL,
    repeat TEXT NOT NULL DEFAULT '',
    last_run_at INTEGER,
    last_conversation_id INTEGER,
    done INTEGER NOT NULL DEFAULT 0
  );
`);
export const listSchedules = () => db.prepare('SELECT * FROM schedules ORDER BY done, run_at').all();
export const addSchedule = ({ title, prompt, model, variant = '', runAt, repeat = '' }) =>
  Number(db.prepare('INSERT INTO schedules (title, prompt, model, variant, run_at, repeat) VALUES (?, ?, ?, ?, ?, ?)').run(title, prompt, model, variant, runAt, repeat).lastInsertRowid);
export const removeSchedule = id => db.prepare('DELETE FROM schedules WHERE id = ?').run(id).changes > 0;
export const dueSchedules = (now = Date.now()) => db.prepare('SELECT * FROM schedules WHERE done = 0 AND run_at <= ? ORDER BY run_at').all(now);
// Marca a execução e já grava o próximo horário (ou encerra), antes de rodar: um crash não repete a tarefa.
export const markScheduleRan = (id, { nextAt = null, conversationId = null, now = Date.now() } = {}) =>
  db.prepare('UPDATE schedules SET last_run_at = ?, last_conversation_id = COALESCE(?, last_conversation_id), run_at = COALESCE(?, run_at), done = ? WHERE id = ?')
    .run(now, conversationId, nextAt, nextAt == null ? 1 : 0, id).changes > 0;
export const setScheduleConversation = (id, conversationId) => db.prepare('UPDATE schedules SET last_conversation_id = ? WHERE id = ?').run(conversationId, id).changes > 0;
