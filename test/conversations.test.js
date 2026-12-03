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

test('PATCH /api/projects/:id renomeia só o nome do projeto', async () => {
  const p = db.addProject('nome-velho', join(dataDir, 'ren'));
  const res = await fetch(`${base}/api/projects/${p.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: ' Novo nome ' }) });
  assert.equal(res.status, 200);
  assert.equal(db.getProject(p.id).name, 'Novo nome');
  assert.equal(db.getProject(p.id).path, p.path);
  const bad = await fetch(`${base}/api/projects/${p.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{"name":"  "}' });
  assert.equal(bad.status, 400);
});

test('PATCH pinned fixa a conversa no topo da lista', async () => {
  const old = db.createConversation('Antiga fixada', 'claude', null);
  db.createConversation('Mais nova', 'claude', null);
  assert.equal((await patch(`/api/conversations/${old}`, { pinned: true })).status, 200);
  assert.equal(db.listConversations()[0].id, old);
  await patch(`/api/conversations/${old}`, { pinned: false });
  assert.equal(db.getConversation(old).pinned, 0);
});

test('rewindForEdit atualiza mensagem do usuário, corta o resto e zera sessões dos CLIs', async () => {
  const convId = db.createConversation('Editar turno', 'claude', null);
  const m1 = db.addMessage(convId, 'user', 'Primeira pergunta');
  const m2 = db.addMessage(convId, 'assistant', 'Primeira resposta', 'claude');
  const m3 = db.addMessage(convId, 'user', 'Segunda pergunta');
  db.addMessage(convId, 'assistant', 'Segunda resposta', 'claude');
  db.addMessage(convId, 'user', 'Terceira pergunta');
  db.setSession(convId, 'claude', '11111111-1111-1111-1111-111111111111');
  db.setSession(convId, 'gemini', '22222222-2222-2222-2222-222222222222');

  // Mensagem do assistente não pode ser editada
  assert.equal(db.rewindForEdit(convId, m2, 'Tentativa'), null);
  assert.equal(db.getMessages(convId).length, 5);

  const res = db.rewindForEdit(convId, m3, 'Segunda pergunta corrigida');
  assert.ok(res);
  assert.equal(res.message.id, m3);
  assert.equal(res.message.content, 'Segunda pergunta corrigida');
  assert.deepEqual(res.history.map(m => m.id), [m1, m2]);

  const saved = db.getMessages(convId);
  assert.deepEqual(saved.map(m => ({ id: m.id, role: m.role, content: m.content })), [
    { id: m1, role: 'user', content: 'Primeira pergunta' },
    { id: m2, role: 'assistant', content: 'Primeira resposta' },
    { id: m3, role: 'user', content: 'Segunda pergunta corrigida' },
  ]);
  const conv = db.getConversation(convId);
  assert.equal(conv.claude_session, null);
  assert.equal(conv.gemini_session, null);
});

test('rewindForRegenerate remove última resposta, mantém última fala do usuário e zera sessões', async () => {
  const convId = db.createConversation('Regenerar turno', 'claude', null);
  const m1 = db.addMessage(convId, 'user', 'Oi');
  const m2 = db.addMessage(convId, 'assistant', 'Olá', 'claude');
  const m3 = db.addMessage(convId, 'user', 'Explique SQLite');
  db.addMessage(convId, 'assistant', 'Resposta antiga', 'claude');
  db.setSession(convId, 'claude', '33333333-3333-3333-3333-333333333333');
  db.setSession(convId, 'gemini', '44444444-4444-4444-4444-444444444444');

  const res = db.rewindForRegenerate(convId);
  assert.ok(res);
  assert.equal(res.message.id, m3);
  assert.equal(res.message.content, 'Explique SQLite');
  assert.deepEqual(res.history.map(m => m.id), [m1, m2]);
  assert.deepEqual(db.getMessages(convId).map(m => m.id), [m1, m2, m3]);
  assert.equal(db.getConversation(convId).claude_session, null);
  assert.equal(db.getConversation(convId).gemini_session, null);

  // Funciona também quando a última resposta falhou e não foi salva
  const again = db.rewindForRegenerate(convId);
  assert.equal(again.message.id, m3);
  assert.deepEqual(again.history.map(m => m.id), [m1, m2]);

  // Conversa vazia retorna null
  const emptyId = db.createConversation('Vazia', 'claude', null);
  assert.equal(db.rewindForRegenerate(emptyId), null);
});

test('POST /api/chat/edit e /api/chat/regenerate validam entrada e GET expõe id nas mensagens', async () => {
  const convId = db.createConversation('Validação', 'claude', null);
  const uId = db.addMessage(convId, 'user', 'Pergunta');
  const aId = db.addMessage(convId, 'assistant', 'Resposta', 'claude');

  const got = await (await fetch(`${base}/api/conversations/${convId}`)).json();
  assert.deepEqual(got.messages.map(m => m.id), [uId, aId]);

  const post = async (path, body) => {
    const r = await fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, data: await r.json() };
  };

  assert.equal((await post('/api/chat/edit', { conversationId: convId, messageId: uId, message: '   ', model: 'claude' })).status, 400);
  assert.equal((await post('/api/chat/edit', { conversationId: convId, messageId: aId, message: 'Novo', model: 'claude' })).status, 404);
  assert.equal((await post('/api/chat/edit', { conversationId: 999999, messageId: uId, message: 'Novo', model: 'claude' })).status, 404);
  assert.equal((await post('/api/chat/edit', { conversationId: convId, messageId: uId, message: 'Novo', model: 'invalido' })).status, 400);

  const emptyId = db.createConversation('Sem falas', 'claude', null);
  assert.equal((await post('/api/chat/regenerate', { conversationId: emptyId, model: 'claude' })).status, 400);
  assert.equal((await post('/api/chat/regenerate', { conversationId: 999999, model: 'claude' })).status, 404);
  assert.equal((await post('/api/chat/regenerate', { conversationId: convId, model: 'invalido' })).status, 400);
});
