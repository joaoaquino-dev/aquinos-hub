import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dataDir = mkdtempSync(join(tmpdir(), 'hub-memory-test-'));
process.env.HUB_DATA = dataDir;

const db = await import('../src/db.js');
const { buildMemoryBlock, createSummaryScheduler, shouldSummarize } = await import('../src/memory.js');
const { createServer } = await import('../server.js');

const server = createServer();
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${server.address().port}`;
const call = (path, method = 'GET', body) => fetch(base + path, {
  method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined,
}).then(async r => ({ status: r.status, data: await r.json() }));

test.after(() => {
  server.close();
  try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
});

test('bloco de memória junta notas e resumos e respeita o teto', () => {
  assert.equal(buildMemoryBlock({}), '');
  const block = buildMemoryBlock({
    notes: [{ content: 'usa SQLite\ncom WAL' }],
    summaries: [
      { title: 'A', updated_at: '2026-12-20 10:00:00', content: 'resumo A' },
      { title: 'B', updated_at: '2026-12-19 10:00:00', content: 'resumo B' },
      { title: 'C', updated_at: '2026-12-18 10:00:00', content: 'resumo C' },
    ],
  });
  assert.match(block, /- usa SQLite com WAL/);
  assert.match(block, /### A \(2026-12-20\)\nresumo A/);
  assert.doesNotMatch(block, /resumo C/, 'só os 2 resumos mais recentes');
  const tiny = buildMemoryBlock({ notes: Array.from({ length: 50 }, (_, i) => ({ content: 'x'.repeat(500) + i })) },
    { totalChars: 1200, noteChars: 600, summaryChars: 900, summaries: 2 });
  assert.ok(tiny.length <= 1200);
});

test('resumo só com mensagens novas suficientes', () => {
  assert.equal(shouldSummarize(3), false);
  assert.equal(shouldSummarize(4), true);
});

test('agendador reinicia a contagem a cada resposta', async () => {
  const ran = [];
  const sch = createSummaryScheduler({ delayMs: 20, run: id => ran.push(id) });
  sch.schedule(1);
  sch.schedule(1);
  sch.schedule(2);
  sch.cancel(2);
  await new Promise(r => setTimeout(r, 60));
  assert.deepEqual(ran, [1]);
});

test('db: notas por projeto, resumo único por conversa e contagem desde o último resumo', () => {
  const p = db.addProject('Mem', join(dataDir, 'mem'));
  const c1 = db.createConversation('Conversa 1', 'claude', p.id);
  const c2 = db.createConversation('Conversa 2', 'chatgpt', p.id);
  const m1 = db.addMessage(c1, 'user', 'oi');
  db.addMessage(c1, 'assistant', 'olá', 'claude');
  db.addProjectNote(p.id, 'decisão X');
  assert.deepEqual(db.listProjectNotes(p.id).map(n => n.content), ['decisão X']);

  assert.equal(db.messagesSince(c1, 0).n, 2);
  db.saveSummary(c1, 'v1', 'claude', m1);
  db.saveSummary(c1, 'v2', 'claude', m1 + 1);
  assert.equal(db.getSummary(c1).content, 'v2');
  assert.equal(db.messagesSince(c1, db.getSummary(c1).upto_message_id).n, 0);

  assert.equal(db.listSummaries(p.id).length, 1);
  assert.equal(db.listSummaries(p.id, { exceptConversationId: c1 }).length, 0, 'a conversa atual não recebe o próprio resumo');
  assert.equal(db.listSummaries(null).length, 0, 'resumo fica no projeto da conversa');
});

test('API: cria, edita e apaga nota; recusa nota sem projeto', async () => {
  const p = db.addProject('Api', join(dataDir, 'api'));
  assert.equal((await call('/api/memories', 'POST', { content: 'sem projeto' })).status, 400);
  assert.equal((await call('/api/memories', 'POST', { projectId: p.id, content: '  ' })).status, 400);
  const { data } = await call('/api/memories', 'POST', { projectId: p.id, content: 'nota 1' });
  assert.equal((await call(`/api/memories/${data.id}`, 'PATCH', { content: 'nota 1b' })).status, 200);
  assert.deepEqual((await call(`/api/memories?projectId=${p.id}`)).data.notes.map(n => n.content), ['nota 1b']);
  assert.equal((await call(`/api/memories/${data.id}`, 'DELETE')).status, 200);
  assert.equal((await call(`/api/memories/${data.id}`, 'DELETE')).status, 404);
});

test('título dos resumos não entra sozinho quando nenhum resumo cabe', () => {
  const summaries = [{ title: 'Conversa longa', content: 'x'.repeat(900), updated_at: '2026-12-24' }];
  assert.equal(buildMemoryBlock({ summaries }, { totalChars: 300, summaryChars: 900 }), '');
  assert.match(buildMemoryBlock({ summaries }), /^Resumo das últimas conversas.*\n### Conversa longa/);
});
