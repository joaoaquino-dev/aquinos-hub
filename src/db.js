import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const DATA_DIR = process.env.HUB_DATA || join(import.meta.dirname, '..', 'data');
mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(join(DATA_DIR, 'hub.db'));
db.exec(`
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
addColumn('conversations', 'gemini_session', 'TEXT');
addColumn('conversations', 'project_id', 'INTEGER REFERENCES projects(id) ON DELETE CASCADE');
addColumn('messages', 'tools', 'TEXT'); // JSON: ações que o agente fez naquela resposta
addColumn('messages', 'meta', 'TEXT'); // JSON: modelo que respondeu e tokens gastos

const s = {
  projects: db.prepare('SELECT id, name, path FROM projects ORDER BY name COLLATE NOCASE'),
  project: db.prepare('SELECT id, name, path FROM projects WHERE id = ?'),
  projectByPath: db.prepare('SELECT id, name, path FROM projects WHERE path = ?'),
  addProject: db.prepare('INSERT INTO projects (name, path) VALUES (?, ?)'),
  removeProject: db.prepare('DELETE FROM projects WHERE id = ?'),
  list: db.prepare('SELECT id, title, model, project_id, updated_at FROM conversations ORDER BY updated_at DESC, id DESC'),
  get: db.prepare('SELECT * FROM conversations WHERE id = ?'),
  messages: db.prepare('SELECT role, content, model, tools, meta, created_at FROM messages WHERE conversation_id = ? ORDER BY id'),
  create: db.prepare('INSERT INTO conversations (title, model, project_id) VALUES (?, ?, ?)'),
  touch: db.prepare('UPDATE conversations SET model = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'),
  rename: db.prepare('UPDATE conversations SET title = ? WHERE id = ?'),
  setSession: {
    claude: db.prepare('UPDATE conversations SET claude_session = ? WHERE id = ?'),
    gemini: db.prepare('UPDATE conversations SET gemini_session = ? WHERE id = ?'),
  },
  addMessage: db.prepare('INSERT INTO messages (conversation_id, role, content, model, tools, meta) VALUES (?, ?, ?, ?, ?, ?)'),
  remove: db.prepare('DELETE FROM conversations WHERE id = ?'),
};

export const listProjects = () => s.projects.all();
export const getProject = id => s.project.get(id);
export function addProject(name, path) {
  return s.projectByPath.get(path) || s.project.get(Number(s.addProject.run(name, path).lastInsertRowid));
}
export const removeProject = id => s.removeProject.run(id).changes > 0;

export const listConversations = () => s.list.all();
export const getConversation = id => s.get.get(id);
export const getMessages = id => s.messages.all(id).map(m => ({ ...m, tools: m.tools ? JSON.parse(m.tools) : [], meta: m.meta ? JSON.parse(m.meta) : null }));
export const createConversation = (title, model, projectId = null) => Number(s.create.run(title, model, projectId).lastInsertRowid);
export const touchConversation = (id, model) => s.touch.run(model, id);
export const renameConversation = (id, title) => s.rename.run(title, id).changes > 0;
export const setSession = (id, model, session) => s.setSession[model].run(session, id);
export const addMessage = (id, role, content, model = null, tools = null, meta = null) =>
  s.addMessage.run(id, role, content, model, tools?.length ? JSON.stringify(tools) : null, meta ? JSON.stringify(meta) : null);
export const deleteConversation = id => s.remove.run(id).changes > 0;
