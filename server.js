import http from 'node:http';
import { execFile, fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { join, extname, normalize, sep, basename, isAbsolute, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as db from './src/db.js';
import { isDriveRoot, sanitizePath, listFolders, listProjectFiles } from './src/fs.js';
import { getGitStatus, getGitDiff, createCheckpoint, restoreCheckpoint } from './src/git.js';
import { nextRun, REPEATS } from './src/schedules.js';
import { createReplayRecorder, listReplays, readReplay, exportReplayHtml } from './src/replay.js';
import { getRepoTree, getSessionChanges, revertProjectFile, getFileProvenance } from './src/radar.js';
import { runBlindDuel, pickDuelWinner, cancelDuel } from './src/duel.js';
import { FILE_TYPES, pathKey, writtenPathFromTool, checkViewable, checkUploadable, resolveRelative, producedFiles } from './src/files.js';
import { docxPage, errorPage, textPage } from './src/docx.js';
import { buildDocx } from './src/docx-write.js';
import { getUsage, invalidateUsage } from './src/usage.js';
import { scanLocalSources, importClaudeCode, importClaudeExport, importAntigravity, importGeminiTakeout } from './src/importer.js';
import { MODELS, getModelsWithStatus, MODES, EFFORTS, isModel, isVariant, isMode, isEffort, run, scopeTitle } from './src/models.js';
import { fallbackTitle, generateTitle } from './src/titles.js';
import { compactConversationData, getSecondOpinion } from './src/assistant-aux.js';
import {
  listConnectors, upsertConnector, toggleConnector, deleteConnector, getMcpForModel,
  listSkills, readSkill, saveSkill, deleteSkill,
  listPlugins, togglePlugin, installPlugin, uninstallPlugin,
} from './src/extensions.js';
import { browser } from './src/browser.js';
import { createWinNotifier } from './src/win-notify.js';
import { VIEWPORTS, STREAM_QUALITIES, getSettings, updateSettings, getSystemInfo, clearUploads, clearBrowserCaches } from './src/settings.js';
import { readProfile, saveLearnings, saveFullProfile, syncProfileNow } from './src/profile.js';
import { buildMemoryBlock, createSummaryScheduler, shouldSummarize, MEMORY_LIMITS, RESUME_LIMITS, MEMORY_RULE, extractMemoryTags } from './src/memory.js';
import { recallMemory } from './src/memory-recall.js';
import { queryTerms, cleanForIndex, fold } from './src/memory-search.js';
import {
  REMOTE_COOKIE,
  isLoopbackIp,
  isAllowedClientIp,
  isAuthorizedRemote,
  generateRemoteToken,
  getTailscaleInfo,
  buildRemoteUrl,
} from './src/remote.js';
import { extractArtifactsFromText } from './public/artifacts.js';

const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT) || 3777;
const PUBLIC = join(import.meta.dirname, 'public');
const UPLOADS = join(db.DATA_DIR, 'uploads');
const SCRATCH = join(db.DATA_DIR, 'workspace'); // pasta das conversas sem projeto
mkdirSync(SCRATCH, { recursive: true });
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.png': 'image/png', '.json': 'application/json' };
const pendingPermissions = new Map(); // id → resolve(boolean | { allow, updatedInput })
const injectedMemory = new Map();     // convId → chaves de trechos já entregues à IA (não repetir a cada mensagem)
const activeRuns = new Map();         // runId → runEntry (rodando no servidor, desacoplado do SSE)
const recentRuns = new Map();         // runId → runEntry (mantido por 60s após terminar para reconexão SSE)
const BROWSER_TOKEN = randomUUID();
const BROWSER_MCP_SCRIPT = join(import.meta.dirname, 'src', 'browser-mcp.js');
const notifyClients = new Set();
let pendingNotifyActivate = null;
const winNotifier = createWinNotifier({
  dataDir: db.DATA_DIR,
  publicDir: PUBLIC,
  port: PORT,
  onClick: payload => { for (const send of notifyClients) send('click', payload); },
});

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error('corpo grande demais');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
const readJson = async req => JSON.parse((await readBody(req, 1_000_000)).toString('utf8') || '{}');
const isDir = async p => (await stat(p).catch(() => null))?.isDirectory() ?? false;

const ATTACH_BLOCK_RE = /\n\nArquivos anexados:\n((?:- .*\n?)+)$/;
const hasActiveRun = convId => [...activeRuns.values()].some(r => r.convId === convId);

function validateRunParams({ model, variant, effort, mode = 'default' }) {
  if (!isModel(model)) return 'modelo inválido';
  if (variant && !isVariant(model, variant)) return 'versão de modelo inválida';
  if (effort && !isEffort(effort)) return 'nível de raciocínio inválido';
  if (!isMode(mode)) return 'modo inválido';
  return null;
}

function createRunEntry({ runId, convId, model, projectId, title }) {
  const abort = new AbortController();
  const mine = new Set();
  const pendingPerms = new Map();
  const clients = new Set();
  const waiters = new Set(); // pedidos de /api/runs/events esperando novidade
  const events = [];
  let nextSeq = 1;
  const entry = {
    runId,
    convId,
    model,
    projectId,
    title,
    startedAt: Date.now(),
    status: 'running',
    supportsSteer: model === 'claude',
    inject: null,
    abort,
    mine,
    pendingPerms,
    waiters,
    since: afterId => ({ events: events.filter(ev => ev.id > afterId), done: entry.status !== 'running' }),
    emit(event, data) {
      const seq = nextSeq++;
      const payload = { id: seq, event, data };
      events.push(payload);
      if (events.length > 2500) events.splice(0, events.length - 2000);
      const chunk = `id: ${seq}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
      for (const c of clients) {
        if (!c.res.writableEnded) {
          try { c.res.write(chunk); } catch {}
        }
      }
      for (const wake of waiters) wake();
    },
    attachClient(res, afterId = 0) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      for (const ev of events) {
        if (ev.id > afterId && !res.writableEnded) {
          res.write(`id: ${ev.id}\nevent: ${ev.event}\ndata: ${JSON.stringify(ev.data)}\n\n`);
        }
      }
      if (entry.status !== 'running') {
        if (!res.writableEnded) res.end();
        return;
      }
      const keepalive = setInterval(() => {
        if (!res.writableEnded) {
          try { res.write(': ping\n\n'); } catch {}
        }
      }, 25_000);
      const client = { res, keepalive };
      clients.add(client);
      res.on('close', () => {
        clearInterval(keepalive);
        clients.delete(client);
      });
    },
    stop() {
      if (entry.status !== 'running') return false;
      entry.status = 'aborted';
      abort.abort();
      for (const pid of [...mine]) {
        pendingPermissions.get(pid)?.(false);
        pendingPermissions.delete(pid);
        pendingPerms.delete(pid);
      }
      entry.emit('aborted', { runId, conversationId: convId });
      entry.finish('aborted');
      return true;
    },
    finish(finalStatus = 'done') {
      if (entry.status === 'running') entry.status = finalStatus;
      activeRuns.delete(runId);
      recentRuns.set(runId, entry);
      setTimeout(() => recentRuns.delete(runId), 60_000).unref?.();
      for (const c of [...clients]) {
        clearInterval(c.keepalive);
        if (!c.res.writableEnded) c.res.end();
        clients.delete(c);
      }
      for (const wake of waiters) wake();
    },
  };
  return entry;
}

// Eventos de várias respostas num pedido só (public/run-feed.js): responde quando houver novidade ou após 20 s.
function handleRunEvents(res, spec) {
  const asked = String(spec || '').split(',').filter(Boolean).slice(0, 50).map(x => {
    const [runId, after] = x.split(':');
    return { entry: activeRuns.get(runId) || recentRuns.get(runId), after: Number(after) || 0 };
  });
  const read = () => asked.map(({ entry, after }) => (entry ? entry.since(after) : null));
  const now = read();
  if (now.some(r => !r || r.done || r.events.length) || !asked.length) return json(res, 200, now);
  let batch = null;
  const stop = () => { clearTimeout(limit); clearTimeout(batch); for (const { entry } of asked) entry.waiters.delete(wake); };
  const send = () => { stop(); if (!res.writableEnded) json(res, 200, read()); };
  const wake = () => { batch ??= setTimeout(send, 30); }; // junta a rajada de eventos numa resposta
  const limit = setTimeout(send, 20_000);
  for (const { entry } of asked) entry.waiters.add(wake);
  res.on('close', stop);
}

// Resumo "entre conversas": gerado quando a conversa fica parada, só se houver mensagens novas desde o último.
async function summarizeConversation(convId, { force = false } = {}) {
  const conv = db.getConversation(convId);
  if (!conv) return false;
  const prev = db.getSummary(convId);
  const { n, last } = db.messagesSince(convId, prev?.upto_message_id);
  if (!n || (!force && !shouldSummarize(n))) return false;
  const project = conv.project_id ? db.getProject(conv.project_id) : null;
  const { summary, generatedBy } = await compactConversationData({
    title: conv.title, messages: db.getMessages(convId), model: conv.model, cwd: project?.path || SCRATCH,
  });
  if (!db.getConversation(convId)) return false; // apagada enquanto resumia
  db.saveSummary(convId, summary, generatedBy, last);
  return true;
}
const summaryScheduler = createSummaryScheduler({ run: summarizeConversation });

async function streamTurn({
  res, boundPort, id, projectId, projectInstructions = '', initialTitle, isNew,
  model, variant, effort, mode, cwd, history, text, rawMessage, userMessageId, session, hasUploadFiles,
}) {
  // Execução desacoplada do SSE: queda de rede (Tailscale/reload) não mata o CLI.
  // Cancelamento real só ocorre via POST /api/runs/:id/stop ou encerramento do servidor.
  const runId = randomUUID();
  const runEntry = createRunEntry({ runId, convId: id, model, projectId, title: initialTitle });
  runEntry.cwd = cwd;
  activeRuns.set(runId, runEntry);
  // A tela lê os eventos por /api/runs/events; quem não pede isso (script, API) recebe o stream nesta resposta.
  if (res.req.headers['x-run-events']) json(res, 200, { runId });
  else runEntry.attachClient(res, 0);

  let hasCheckpoint = false;
  let checkpointObj = null;
  if (projectId && mode !== 'plan' && userMessageId) {
    const cp = await createCheckpoint(cwd).catch(() => null);
    if (cp) {
      hasCheckpoint = true;
      checkpointObj = cp;
      const existingMsg = db.getMessage(id, userMessageId);
      const prevMeta = existingMsg?.meta ? JSON.parse(existingMsg.meta) : {};
      db.updateMessageMeta(id, userMessageId, { ...prevMeta, checkpoint: cp });
    }
  }

  const recorder = createReplayRecorder({
    conversationId: id,
    runId,
    model,
    title: initialTitle,
    prompt: rawMessage,
    checkpoint: checkpointObj,
  });
  const origEmit = runEntry.emit;
  runEntry.emit = (ev, data) => {
    recorder.record(ev, data);
    origEmit(ev, data);
  };

  runEntry.emit('start', {
    conversationId: id,
    model,
    projectId,
    title: initialTitle,
    runId,
    supportsSteer: model === 'claude',
    userMessageId,
    hasCheckpoint,
  });

  let mcpCleanup = null;
  try {
    const cfg = await getSettings();
    const browserRunning = Boolean(browser.getStatus()?.running);
    const extraServers = cfg.browser.enabled ? [{
      name: 'hub-browser',
      transport: 'stdio',
      onDemand: !browserRunning,
      command: process.execPath,
      args: [BROWSER_MCP_SCRIPT],
      env: { HUB_URL: `http://${HOST}:${boundPort}`, HUB_BROWSER_TOKEN: BROWSER_TOKEN, HUB_RUN_ID: runId },
    }] : [];
    const mcp = getMcpForModel(model, { extraServers, message: rawMessage, history, runId });
    mcpCleanup = mcp.cleanup || null;
    const sysPrompt = cfg.agent.systemPrompt?.trim();
    const projPrompt = projectInstructions?.trim();
    const prefixParts = [];
    // Conversa com memória desligada não grava fato: nem pede à IA, nem salva se ela marcar.
    const memoryOff = Boolean(db.getConversation(id)?.memory_off);
    if (!session) prefixParts.push(`[Regras do Aquino Code]\n${HUB_GUARD}${memoryOff ? '' : `\n\n[Memória automática]\n${MEMORY_RULE}`}`);
    if (!session && sysPrompt) prefixParts.push(`[Instruções do usuário]\n${sysPrompt}`);
    if (!session && projPrompt) prefixParts.push(`[Instruções do projeto]\n${projPrompt}`);
    // Busca por assunto em todas as conversas permitidas. Sessão retomada recebe só o que ainda não entregou nesta conversa.
    const lastUser = [...history].reverse().find(m => m.role === 'user')?.content || '';
    const recall = recallMemory({ query: queryTerms(rawMessage).length >= 3 ? rawMessage : `${rawMessage} ${lastUser}`, convId: id, projectId, exclude: session ? injectedMemory.get(id) : undefined });
    const seen = injectedMemory.get(id) || injectedMemory.set(id, new Set()).get(id);
    if (!session) seen.clear(); // sessão nova (ou outro modelo) ainda não viu nada
    for (const h of recall.hits) seen.add(h.key);
    if (seen.size > 300) seen.clear();
    const memory = session ? buildMemoryBlock({ hits: recall.hits }, RESUME_LIMITS) : buildMemoryBlock({
      notes: projectId ? db.listProjectNotes(projectId) : [],
      // Resumos recentes só do mesmo projeto; o resto da conversa solta vem da busca por assunto.
      summaries: projectId ? db.listSummaries(projectId, { exceptConversationId: id, limit: MEMORY_LIMITS.summaries }) : [],
      facts: recall.facts,
      hits: recall.hits,
    });
    if (memory) prefixParts.push(`[Memória compartilhada do Aquino Code]\n${memory}`);
    const finalMessage = prefixParts.length ? `${prefixParts.join('\n\n')}\n\n${text}` : text;
    const result = await run({
      model, variant, effort, mode, history, message: finalMessage, cwd,
      session,
      addDirs: hasUploadFiles ? [UPLOADS] : [],
      mcpConfigPath: mcp.configPath,
      mcpServers: mcp.servers,
      claudeAiConnectors: cfg.agent.claudeAiConnectors,
      webSearch: cfg.agent.webSearch[model] !== false,
      onInjectReady: fn => { runEntry.inject = fn; },
      onEvent: e => {
        if (e.type === 'limits') invalidateUsage();
        if (e.type === 'tool') Object.assign(e, scopeTitle(e.title, cwd, e.input));
        if (e.type === 'tool') {
          const written = writtenPathFromTool(e);
          if (written && FILE_TYPES[extname(written).toLowerCase()]) db.registerFile(id, written, pathKey(written), 'tool');
        }
        runEntry.emit(e.type, e);
      },
      askPermission: e => requestApproval(runEntry, { toolId: e.id, name: e.name, input: e.input, ...scopeTitle(e.title, cwd, e.input) }),
      signal: runEntry.abort.signal,
    });
    if (result.sessionId) db.setSession(id, model, result.sessionId);
    // Segredo: os padrões do índice mais senha/CPF escritos por extenso ou sem pontuação.
    const mem = extractMemoryTags(result.text, t => cleanForIndex(t) !== t || /\b(senhas?|password|token|cpf|cart[aã]o)\b|\d{11}/i.test(t));
    if (mem.text !== result.text) {
      result.text = mem.text;
      // Relê o interruptor: a memória pode ter sido desligada enquanto a resposta rodava.
      const saved = memoryOff || db.getConversation(id)?.memory_off ? [] : saveAiFacts(mem.facts, projectId);
      if (saved.length) runEntry.emit('memory', { conversationId: id, facts: saved });
    }
    const assistantMessageId = db.addMessage(id, 'assistant', result.text, model, result.tools, result.meta);
    db.touchConversation(id, model);
    if (isNew && !runEntry.abort.signal.aborted) {
      const smartTitle = await generateTitle({ userMessage: rawMessage, assistantReply: result.text }).catch(() => null);
      const latest = db.getConversation(id);
      if (smartTitle && latest && latest.title === initialTitle) {
        db.renameConversation(id, smartTitle);
        runEntry.title = smartTitle;
        runEntry.emit('title', { conversationId: id, title: smartTitle });
      }
    }
    summaryScheduler.schedule(id);
    runEntry.emit('end', { conversationId: id, assistantMessageId, replayId: recorder.id });
    recorder.finish('done');
    runEntry.finish('done');
  } catch (err) {
    if (!runEntry.abort.signal.aborted) {
      runEntry.emit('error', { message: err.message });
      recorder.finish('error');
      runEntry.finish('error');
    } else {
      recorder.finish('aborted');
      runEntry.finish('aborted');
    }
  } finally {
    try { mcpCleanup?.(); } catch {}
    for (const pid of [...runEntry.mine]) {
      pendingPermissions.delete(pid);
      runEntry.pendingPerms.delete(pid);
    }
    runEntry.mine.clear();
    activeRuns.delete(runId);
  }
}

// Pasta onde o agente vai rodar. Raiz do disco quase sempre é projeto cadastrado errado (ex.: seletor devolvendo C:\).
async function cwdError(cwd, project) {
  if (project && isDriveRoot(cwd)) return `a pasta do projeto "${project.name}" aponta para a raiz do disco (${cwd}). Corrija o caminho do projeto antes de continuar`;
  if (!(await isDir(cwd))) return `pasta não existe mais: ${cwd}`;
  return null;
}

async function chat(req, res, boundPort = PORT) {
  let input;
  try { input = await readJson(req); } catch { return json(res, 400, { error: 'JSON inválido' }); }
  const { model, message, variant, effort, mode = 'default', attachments = [] } = input;
  const paramErr = validateRunParams({ model, variant, effort, mode });
  if (paramErr) return json(res, 400, { error: paramErr });
  if (typeof message !== 'string' || !message.trim()) return json(res, 400, { error: 'mensagem vazia' });
  // Anexo só vale se for um arquivo que o próprio hub salvou em data/uploads.
  const files = Array.isArray(attachments) ? attachments.map(a => resolve(String(a))) : [];
  if (files.some(f => !f.startsWith(UPLOADS + sep))) return json(res, 400, { error: 'anexo inválido' });

  let id = input.conversationId ? Number(input.conversationId) : null;
  const conv = id ? db.getConversation(id) : null;
  if (id && !conv) return json(res, 404, { error: 'conversa não encontrada' });
  const projectId = conv ? conv.project_id : (input.projectId ? Number(input.projectId) : null);
  const project = projectId ? db.getProject(projectId) : null;
  if (projectId && !project) return json(res, 404, { error: 'projeto não encontrado' });
  const cwd = project ? project.path : SCRATCH;
  const cwdErr = await cwdError(cwd, project);
  if (cwdErr) return json(res, 400, { error: cwdErr });

  const isNew = !id;
  const history = id ? db.getMessages(id) : [];
  const text = files.length ? `${message}\n\nArquivos anexados:\n${files.map(f => `- ${f}`).join('\n')}` : message;
  const initialTitle = isNew ? fallbackTitle(message) : conv.title;
  if (!id) id = db.createConversation(initialTitle, model, projectId);
  const userMessageId = db.addMessage(id, 'user', text);
  db.touchConversation(id, model);

  return streamTurn({
    res, boundPort, id, projectId, projectInstructions: project?.instructions || '', initialTitle, isNew,
    model, variant, effort, mode, cwd, history, text, rawMessage: message,
    userMessageId, session: conv?.[`${model}_session`], hasUploadFiles: files.length > 0,
  });
}

async function editChat(req, res, boundPort = PORT) {
  let input;
  try { input = await readJson(req); } catch { return json(res, 400, { error: 'JSON inválido' }); }
  const { conversationId, messageId, message, model, variant, effort, mode = 'default' } = input;
  const paramErr = validateRunParams({ model, variant, effort, mode });
  if (paramErr) return json(res, 400, { error: paramErr });
  const id = Number(conversationId), msgId = Number(messageId);
  if (!Number.isInteger(id) || id <= 0) return json(res, 400, { error: 'conversa inválida' });
  if (!Number.isInteger(msgId) || msgId <= 0) return json(res, 400, { error: 'mensagem inválida' });
  if (typeof message !== 'string' || !message.trim()) return json(res, 400, { error: 'mensagem vazia' });
  const conv = db.getConversation(id);
  if (!conv) return json(res, 404, { error: 'conversa não encontrada' });
  if (hasActiveRun(id)) return json(res, 409, { error: 'conversa já está respondendo' });
  const project = conv.project_id ? db.getProject(conv.project_id) : null;
  if (conv.project_id && !project) return json(res, 404, { error: 'projeto não encontrado' });
  const cwd = project ? project.path : SCRATCH;
  const cwdErr = await cwdError(cwd, project);
  if (cwdErr) return json(res, 400, { error: cwdErr });

  const existing = db.getMessage(id, msgId);
  if (!existing || existing.role !== 'user') return json(res, 404, { error: 'mensagem não encontrada' });
  if (input.restoreCode === true && conv.project_id && existing.meta) {
    try {
      const cp = JSON.parse(existing.meta)?.checkpoint;
      if (cp) {
        const restored = await restoreCheckpoint(cwd, cp);
        if (!restored.ok) return json(res, 409, { error: `Não foi possível restaurar o código: ${restored.error}` });
      }
    } catch {}
  }
  const attachMatch = existing.content.match(ATTACH_BLOCK_RE);
  const cleanNew = message.trim();
  const text = attachMatch ? `${cleanNew}${attachMatch[0]}` : cleanNew;
  const rewound = db.rewindForEdit(id, msgId, text);
  if (!rewound) return json(res, 404, { error: 'mensagem não encontrada' });
  db.touchConversation(id, model);

  return streamTurn({
    res, boundPort, id, projectId: conv.project_id, projectInstructions: project?.instructions || '', initialTitle: conv.title, isNew: false,
    model, variant, effort, mode, cwd, history: rewound.history, text, rawMessage: cleanNew,
    userMessageId: msgId, session: null, hasUploadFiles: text.includes(UPLOADS),
  });
}

async function regenerateChat(req, res, boundPort = PORT) {
  let input;
  try { input = await readJson(req); } catch { return json(res, 400, { error: 'JSON inválido' }); }
  const { conversationId, model, variant, effort, mode = 'default' } = input;
  const paramErr = validateRunParams({ model, variant, effort, mode });
  if (paramErr) return json(res, 400, { error: paramErr });
  const id = Number(conversationId);
  if (!Number.isInteger(id) || id <= 0) return json(res, 400, { error: 'conversa inválida' });
  const conv = db.getConversation(id);
  if (!conv) return json(res, 404, { error: 'conversa não encontrada' });
  if (hasActiveRun(id)) return json(res, 409, { error: 'conversa já está respondendo' });
  const project = conv.project_id ? db.getProject(conv.project_id) : null;
  if (conv.project_id && !project) return json(res, 404, { error: 'projeto não encontrado' });
  const cwd = project ? project.path : SCRATCH;
  const cwdErr = await cwdError(cwd, project);
  if (cwdErr) return json(res, 400, { error: cwdErr });

  const rewound = db.rewindForRegenerate(id);
  if (!rewound) return json(res, 400, { error: 'nenhuma mensagem do usuário para regenerar' });
  if (input.restoreCode === true && conv.project_id && rewound.message?.meta) {
    try {
      const cp = JSON.parse(rewound.message.meta)?.checkpoint;
      if (cp) await restoreCheckpoint(cwd, cp);
    } catch {}
  }
  db.touchConversation(id, model);

  return streamTurn({
    res, boundPort, id, projectId: conv.project_id, projectInstructions: project?.instructions || '', initialTitle: conv.title, isNew: false,
    model, variant, effort, mode, cwd, history: rewound.history, text: rewound.message.content,
    rawMessage: rewound.message.content, userMessageId: rewound.message.id,
    session: null, hasUploadFiles: rewound.message.content.includes(UPLOADS),
  });
}

async function steerChat(req, res) {
  let input;
  try { input = await readJson(req); } catch { return json(res, 400, { error: 'JSON inválido' }); }
  const { runId, message, attachments = [] } = input;
  if (typeof message !== 'string' || !message.trim()) return json(res, 400, { error: 'mensagem vazia' });
  const active = activeRuns.get(runId);
  if (!active) return json(res, 404, { error: 'execução não está mais ativa' });
  const files = Array.isArray(attachments) ? attachments.map(a => resolve(String(a))) : [];
  if (files.some(f => !f.startsWith(UPLOADS + sep))) return json(res, 400, { error: 'anexo inválido' });
  const text = files.length ? `${message}\n\nArquivos anexados:\n${files.map(f => `- ${f}`).join('\n')}` : message;
  const injected = typeof active.inject === 'function' ? Boolean(active.inject(text)) : false;
  let messageId = null;
  if (injected) {
    messageId = db.addMessage(active.convId, 'user', text);
    db.touchConversation(active.convId, active.model);
  }
  return json(res, 200, { ok: true, injected, messageId });
}

// Registra o que cada resposta gerou por script ou Bash. Roda ao listar os arquivos, então conversa antiga também se acerta.
const scannedFiles = new Map(); // conversa -> última mensagem já conferida
function registerProduced(convId) {
  const conv = db.getConversation(convId);
  if (!conv) return;
  const cwd = (conv.project_id && db.getProject(conv.project_id)?.path) || SCRATCH;
  const ms = at => Date.parse(`${String(at).replace(' ', 'T')}Z`);
  let from = null;
  for (const m of db.getMessages(convId)) {
    if (m.role === 'user') { from ??= ms(m.created_at); continue; } // mensagem enviada no meio da resposta não encurta a janela
    if (m.role === 'assistant' && from != null && m.id > (scannedFiles.get(convId) || 0)) {
      for (const p of producedFiles({ text: m.content, tools: m.tools, cwd, from, to: ms(m.created_at) })) {
        if (!db.findFile(convId, pathKey(p))) db.registerFile(convId, p, pathKey(p), 'tool');
      }
      scannedFiles.set(convId, m.id);
    }
    from = null;
  }
}

const fileInfo = row => {
  const c = checkViewable(row.path);
  return { id: row.id, conversationId: row.conversation_id, name: basename(row.path), path: row.path, ext: c.ext || extname(row.path).toLowerCase(),
    kind: c.type?.kind || 'other', exists: c.ok, error: c.ok ? null : c.error, size: c.size ?? null, mtime: c.mtimeMs ? new Date(c.mtimeMs).toISOString() : null };
};

// Só serve arquivos registrados (escritos por ferramenta da conversa ou confirmados pelo usuário), nunca um caminho vindo da URL.
async function handleFile(req, res, row, action, params) {
  const chk = checkViewable(row.path);
  const html = (status, body) => { res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': 'sandbox', 'X-Content-Type-Options': 'nosniff' }); res.end(body); };
  if (!chk.ok) return action === 'view' ? html(chk.status, errorPage(`${chk.error}: ${row.path}`)) : json(res, chk.status, { error: chk.error });
  if (action === 'open' || action === 'reveal') {
    if (req.method !== 'POST') return json(res, 405, { error: 'use POST' });
    // HTML e SVG abririam no navegador padrão com scripts liberados; esses só se visualizam no painel (sandbox).
    if (action === 'open' && ['.html', '.htm', '.svg'].includes(chk.ext)) return json(res, 403, { error: 'este tipo só abre no painel' });
    // explorer.exe sem shell; o tipo já foi limitado a documentos e imagens por checkViewable.
    execFile('explorer.exe', action === 'reveal' ? [`/select,${chk.full}`] : [chk.full], () => {});
    return json(res, 200, { ok: true });
  }
  if (req.method !== 'GET') return json(res, 405, { error: 'use GET' });
  const data = await readFile(chk.full);
  if (chk.type.kind === 'docx' && !params.has('download')) return html(200, docxPage(data, basename(chk.full)));
  if (chk.type.kind === 'text' && !params.has('download')) return html(200, textPage(basename(chk.full), data.toString('utf8'), chk.ext === '.md'));
  // Imagem dentro de uma página: o visualizador puro do Chromium, com sandbox, não reduz e mostra só um canto da foto.
  if (chk.type.kind === 'image' && !params.has('download')) {
    return html(200, `<!doctype html><meta charset="utf-8"><style>html,body{height:100%;margin:0;background:#111}body{display:grid;place-items:center}img{max-width:100%;max-height:100vh}</style><img alt="" src="data:${chk.type.mime};base64,${data.toString('base64')}">`);
  }
  const headers = { 'Content-Type': chk.type.mime, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' };
  // Vídeo fica sem sandbox: com ele o Chromium não carrega o player; mp4 com nosniff não roda script.
  if (chk.type.kind !== 'pdf' && chk.type.kind !== 'video') headers['Content-Security-Policy'] = "sandbox; default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'";
  if (params.has('download')) headers['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(basename(chk.full))}`;
  // Vídeo pede pedaços (Range) para conseguir avançar e voltar no player.
  const range = chk.type.kind === 'video' && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (range && (range[1] || range[2])) {
    const size = data.length;
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start > end || start >= size) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
    res.writeHead(206, { ...headers, 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${size}` });
    return res.end(data.subarray(start, end + 1));
  }
  if (chk.type.kind === 'video') headers['Accept-Ranges'] = 'bytes';
  res.writeHead(200, headers);
  res.end(data);
}

async function upload(req, res) {
  // Nome vem num header próprio: força preflight de CORS, então outro site não consegue enviar arquivo.
  const name = basename(decodeURIComponent(req.headers['x-file-name'] || '')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 120);
  if (!name || name === '.' || name === '..') return json(res, 400, { error: 'nome de arquivo inválido' });
  let data;
  try { data = await readBody(req, 25_000_000); } catch { return json(res, 413, { error: 'arquivo maior que 25 MB' }); }
  const uuid = randomUUID();
  const dir = join(UPLOADS, uuid);
  await mkdir(dir, { recursive: true });
  const path = join(dir, name);
  await writeFile(path, data);
  const url = /\.(png|jpe?g|webp|gif)$/i.test(name) ? `/api/uploads/${uuid}/${encodeURIComponent(name)}` : null;
  json(res, 200, { name, path, url });
}

// Seletor de pasta nativo do Windows (o navegador não entrega o caminho real da pasta).
function pickFolder() {
  const script = `Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$d = New-Object System.Windows.Forms.FolderBrowserDialog
$d.Description = 'Escolha a pasta do projeto'
$d.ShowNewFolderButton = $true
# Dono visível e ativado: sem isso o Windows abre o diálogo atrás do app (servidor roda oculto).
$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false; FormBorderStyle = 'None'; Opacity = 0; StartPosition = 'CenterScreen'; Size = '1,1' }
$owner.Show(); $owner.Activate()
if ($d.ShowDialog($owner) -eq 'OK') { $d.SelectedPath }`;
  return new Promise(ok => execFile('powershell.exe', ['-NoProfile', '-STA', '-Command', script], { encoding: 'utf8', windowsHide: false },
    (err, out) => ok(err ? null : out.trim() || null)));
}

async function addProject(req, res) {
  let input;
  try { input = await readJson(req); } catch { return json(res, 400, { error: 'JSON inválido' }); }
  const path = input.pick ? await pickFolder() : String(input.path || '').trim();
  if (!path) return json(res, 200, { cancelled: true });
  if (!isAbsolute(path) || !(await isDir(path))) return json(res, 400, { error: 'pasta não encontrada' });
  const full = resolve(path);
  if (isDriveRoot(full)) return json(res, 400, { error: 'escolha uma pasta, não a raiz do disco' });
  json(res, 200, db.addProject(basename(full) || full, full));
}

async function handleImportLocal(req, res) {
  let input;
  try { input = await readJson(req); } catch { return json(res, 400, { error: 'JSON inválido' }); }
  const { source } = input;
  if (!['claude-code', 'antigravity'].includes(source)) return json(res, 400, { error: 'fonte de importação inválida' });
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  const send = (event, data) => { if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
  try {
    const opts = { dbApi: db, scratchDir: SCRATCH, onProgress: p => send('progress', p) };
    const result = source === 'claude-code' ? await importClaudeCode(opts) : await importAntigravity(opts);
    send('done', result);
  } catch (err) {
    send('error', { message: err.message });
  }
  res.end();
}

async function handleImportFile(req, res) {
  const source = String(req.headers['x-import-source'] || '');
  const filename = basename(decodeURIComponent(req.headers['x-file-name'] || ''));
  if (!['claude-export', 'gemini-takeout'].includes(source)) return json(res, 400, { error: 'fonte de importação inválida' });
  if (!filename) return json(res, 400, { error: 'falta X-File-Name' });
  let buffer;
  try { buffer = await readBody(req, 150_000_000); } catch { return json(res, 413, { error: 'arquivo maior que 150 MB' }); }
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  const send = (event, data) => { if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
  try {
    const opts = { buffer, filename, dbApi: db, onProgress: p => send('progress', p) };
    const result = source === 'claude-export' ? await importClaudeExport(opts) : await importGeminiTakeout(opts);
    send('done', result);
  } catch (err) {
    send('error', { message: err.message });
  }
  res.end();
}

// Cartão de aprovação do chat. Devolve a decisão crua (true/false ou { allow, ... }).
function requestApproval(runEntry, fields) {
  return new Promise(ok => {
    const pid = randomUUID();
    const payload = { id: pid, runId: runEntry.runId, ...fields };
    runEntry.mine.add(pid);
    runEntry.pendingPerms.set(pid, payload);
    pendingPermissions.set(pid, decision => {
      runEntry.mine.delete(pid);
      runEntry.pendingPerms.delete(pid);
      const allowed = typeof decision === 'object' && decision !== null ? decision.allow === true : Boolean(decision);
      runEntry.emit('permission_resolved', { id: pid, allow: allowed });
      ok(decision);
    });
    runEntry.emit('permission', payload);
  });
}

// Upload num formulário: só arquivos da pasta do projeto e sempre com o ok do usuário (alwaysAsk: nunca é aprovado em automático).
async function uploadToPage({ runId, ref, selector, paths }) {
  const run = runId ? activeRuns.get(runId) : null;
  if (!run) throw new Error('upload só funciona durante uma conversa em andamento');
  const conv = db.getConversation(run.convId);
  const root = conv?.project_id ? db.getProject(conv.project_id)?.path : run.cwd;
  const list = Array.isArray(paths) ? paths : [];
  if (!list.length || list.length > 5) throw new Error('informe de 1 a 5 arquivos');
  const files = list.map(p => {
    const c = checkUploadable(p, root);
    if (!c.ok) throw new Error(`${basename(String(p))}: ${c.error}`);
    return c;
  });
  let host = '';
  try { host = new URL(browser.getStatus().url).host; } catch { /* página sem URL */ }
  const names = files.map(f => f.name);
  const decision = await requestApproval(run, {
    toolId: `upload-${randomUUID()}`, name: 'browser_upload', alwaysAsk: true,
    input: { arquivos: names, pagina: host },
    title: `Anexar ${names.join(', ')} em ${host || 'página aberta'}`,
  });
  if (!(typeof decision === 'object' && decision !== null ? decision.allow === true : Boolean(decision))) throw new Error('o usuário não autorizou o envio do arquivo');
  return browser.uploadFiles({ ref, selector, files: files.map(f => f.full) }, { byAi: true });
}

// Salva o PDF na pasta do projeto (ou na pasta das conversas soltas), sem sobrescrever, e registra na conversa.
async function htmlToPdf({ html, filename, runId, conversationId = null }) {
  if (typeof html !== 'string' || html.length < 10) throw new Error('html vazio');
  if (html.length > 5_000_000) throw new Error('html maior que 5 MB');
  const run = runId ? activeRuns.get(runId) : null;
  const convId = run?.convId ?? conversationId;
  const conv = convId ? db.getConversation(convId) : null;
  const dir = conv?.project_id ? db.getProject(conv.project_id)?.path : (run?.cwd || SCRATCH);
  if (!dir) throw new Error('pasta de destino não encontrada');
  const stem = basename(String(filename || 'documento')).replace(/\.pdf$/i, '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim().slice(0, 80) || 'documento';
  let out = join(dir, `${stem}.pdf`);
  for (let i = 2; await stat(out).then(() => true, () => false); i++) out = join(dir, `${stem}-${i}.pdf`);
  const pdf = await browser.printPdf(html, { byAi: Boolean(run) });
  await writeFile(out, pdf);
  const row = convId ? db.registerFile(convId, out, pathKey(out), 'tool') : null;
  const pages = Number(pdf.toString('latin1').match(/\/Count\s+(\d+)/)?.[1]) || null; // o Chrome grava a contagem no nó raiz
  return { path: out, name: basename(out), bytes: pdf.length, pages, ...(row ? { fileId: row.id } : {}) };
}

async function handleBrowserMcp(req, res) {
  if (req.headers['x-hub-browser-token'] !== BROWSER_TOKEN) return json(res, 401, { error: 'token inválido' });
  let body;
  try { body = await readJson(req); } catch { return json(res, 400, { error: 'JSON inválido' }); }
  const { action, args = {} } = body;
  try {
    const map = {
      browser_navigate: () => browser.navigate(args.url, { byAi: true }),
      browser_snapshot: () => browser.snapshot({ byAi: true }),
      browser_click: () => browser.click(args, { byAi: true }),
      browser_type: () => browser.type(args, { byAi: true }),
      browser_press_key: () => browser.pressKey(args.key, { byAi: true }),
      browser_scroll: () => browser.scroll(args, { byAi: true }),
      browser_back: () => browser.back({ byAi: true }),
      browser_wait: () => browser.wait(args, { byAi: true }),
      browser_screenshot: () => browser.screenshot({ byAi: true }),
      browser_eval: () => browser.evaluate(args.expression, { byAi: true }),
      browser_select: () => browser.select(args, { byAi: true }),
      browser_upload: () => uploadToPage({ runId: body.runId, ref: args.ref, selector: args.selector, paths: args.paths }),
      html_to_pdf: () => htmlToPdf({ html: args.html, filename: args.filename, runId: body.runId }),
    };
    const fn = map[action];
    if (!fn) return json(res, 400, { error: `ação desconhecida: ${action}` });
    return json(res, 200, await fn());
  } catch (err) {
    return json(res, 400, { error: err.message });
  }
}

async function handleBrowserAction(req, res) {
  let body;
  try { body = await readJson(req); } catch { return json(res, 400, { error: 'JSON inválido' }); }
  const { action, ...args } = body;
  try {
    const map = {
      click: () => browser.click(args, { byAi: false }),
      type: () => browser.type(args, { byAi: false }),
      key: () => browser.pressKey(args.key, { byAi: false }),
      scroll: () => browser.scroll(args, { byAi: false }),
      back: () => browser.back({ byAi: false }),
      forward: () => browser.forward({ byAi: false }),
      reload: () => browser.reload({ byAi: false }),
      snapshot: () => browser.snapshot({ byAi: false }),
      screenshot: () => browser.screenshot({ byAi: false }),
    };
    const fn = map[action];
    if (!fn) return json(res, 400, { error: 'ação inválida' });
    return json(res, 200, await fn());
  } catch (err) {
    return json(res, 400, { error: err.message });
  }
}

function handleBrowserStream(req, res) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  const send = (event, data) => { if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
  send('state', browser.getStatus());
  if (browser.lastFrame) send('frame', browser.lastFrame);
  const unsub = browser.subscribe(send);
  const keepalive = setInterval(() => { if (!res.writableEnded) res.write(': ping\n\n'); }, 25000);
  res.on('close', () => { clearInterval(keepalive); unsub(); });
}

function handleNotifyStream(req, res) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  const send = (event, data) => { if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
  notifyClients.add(send);
  send('ready', { native: winNotifier.isSupported() });
  if (pendingNotifyActivate && Date.now() - pendingNotifyActivate.at < 10_000) {
    const ev = pendingNotifyActivate;
    pendingNotifyActivate = null;
    send('click', { id: ev.id, convId: ev.convId });
  }
  const keepalive = setInterval(() => { if (!res.writableEnded) res.write(': ping\n\n'); }, 25000);
  res.on('close', () => { clearInterval(keepalive); notifyClients.delete(send); });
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

const isLoopback = isLoopbackIp;
let remoteActive = false;

export function createServer() {
  const server = http.createServer(async (req, res) => {
    const boundPort = server.address()?.port ?? PORT;
    const remoteAddr = req.socket?.remoteAddress || '';
    const fromLoopback = isLoopback(remoteAddr);
    if (!isAllowedClientIp(remoteAddr, remoteActive)) {
      return json(res, 403, { error: 'origem não permitida' });
    }
    const { pathname, searchParams } = new URL(req.url, `http://${HOST}`);
    const { method } = req;
    if (fromLoopback) {
      // Só o próprio host: bloqueia DNS rebinding vindo de outros sites abertos no navegador.
      if (![`${HOST}:${boundPort}`, `localhost:${boundPort}`].includes(req.headers.host)) return json(res, 403, { error: 'host não permitido' });
    } else {
      const cfg = await getSettings();
      const token = cfg.remote?.token || '';
      if (method === 'GET' && searchParams.has('token') && isAuthorizedRemote(req, token, searchParams)) {
        res.writeHead(302, {
          'Set-Cookie': `${REMOTE_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000`,
          Location: pathname || '/',
        });
        return res.end();
      }
      if (!isAuthorizedRemote(req, token, searchParams)) {
        if (pathname.startsWith('/api/')) return json(res, 401, { error: 'token remoto inválido' });
        res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Aquino Code</title><body style="background:#0e0e10;color:#ededf0;font:15px system-ui;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px"><div style="max-width:360px;background:#16161a;border:1px solid #36363f;border-radius:14px;padding:20px"><h2 style="margin:0 0 8px;font-size:17px">Acesso remoto protegido</h2><p style="margin:0;color:#8b8b94;font-size:13.5px;line-height:1.5">Abra usando o link completo com token gerado em Configurações → Acesso remoto no seu PC.</p></div></body>');
      }
    }
    // Exigir JSON impede que outro site dispare ações com um <form> simples (CSRF).
    if (method === 'POST' && pathname !== '/api/upload' && pathname !== '/api/import/file' && !req.headers['content-type']?.startsWith('application/json')) {
      return json(res, 415, { error: 'use application/json' });
    }
    const conv = pathname.match(/^\/api\/conversations\/(\d+)$/);
    const convFork = pathname.match(/^\/api\/conversations\/(\d+)\/fork$/);
    const convCompact = pathname.match(/^\/api\/conversations\/(\d+)\/compact$/);
    const convOpinion = pathname.match(/^\/api\/conversations\/(\d+)\/second-opinion$/);
    const convMemory = pathname.match(/^\/api\/conversations\/(\d+)\/memory$/);
    const memMatch = pathname.match(/^\/api\/memories\/(\d+)$/);
    const proj = pathname.match(/^\/api\/projects\/(\d+)$/);
    const connMatch = pathname.match(/^\/api\/extensions\/connectors\/([^/]+)$/);
    const skillMatch = pathname.match(/^\/api\/extensions\/skills\/([^/]+)$/);
    try {
      if (method === 'POST' && pathname === '/api/restart') {
        if (!process.send) return json(res, 409, { error: 'servidor sem supervisor' });
        const body = await readJson(req);
        if (activeRuns.size && !body.force) return json(res, 409, { busy: activeRuns.size });
        json(res, 200, { ok: true });
        return exitClean(RESTART_CODE);
      }
      if (method === 'GET' && pathname === '/api/models') return json(res, 200, { models: getModelsWithStatus(), efforts: EFFORTS, modes: MODES.map(({ id, name }) => ({ id, name })) });
      if (method === 'GET' && pathname === '/api/usage') return json(res, 200, await getUsage({ force: searchParams.has('force') }));
      if (method === 'GET' && pathname === '/api/settings') return json(res, 200, { settings: await getSettings(), viewports: VIEWPORTS, qualities: STREAM_QUALITIES });
      if (method === 'PATCH' && pathname === '/api/settings') return json(res, 200, await updateSettings(await readJson(req)));
      if (method === 'GET' && pathname === '/api/profile') return json(res, 200, readProfile());
      if (method === 'POST' && pathname === '/api/profile/learnings') {
        try {
          const body = await readJson(req);
          return json(res, 200, saveLearnings(body.learnings));
        } catch (err) {
          return json(res, 400, { error: err.message });
        }
      }
      if (method === 'POST' && pathname === '/api/profile/raw') {
        try {
          const body = await readJson(req);
          return json(res, 200, saveFullProfile(body.content));
        } catch (err) {
          return json(res, 400, { error: err.message });
        }
      }
      if (method === 'POST' && pathname === '/api/profile/sync') {
        try { return json(res, 200, syncProfileNow()); }
        catch (err) { return json(res, 400, { error: err.message }); }
      }
      if (method === 'GET' && pathname === '/api/memories') {
        const projectId = Number(searchParams.get('projectId')) || null;
        return json(res, 200, { notes: db.listProjectNotes(projectId), summaries: db.listSummaries(projectId) });
      }
      if (method === 'GET' && pathname === '/api/memory/search') {
        const q = String(searchParams.get('q') || '').slice(0, 300);
        const projectId = Number(searchParams.get('projectId')) || null;
        return json(res, 200, { hits: recallMemory({ query: q, projectId, limit: 10 }).hits, stats: db.memoryIndexStats() });
      }
      if (method === 'POST' && pathname === '/api/memory/reindex') return json(res, 200, db.rebuildMemoryIndex());
      if (method === 'GET' && pathname === '/api/memory/facts') return json(res, 200, db.listFacts({ all: true }));
      if (method === 'POST' && pathname === '/api/memory/facts') {
        const b = await readJson(req);
        const text = String(b.text || '').trim().slice(0, 600);
        if (!text) return json(res, 400, { error: 'fato vazio' });
        if (!['professional', 'global', 'project', 'temporary'].includes(b.layer)) return json(res, 400, { error: 'camada inválida' });
        const projectId = b.layer === 'project' ? Number(b.projectId) || null : null;
        if (b.layer === 'project' && (!projectId || !db.getProject(projectId))) return json(res, 400, { error: 'escolha um projeto' });
        const days = Number(b.expiresInDays);
        const expiresAt = b.layer === 'temporary' ? factExpiry(days) : null;
        return json(res, 200, { id: db.addFact({ layer: b.layer, text, projectId, expiresAt, status: ['current', 'paused', 'historical'].includes(b.status) ? b.status : 'current' }) });
      }
      const factMatch = pathname.match(/^\/api\/memory\/facts\/(\d+)$/);
      if (factMatch && method === 'PATCH') {
        const b = await readJson(req);
        const status = ['current', 'paused', 'historical'].includes(b.status) ? b.status : undefined;
        const text = typeof b.text === 'string' && b.text.trim() ? b.text.trim().slice(0, 600) : undefined;
        return db.updateFact(Number(factMatch[1]), { text, status }) ? json(res, 200, { ok: true }) : json(res, 404, { error: 'fato não encontrado' });
      }
      if (factMatch && method === 'DELETE') return db.removeFact(Number(factMatch[1])) ? json(res, 200, { ok: true }) : json(res, 404, { error: 'fato não encontrado' });
      if (method === 'GET' && pathname === '/api/schedules') return json(res, 200, db.listSchedules());
      if (method === 'POST' && pathname === '/api/schedules') {
        const b = await readJson(req);
        const prompt = String(b.prompt || '').trim().slice(0, 4000);
        const runAt = Number(b.runAt);
        if (!prompt) return json(res, 400, { error: 'prompt vazio' });
        if (!Number.isFinite(runAt) || runAt < Date.now() - 60_000) return json(res, 400, { error: 'horário inválido ou já passou' });
        if (!isModel(b.model)) return json(res, 400, { error: 'modelo inválido' });
        const repeat = REPEATS.includes(b.repeat || '') ? (b.repeat || '') : null;
        if (repeat === null) return json(res, 400, { error: 'repetição inválida' });
        const title = String(b.title || '').trim().slice(0, 80) || prompt.slice(0, 60);
        return json(res, 200, { id: db.addSchedule({ title, prompt, model: b.model, variant: String(b.variant || ''), runAt, repeat }) });
      }
      const schedMatch = pathname.match(/^\/api\/schedules\/(\d+)$/);
      if (schedMatch && method === 'DELETE') return db.removeSchedule(Number(schedMatch[1])) ? json(res, 200, { ok: true }) : json(res, 404, { error: 'agendamento não encontrado' });
      if (method === 'POST' && pathname === '/api/memories') {
        const body = await readJson(req);
        const content = String(body.content || '').trim().slice(0, 4000);
        const projectId = Number(body.projectId) || null;
        if (!content) return json(res, 400, { error: 'memória vazia' });
        if (!projectId || !db.getProject(projectId)) return json(res, 400, { error: 'escolha um projeto' });
        return json(res, 200, { id: db.addProjectNote(projectId, content) });
      }
      if (memMatch && method === 'PATCH') {
        const content = String((await readJson(req)).content || '').trim().slice(0, 4000);
        if (!content) return json(res, 400, { error: 'memória vazia' });
        return db.updateMemory(Number(memMatch[1]), content) ? json(res, 200, { ok: true }) : json(res, 404, { error: 'memória não encontrada' });
      }
      if (memMatch && method === 'DELETE') {
        return db.removeMemory(Number(memMatch[1])) ? json(res, 200, { ok: true }) : json(res, 404, { error: 'memória não encontrada' });
      }
      if (convMemory && method === 'POST') {
        const convId = Number(convMemory[1]);
        if (!db.getConversation(convId)) return json(res, 404, { error: 'conversa não encontrada' });
        return json(res, 200, { saved: await summarizeConversation(convId, { force: true }) });
      }
      if (method === 'GET' && pathname === '/api/system/info') return json(res, 200, await getSystemInfo(browser.getStatus()));
      if (method === 'GET' && pathname === '/api/remote/status') {
        if (!fromLoopback) return json(res, 403, { error: 'apenas local' });
        const [cfg, ts] = await Promise.all([getSettings(), getTailscaleInfo()]);
        const enabled = Boolean(cfg.remote?.enabled);
        const token = cfg.remote?.token || '';
        const url = enabled && token && ts.running ? buildRemoteUrl({ ip: ts.ip, dnsName: ts.dnsName, port: boundPort, token }) : '';
        return json(res, 200, { ...ts, enabled, active: remoteActive && enabled, hasToken: Boolean(token), url });
      }
      if (method === 'POST' && pathname === '/api/remote/config') {
        if (!fromLoopback) return json(res, 403, { error: 'apenas local' });
        const body = await readJson(req);
        const cur = await getSettings();
        const enabled = typeof body.enabled === 'boolean' ? body.enabled : Boolean(cur.remote?.enabled);
        let token = cur.remote?.token || '';
        if (body.rotateToken || (enabled && !token)) token = generateRemoteToken();
        const saved = await updateSettings({ remote: { enabled, token } });
        const ts = await getTailscaleInfo();
        const url = saved.remote.enabled && saved.remote.token && ts.running
          ? buildRemoteUrl({ ip: ts.ip, dnsName: ts.dnsName, port: boundPort, token: saved.remote.token })
          : '';
        return json(res, 200, { ...ts, enabled: saved.remote.enabled, active: remoteActive && saved.remote.enabled, hasToken: Boolean(saved.remote.token), url });
      }
      if (method === 'POST' && pathname === '/api/system/clear-uploads') return json(res, 200, await clearUploads());
      if (method === 'POST' && pathname === '/api/system/clear-cache') return json(res, 200, await clearBrowserCaches());
      if (method === 'GET' && pathname === '/api/notify/events') return handleNotifyStream(req, res);
      if (method === 'POST' && pathname === '/api/notify') {
        const { id, title, body, convId } = await readJson(req);
        const sent = winNotifier.notify({ id, title, body, convId, port: boundPort });
        return json(res, 200, { ok: sent, native: winNotifier.isSupported() });
      }
      if (method === 'POST' && pathname === '/api/notify/activate') {
        const { id = null, convId = null } = await readJson(req);
        winNotifier.focus();
        if (notifyClients.size) {
          for (const send of notifyClients) send('click', { id, convId });
        } else {
          pendingNotifyActivate = { id, convId, at: Date.now() };
        }
        return json(res, 200, { ok: true });
      }
      if (method === 'POST' && pathname === '/api/notify/dismiss') {
        const { id } = await readJson(req);
        winNotifier.dismiss(id);
        return json(res, 200, { ok: true });
      }
      if (method === 'POST' && pathname === '/api/focus') {
        return json(res, 200, { ok: winNotifier.focus() });
      }
      if (method === 'GET' && pathname === '/api/browser/status') return json(res, 200, browser.getStatus());
      if (method === 'GET' && pathname === '/api/browser/stream') return handleBrowserStream(req, res);
      if (method === 'POST' && pathname === '/api/browser/start') {
        try { return json(res, 200, await browser.ensureStarted(await readJson(req))); }
        catch (e) { return json(res, 400, { error: e.message }); }
      }
      if (method === 'POST' && pathname === '/api/browser/stop') return json(res, 200, await browser.stop());
      if (method === 'POST' && pathname === '/api/browser/clear-profile') return json(res, 200, await browser.clearProfile());
      if (method === 'POST' && pathname === '/api/browser/navigate') {
        try { const { url } = await readJson(req); return json(res, 200, await browser.navigate(url, { byAi: false })); }
        catch (e) { return json(res, 400, { error: e.message }); }
      }
      if (method === 'POST' && pathname === '/api/browser/action') return await handleBrowserAction(req, res);
      if (method === 'POST' && pathname === '/api/browser/mcp') return await handleBrowserMcp(req, res);
      if (method === 'POST' && pathname === '/api/artifacts/pdf') {
        const b = await readJson(req);
        try {
          const r = await htmlToPdf({ html: b.html, filename: b.title, conversationId: Number(b.conversationId) || null });
          return json(res, 200, r.fileId ? fileInfo(db.getFile(r.fileId)) : r);
        } catch (e) { return json(res, 400, { error: e.message }); }
      }
      if (method === 'POST' && pathname === '/api/export/docx') {
        const b = await readJson(req);
        if (typeof b.markdown !== 'string' || b.markdown.length > 5_000_000) return json(res, 400, { error: 'texto inválido' });
        const buf = buildDocx(b.markdown);
        res.writeHead(200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'Content-Length': buf.length });
        return res.end(buf);
      }
      if (method === 'GET' && pathname === '/api/extensions/connectors') return json(res, 200, listConnectors());
      if (method === 'POST' && pathname === '/api/extensions/connectors') {
        try { return json(res, 200, upsertConnector(await readJson(req))); }
        catch (e) { return json(res, 400, { error: e.message }); }
      }
      if (connMatch && method === 'PATCH') {
        const { enabled } = await readJson(req);
        const updated = toggleConnector(decodeURIComponent(connMatch[1]), enabled);
        return updated ? json(res, 200, updated) : json(res, 404, { error: 'conector não encontrado' });
      }
      if (connMatch && method === 'DELETE') {
        return deleteConnector(decodeURIComponent(connMatch[1])) ? json(res, 200, { ok: true }) : json(res, 404, { error: 'conector não encontrado' });
      }
      if (method === 'GET' && pathname === '/api/extensions/skills') {
        const pid = searchParams.get('projectId') ? Number(searchParams.get('projectId')) : null;
        const projPath = pid ? db.getProject(pid)?.path : null;
        return json(res, 200, { skills: listSkills({ projectPath: projPath }) });
      }
      if (skillMatch && method === 'GET') {
        const pid = searchParams.get('projectId') ? Number(searchParams.get('projectId')) : null;
        const projPath = pid ? db.getProject(pid)?.path : null;
        try {
          const sk = readSkill({ slug: decodeURIComponent(skillMatch[1]), scope: searchParams.get('scope') || undefined, projectPath: projPath });
          return sk ? json(res, 200, sk) : json(res, 404, { error: 'skill não encontrada' });
        } catch (e) { return json(res, 400, { error: e.message }); }
      }
      if (method === 'POST' && pathname === '/api/extensions/skills') {
        const body = await readJson(req);
        const projPath = body.projectId ? db.getProject(Number(body.projectId))?.path : null;
        try { return json(res, 200, saveSkill({ ...body, projectPath: projPath })); }
        catch (e) { return json(res, 400, { error: e.message }); }
      }
      if (skillMatch && method === 'DELETE') {
        const pid = searchParams.get('projectId') ? Number(searchParams.get('projectId')) : null;
        const projPath = pid ? db.getProject(pid)?.path : null;
        const scopes = searchParams.get('scopes') ? searchParams.get('scopes').split(',') : ['claude', 'gemini', 'project'];
        try {
          return deleteSkill({ slug: decodeURIComponent(skillMatch[1]), scopes, projectPath: projPath })
            ? json(res, 200, { ok: true }) : json(res, 404, { error: 'skill não encontrada' });
        } catch (e) { return json(res, 400, { error: e.message }); }
      }
      if (method === 'GET' && pathname === '/api/extensions/plugins') return json(res, 200, await listPlugins());
      if (method === 'POST' && pathname === '/api/extensions/plugins/install') {
        try { return json(res, 200, await installPlugin(await readJson(req))); }
        catch (e) { return json(res, 400, { error: e.message }); }
      }
      if (method === 'POST' && pathname === '/api/extensions/plugins/toggle') {
        try { return json(res, 200, await togglePlugin(await readJson(req))); }
        catch (e) { return json(res, 400, { error: e.message }); }
      }
      if (method === 'POST' && pathname === '/api/extensions/plugins/uninstall') {
        try { return json(res, 200, await uninstallPlugin(await readJson(req))); }
        catch (e) { return json(res, 400, { error: e.message }); }
      }
      if (method === 'GET' && pathname === '/api/import/scan') return json(res, 200, scanLocalSources());
      if (method === 'POST' && pathname === '/api/import/local') return await handleImportLocal(req, res);
      if (method === 'POST' && pathname === '/api/import/file') return await handleImportFile(req, res);
      if (method === 'GET' && pathname === '/api/fs/list') {
        if (!isLoopback(req.socket?.remoteAddress)) return json(res, 403, { error: 'acesso permitido apenas em 127.0.0.1' });
        const includeRoots = searchParams.has('roots') || !searchParams.has('path');
        const result = await listFolders(searchParams.get('path'), { includeRoots });
        return result.ok ? json(res, 200, result.data) : json(res, result.status, { error: result.error });
      }
      if (method === 'GET' && pathname === '/api/projects') return json(res, 200, db.listProjects());
      if (method === 'GET' && pathname === '/api/projects/resume') return json(res, 200, db.getProjectsResume());
      if (method === 'POST' && pathname === '/api/projects') return await addProject(req, res);
      if (proj && method === 'PATCH') {
        const body = await readJson(req);
        const projId = Number(proj[1]);
        const hasName = Object.hasOwn(body, 'name');
        const hasInst = Object.hasOwn(body, 'instructions');
        const hasCheck = Object.hasOwn(body, 'checkCmd');
        const hasPath = Object.hasOwn(body, 'path');
        if (!hasName && !hasInst && !hasCheck && !hasPath) return json(res, 400, { error: 'nada para atualizar' });
        if (hasPath) {
          const full = typeof body.path === 'string' ? sanitizePath(body.path) : null;
          if (!full || !(await isDir(full))) return json(res, 400, { error: 'pasta não encontrada' });
          if (isDriveRoot(full)) return json(res, 400, { error: 'escolha uma pasta, não a raiz do disco' });
          if (!db.updateProjectPath(projId, db.normalizeProjectPath(full))) return json(res, 404, { error: 'projeto não encontrado' });
        }
        if (hasName) {
          if (typeof body.name !== 'string' || !body.name.trim()) return json(res, 400, { error: 'nome vazio' });
          if (!db.renameProject(projId, body.name.trim().slice(0, 80))) return json(res, 404, { error: 'projeto não encontrado' });
        }
        if (hasInst) {
          if (typeof body.instructions !== 'string') return json(res, 400, { error: 'instruções inválidas' });
          if (!db.updateProjectInstructions(projId, body.instructions.trim().slice(0, 20_000))) return json(res, 404, { error: 'projeto não encontrado' });
        }
        if (hasCheck) {
          if (typeof body.checkCmd !== 'string') return json(res, 400, { error: 'comando de checagem inválido' });
          if (!db.updateProjectCheckCmd(projId, body.checkCmd.trim().slice(0, 240))) return json(res, 404, { error: 'projeto não encontrado' });
        }
        return json(res, 200, db.getProject(projId));
      }
      const projCheck = pathname.match(/^\/api\/projects\/(\d+)\/check$/);
      if (projCheck && method === 'POST') {
        const p = db.getProject(Number(projCheck[1]));
        if (!p) return json(res, 404, { error: 'projeto não encontrado' });
        const cmd = String(p.check_cmd || '').trim();
        if (!cmd) return json(res, 400, { error: 'nenhum comando de checagem configurado neste projeto' });
        if (!(await isDir(p.path))) return json(res, 400, { error: `pasta não existe mais: ${p.path}` });
        const started = Date.now();
        const bin = process.platform === 'win32' ? (process.env.COMSPEC || 'cmd.exe') : '/bin/sh';
        const args = process.platform === 'win32' ? ['/d', '/s', '/c', cmd] : ['-lc', cmd];
        const result = await new Promise(resolveRun => {
          execFile(bin, args, { cwd: p.path, windowsHide: true, timeout: 60_000, maxBuffer: 2 << 20 }, (err, stdout, stderr) => {
            const combined = [stdout, stderr].filter(Boolean).join('\n').trim();
            const truncated = combined.length > 12_000;
            resolveRun({
              ok: !err,
              code: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
              command: cmd,
              durationMs: Date.now() - started,
              output: truncated ? `${combined.slice(-12_000)}\n… (saída truncada)` : combined,
            });
          });
        });
        return json(res, 200, result);
      }
      const projFiles = pathname.match(/^\/api\/projects\/(\d+)\/files$/);
      if (projFiles && method === 'GET') {
        const p = db.getProject(Number(projFiles[1]));
        if (!p) return json(res, 404, { error: 'projeto não encontrado' });
        return json(res, 200, await listProjectFiles(p.path, searchParams.get('q') || ''));
      }
      const projGit = pathname.match(/^\/api\/projects\/(\d+)\/git$/);
      if (projGit && method === 'GET') {
        const p = db.getProject(Number(projGit[1]));
        if (!p) return json(res, 404, { error: 'projeto não encontrado' });
        return json(res, 200, await getGitStatus(p.path));
      }
      const projGitDiff = pathname.match(/^\/api\/projects\/(\d+)\/git\/diff$/);
      if (projGitDiff && method === 'GET') {
        const p = db.getProject(Number(projGitDiff[1]));
        if (!p) return json(res, 404, { error: 'projeto não encontrado' });
        try {
          return json(res, 200, await getGitDiff(p.path, searchParams.get('file') || ''));
        } catch (err) {
          return json(res, 400, { error: err.message });
        }
      }
      const projRadar = pathname.match(/^\/api\/projects\/(\d+)\/radar$/);
      if (projRadar && method === 'GET') {
        const p = db.getProject(Number(projRadar[1]));
        if (!p) return json(res, 404, { error: 'projeto não encontrado' });
        return json(res, 200, await getRepoTree(p.path));
      }
      const projChanges = pathname.match(/^\/api\/projects\/(\d+)\/changes$/);
      if (projChanges && method === 'GET') {
        const p = db.getProject(Number(projChanges[1]));
        if (!p) return json(res, 404, { error: 'projeto não encontrado' });
        return json(res, 200, await getSessionChanges(p.path));
      }
      const projRevert = pathname.match(/^\/api\/projects\/(\d+)\/revert$/);
      if (projRevert && method === 'POST') {
        const p = db.getProject(Number(projRevert[1]));
        if (!p) return json(res, 404, { error: 'projeto não encontrado' });
        const { file } = await readJson(req);
        const r = await revertProjectFile(p.path, file);
        return r.ok ? json(res, 200, r) : json(res, 400, { error: r.error });
      }
      const projProv = pathname.match(/^\/api\/projects\/(\d+)\/provenance$/);
      if (projProv && method === 'GET') {
        const p = db.getProject(Number(projProv[1]));
        if (!p) return json(res, 404, { error: 'projeto não encontrado' });
        const file = searchParams.get('file') || '';
        if (!file) return json(res, 400, { error: 'arquivo obrigatório' });
        try {
          const agentEdits = db.findAgentEditsForFile(p.id, file);
          const lines = await getFileProvenance(p.path, file, agentEdits);
          return json(res, 200, { file, lines });
        } catch (err) {
          return json(res, 400, { error: err.message });
        }
      }
      const convTree = pathname.match(/^\/api\/conversations\/(\d+)\/tree$/);
      if (convTree && method === 'GET') {
        const tree = db.getConversationTree(Number(convTree[1]));
        return tree ? json(res, 200, tree) : json(res, 404, { error: 'conversa não encontrada' });
      }
      if (method === 'GET' && pathname === '/api/replays') {
        const cid = searchParams.has('conversationId') ? Number(searchParams.get('conversationId')) : null;
        return json(res, 200, listReplays(Number.isFinite(cid) ? cid : null));
      }
      const replayHtml = pathname.match(/^\/api\/replays\/([a-z0-9_-]+)\/html$/i);
      if (replayHtml && method === 'GET') {
        const rep = readReplay(replayHtml[1]);
        if (!rep) return json(res, 404, { error: 'replay não encontrado' });
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Disposition': `attachment; filename="replay-${rep.id}.html"`,
        });
        return res.end(exportReplayHtml(rep));
      }
      const replayGet = pathname.match(/^\/api\/replays\/([a-z0-9_-]+)$/i);
      if (replayGet && method === 'GET') {
        const rep = readReplay(replayGet[1]);
        return rep ? json(res, 200, rep) : json(res, 404, { error: 'replay não encontrado' });
      }
      if (method === 'GET' && pathname === '/api/duels/stats') {
        return json(res, 200, db.getDuelStats());
      }
      if (method === 'POST' && pathname === '/api/duels/start') {
        const body = await readJson(req);
        const projId = Number(body.projectId);
        const prompt = String(body.prompt || '').trim();
        const p = db.getProject(projId);
        if (!p) return json(res, 404, { error: 'projeto não encontrado' });
        if (!prompt) return json(res, 400, { error: 'informe a tarefa do duelo' });
        try {
          const result = await runBlindDuel({
            projectId: p.id,
            cwd: p.path,
            prompt,
            checkCmd: p.check_cmd || '',
            runModel: run,
          });
          return json(res, 200, result);
        } catch (err) {
          return json(res, 400, { error: err.message });
        }
      }
      const duelPick = pathname.match(/^\/api\/duels\/([0-9a-f-]{36})\/pick$/i);
      if (duelPick && method === 'POST') {
        const { choice } = await readJson(req);
        try {
          const resPick = await pickDuelWinner(duelPick[1], choice);
          db.recordDuel({
            projectId: resPick.projectId,
            prompt: resPick.prompt,
            winnerModel: resPick.winnerModel,
            loserModel: resPick.loserModel,
          });
          return json(res, 200, { ...resPick, stats: db.getDuelStats() });
        } catch (err) {
          return json(res, 400, { error: err.message });
        }
      }
      const duelCancel = pathname.match(/^\/api\/duels\/([0-9a-f-]{36})\/cancel$/i);
      if (duelCancel && method === 'POST') {
        await cancelDuel(duelCancel[1]);
        return json(res, 200, { ok: true });
      }
      const convFiles = pathname.match(/^\/api\/conversations\/(\d+)\/files$/);
      if (convFiles && method === 'GET') {
        registerProduced(Number(convFiles[1]));
        // Clique antigo em nome resolvido na pasta errada deixou registro de arquivo que nunca existiu: não mostra.
        return json(res, 200, db.listFiles(Number(convFiles[1])).filter(f => f.source === 'tool' || checkViewable(f.path).status !== 404).map(fileInfo));
      }
      if (method === 'POST' && pathname === '/api/files/register') {
        let { conversationId, path, confirmed } = await readJson(req);
        const conv = db.getConversation(Number(conversationId));
        if (!conv) return json(res, 404, { error: 'conversa não encontrada' });
        // Absoluto só com letra de drive ou UNC: "/docs/a.md" citado pela IA é relativo ao projeto, não à raiz do disco.
        if (!/^(?:[a-zA-Z]:[\\/]|\\\\)/.test(String(path || ''))) {
          const rel = String(path || '').replace(/^[\\/]+/, '');
          // Nome solto procura primeiro onde a conversa escreveu arquivos (mais recente antes); "docs/a.md" vai direto ao projeto.
          const dirs = /[\\/]/.test(String(path || '')) ? [] : db.listFiles(conv.id).filter(f => f.source === 'tool').reverse().map(f => dirname(f.path));
          path = resolveRelative(rel, [...dirs, conv.project_id && db.getProject(conv.project_id)?.path]);
          if (!path) return json(res, 400, { error: 'caminho relativo e a conversa não tem pasta de projeto' });
        }
        const chk = checkViewable(path);
        if (!chk.ok && chk.status !== 404) return json(res, chk.status, { error: chk.error });
        const known = db.findFile(Number(conversationId), pathKey(path));
        if (!known && chk.status === 404) return json(res, 404, { error: `arquivo não encontrado: ${path}` });
        if (!known && confirmed !== true) return json(res, 409, { needsConfirm: true, name: basename(String(path)), path: resolve(String(path)) });
        const row = known || db.registerFile(Number(conversationId), resolve(String(path)), pathKey(path), 'user');
        return json(res, 200, fileInfo(row));
      }
      const fileRoute = pathname.match(/^\/api\/files\/(\d+)\/(view|open|reveal)$/);
      if (fileRoute) {
        const row = db.getFile(Number(fileRoute[1]));
        if (!row) return json(res, 404, { error: 'arquivo não registrado' });
        return await handleFile(req, res, row, fileRoute[2], searchParams);
      }
      const uploadImg = pathname.match(/^\/api\/uploads\/([0-9a-f-]{36})\/([^/]+)$/i);
      if (uploadImg && method === 'GET') {
        const safeName = basename(decodeURIComponent(uploadImg[2]));
        const ext = extname(safeName).toLowerCase();
        const mime = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' }[ext];
        if (!mime) return json(res, 404, { error: 'arquivo não suportado' });
        const full = resolve(UPLOADS, uploadImg[1], safeName);
        if (!full.startsWith(resolve(UPLOADS) + sep)) return json(res, 403, { error: 'acesso negado' });
        try {
          const data = await readFile(full);
          res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'private, max-age=3600' });
          return res.end(data);
        } catch {
          return json(res, 404, { error: 'arquivo não encontrado' });
        }
      }
      if (proj && method === 'DELETE') return db.removeProject(Number(proj[1])) ? json(res, 200, { ok: true }) : json(res, 404, { error: 'projeto não encontrado' });
      if (method === 'GET' && pathname === '/api/search') return json(res, 200, db.searchConversations(searchParams.get('q')));
      if (method === 'GET' && pathname === '/api/artifacts') {
        const items = [];
        for (const row of db.listArtifactMessages()) {
          const blocks = extractArtifactsFromText(row.content);
          for (let i = blocks.length - 1; i >= 0; i--) {
            const b = blocks[i];
            items.push({
              id: `${row.id}:${i}`,
              conversationId: row.conversation_id,
              conversationTitle: row.conversation_title,
              messageId: row.id,
              blockIndex: i,
              title: b.title,
              lang: b.lang,
              rawLang: b.rawLang,
              previewable: b.previewable,
              code: b.code,
              createdAt: row.created_at,
            });
            if (items.length >= 80) break;
          }
          if (items.length >= 80) break;
        }
        return json(res, 200, items);
      }
    if (method === 'GET' && pathname === '/api/conversations') return json(res, 200, db.listConversations());
      if (conv && method === 'GET') {
        const c = db.getConversation(Number(conv[1]));
        if (!c) return json(res, 404, { error: 'conversa não encontrada' });
        const { claude_session, gemini_session, chatgpt_session, ...pub } = c;
        return json(res, 200, { ...pub, messages: db.getMessages(c.id) });
      }
      if (convFork && method === 'POST') {
        const body = await readJson(req);
        const convId = Number(convFork[1]);
        const msgId = Number(body.messageId);
        if (!Number.isInteger(msgId) || msgId <= 0) return json(res, 400, { error: 'mensagem inválida' });
        const forked = db.forkConversation(convId, msgId);
        return forked ? json(res, 200, forked) : json(res, 404, { error: 'conversa ou mensagem não encontrada' });
      }
      if (convCompact && method === 'POST') {
        const convId = Number(convCompact[1]);
        const c = db.getConversation(convId);
        if (!c) return json(res, 404, { error: 'conversa não encontrada' });
        const messages = db.getMessages(convId);
        if (!messages.length) return json(res, 400, { error: 'conversa sem mensagens' });
        const project = c.project_id ? db.getProject(c.project_id) : null;
        try {
          const { summary, generatedBy } = await compactConversationData({
            title: c.title,
            messages,
            model: c.model,
            cwd: project?.path || SCRATCH,
          });
          const created = db.createCompactedConversation(convId, summary);
          return json(res, 200, { ...created, summary, generatedBy });
        } catch (err) {
          return json(res, 500, { error: err.message });
        }
      }
      if (convOpinion && method === 'POST') {
        const body = await readJson(req);
        const convId = Number(convOpinion[1]);
        const msgId = Number(body.messageId);
        if (!Number.isInteger(msgId) || msgId <= 0) return json(res, 400, { error: 'mensagem inválida' });
        const c = db.getConversation(convId);
        if (!c) return json(res, 404, { error: 'conversa não encontrada' });
        const messages = db.getMessages(convId);
        const target = messages.find(m => m.id === msgId);
        if (!target) return json(res, 404, { error: 'mensagem não encontrada' });
        const project = c.project_id ? db.getProject(c.project_id) : null;
        try {
          const op = await getSecondOpinion({ messages, messageId: msgId, cwd: project?.path || SCRATCH });
          const nextMeta = { ...(target.meta || {}), secondOpinion: { model: op.model, content: op.content, at: op.at } };
          db.updateMessageMeta(convId, msgId, nextMeta);
          return json(res, 200, op);
        } catch (err) {
          return json(res, 500, { error: err.message });
        }
      }
      if (conv && method === 'PATCH') {
        const body = await readJson(req);
        const convId = Number(conv[1]);
        const hasTitle = Object.hasOwn(body, 'title');
        const hasProject = Object.hasOwn(body, 'projectId');
        const hasPinned = typeof body.pinned === 'boolean';
        const hasArchived = typeof body.archived === 'boolean';
        const hasMemoryOff = typeof body.memoryOff === 'boolean';
        if (!hasTitle && !hasProject && !hasPinned && !hasArchived && !hasMemoryOff) return json(res, 400, { error: 'nada para atualizar' });
        if (hasTitle) {
          if (typeof body.title !== 'string' || !body.title.trim()) return json(res, 400, { error: 'título vazio' });
          if (!db.renameConversation(convId, body.title.trim().slice(0, 120))) return json(res, 404, { error: 'conversa não encontrada' });
        }
        if (hasPinned && !db.pinConversation(convId, body.pinned)) return json(res, 404, { error: 'conversa não encontrada' });
        if (hasArchived && !db.archiveConversation(convId, body.archived)) return json(res, 404, { error: 'conversa não encontrada' });
        if (hasMemoryOff && !db.setMemoryOff(convId, body.memoryOff)) return json(res, 404, { error: 'conversa não encontrada' });
        if (hasProject) {
          const targetProjectId = body.projectId === null ? null : Number(body.projectId);
          if (targetProjectId !== null && (!Number.isInteger(targetProjectId) || targetProjectId <= 0 || !db.getProject(targetProjectId))) {
            return json(res, 404, { error: 'projeto não encontrado' });
          }
          if (!db.moveConversation(convId, targetProjectId)) return json(res, 404, { error: 'conversa não encontrada' });
        }
        return json(res, 200, { ok: true });
      }
      if (conv && method === 'DELETE') {
        return db.deleteConversation(Number(conv[1])) ? json(res, 200, { ok: true }) : json(res, 404, { error: 'conversa não encontrada' });
      }
      if (method === 'POST' && pathname === '/api/upload') {
        if (!req.headers['x-file-name']) return json(res, 400, { error: 'falta X-File-Name' });
        return await upload(req, res);
      }
      if (method === 'GET' && pathname === '/api/runs') {
        const list = [...activeRuns.values()].map(r => ({
          runId: r.runId,
          conversationId: r.convId,
          model: r.model,
          projectId: r.projectId,
          title: r.title,
          startedAt: r.startedAt,
          supportsSteer: r.supportsSteer,
          pendingPermissions: [...r.pendingPerms.values()],
        }));
        return json(res, 200, list);
      }
      if (method === 'GET' && pathname === '/api/runs/events') return handleRunEvents(res, searchParams.get('r'));
      const runStream = pathname.match(/^\/api\/runs\/([0-9a-f-]{36})\/stream$/i);
      if (runStream && method === 'GET') {
        const entry = activeRuns.get(runStream[1]) || recentRuns.get(runStream[1]);
        if (!entry) return json(res, 404, { error: 'execução não encontrada' });
        const afterId = Number(req.headers['last-event-id'] || searchParams.get('after') || 0) || 0;
        entry.attachClient(res, afterId);
        return;
      }
      const runStop = pathname.match(/^\/api\/runs\/([0-9a-f-]{36})\/stop$/i);
      if (runStop && method === 'POST') {
        const entry = activeRuns.get(runStop[1]);
        if (!entry) return json(res, 404, { error: 'execução não está mais ativa' });
        entry.stop();
        return json(res, 200, { ok: true });
      }
      if (method === 'POST' && pathname === '/api/permission') {
        const { id, allow, updatedInput } = await readJson(req);
        const resolveFn = pendingPermissions.get(id);
        if (!resolveFn) return json(res, 404, { error: 'pedido não está mais pendente' });
        pendingPermissions.delete(id);
        const decision = (allow === true && updatedInput && typeof updatedInput === 'object')
          ? { allow: true, updatedInput }
          : (allow === true);
        resolveFn(decision);
        return json(res, 200, { ok: true });
      }
      if (method === 'POST' && pathname === '/api/chat') return await chat(req, res, boundPort);
      if (method === 'POST' && pathname === '/api/chat/edit') return await editChat(req, res, boundPort);
      if (method === 'POST' && pathname === '/api/chat/regenerate') return await regenerateChat(req, res, boundPort);
      if (method === 'POST' && pathname === '/api/chat/steer') return await steerChat(req, res);
      if (method === 'GET' && !pathname.startsWith('/api/')) return await serveStatic(pathname, res);
      json(res, 404, { error: 'não encontrado' });
    } catch (err) {
      console.error(err);
      if (!res.headersSent) json(res, 500, { error: 'erro interno' });
      else res.end();
    }
  });
  return server;
}

const RESTART_CODE = 75;

// O servidor do Aquino Code é um processo node.exe: matar node por nome derruba o app e todas as conversas.
const factExpiry = days => new Date(Date.now() + (days > 0 ? days : 7) * 86_400_000).toISOString().slice(0, 19).replace('T', ' ');

// Fatos que a IA marcou na resposta. Repetido é ignorado; "substitui" só troca fato que existe; devolve o anterior para o Desfazer.
function saveAiFacts(facts, projectId) {
  // Só fatos ativos e visíveis nesta conversa: vencido ou de outro projeto não bloqueia repetição nem pode ser trocado.
  const all = db.listFacts({ projectId });
  const known = new Set(all.map(f => fold(f.text).trim()));
  const out = [];
  for (const f of facts) {
    if (known.has(fold(f.text).trim())) continue;
    known.add(fold(f.text).trim());
    const prev = f.replaces && all.find(x => x.id === f.replaces);
    if (prev) {
      db.updateFact(prev.id, { text: f.text });
      out.push({ id: prev.id, text: f.text, previous: prev.text });
      continue;
    }
    const layer = f.layer === 'project' && !projectId ? 'global' : f.layer;
    const id = db.addFact({ layer, text: f.text, source: 'ai', projectId: layer === 'project' ? projectId : null, expiresAt: layer === 'temporary' ? factExpiry(7) : null });
    out.push({ id, text: f.text });
  }
  return out;
}

const HUB_GUARD ='Nunca encerre processos por nome (taskkill /IM node.exe, Stop-Process -Name node, pkill node), pois isso derruba o Aquino Code. Encerre só pelo PID do processo que você mesmo iniciou (taskkill /PID <pid> /F).';

// Mata os CLIs em execução (taskkill da árvore é assíncrono, daí a espera) antes de sair, para não deixar órfãos.
function exitClean(code) {
  winNotifier.close();
  for (const r of activeRuns.values()) r.abort.abort();
  setTimeout(() => browser.stop().finally(() => process.exit(code)), activeRuns.size ? 800 : 100);
}
// Dispara as tarefas agendadas que venceram. Roda o chat pelo próprio servidor (loopback), em modo plano (só leitura, sem cartão de aprovação),
// e avisa quando termina. shortcut: só enquanto o app está aberto; o que venceu com ele fechado roda na próxima abertura.
let schedulerBusy = false;
async function runDueSchedules(port) {
  if (schedulerBusy) return;
  schedulerBusy = true;
  try {
    for (const t of db.dueSchedules()) {
      db.markScheduleRan(t.id, { nextAt: nextRun(t.run_at, t.repeat) });
      let convId = null;
      try {
        const r = await fetch(`http://${HOST}:${port}/api/chat`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: t.model, variant: t.variant, mode: 'plan', effort: 'medium', message: t.prompt }),
        });
        let buf = '';
        for await (const chunk of r.body) {
          buf += Buffer.from(chunk).toString('utf8');
          const m = /"conversationId":(\d+)/.exec(buf);
          if (m) convId = Number(m[1]);
        }
        if (convId) db.setScheduleConversation(t.id, convId);
      } catch (err) { console.error(`[agendamento ${t.id}]`, err.message); }
      winNotifier.notify({ id: `schedule-${t.id}-${Date.now()}`, title: t.title, body: convId ? 'Tarefa agendada concluída. Clique para abrir.' : 'Tarefa agendada falhou.', convId, port });
    }
  } finally { schedulerBusy = false; }
}
const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

// Supervisor: o processo principal só mantém um filho com o servidor e o recria quando ele pede restart.
// O filho morre junto se o supervisor cair (canal IPC fecha), então o pid de abrir.ps1 continua valendo.
if (isMain && !process.send) {
  const start = () => fork(process.argv[1], process.argv.slice(2), { stdio: 'inherit' })
    .on('exit', code => code === RESTART_CODE ? start() : process.exit(code ?? 0));
  start();
  process.on('SIGINT', () => {}); // o filho recebe o Ctrl+C e encerra sozinho
} else if (isMain) {
  process.on('disconnect', () => exitClean(0));
  // Registra a causa no server.err.log; erro assíncrono solto não deve derrubar as conversas em andamento.
  process.on('unhandledRejection', err => console.error(`[${new Date().toISOString()}] unhandledRejection:`, err));
  process.on('uncaughtException', err => { console.error(`[${new Date().toISOString()}] uncaughtException:`, err); exitClean(1); });
  const startupSettings = await getSettings();
  remoteActive = Boolean(startupSettings.remote?.enabled && startupSettings.remote?.token);
  const listenHost = remoteActive ? '0.0.0.0' : HOST;
  const server = createServer();
  server.listen(PORT, listenHost, () => {
    winNotifier.warmup();
    setInterval(() => runDueSchedules(PORT), 30_000).unref();
    runDueSchedules(PORT);
    console.log(`aquino code → http://${HOST}:${PORT}${remoteActive ? ' (Tailscale ativo)' : ''}`);
  });
  const shutdown = () => exitClean(0);
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
