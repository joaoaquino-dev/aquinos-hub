import { spawn, execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';

// Os instaladores nativos nem sempre põem os binários no PATH.
const find = (env, path, fallback) => process.env[env] || (existsSync(path) ? path : fallback);
const findFirst = (env, candidates, fallback) => {
  if (process.env[env]) return process.env[env];
  for (const p of candidates) if (p && existsSync(p)) return p;
  return fallback;
};
export const CLAUDE_BIN = find('CLAUDE_BIN', join(homedir(), '.local', 'bin', 'claude.exe'), 'claude');
// O Gemini CLI não aceita mais contas pessoais; o Google AI Pro roda pelo CLI do Antigravity (agy).
export const GEMINI_BIN = find('GEMINI_BIN', join(process.env.LOCALAPPDATA || '', 'agy', 'bin', 'agy.exe'), 'agy');
// ChatGPT / Codex CLI oficial da OpenAI (usa a assinatura do ChatGPT via `codex login`, sem API key).
export const CODEX_BIN = findFirst('CODEX_BIN', [
  join(process.env.APPDATA || '', 'npm', 'node_modules', '@openai', 'codex', 'bin', 'codex.js'),
  join(homedir(), '.local', 'bin', 'codex.exe'),
  join(process.env.LOCALAPPDATA || '', 'codex', 'codex.exe'),
], 'codex');

// Verifica se um binário existe no caminho direto ou no PATH (sem subir shell).
export function isCliAvailable(bin, { pathEnv = process.env.PATH || '', pathext = process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM' } = {}) {
  if (!bin) return false;
  if (/[\\/]/.test(bin) || isAbsolute(bin)) return existsSync(bin);
  const sep = process.platform === 'win32' ? ';' : ':';
  const exts = process.platform === 'win32' ? ['', ...pathext.split(';').filter(Boolean).map(e => e.toLowerCase())] : [''];
  for (const dir of pathEnv.split(sep)) {
    if (!dir) continue;
    for (const ext of exts) {
      if (existsSync(join(dir, bin + ext))) return true;
    }
  }
  return false;
}

export const getCliStatus = () => ({
  claude: { bin: CLAUDE_BIN, found: isCliAvailable(CLAUDE_BIN) },
  gemini: { bin: GEMINI_BIN, found: isCliAvailable(GEMINI_BIN) },
  chatgpt: { bin: CODEX_BIN, found: isCliAvailable(CODEX_BIN) },
});

export const getModelsWithStatus = () => {
  const clis = getCliStatus();
  return MODELS.map(m => ({
    ...m,
    available: clis[m.id]?.found ?? true,
    ...(m.id === 'chatgpt' && !clis.chatgpt.found ? {
      setup: {
        install: 'npm i -g @openai/codex',
        login: 'codex login',
        note: 'Usa sua assinatura do ChatGPT (Plus/Pro), sem chave de API.',
      },
    } : {}),
  }));
};
const SESSION_RE = /^[0-9a-f-]{36}$/i;

// shortcut: lista fixa de modelos (o agy informa os dele no session/new); atualizar quando sair modelo novo.
export const MODELS = [
  { id: 'claude', name: 'Claude', variants: [
    { id: 'sonnet', name: 'Sonnet' }, { id: 'opus', name: 'Opus' }, { id: 'haiku', name: 'Haiku' },
  ] },
  { id: 'gemini', name: 'Antigravity', variants: [
    { id: 'gemini-4-neon', name: 'Gemini 4 Neon' },
    { id: 'gemini-4-carbon', name: 'Gemini 4 Carbon' },
    { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' },
    { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5' },
    { id: 'claude-opus-5-5', name: 'Claude Opus 5.5' },
  ] },
  { id: 'chatgpt', name: 'ChatGPT', variants: [
    { id: '', name: 'Padrão (Codex)' },
    { id: 'gpt-5.4', name: 'GPT-5.4' },
    { id: 'gpt-5.3-codex', name: 'GPT-5.3 Codex' },
    { id: 'gpt-5.2-codex', name: 'GPT-5.2 Codex' },
    { id: 'o3', name: 'o3' },
  ] },
];
// Modo de aprovação: id do hub → nome no Claude Code, no agy e no sandbox do Codex CLI
export const MODES = [
  { id: 'default', name: 'Pedir aprovação', claude: 'default', gemini: 'default', chatgpt: 'read-only' },
  { id: 'acceptEdits', name: 'Aceitar edições', claude: 'acceptEdits', gemini: 'accept-edits', chatgpt: 'workspace-write' },
  { id: 'turbo', name: 'Turbo (permitir tudo)', claude: 'bypassPermissions', gemini: 'auto', chatgpt: 'danger-full-access' },
  { id: 'plan', name: 'Só planejar', claude: 'plan', gemini: 'plan', chatgpt: 'read-only' },
];
// Nível de raciocínio: --effort no Claude Code, thought_level no agy (cada modelo aceita só alguns).
export const EFFORTS = [
  { id: 'low', name: 'Raciocínio baixo' }, { id: 'medium', name: 'Raciocínio médio' },
  { id: 'high', name: 'Raciocínio alto' }, { id: 'xhigh', name: 'Raciocínio máximo' },
];
export const isEffort = id => EFFORTS.some(e => e.id === id);
export const isModel = id => MODELS.some(m => m.id === id);
export const isVariant = (model, v) => MODELS.find(m => m.id === model)?.variants.some(x => x.id === v) ?? false;
export const isMode = id => MODES.some(m => m.id === id);

// Pediu 'sonnet' e veio 'claude-sonnet-5-5' está certo; pediu 'opus' e veio 'claude-sonnet-...' não.
// '<synthetic>' = resposta local do CLI (comandos como /context), sem modelo envolvido.
export const isMismatch = (requested, actual) => !!(requested && actual && actual !== '<synthetic>' && !actual.includes(requested));

// Histórico + nova mensagem em texto, para a primeira mensagem de um modelo na conversa.
export function buildPrompt(history, message) {
  if (!history.length) return message;
  const turns = history.map(m => `[${m.role === 'user' ? 'usuário' : (m.model || 'assistente')}]\n${m.content}`);
  return `${turns.join('\n\n')}\n\n[usuário]\n${message}`;
}

// Na sessão retomada o CLI só conhece as próprias respostas: devolve o que veio depois da última dele.
export function missedTurns(history, model) {
  const last = history.findLastIndex(m => m.role === 'assistant' && m.model === model);
  return history.slice(last + 1);
}

// Resumo de uma linha do que a ferramenta vai fazer (caminho, comando, url...)
export function toolTitle(input = {}) {
  const v = input.command || input.file_path || input.notebook_path || input.url || input.pattern || input.query || input.path || input.description || '';
  return String(v).split('\n')[0].slice(0, 200);
}

// Mostra caminhos relativos à pasta do projeto e marca os que saem dela (ex.: ../../README.md).
// Comandos ficam como vieram: lá um "/" não é necessariamente caminho.
export function scopeTitle(title = '', cwd, input = {}) {
  if (!cwd || input.command) return { title, outside: false };
  // O título do agy traz caminho relativo a outra base (../../server.js); o input tem o absoluto, que é o que vale.
  const real = [input.file_path, input.path, input.absolute_path, input.AbsolutePath].find(v => typeof v === 'string' && isAbsolute(v));
  if (real) title = real;
  let outside = false;
  const out = title.split(' ').map(tok => {
    if (!/[\\/]/.test(tok) || /^[a-z]+:\/\//i.test(tok)) return tok;
    const rel = relative(cwd, resolve(cwd, tok));
    if (rel.startsWith('..') || isAbsolute(rel)) { outside = true; return resolve(cwd, tok); }
    return rel.replaceAll('\\', '/') || '.';
  }).join(' ');
  return { title: out, outside };
}

// Extrai texto legível da saída de uma ferramenta (string, array de blocos ou objeto), limitado para não inflar o SSE/SQLite.
export function toolOutput(raw, limit = 4000) {
  if (raw == null) return '';
  let text = '';
  if (typeof raw === 'string') text = raw;
  else if (Array.isArray(raw)) {
    text = raw.map(b => (typeof b === 'string' ? b : b?.text ?? b?.content ?? (b?.type ? `[${b.type}]` : ''))).filter(Boolean).join('\n');
  } else if (typeof raw === 'object') {
    const pick = raw.output ?? raw.stdout ?? raw.text ?? raw.content ?? raw.result;
    text = pick != null ? toolOutput(pick, limit) : JSON.stringify(raw, null, 2);
  } else text = String(raw);
  text = text.trim();
  if (!text) return '';
  return text.length > limit ? `${text.slice(0, limit)}\n… (saída truncada)` : text;
}

// Versão compacta do input de uma ferramenta para salvar no histórico sem estourar o banco.
function compactInput(input) {
  if (!input || typeof input !== 'object') return null;
  const out = {};
  for (const [k, v] of Object.entries(input)) {
    if (typeof v === 'string') out[k] = v.length > 1500 ? `${v.slice(0, 1500)}…` : v;
    else if (typeof v === 'number' || typeof v === 'boolean') out[k] = v;
    else if (Array.isArray(v)) out[k] = v.slice(0, 20);
  }
  return Object.keys(out).length ? out : null;
}

/**
 * Um evento do stream-json do Claude Code → lista de eventos do hub:
 * {type:'session',id} {type:'text',text} {type:'tool',id,name,title,input} {type:'tool_done',id,error,output?}
 * {type:'permission',requestId,id,name,title,input} {type:'error',message}
 */
// Tokens novos (entrada + escrita de cache) separados do cache lido, que custa ~10% e infla a soma.
export const claudeUsage = u => ({ input: (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0), cached: u.cache_read_input_tokens || 0, output: u.output_tokens || 0 });
export const addUsage = (a, b) => ({ input: (a?.input || 0) + b.input, cached: (a?.cached || 0) + (b.cached || 0), output: (a?.output || 0) + b.output });

export function claudeEvents(ev) {
  const out = [];
  if (ev.session_id) out.push({ type: 'session', id: ev.session_id });
  // Modelo que de fato respondeu: o init diz o configurado, cada mensagem do assistant diz o que gerou.
  if (ev.type === 'system' && ev.subtype === 'init' && ev.model) out.push({ type: 'model', id: ev.model });
  if (ev.type === 'assistant' && ev.message?.model) out.push({ type: 'model', id: ev.message.model });
  if (ev.type === 'result' && ev.usage) {
    const u = ev.usage;
    out.push({ type: 'usage', ...claudeUsage(u) });
  }
  // Uso do plano (janela de 5h e semanal), em fração de 0 a 1.
  if (ev.type === 'rate_limit_event' && ev.rate_limit_info?.unifiedWindows) {
    const w = ev.rate_limit_info.unifiedWindows;
    out.push({ type: 'limits', windows: Object.fromEntries(Object.entries(w).map(([k, v]) => [k, { used: v.utilization, resetsAt: v.resetsAt }])) });
  }
  if (ev.type === 'stream_event' && ev.event?.delta?.type === 'text_delta') out.push({ type: 'text', text: ev.event.delta.text });
  for (const c of (ev.type === 'assistant' || ev.type === 'user') && Array.isArray(ev.message?.content) ? ev.message.content : []) {
    if (c.type === 'tool_use') out.push({ type: 'tool', id: c.id, name: c.name, title: toolTitle(c.input), input: c.input });
    if (c.type === 'tool_result') {
      const output = toolOutput(c.content);
      out.push(output ? { type: 'tool_done', id: c.tool_use_id, error: !!c.is_error, output } : { type: 'tool_done', id: c.tool_use_id, error: !!c.is_error });
    }
  }
  if (ev.type === 'control_request' && ev.request?.subtype === 'can_use_tool') {
    const r = ev.request;
    out.push({ type: 'permission', requestId: ev.request_id, id: r.tool_use_id, name: r.tool_name, title: toolTitle(r.input) || r.description || '', input: r.input });
  }
  // Comandos como /usage não geram texto em stream: a saída vem só no result.
  if (ev.type === 'result' && !ev.is_error && ev.result) out.push({ type: 'result', text: ev.result });
  if (ev.type === 'result' && ev.is_error) out.push({ type: 'error', message: ev.result || ev.errors?.join('\n') || 'erro no claude' });
  return out;
}

// Uma mensagem JSON-RPC do agy (ACP) → lista de eventos do hub (mesmo formato do claudeEvents)
export function agyEvents(msg) {
  const out = [];
  if (msg.method === 'session/update') {
    const u = msg.params?.update || {};
    const m = u.sessionUpdate === 'config_option_update' && u.configOptions?.find(o => o.id === 'model');
    if (m?.currentValue) out.push({ type: 'model', id: m.currentValue });
    if (u.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text') out.push({ type: 'text', text: u.content.text });
    if (u.sessionUpdate === 'tool_call') {
      const input = u.rawInput || u.args || {};
      out.push({ type: 'tool', id: u.toolCallId, name: u.name || u.kind || 'tool', title: u.title || toolTitle(input), input });
    }
    if (u.sessionUpdate === 'tool_call_update' && ['completed', 'failed'].includes(u.status)) {
      const output = toolOutput(u.rawOutput ?? u.output ?? u.content);
      out.push(output ? { type: 'tool_done', id: u.toolCallId, error: u.status === 'failed', output } : { type: 'tool_done', id: u.toolCallId, error: u.status === 'failed' });
    }
  }
  if (msg.method === 'session/request_permission') {
    const t = msg.params?.toolCall || {};
    const input = t.rawInput || t.args || {};
    out.push({ type: 'permission', requestId: msg.id, id: t.toolCallId, name: t.name || t.kind || 'tool', title: t.title || toolTitle(input), input, options: msg.params.options || [] });
  }
  return out;
}

// Um evento JSONL do `codex exec --json` (OpenAI Codex CLI) → lista de eventos do hub.
export function codexEvents(ev) {
  const out = [];
  if (!ev || typeof ev !== 'object') return out;
  if (ev.type === 'thread.started' && ev.thread_id) out.push({ type: 'session', id: ev.thread_id });
  if (ev.type === 'item.started' && ev.item) {
    const it = ev.item;
    if (it.type === 'command_execution') {
      out.push({ type: 'tool', id: it.id || 'cmd', name: 'Bash', title: toolTitle({ command: it.command }), input: { command: it.command } });
    } else if (it.type === 'file_change') {
      const p = it.changes?.[0]?.path || it.path || '';
      out.push({ type: 'tool', id: it.id || 'file', name: 'Edit', title: toolTitle({ file_path: p }), input: { file_path: p } });
    } else if (it.type === 'mcp_tool_call') {
      out.push({ type: 'tool', id: it.id || 'mcp', name: it.tool || it.server || 'mcp', title: toolTitle(it.arguments || {}), input: it.arguments || {} });
    }
  }
  if (ev.type === 'item.completed' && ev.item) {
    const it = ev.item;
    if (it.type === 'agent_message' && it.text) out.push({ type: 'text', text: it.text });
    if (it.type === 'command_execution') {
      const output = toolOutput(it.aggregated_output);
      const err = it.status === 'failed' || (typeof it.exit_code === 'number' && it.exit_code !== 0);
      out.push(output ? { type: 'tool_done', id: it.id || 'cmd', error: err, output } : { type: 'tool_done', id: it.id || 'cmd', error: err });
    } else if (it.type === 'file_change') {
      const err = it.status === 'failed';
      const summary = Array.isArray(it.changes) ? it.changes.map(c => `${c.kind || 'edit'} ${c.path}`).join('\n') : '';
      out.push(summary ? { type: 'tool_done', id: it.id || 'file', error: err, output: summary } : { type: 'tool_done', id: it.id || 'file', error: err });
    } else if (it.type === 'mcp_tool_call') {
      const output = toolOutput(it.result ?? it.error);
      const err = it.status === 'failed' || Boolean(it.error);
      out.push(output ? { type: 'tool_done', id: it.id || 'mcp', error: err, output } : { type: 'tool_done', id: it.id || 'mcp', error: err });
    }
  }
  if (ev.type === 'turn.completed' && ev.usage) {
    const u = ev.usage;
    const cached = u.cached_input_tokens || 0;
    const input = Math.max(0, (u.input_tokens || 0) - cached);
    out.push({ type: 'usage', input, cached, output: u.output_tokens || 0 });
  }
  if (ev.type === 'turn.failed') out.push({ type: 'error', message: ev.error?.message || ev.message || 'erro no codex' });
  if (ev.type === 'error') out.push({ type: 'error', message: ev.message || 'erro no codex' });
  return out;
}

// Chamado de dentro de uma sessão do Claude Code, essas variáveis quebram o login do CLI filho.
export const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDECODE|CLAUDE_CODE_|ANTHROPIC_)/.test(k)));

// No Windows o CLI abre filhos (shell dos comandos); matar só ele deixaria os filhos vivos.
function killTree(child) {
  if (child.exitCode !== null) return;
  if (process.platform === 'win32') execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {});
  else child.kill();
}

// Sobe o CLI (sem shell), entrega cada linha JSON do stdout em onJson e mata o processo se o signal disparar.
function start(bin, args, cwd, signal, onJson, env = cleanEnv()) {
  const child = spawn(bin, args, { cwd, env, windowsHide: true });
  let buf = '', stderr = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    buf += chunk;
    const lines = buf.split('\n');
    buf = lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      let json;
      try { json = JSON.parse(line); } catch { continue; }
      onJson(json);
    }
  });
  child.stderr.on('data', d => { stderr += d; });
  child.stdin.on('error', () => {}); // processo morto antes de ler o stdin: o erro real vem no close
  const onAbort = () => killTree(child);
  signal?.addEventListener('abort', onAbort, { once: true });
  const done = new Promise((resolve, reject) => {
    child.on('error', err => reject(err.code === 'ENOENT' ? new Error(`CLI não encontrado (${bin}): instale e faça login (veja o README)`) : err));
    child.on('close', code => {
      signal?.removeEventListener('abort', onAbort);
      resolve({ code, stderr: stderr.trim() });
    });
  });
  const write = obj => child.stdin.writable && child.stdin.write(`${JSON.stringify(obj)}\n`);
  return { child, write, done };
}

async function runClaude({ cwd, session, variant, effort, mode, prompt, addDirs = [], mcpConfigPath = null, claudeAiConnectors = false, emit, askPermission, onInjectReady, signal }) {
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
    '--include-partial-messages', '--permission-prompt-tool', 'stdio', '--permission-mode', mode,
    // cwd/git/env vão para a 1ª mensagem: o prompt de sistema fica igual entre conversas e o cache é reaproveitado.
    '--exclude-dynamic-system-prompt-sections'];
  if (mode === 'bypassPermissions') args.push('--allow-dangerously-skip-permissions');
  if (variant) args.push('--model', variant);
  if (effort) args.push('--effort', effort);
  if (session) args.push('--resume', session);
  if (mcpConfigPath) args.push('--mcp-config', mcpConfigPath);
  for (const d of addDirs) args.push('--add-dir', d);
  let error = null;
  // Conectores da conta claude.ai (Gmail, Neon...) entram em todo prompt; os MCPs locais seguem ativos.
  const env = claudeAiConnectors ? cleanEnv() : { ...cleanEnv(), ENABLE_CLAUDEAI_MCP_SERVERS: 'false' };
  const p = start(CLAUDE_BIN, args, cwd, signal, async ev => {
    if (ev.type === 'result') p.child.stdin.end();
    if (ev.type === 'control_request' && ev.request?.subtype !== 'can_use_tool') {
      return p.write({ type: 'control_response', response: { subtype: 'error', request_id: ev.request_id, error: 'não suportado pelo hub' } });
    }
    for (const e of claudeEvents(ev)) {
      if (e.type === 'error') { error = e.message; continue; }
      if (e.type !== 'permission') { emit(e); continue; }
      const decision = await askPermission(e);
      const allowed = typeof decision === 'object' && decision !== null ? decision.allow === true : Boolean(decision);
      const updatedInput = (typeof decision === 'object' && decision?.updatedInput && typeof decision.updatedInput === 'object')
        ? decision.updatedInput
        : e.input;
      p.write({ type: 'control_response', response: { subtype: 'success', request_id: e.requestId, response: allowed
        ? { behavior: 'allow', updatedInput }
        : { behavior: 'deny', message: 'O usuário negou esta ação pelo Aquino Code.' } } });
    }
  }, env);
  onInjectReady?.(text => p.write({ type: 'user', message: { role: 'user', content: text } }));
  p.write({ type: 'user', message: { role: 'user', content: prompt } });
  const { code, stderr } = await p.done;
  if (signal?.aborted) throw new Error('cancelado');
  if (error) throw new Error(error);
  if (code !== 0) throw new Error(stderr || `claude saiu com código ${code}`);
}

// Alguns modelos (ex.: gemini-4-neon) ignoram 'low' e ficam em 'high'; cai para o nível mais próximo aceito.
const EFFORT_FALLBACK = { low: 'medium', xhigh: 'high' };
export async function applyAgyEffort(call, sessionId, effort) {
  if (!effort) return null;
  const trySet = async value => {
    try {
      const r = await call('session/set_config_option', { sessionId, configId: 'thought_level', value });
      return r?.configOptions?.find(o => o.id === 'thought_level')?.currentValue || null;
    } catch { return null; }
  };
  const actual = await trySet(effort);
  if (actual === effort) return actual;
  const fb = EFFORT_FALLBACK[effort];
  return fb ? await trySet(fb) : actual;
}

async function runGemini({ cwd, session, variant, effort, mode, prompt, mcpServers = [], emit, askPermission, signal }) {
  let nextId = 0, live = false;
  const pending = new Map();
  const acpArgs = mode === 'auto' ? ['acp', '--dangerously-skip-permissions'] : ['acp'];
  const p = start(GEMINI_BIN, acpArgs, cwd, signal, async msg => {
    if (msg.id != null && !msg.method) { // resposta a um pedido nosso
      const r = pending.get(msg.id);
      pending.delete(msg.id);
      return msg.error ? r?.reject(new Error(msg.error.message || 'erro no agy')) : r?.resolve(msg.result);
    }
    if (msg.method === 'session/update' && !live) return; // session/load reenvia o histórico: ignora
    if (msg.method === 'session/request_permission') {
      const [e] = agyEvents(msg);
      const decision = await askPermission(e);
      const allow = typeof decision === 'object' && decision !== null ? decision.allow === true : Boolean(decision);
      const opt = e.options.find(o => o.kind?.startsWith(allow ? 'allow' : 'reject')) || { optionId: allow ? 'allow' : 'deny' };
      return p.write({ jsonrpc: '2.0', id: msg.id, result: { outcome: { outcome: 'selected', optionId: opt.optionId } } });
    }
    if (msg.id != null) return p.write({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'não suportado pelo hub' } });
    agyEvents(msg).forEach(emit);
  });
  const call = (method, params) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    p.write({ jsonrpc: '2.0', id, method, params });
  });
  // Se o processo morrer, solta quem estiver esperando resposta.
  p.done.then(({ code, stderr }) => {
    for (const r of pending.values()) r.reject(new Error(signal?.aborted ? 'cancelado' : stderr || `agy saiu com código ${code}`));
  }, err => { for (const r of pending.values()) r.reject(err); });
  try {
    await call('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } });
    let sessionId = null;
    if (session) {
      try { await call('session/resume', { sessionId: session, cwd, mcpServers }); sessionId = session; }
      catch { try { await call('session/load', { sessionId: session, cwd, mcpServers }); sessionId = session; } catch {} }
    }
    if (!sessionId) sessionId = (await call('session/new', { cwd, mcpServers })).sessionId;
    emit({ type: 'session', id: sessionId });
    if (variant) await call('session/set_model', { sessionId, modelId: variant });
    // Nível que o modelo não aceita (ex.: neon ignora 'low'): cai para o mais próximo em vez de ficar em 'high'.
    if (effort) await applyAgyEffort(call, sessionId, effort);
    if (mode !== 'default') await call('session/set_mode', { sessionId, modeId: mode }).catch(() => {});
    live = true;
    const { usage: u } = await call('session/prompt', { sessionId, prompt: [{ type: 'text', text: prompt }] }) || {};
    if (u) emit({ type: 'usage', input: (u.inputTokens || 0) + (u.cachedWriteTokens || 0), cached: u.cachedReadTokens || 0, output: (u.outputTokens || 0) + (u.thoughtTokens || 0) });
  } finally {
    killTree(p.child);
  }
  if (signal?.aborted) throw new Error('cancelado');
}

const CODEX_MISSING_MSG = 'CLI do ChatGPT (Codex) não instalado. Instale com: npm i -g @openai/codex e faça login com: codex login (usa sua assinatura ChatGPT, sem API key).';

async function runChatgpt({ cwd, session, variant, effort, mode, prompt, emit, signal }) {
  if (!isCliAvailable(CODEX_BIN)) throw new Error(CODEX_MISSING_MSG);
  const args = session
    ? ['exec', 'resume', session, '--json', '--skip-git-repo-check']
    : ['exec', '--json', '--skip-git-repo-check', '-C', cwd];
  if (!session && mode) args.push('--sandbox', mode);
  if (variant) args.push('-m', variant);
  if (effort) args.push('-c', `model_reasoning_effort=${effort === 'xhigh' ? 'high' : effort}`);
  args.push('-'); // lê o prompt do stdin, nunca da linha de comando

  const isJs = CODEX_BIN.toLowerCase().endsWith('.js');
  const spawnBin = isJs ? process.execPath : CODEX_BIN;
  const spawnArgs = isJs ? [CODEX_BIN, ...args] : args;

  let error = null;
  const p = start(spawnBin, spawnArgs, cwd, signal, ev => {
    for (const e of codexEvents(ev)) {
      if (e.type === 'error') { error = e.message; continue; }
      emit(e);
    }
  });
  if (p.child.stdin.writable) p.child.stdin.end(prompt);
  let code, stderr;
  try {
    ({ code, stderr } = await p.done);
  } catch (err) {
    if (String(err?.message || '').includes('CLI não encontrado')) throw new Error(CODEX_MISSING_MSG);
    throw err;
  }
  if (signal?.aborted) throw new Error('cancelado');
  if (error) throw new Error(error);
  if (code !== 0) throw new Error(stderr || `codex saiu com código ${code}`);
}

/**
 * Roda um turno do agente na pasta cwd. A mensagem vai só pelo stdin, nunca pela linha de comando.
 * onEvent(evento) recebe texto e ferramentas; askPermission(evento) → Promise<boolean>.
 * Resolve com {text, sessionId, tools}.
 */
export async function run({ model, variant, effort, mode = 'default', history, message, session, cwd, addDirs, mcpConfigPath, mcpServers, claudeAiConnectors, onEvent, askPermission, onInjectReady, signal }) {
  const resume = session && SESSION_RE.test(session) ? session : null;
  const prompt = buildPrompt(resume ? missedTurns(history, model) : history, message);
  let text = '', sessionId = resume, modelId = null, usage = null;
  const tools = new Map();
  const emit = e => {
    if (e.type === 'session') { sessionId = e.id; return; }
    if (e.type === 'result') { if (text) return; e = { type: 'text', text: e.text }; }
    if (e.type === 'model') { modelId = e.id; e.mismatch = isMismatch(variant, e.id); }
    if (e.type === 'usage') usage = addUsage(usage, e);
    if (e.type === 'text') text += e.text;
    if (e.type === 'tool' && tools.has(e.id)) return; // o mesmo tool_use chega de novo em mensagens repetidas
    if (e.type === 'tool') tools.set(e.id, { name: e.name, title: e.title, status: 'running', input: compactInput(e.input) });
    if (e.type === 'tool_done' && tools.has(e.id)) {
      const t = tools.get(e.id);
      if (t.status === 'running') t.status = e.error ? 'error' : 'done';
      if (e.output) t.output = e.output;
    }
    onEvent(e);
  };
  const ask = async e => {
    if (!tools.has(e.id)) emit({ type: 'tool', id: e.id, name: e.name, title: e.title, input: e.input });
    if (mode === 'turbo') return true;
    const decision = await askPermission(e);
    const allow = typeof decision === 'object' && decision !== null ? decision.allow === true : Boolean(decision);
    if (!allow) { tools.get(e.id).status = 'denied'; onEvent({ type: 'tool_done', id: e.id, denied: true }); }
    return decision;
  };
  const modeName = MODES.find(m => m.id === mode)?.[model] || 'default';
  const runner = model === 'claude' ? runClaude : model === 'chatgpt' ? runChatgpt : runGemini;
  await runner({ cwd, session: resume, variant, effort, mode: modeName, prompt, addDirs, mcpConfigPath, mcpServers, claudeAiConnectors, emit, askPermission: ask, onInjectReady, signal });
  // O agy encerra o turno logo depois de uma ação negada, deixando ferramentas sem fim.
  for (const t of tools.values()) if (t.status === 'running') t.status = 'stopped';
  return { text, sessionId, tools: [...tools.values()], meta: { modelId, requested: variant || null, mismatch: isMismatch(variant, modelId), usage } };
}
