import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dataDir = mkdtempSync(join(tmpdir(), 'hub-conv-test-'));
process.env.HUB_DATA = dataDir;

const db = await import('../src/db.js');
const { createServer } = await import('../server.js');

const server = createServer();
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const { port } = server.address();
const base = `http://127.0.0.1:${port}`;

test.after(() => {
  server.close();
  try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
});

test('busca acha conversa por título e por mensagem, escapando % e _', async () => {
  const a = db.createConversation('Roteiro canal dark', 'claude');
  const b = db.createConversation('Outra', 'claude');
  db.addMessage(b, 'user', 'como faço 100% de cobertura_total no teste?');
  const get = async q => (await fetch(`${base}/api/search?q=${encodeURIComponent(q)}`)).json();
  assert.deepEqual((await get('ROTEIRO')).map(r => r.id), [a]);
  const [hit] = await get('100%');
  assert.equal(hit.id, b);
  assert.match(hit.snippet, /100% de cobertura/);
  assert.deepEqual((await get('a_dark')).map(r => r.id), []); // _ não vira curinga
  assert.deepEqual(await get('xyz%_naoexiste'), []);
  assert.deepEqual(await get('  '), []);
});

async function patch(path, body) {
  const res = await fetch(`${base}${path}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}

test('PATCH /api/conversations/:id move conversa entre projetos e soltas', async () => {
  const projA = db.addProject('proj-a', join(dataDir, 'a'));
  const projB = db.addProject('proj-b', join(dataDir, 'b'));
  const convId = db.createConversation('Conversa teste', 'claude', null);

  let r = await patch(`/api/conversations/${convId}`, { projectId: projA.id });
  assert.equal(r.status, 200);
  assert.equal(db.getConversation(convId).project_id, projA.id);

  r = await patch(`/api/conversations/${convId}`, { projectId: projB.id });
  assert.equal(r.status, 200);
  assert.equal(db.getConversation(convId).project_id, projB.id);

  r = await patch(`/api/conversations/${convId}`, { projectId: null });
  assert.equal(r.status, 200);
  assert.equal(db.getConversation(convId).project_id, null);
});

test('PATCH /api/conversations/:id valida projeto inexistente, título e corpo vazio', async () => {
  const convId = db.createConversation('Inicial', 'claude', null);

  assert.equal((await patch(`/api/conversations/${convId}`, {})).status, 400);
  assert.equal((await patch(`/api/conversations/${convId}`, { projectId: 999999 })).status, 404);
  assert.equal((await patch('/api/conversations/999999', { projectId: null })).status, 404);

  const renamed = await patch(`/api/conversations/${convId}`, { title: 'Renomeada' });
  assert.equal(renamed.status, 200);
  assert.equal(db.getConversation(convId).title, 'Renomeada');
});
