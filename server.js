import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname, normalize, sep } from 'node:path';
import * as db from './src/db.js';
import { MODELS, isModel, run } from './src/models.js';

const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT) || 3777;
const PUBLIC = join(import.meta.dirname, 'public');
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

async function readJson(req) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 1_000_000) throw new Error('corpo grande demais');
  }
  return JSON.parse(body || '{}');
}

async function chat(req, res) {
  let input;
  try { input = await readJson(req); } catch { return json(res, 400, { error: 'JSON inválido' }); }
  const { model, message } = input;
  if (!isModel(model)) return json(res, 400, { error: 'modelo inválido' });
  if (typeof message !== 'string' || !message.trim()) return json(res, 400, { error: 'mensagem vazia' });

  let id = input.conversationId ? Number(input.conversationId) : null;
  const conv = id ? db.getConversation(id) : null;
  if (id && !conv) return json(res, 404, { error: 'conversa não encontrada' });
  const history = id ? db.getMessages(id) : [];
  if (!id) id = db.createConversation(message.trim().split('\n')[0].slice(0, 60), model);
  db.addMessage(id, 'user', message);
  db.touchConversation(id, model);

  // Página fechada / fetch abortado → mata o CLI.
  const abort = new AbortController();
  res.on('close', () => { if (!res.writableFinished) abort.abort(); });

  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  send('start', { conversationId: id, model });
  try {
    const { text, sessionId } = await run({
      model, history, message,
      session: conv?.[`${model}_session`],
      onDelta: t => send('delta', { text: t }),
      signal: abort.signal,
    });
    if (sessionId) db.setSession(id, model, sessionId);
    db.addMessage(id, 'assistant', text, model);
    db.touchConversation(id, model);
    send('end', { conversationId: id });
  } catch (err) {
    if (!abort.signal.aborted) send('error', { message: err.message });
  }
  res.end();
}

async function serveStatic(pathname, res) {
  const file = normalize(join(PUBLIC, decodeURIComponent(pathname === '/' ? '/index.html' : pathname)));
  if (!file.startsWith(PUBLIC + sep)) return json(res, 403, { error: 'proibido' });
  try {
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': `${TYPES[extname(file)] || 'application/octet-stream'}; charset=utf-8` });
    res.end(data);
  } catch {
    json(res, 404, { error: 'não encontrado' });
  }
}

const server = http.createServer(async (req, res) => {
  // Só o próprio host: bloqueia DNS rebinding vindo de outros sites abertos no navegador.
  if (![`${HOST}:${PORT}`, `localhost:${PORT}`].includes(req.headers.host)) return json(res, 403, { error: 'host não permitido' });
  const { pathname } = new URL(req.url, `http://${HOST}`);
  const conv = pathname.match(/^\/api\/conversations\/(\d+)$/);
  try {
    if (req.method === 'GET' && pathname === '/api/models') return json(res, 200, MODELS);
    if (req.method === 'GET' && pathname === '/api/conversations') return json(res, 200, db.listConversations());
    if (conv && req.method === 'GET') {
      const c = db.getConversation(Number(conv[1]));
      if (!c) return json(res, 404, { error: 'conversa não encontrada' });
      const { claude_session, gemini_session, ...pub } = c;
      return json(res, 200, { ...pub, messages: db.getMessages(c.id) });
    }
    if (conv && req.method === 'DELETE') {
      return db.deleteConversation(Number(conv[1])) ? json(res, 200, { ok: true }) : json(res, 404, { error: 'conversa não encontrada' });
    }
    if (req.method === 'POST' && pathname === '/api/chat') {
      // Exigir JSON impede que outro site dispare o chat com um <form> simples (CSRF).
      if (!req.headers['content-type']?.startsWith('application/json')) return json(res, 415, { error: 'use application/json' });
      return await chat(req, res);
    }
    if (req.method === 'GET' && !pathname.startsWith('/api/')) return await serveStatic(pathname, res);
    json(res, 404, { error: 'não encontrado' });
  } catch (err) {
    console.error(err);
    if (!res.headersSent) json(res, 500, { error: 'erro interno' });
    else res.end();
  }
});

server.listen(PORT, HOST, () => console.log(`aquino's hub → http://${HOST}:${PORT}`));
