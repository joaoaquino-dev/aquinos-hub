// Aquino's Hub — servidor local (fase 1)
// Sem dependências: usa só módulos nativos do Node 22+.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const db = require('./src/db');
const { runModel, MODELS } = require('./src/models');

const PORT = process.env.PORT || 3777;
const HOST = '127.0.0.1'; // só a sua máquina acessa
const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' };

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(body ? JSON.parse(body) : {}); } catch (e) { reject(e); } });
  });
}

function serveStatic(req, res) {
  const url = req.url === '/' ? '/index.html' : req.url.split('?')[0];
  const file = path.normalize(path.join(PUBLIC, url));
  if (!file.startsWith(PUBLIC)) return json(res, 403, { error: 'proibido' });
  fs.readFile(file, (err, data) => {
    if (err) return json(res, 404, { error: 'não encontrado' });
    res.writeHead(200, { 'Content-Type': (TYPES[path.extname(file)] || 'text/plain') + '; charset=utf-8' });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, `http://${HOST}`);

    if (req.method === 'GET' && pathname === '/api/models') return json(res, 200, MODELS);
    if (req.method === 'GET' && pathname === '/api/conversations') return json(res, 200, db.listConversations());

    const m = pathname.match(/^\/api\/conversations\/(\d+)$/);
    if (m && req.method === 'GET') return json(res, 200, db.getConversation(Number(m[1])));
    if (m && req.method === 'DELETE') { db.deleteConversation(Number(m[1])); return json(res, 200, { ok: true }); }

    if (req.method === 'POST' && pathname === '/api/chat') {
      const { conversationId, model, message } = await readBody(req);
      if (!MODELS.find((x) => x.id === model)) return json(res, 400, { error: 'modelo inválido' });
      if (!message || !message.trim()) return json(res, 400, { error: 'mensagem vazia' });

      const conv = conversationId ? db.getConversation(conversationId) : db.createConversation(model, message);
      if (!conv) return json(res, 404, { error: 'conversa não encontrada' });
      const history = db.getMessages(conv.id);
      db.addMessage(conv.id, 'user', message, model);

      // Streaming via Server-Sent Events
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      send('start', { conversationId: conv.id });

      let full = '';
      const job = runModel({
        model, message, history,
        sessionId: conv.claude_session,
        onText: (t) => { full += t; send('delta', { text: t }); },
        onSession: (id) => db.setClaudeSession(conv.id, id),
      });
      req.on('close', () => job.cancel());
      try {
        await job.done;
        db.addMessage(conv.id, 'assistant', full, model);
        send('end', { ok: true });
      } catch (err) {
        if (full) db.addMessage(conv.id, 'assistant', full, model);
        send('error', { message: err.message });
      }
      return res.end();
    }

    if (req.method === 'GET') return serveStatic(req, res);
    json(res, 404, { error: 'rota não encontrada' });
  } catch (err) {
    console.error(err);
    if (!res.headersSent) json(res, 500, { error: err.message });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`\n  aquino@hub:~$ online em http://${HOST}:${PORT}\n`);
});
