import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dir = join(import.meta.dirname, '..', 'data');
mkdirSync(dir, { recursive: true });
const db = new DatabaseSync(join(dir, 'hub.db'));
db.exec(`
  PRAGMA foreign_keys = ON;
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
// Bancos criados antes do gemini_session
if (!db.prepare('PRAGMA table_info(conversations)').all().some(c => c.name === 'gemini_session')) {
  db.exec('ALTER TABLE conversations ADD COLUMN gemini_session TEXT');
}

const s = {
  list: db.prepare('SELECT id, title, model, updated_at FROM conversations ORDER BY updated_at DESC, id DESC'),
  get: db.prepare('SELECT * FROM conversations WHERE id = ?'),
  messages: db.prepare('SELECT role, content, model, created_at FROM messages WHERE conversation_id = ? ORDER BY id'),
  create: db.prepare('INSERT INTO conversations (title, model) VALUES (?, ?)'),
  touch: db.prepare('UPDATE conversations SET model = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'),
  setSession: {
    claude: db.prepare('UPDATE conversations SET claude_session = ? WHERE id = ?'),
    gemini: db.prepare('UPDATE conversations SET gemini_session = ? WHERE id = ?'),
  },
  addMessage: db.prepare('INSERT INTO messages (conversation_id, role, content, model) VALUES (?, ?, ?, ?)'),
  remove: db.prepare('DELETE FROM conversations WHERE id = ?'),
};

export const listConversations = () => s.list.all();
export const getConversation = id => s.get.get(id);
export const getMessages = id => s.messages.all(id);
export const createConversation = (title, model) => Number(s.create.run(title, model).lastInsertRowid);
export const touchConversation = (id, model) => s.touch.run(model, id);
export const setSession = (id, model, session) => s.setSession[model].run(session, id);
export const addMessage = (id, role, content, model = null) => s.addMessage.run(id, role, content, model);
export const deleteConversation = id => s.remove.run(id).changes > 0;
