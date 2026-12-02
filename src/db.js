// Histórico das conversas em SQLite (node:sqlite, nativo do Node 22+)
const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

const dir = path.join(__dirname, '..', 'data');
fs.mkdirSync(dir, { recursive: true });
const db = new DatabaseSync(path.join(dir, 'hub.db'));

db.exec(`
  CREATE TABLE IF NOT EXISTS conversations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    model TEXT NOT NULL,
    claude_session TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    model TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );
`);

module.exports = {
  createConversation(model, firstMessage) {
    const title = firstMessage.trim().replace(/\s+/g, ' ').slice(0, 60);
    const r = db.prepare('INSERT INTO conversations (title, model) VALUES (?, ?)').run(title, model);
    return this.getConversation(Number(r.lastInsertRowid));
  },
  getConversation(id) {
    const c = db.prepare('SELECT * FROM conversations WHERE id = ?').get(id);
    if (!c) return null;
    return { ...c, messages: this.getMessages(id) };
  },
  listConversations() {
    return db.prepare('SELECT id, title, model, updated_at FROM conversations ORDER BY updated_at DESC').all();
  },
  getMessages(id) {
    return db.prepare('SELECT role, content, model FROM messages WHERE conversation_id = ? ORDER BY id').all(id);
  },
  addMessage(id, role, content, model) {
    db.prepare('INSERT INTO messages (conversation_id, role, content, model) VALUES (?, ?, ?, ?)').run(id, role, content, model);
    db.prepare("UPDATE conversations SET updated_at = datetime('now') WHERE id = ?").run(id);
  },
  setClaudeSession(id, session) {
    db.prepare('UPDATE conversations SET claude_session = ? WHERE id = ?').run(session, id);
  },
  deleteConversation(id) {
    db.prepare('DELETE FROM messages WHERE conversation_id = ?').run(id);
    db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
  },
};
