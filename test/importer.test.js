import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { isZip, listZipEntries, readZipEntry } from '../src/zip.js';
import {
  htmlToMarkdown,
  toSqlTimestamp,
  importClaudeCode,
  importClaudeExport,
  importAntigravity,
  importGeminiTakeout,
  scanLocalSources,
} from '../src/importer.js';

// Helper: cria um ZIP válido em memória (método 8 = DEFLATE ou 0 = STORE)
function makeZip(files, compress = true) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const [name, content] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const dataBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const compBuf = compress ? deflateRawSync(dataBuf) : dataBuf;
    const method = compress ? 8 : 0;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt32LE(compBuf.length, 18);
    lfh.writeUInt32LE(dataBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    localParts.push(lfh, nameBuf, compBuf);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt32LE(compBuf.length, 20);
    cdh.writeUInt32LE(dataBuf.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt32LE(offset, 42);
    centralParts.push(cdh, nameBuf);

    offset += lfh.length + nameBuf.length + compBuf.length;
  }

  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

// Mock em memória compatível com a API do src/db.js
function createMemoryDb() {
  const projects = [];
  const conversations = [];
  const seenSource = new Set();
  const seenClaude = new Set();
  const seenGemini = new Set();

  return {
    projects,
    conversations,
    addProject(name, path) {
      const existing = projects.find(p => p.path === path);
      if (existing) return existing;
      const p = { id: projects.length + 1, name, path };
      projects.push(p);
      return p;
    },
    importConversation(conv) {
      const key = `${conv.source}:${conv.sourceId}`;
      if (seenSource.has(key)) return { id: null, duplicate: true };
      if (conv.claudeSession && seenClaude.has(conv.claudeSession)) return { id: null, duplicate: true };
      if (conv.geminiSession && seenGemini.has(conv.geminiSession)) return { id: null, duplicate: true };
      seenSource.add(key);
      if (conv.claudeSession) seenClaude.add(conv.claudeSession);
      if (conv.geminiSession) seenGemini.add(conv.geminiSession);
      const id = conversations.length + 1;
      conversations.push({ id, ...conv });
      return { id, duplicate: false };
    },
  };
}

test('zip: lê entradas STORE e DEFLATE sem dependências externas', () => {
  const zipDeflate = makeZip({ 'sub/conversations.json': '[{"uuid":"1"}]' }, true);
  assert.equal(isZip(zipDeflate), true);
  const entries = listZipEntries(zipDeflate);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].name, 'sub/conversations.json');
  assert.equal(readZipEntry(zipDeflate, entries[0]).toString('utf8'), '[{"uuid":"1"}]');

  const zipStore = makeZip({ 'a.txt': 'olá mundo' }, false);
  const e2 = listZipEntries(zipStore);
  assert.equal(readZipEntry(zipStore, e2[0]).toString('utf8'), 'olá mundo');
});

test('utilitários: toSqlTimestamp e htmlToMarkdown', () => {
  assert.equal(toSqlTimestamp('2026-11-10 00:22:58.9971432+00:00'), '2026-11-10 00:22:58');
  assert.equal(toSqlTimestamp('0001-01-01 00:00:00+00:00'), null);
  const md = htmlToMarkdown('<p>Olá <strong>João</strong>!</p><pre><code>const x = 1 &amp; 2;</code></pre>');
  assert.match(md, /\*\*João\*\*/);
  assert.match(md, /```\nconst x = 1 & 2;\n```/);
});

test('importClaudeCode: lê .jsonl, vincula projeto, filtra /usage e evita duplicar', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-imp-claude-'));
  try {
    const projectDir = process.cwd();
    const claudeProj = join(dir, 'claude-projects', 'C--dev-aquinos-hub');
    mkdirSync(claudeProj, { recursive: true });

    const validSession = [
      JSON.stringify({ type: 'user', cwd: projectDir, sessionId: 'sess-1', timestamp: '2026-11-01T10:00:00.000Z', message: { role: 'user', content: 'Crie um servidor HTTP' } }),
      JSON.stringify({ type: 'assistant', timestamp: '2026-11-01T10:00:05.000Z', message: { model: 'claude-sonnet-4-5', content: [{ type: 'tool_use', name: 'Write', input: { file_path: 'server.js' } }], usage: { input_tokens: 100, output_tokens: 40 } } }),
      JSON.stringify({ type: 'user', timestamp: '2026-11-01T10:00:06.000Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: '1', content: 'ok' }] } }),
      JSON.stringify({ type: 'assistant', timestamp: '2026-11-01T10:00:10.000Z', message: { model: 'claude-sonnet-4-5', content: [{ type: 'text', text: 'Servidor criado com sucesso.' }], usage: { input_tokens: 50, output_tokens: 20 } } }),
    ].join('\n');
    writeFileSync(join(claudeProj, 'sess-1.jsonl'), validSession);

    const usageOnly = JSON.stringify({ type: 'user', cwd: projectDir, sessionId: 'sess-usage', timestamp: '2026-11-01T11:00:00.000Z', message: { role: 'user', content: '<command-name>/usage</command-name>' } });
    writeFileSync(join(claudeProj, 'sess-usage.jsonl'), usageOnly);

    const dbApi = createMemoryDb();
    const r1 = await importClaudeCode({ claudeDir: join(dir, 'claude-projects'), dbApi });
    assert.equal(r1.imported, 1);
    assert.equal(r1.skipped, 1);
    assert.equal(r1.duplicates, 0);
    assert.equal(dbApi.projects.length, 1);
    assert.equal(dbApi.conversations[0].projectId, 1);
    assert.equal(dbApi.conversations[0].messages.length, 2);
    assert.equal(dbApi.conversations[0].messages[1].tools.length, 1);
    assert.equal(dbApi.conversations[0].messages[1].meta.usage.input, 150);
    assert.equal(dbApi.conversations[0].messages[1].meta.usage.cached, 0);

    // Reimportar não duplica
    const r2 = await importClaudeCode({ claudeDir: join(dir, 'claude-projects'), dbApi });
    assert.equal(r2.imported, 0);
    assert.equal(r2.duplicates, 1);
    assert.equal(dbApi.conversations.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('importClaudeExport: importa conversations.json de dentro de .zip e evita duplicar', async () => {
  const payload = [
    {
      uuid: 'conv-uuid-1',
      name: 'Estudo de Java',
      created_at: '2026-10-15T12:00:00Z',
      updated_at: '2026-10-15T12:10:00Z',
      chat_messages: [
        { sender: 'human', text: 'Explique records no Java', attachments: [{ file_name: 'Main.java' }], created_at: '2026-10-15T12:00:00Z' },
        { sender: 'assistant', content: [{ type: 'text', text: 'Records são classes imutáveis.' }], created_at: '2026-10-15T12:00:05Z' },
      ],
    },
    { uuid: 'conv-empty', name: 'Vazia', chat_messages: [] },
  ];
  const zipBuf = makeZip({ 'export/conversations.json': JSON.stringify(payload) });
  const dbApi = createMemoryDb();

  const r1 = await importClaudeExport({ buffer: zipBuf, filename: 'claude-export.zip', dbApi });
  assert.equal(r1.imported, 1);
  assert.equal(r1.skipped, 1);
  assert.equal(r1.issues.length, 1);
  assert.match(dbApi.conversations[0].messages[0].content, /📎 Main\.java/);

  const r2 = await importClaudeExport({ buffer: zipBuf, filename: 'claude-export.zip', dbApi });
  assert.equal(r2.imported, 0);
  assert.equal(r2.duplicates, 1);
});

test('importAntigravity: lê summaries + transcript.jsonl, ignora subagente e relata .pb sem transcript', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-imp-agy-'));
  try {
    const agyBase = join(dir, 'antigravity');
    const brain1 = join(agyBase, 'brain', 'conv-1', '.system_generated', 'logs');
    const brainSub = join(agyBase, 'brain', 'sub-1', '.system_generated', 'logs');
    const convsDir = join(agyBase, 'conversations');
    mkdirSync(brain1, { recursive: true });
    mkdirSync(brainSub, { recursive: true });
    mkdirSync(convsDir, { recursive: true });

    const sdb = new DatabaseSync(join(agyBase, 'conversation_summaries.db'));
    sdb.exec(`CREATE TABLE conversation_summaries (
      conversation_id TEXT, title TEXT, workspace_uris TEXT, parent_conversation_id TEXT, last_modified_time TEXT
    )`);
    sdb.prepare('INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?)').run('conv-1', 'Mentoria Java', '', '', '2026-11-10 18:28:17.913+00:00');
    sdb.prepare('INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?)').run('sub-1', '', '', 'conv-1', '2026-11-10 18:28:18.000+00:00');
    sdb.prepare('INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?)').run('pb-only', 'Conversa antiga', '', '', '2026-11-01 10:00:00.000+00:00');
    sdb.close();

    writeFileSync(join(brain1, 'transcript.jsonl'), [
      JSON.stringify({ type: 'USER_INPUT', created_at: '2026-11-10T18:20:00Z', content: '<USER_REQUEST>\nComo estudar Spring Boot?\n</USER_REQUEST>' }),
      JSON.stringify({ type: 'PLANNER_RESPONSE', created_at: '2026-11-10T18:20:05Z', model: 'gemini-4-neon', input_tokens: 120, output_tokens: 80, content: 'Comece criando uma API REST simples.' }),
    ].join('\n'));
    writeFileSync(join(brainSub, 'transcript.jsonl'), JSON.stringify({ type: 'USER_INPUT', content: 'subagente' }));
    writeFileSync(join(convsDir, 'pb-only.pb'), Buffer.from([0x08, 0x01]));

    const scan = scanLocalSources({ claudeDir: join(dir, 'none'), geminiDir: dir });
    assert.equal(scan.antigravity.found, true);
    assert.equal(scan.antigravity.sessions, 2);
    assert.equal(scan.antigravity.binaryOnly, 1);

    const dbApi = createMemoryDb();
    const r1 = await importAntigravity({ geminiDir: dir, dbApi });
    assert.equal(r1.imported, 1);
    assert.equal(r1.duplicates, 0);
    assert.equal(dbApi.conversations[0].title, 'Mentoria Java');
    assert.equal(dbApi.conversations[0].messages[0].content, 'Como estudar Spring Boot?');
    assert.ok(r1.issues.some(i => i.item === 'Conversa antiga' && /\.pb/.test(i.reason)));

    const r2 = await importAntigravity({ geminiDir: dir, dbApi });
    assert.equal(r2.imported, 0);
    assert.equal(r2.duplicates, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('importGeminiTakeout: agrupa turnos em JSON e HTML, converte HTML e evita duplicar', async () => {
  const takeoutJson = JSON.stringify([
    { header: 'Gemini Apps', title: 'Prompted Qual a capital do Brasil?', time: '2026-09-01T14:00:00.000Z', safeHtmlItem: [{ html: '<p><strong>Brasília</strong>.</p>' }] },
    { header: 'Gemini Apps', title: 'Prompted E a população?', time: '2026-09-01T14:05:00.000Z', safeHtmlItem: [{ html: '<p>Cerca de 3 milhões.</p>' }] },
    { header: 'Gemini Apps', title: 'Comando: Receita de bolo', time: '2026-09-02T10:00:00.000Z', safeHtmlItem: [{ html: '<p>Farinha, ovos e açúcar.</p>' }] },
    { header: 'YouTube', title: 'Watched video', time: '2026-09-02T11:00:00.000Z' },
  ]);

  const dbApi = createMemoryDb();
  const r1 = await importGeminiTakeout({ buffer: Buffer.from(takeoutJson, 'utf8'), filename: 'Minha Atividade.json', dbApi });
  assert.equal(r1.imported, 2);
  assert.equal(dbApi.conversations[0].messages.length, 4); // 2 turnos na mesma janela de 30min
  assert.equal(dbApi.conversations[0].messages[1].content, '**Brasília**.');
  assert.equal(dbApi.conversations[1].messages.length, 2);

  // Reimportação não duplica
  const r2 = await importGeminiTakeout({ buffer: Buffer.from(takeoutJson, 'utf8'), filename: 'Minha Atividade.json', dbApi });
  assert.equal(r2.imported, 0);
  assert.equal(r2.duplicates, 2);

  // HTML do Takeout dentro de ZIP
  const html = `
    <div class="outer-cell mdl-cell"><div class="content-cell">
      Comando: O que é SQLite?<br>15 de mai. de 2025, 14:20:00 BRT<br><p>Um banco de dados <b>embutido</b>.</p>
    </div></div>`;
  const zipHtml = makeZip({ 'Takeout/Minha atividade/Gemini Apps/Minha Atividade.html': html });
  const r3 = await importGeminiTakeout({ buffer: zipHtml, filename: 'takeout.zip', dbApi });
  assert.equal(r3.imported, 1);
  assert.equal(dbApi.conversations[2].messages[0].content, 'O que é SQLite?');
  assert.equal(dbApi.conversations[2].messages[1].content, 'Um banco de dados **embutido**.');
});

test('endpoints HTTP: GET /api/import/scan e validação em POST /api/import/local e /api/import/file', async () => {
  const { createServer } = await import('../server.js');
  const server = createServer();
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  try {
    const scanRes = await fetch(`${base}/api/import/scan`);
    assert.equal(scanRes.status, 200);
    const scan = await scanRes.json();
    assert.equal(typeof scan.claudeCode.sessions, 'number');
    assert.equal(typeof scan.antigravity.sessions, 'number');

    const badLocal = await fetch(`${base}/api/import/local`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'invalida' }),
    });
    assert.equal(badLocal.status, 400);

    const badFile = await fetch(`${base}/api/import/file`, {
      method: 'POST',
      headers: { 'X-Import-Source': 'invalida', 'X-File-Name': 'a.json' },
      body: '[]',
    });
    assert.equal(badFile.status, 400);
  } finally {
    await new Promise(ok => server.close(ok));
  }
});
