import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, parse } from 'node:path';

const dataDir = mkdtempSync(join(tmpdir(), 'hub-conv-test-'));
process.env.HUB_DATA = dataDir;

const db = await import('../src/db.js');
const { createServer } = await import('../server.js');
const { exportFilename, formatConversationMarkdown } = await import('../public/export.js');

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

test('PATCH /api/projects/:id salva e limpa instruções por projeto', async () => {
  const p = db.addProject('proj-inst', join(dataDir, 'inst'));
  assert.equal(db.getProject(p.id).instructions, '');

  let r = await patch(`/api/projects/${p.id}`, { instructions: '  Sempre responda em PT-BR.  ' });
  assert.equal(r.status, 200);
  assert.equal(r.data.instructions, 'Sempre responda em PT-BR.');
  assert.equal(db.getProject(p.id).instructions, 'Sempre responda em PT-BR.');

  // Limpar instruções com string vazia funciona
  r = await patch(`/api/projects/${p.id}`, { instructions: '   ' });
  assert.equal(r.status, 200);
  assert.equal(db.getProject(p.id).instructions, '');

  // Validações
  assert.equal((await patch(`/api/projects/${p.id}`, {})).status, 400);
  assert.equal((await patch(`/api/projects/${p.id}`, { instructions: 123 })).status, 400);
  assert.equal((await patch('/api/projects/999999', { instructions: 'oi' })).status, 404);
});

test('PATCH /api/conversations/:id arquiva e desarquiva conversa', async () => {
  const convId = db.createConversation('Para arquivar', 'claude', null);
  assert.equal(db.getConversation(convId).archived, 0);

  let r = await patch(`/api/conversations/${convId}`, { archived: true });
  assert.equal(r.status, 200);
  assert.equal(db.getConversation(convId).archived, 1);

  const list = await (await fetch(`${base}/api/conversations`)).json();
  const item = list.find(c => c.id === convId);
  assert.equal(item.archived, 1);

  r = await patch(`/api/conversations/${convId}`, { archived: false });
  assert.equal(r.status, 200);
  assert.equal(db.getConversation(convId).archived, 0);
});

test('POST /api/conversations/:id/fork copia histórico até a mensagem escolhida e zera sessões', async () => {
  const proj = db.addProject('proj-fork', join(dataDir, 'fork'));
  const convId = db.createConversation('Debate arquitetura', 'claude', proj.id);
  const m1 = db.addMessage(convId, 'user', 'Pergunta 1');
  const m2 = db.addMessage(convId, 'assistant', 'Resposta 1', 'claude', [{ name: 'Read', title: 'server.js', status: 'done' }], { modelId: 'claude-sonnet' });
  db.addMessage(convId, 'user', 'Pergunta 2');
  db.addMessage(convId, 'assistant', 'Resposta 2', 'claude');
  db.setSession(convId, 'claude', '55555555-5555-5555-5555-555555555555');

  const post = async (path, body) => {
    const res = await fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  };

  assert.equal((await post(`/api/conversations/${convId}/fork`, { messageId: 0 })).status, 400);
  assert.equal((await post(`/api/conversations/${convId}/fork`, { messageId: 999999 })).status, 404);
  assert.equal((await post('/api/conversations/999999/fork', { messageId: m1 })).status, 404);

  const res = await post(`/api/conversations/${convId}/fork`, { messageId: m2 });
  assert.equal(res.status, 200);
  assert.notEqual(res.data.id, convId);
  assert.equal(res.data.title, 'Debate arquitetura (ramificação)');
  assert.equal(res.data.project_id, proj.id);

  const forkedConv = db.getConversation(res.data.id);
  assert.equal(forkedConv.claude_session, null);
  assert.equal(forkedConv.gemini_session, null);

  const forkedMsgs = db.getMessages(res.data.id);
  assert.equal(forkedMsgs.length, 2);
  assert.equal(forkedMsgs[0].content, 'Pergunta 1');
  assert.equal(forkedMsgs[1].content, 'Resposta 1');
  assert.deepEqual(forkedMsgs[1].tools, [{ name: 'Read', title: 'server.js', status: 'done' }]);
  assert.deepEqual(forkedMsgs[1].meta, { modelId: 'claude-sonnet' });

  // Original continua intacta
  assert.equal(db.getMessages(convId).length, 4);
});

test('exportação Markdown gera nome seguro e formata mensagens e ferramentas', () => {
  assert.equal(exportFilename('Revisão: API & Auth (v2)!'), 'revisao-api-auth-v2.md');
  assert.equal(exportFilename('   '), 'conversa.md');

  const md = formatConversationMarkdown({
    title: 'Teste Export',
    updated_at: '2026-12-03 10:00:00',
    messages: [
      { role: 'user', content: 'Oi Claude' },
      {
        role: 'assistant',
        model: 'claude',
        content: 'Olá! Tudo certo.',
        meta: { modelId: 'claude-sonnet-4' },
        tools: [{ name: 'Read', title: 'package.json', status: 'done' }],
      },
    ],
  }, { project: { name: 'aquinos-hub', path: 'C:\\dev\\aquinos-hub' } });

  assert.match(md, /^# Teste Export/);
  assert.match(md, /\*\*Projeto:\*\* aquinos-hub/);
  assert.match(md, /## Você\n\nOi Claude/);
  assert.match(md, /## Claude \(claude-sonnet-4\)/);
  assert.match(md, /<summary>Ações executadas \(1\)<\/summary>/);
  assert.match(md, /- \*\*Read\*\* — `package\.json` \(done\)/);
  assert.match(md, /Olá! Tudo certo\./);
});

test('createCompactedConversation e updateMessageMeta persistem resumo e segunda opinião', () => {
  const convId = db.createConversation('Sessão longa', 'claude', null);
  db.addMessage(convId, 'user', 'Pergunta');
  const replyId = db.addMessage(convId, 'assistant', 'Resposta', 'claude', null, { modelId: 'sonnet' });

  const ok = db.updateMessageMeta(convId, replyId, { modelId: 'sonnet', secondOpinion: { model: 'gemini', content: 'Concordo.' } });
  assert.equal(ok, true);
  assert.equal(db.getMessages(convId)[1].meta.secondOpinion.content, 'Concordo.');

  const compact = db.createCompactedConversation(convId, '## Objetivo\nResumo pronto');
  assert.equal(compact.title, 'Sessão longa (resumo)');
  const cMsgs = db.getMessages(compact.id);
  assert.equal(cMsgs.length, 2);
  assert.equal(cMsgs[1].meta.compactedFrom, convId);
  assert.match(cMsgs[1].content, /Resumo pronto/);
});

test('pasta apontando para a raiz do disco não vira cwd silencioso do agente', async () => {
  const root = parse(tmpdir()).root; // C:\ no Windows, / no resto
  const post = (path, body) => fetch(`${base}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  // 1. não dá para cadastrar a raiz como pasta de projeto
  const add = await post('/api/projects', { path: root });
  assert.equal(add.status, 400);
  assert.match((await add.json()).error, /raiz/);
  // 2. projeto antigo já salvo com a raiz: o chat recusa com aviso, em vez de rodar o agente em C:\
  const bad = db.addProject('fork gta', root);
  const convId = db.createConversation('Status', 'claude', bad.id);
  const chat = await post('/api/chat', { conversationId: convId, model: 'claude', message: 'oi' });
  assert.equal(chat.status, 400);
  assert.match((await chat.json()).error, /raiz/);
  assert.equal(db.getMessages(convId).length, 0); // nada gravado nem spawnado
  // 3. dá para corrigir o caminho sem apagar o projeto (apagar levaria as conversas junto)
  const real = join(dataDir, 'fork-gta');
  mkdirSync(real);
  const fixed = await patch(`/api/projects/${bad.id}`, { path: real });
  assert.equal(fixed.status, 200);
  assert.equal(db.getProject(bad.id).path, real);
  assert.equal((await patch(`/api/projects/${bad.id}`, { path: root })).status, 400);
});
