import { spawn, execFile } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';

// Os instaladores nativos nem sempre põem os binários no PATH.
const find = (env, path, fallback) => process.env[env] || (existsSync(path) ? path : fallback);
export const CLAUDE_BIN = find('CLAUDE_BIN', join(homedir(), '.local', 'bin', 'claude.exe'), 'claude');
// O Gemini CLI não aceita mais contas pessoais; o Google AI Pro roda pelo CLI do Antigravity (agy).
export const GEMINI_BIN = find('GEMINI_BIN', join(process.env.LOCALAPPDATA || '', 'agy', 'bin', 'agy.exe'), 'agy');

const codexHomeDir = (env = process.env) => env.CODEX_HOME || join(homedir(), '.codex');

// O app oficial do ChatGPT/Codex no Windows grava o caminho exato do codex.exe em ~/.codex/config.toml.
export function readCodexConfigCliPath({ codexHome = codexHomeDir(), readFile = readFileSync } = {}) {
  try {
    const raw = readFile(join(codexHome, 'config.toml'), 'utf8');
    const m = /^\s*CODEX_CLI_PATH\s*=\s*(?:'([^']+)'|"([^"]+)")/m.exec(raw);
    return (m?.[1] || m?.[2] || '').trim() || null;
  } catch {
    return null;
  }
}

// ChatGPT / Codex (app oficial do Windows ou CLI npm; usa a assinatura ChatGPT, sem API key).
export function getCodexBin({ env = process.env, exists = existsSync, codexHome = codexHomeDir(env), readFile = readFileSync } = {}) {
  if (env.CODEX_BIN) return env.CODEX_BIN;
  const candidates = [
    readCodexConfigCliPath({ codexHome, readFile }),
    env.APPDATA ? join(env.APPDATA, 'npm', 'node_modules', '@openai', 'codex', 'bin', 'codex.js') : null,
    join(homedir(), '.local', 'bin', 'codex.exe'),
    env.LOCALAPPDATA ? join(env.LOCALAPPDATA, 'codex', 'codex.exe') : null,
  ];
  for (const p of candidates) if (p && exists(p)) return p;
  return 'codex';
}

export const CODEX_BIN = getCodexBin();

export function codexSpawnSpec(bin, args = []) {
  if (bin && bin.toLowerCase().endsWith('.js')) return { bin: process.execPath, args: [bin, ...args] };
  return { bin, args };
}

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

export const getCliStatus = () => {
  const codexBin = getCodexBin();
  return {
    claude: { bin: CLAUDE_BIN, found: isCliAvailable(CLAUDE_BIN) },
    gemini: { bin: GEMINI_BIN, found: isCliAvailable(GEMINI_BIN) },
    chatgpt: { bin: codexBin, found: isCliAvailable(codexBin) },
  };
};

const FALLBACK_CHATGPT_VARIANTS = [
  { id: '', name: 'Padrão (Codex)' },
  { id: 'gpt-6.3-astra', name: 'GPT-6.3-Astra' },
  { id: 'gpt-6.2-astra', name: 'GPT-6.2-Astra' },
  { id: 'gpt-6.2-sol', name: 'GPT-6.2-Sol' },
  { id: 'gpt-6.1-terra', name: 'GPT-6.1 Terra' },
  { id: 'gpt-6-luna', name: 'GPT-6-Luna' },
];

// Lê os modelos visíveis da conta diretamente do cache mantido pelo app/CLI do Codex (~/.codex/models_cache.json).
export function parseCodexModelsCache(data) {
  const raw = Array.isArray(data) ? data : (Array.isArray(data?.models) ? data.models : []);
  const visible = raw
    .filter(m => m && m.slug && m.visibility !== 'hide' && m.hidden !== true)
    .sort((a, b) => (a.priority ?? 999) - (b.priority ?? 999));
  if (!visible.length) return FALLBACK_CHATGPT_VARIANTS;
  const seen = new Set();
  const out = [{ id: '', name: 'Padrão (Codex)' }];
  for (const m of visible) {
    const id = String(m.slug).trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name: String(m.display_name || id).trim() });
  }
  return out;
}

let codexVariantsCache = { file: null, mtimeMs: -1, variants: FALLBACK_CHATGPT_VARIANTS };
export function getCodexVariants({ codexHome = codexHomeDir() } = {}) {
  const file = join(codexHome, 'models_cache.json');
  try {
    const st = statSync(file);
    if (codexVariantsCache.file === file && codexVariantsCache.mtimeMs === st.mtimeMs) {
      return codexVariantsCache.variants;
    }
    const variants = parseCodexModelsCache(JSON.parse(readFileSync(file, 'utf8')));
    codexVariantsCache = { file, mtimeMs: st.mtimeMs, variants };
    return variants;
  } catch {
    return FALLBACK_CHATGPT_VARIANTS;
  }
}

export const getModelsWithStatus = () => {
  const clis = getCliStatus();
  return MODELS.map(m => ({
    ...m,
    ...(m.id === 'chatgpt' ? { variants: getCodexVariants() } : {}),
    available: clis[m.id]?.found ?? true,
    ...(m.id === 'chatgpt' && !clis.chatgpt.found ? {
      setup: {
        install: 'npm i -g @openai/codex',
        login: 'codex login',
        note: 'Usa o app do ChatGPT/Codex instalado ou o CLI oficial com sua assinatura (Plus/Pro), sem chave de API.',
      },
    } : {}),
  }));
};
const SESSION_RE = /^[0-9a-f-]{36}$/i;

// shortcut: lista fixa para Claude/AGY; o ChatGPT atualiza automaticamente a partir do ~/.codex/models_cache.json.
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
  { id: 'chatgpt', name: 'ChatGPT', variants: FALLBACK_CHATGPT_VARIANTS },
];
// Modo de aprovação: id do hub → nome no Claude Code, no agy e no Codex (app-server)
export const MODES = [
  { id: 'default', name: 'Pedir aprovação', claude: 'default', gemini: 'default', chatgpt: 'untrusted' },
  { id: 'acceptEdits', name: 'Aceitar edições', claude: 'acceptEdits', gemini: 'accept-edits', chatgpt: 'workspace-write' },
  { id: 'turbo', name: 'Turbo (permitir tudo)', claude: 'bypassPermissions', gemini: 'auto', chatgpt: 'danger-full-access' },
  { id: 'plan', name: 'Só planejar', claude: 'plan', gemini: 'plan', chatgpt: 'read-only' },
];
// Nível de raciocínio: --effort no Claude Code, thought_level no agy, effort no Codex.
export const EFFORTS = [
  { id: 'low', name: 'Raciocínio baixo' }, { id: 'medium', name: 'Raciocínio médio' },
  { id: 'high', name: 'Raciocínio alto' }, { id: 'xhigh', name: 'Raciocínio máximo' },
];
export const isEffort = id => EFFORTS.some(e => e.id === id);
export const isModel = id => MODELS.some(m => m.id === id);
export const isVariant = (model, v) => {
  const variants = model === 'chatgpt' ? getCodexVariants() : MODELS.find(m => m.id === model)?.variants;
  return variants?.some(x => x.id === v) ?? false;
};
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

async function runClaude({ cwd, session, variant, effort, mode, prompt, addDirs = [], mcpConfigPath = null, claudeAiConnectors = false, webSearch = true, emit, askPermission, onInjectReady, signal }) {
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
    '--include-partial-messages', '--permission-prompt-tool', 'stdio', '--permission-mode', mode,
    // cwd/git/env vão para a 1ª mensagem: o prompt de sistema fica igual entre conversas e o cache é reaproveitado.
    '--exclude-dynamic-system-prompt-sections'];
  if (mode === 'bypassPermissions') args.push('--allow-dangerously-skip-permissions');
  if (variant) args.push('--model', variant);
  if (!webSearch) args.push('--disallowedTools', 'WebSearch', 'WebFetch');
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

async function runGemini({ cwd, session, variant, effort, mode, prompt, mcpServers = [], webSearch = true, emit, askPermission, signal }) {
  let nextId = 0, live = false;
  const pending = new Map();
  // Sem pedido de permissão não dá para barrar a busca: com a web desligada o agy sempre pergunta (o turbo aprova o resto em run()).
  const acpArgs = mode === 'auto' && webSearch ? ['acp', '--dangerously-skip-permissions'] : ['acp'];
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

// Uma mensagem JSON-RPC do `codex app-server --stdio` → lista de eventos do hub.
export function codexAppEvents(msg) {
  const out = [];
  if (!msg || typeof msg !== 'object') return out;
  const p = msg.params || {};
  if (msg.method === 'thread/started' && p.thread?.id) {
    out.push({ type: 'session', id: p.thread.id });
  }
  if (msg.method === 'item/agentMessage/delta' && p.delta) {
    out.push({ type: 'text', text: p.delta, itemId: p.itemId || '' });
  }
  if (msg.method === 'item/started' && p.item) {
    const it = p.item;
    if (it.type === 'commandExecution') {
      out.push({ type: 'tool', id: it.id || 'cmd', name: 'Bash', title: toolTitle({ command: it.command }), input: { command: it.command, ...(it.cwd ? { cwd: it.cwd } : {}) } });
    } else if (it.type === 'fileChange') {
      const fp = it.changes?.[0]?.path || '';
      out.push({ type: 'tool', id: it.id || 'file', name: 'Edit', title: toolTitle({ file_path: fp }) || 'Editar arquivo', input: fp ? { file_path: fp } : {} });
    } else if (it.type === 'mcpToolCall') {
      out.push({ type: 'tool', id: it.id || 'mcp', name: it.tool || it.server || 'mcp', title: toolTitle(it.arguments || {}), input: it.arguments || {} });
    } else if (it.type === 'webSearch') {
      out.push({ type: 'tool', id: it.id || 'web', name: 'WebSearch', title: toolTitle({ query: it.query }), input: it.query ? { query: it.query } : {} });
    }
  }
  if (msg.method === 'item/completed' && p.item) {
    const it = p.item;
    if (it.type === 'agentMessage' && it.text) {
      out.push({ type: 'agent_message_done', id: it.id || '', text: it.text });
    } else if (it.type === 'commandExecution') {
      const output = toolOutput(it.aggregatedOutput);
      const denied = it.status === 'declined';
      const err = !denied && (it.status === 'failed' || (typeof it.exitCode === 'number' && it.exitCode !== 0));
      out.push({ type: 'tool_done', id: it.id || 'cmd', ...(denied ? { denied: true } : { error: err }), ...(output ? { output } : {}) });
    } else if (it.type === 'fileChange') {
      const denied = it.status === 'declined';
      const err = !denied && it.status === 'failed';
      const summary = Array.isArray(it.changes)
        ? it.changes.map(c => `${typeof c.kind === 'object' ? (c.kind?.type || 'edit') : (c.kind || 'edit')} ${c.path}`).join('\n')
        : '';
      out.push({ type: 'tool_done', id: it.id || 'file', ...(denied ? { denied: true } : { error: err }), ...(summary ? { output: summary } : {}) });
    } else if (it.type === 'mcpToolCall') {
      const output = toolOutput(it.result ?? it.error);
      const err = it.status === 'failed' || Boolean(it.error);
      out.push({ type: 'tool_done', id: it.id || 'mcp', error: err, ...(output ? { output } : {}) });
    } else if (it.type === 'webSearch') {
      out.push({ type: 'tool_done', id: it.id || 'web', error: false });
    }
  }
  if (msg.method === 'thread/tokenUsage/updated' && p.tokenUsage?.last) {
    const u = p.tokenUsage.last;
    const cached = u.cachedInputTokens || 0;
    const input = Math.max(0, (u.inputTokens || 0) - cached);
    const output = u.outputTokens || 0;
    if (input || cached || output) out.push({ type: 'usage', input, cached, output });
  }
  if (msg.method === 'account/rateLimits/updated' && p.rateLimits) {
    out.push({ type: 'limits', rateLimits: p.rateLimits });
  }
  if (msg.id != null && msg.method === 'item/commandExecution/requestApproval') {
    out.push({
      type: 'permission', requestId: msg.id, kind: 'command', id: p.itemId || `cmd-${msg.id}`,
      name: 'Bash', title: toolTitle({ command: p.command }) || p.reason || '',
      input: { command: p.command, ...(p.cwd ? { cwd: p.cwd } : {}), ...(p.reason ? { reason: p.reason } : {}) },
    });
  }
  if (msg.id != null && msg.method === 'item/fileChange/requestApproval') {
    out.push({
      type: 'permission', requestId: msg.id, kind: 'file', id: p.itemId || `file-${msg.id}`,
      name: 'Edit', title: toolTitle({ file_path: p.grantRoot, description: p.reason }) || 'Editar arquivo',
      input: { ...(p.grantRoot ? { file_path: p.grantRoot } : {}), ...(p.reason ? { reason: p.reason } : {}) },
    });
  }
  if (msg.id != null && msg.method === 'item/permissions/requestApproval') {
    out.push({
      type: 'permission', requestId: msg.id, kind: 'permissions', id: p.itemId || `perm-${msg.id}`,
      name: 'Permissão', title: p.reason || p.cwd || 'Permissão adicional',
      input: { ...(p.cwd ? { cwd: p.cwd } : {}), ...(p.reason ? { reason: p.reason } : {}) },
      permissions: p.permissions || {},
    });
  }
  if (msg.id != null && (msg.method === 'execCommandApproval' || msg.method === 'applyPatchApproval')) {
    const isCmd = msg.method === 'execCommandApproval';
    const cmd = Array.isArray(p.command) ? p.command.join(' ') : (p.command || '');
    out.push({
      type: 'permission', requestId: msg.id, kind: 'legacy', id: p.callId || `legacy-${msg.id}`,
      name: isCmd ? 'Bash' : 'Edit',
      title: isCmd ? (toolTitle({ command: cmd }) || p.reason || '') : (p.reason || 'Editar arquivo'),
      input: isCmd ? { command: cmd, ...(p.cwd ? { cwd: p.cwd } : {}) } : { ...(p.grantRoot ? { file_path: p.grantRoot } : {}) },
    });
  }
  return out;
}

export function codexModeConfig(mode, cwd, addDirs = []) {
  const roots = [cwd, ...addDirs].filter(Boolean);
  if (mode === 'danger-full-access') {
    return { sandbox: 'danger-full-access', approvalPolicy: 'never', sandboxPolicy: { type: 'dangerFullAccess' } };
  }
  if (mode === 'workspace-write') {
    return { sandbox: 'workspace-write', approvalPolicy: 'never', sandboxPolicy: { type: 'workspaceWrite', writableRoots: roots, networkAccess: false } };
  }
  if (mode === 'read-only') {
    return { sandbox: 'read-only', approvalPolicy: 'never', sandboxPolicy: { type: 'readOnly', networkAccess: false } };
  }
  return { sandbox: 'workspace-write', approvalPolicy: 'untrusted', approvalsReviewer: 'user', sandboxPolicy: { type: 'workspaceWrite', writableRoots: roots, networkAccess: false } };
}

const WEB_TOOLS = /^(WebSearch|WebFetch|search_web|read_url_content)$/;

const CODEX_MISSING_MSG = 'ChatGPT (Codex) não encontrado. Instale o app oficial do ChatGPT/Codex ou rode npm i -g @openai/codex e codex login (usa sua assinatura ChatGPT, sem API key).';

async function runChatgpt({ cwd, session, variant, effort, mode, prompt, addDirs = [], webSearch = true, emit, askPermission, signal }) {
  const bin = getCodexBin();
  if (!isCliAvailable(bin)) throw new Error(CODEX_MISSING_MSG);
  const spec = codexSpawnSpec(bin, [...(webSearch ? [] : ['-c', 'web_search="disabled"']), 'app-server', '--stdio']);
  const cfg = codexModeConfig(mode, cwd, addDirs);

  let nextId = 0, lastError = null, hasText = false, activeThreadId = null;
  const pending = new Map();
  const streamedItems = new Set();
  let resolveTurn, rejectTurn, turnSettled = false;
  const finishTurn = (err) => {
    if (turnSettled) return;
    turnSettled = true;
    if (err) rejectTurn(err);
    else resolveTurn();
  };
  const turnDone = new Promise((res, rej) => { resolveTurn = res; rejectTurn = rej; });

  const emitText = (text, itemId) => {
    if (!text) return;
    if (itemId && !streamedItems.has(itemId)) {
      if (hasText) emit({ type: 'text', text: '\n\n' });
      streamedItems.add(itemId);
    } else if (!itemId && hasText) {
      emit({ type: 'text', text: '\n\n' });
    }
    hasText = true;
    emit({ type: 'text', text });
  };

  const p = start(spec.bin, spec.args, cwd, signal, async msg => {
    // Resposta a um request nosso
    if (msg.id != null && !msg.method) {
      const r = pending.get(msg.id);
      pending.delete(msg.id);
      return msg.error ? r?.reject(new Error(msg.error.message || 'erro no codex')) : r?.resolve(msg.result);
    }
    // Pedido de aprovação enviado pelo Codex
    if (msg.id != null && msg.method) {
      const events = codexAppEvents(msg);
      const perm = events.find(e => e.type === 'permission');
      if (!perm) {
        return p.write({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'não suportado pelo hub' } });
      }
      const decision = await askPermission(perm);
      const allow = typeof decision === 'object' && decision !== null ? decision.allow === true : Boolean(decision);
      if (perm.kind === 'permissions') {
        return p.write({ jsonrpc: '2.0', id: msg.id, result: { permissions: allow ? (perm.permissions || {}) : {}, scope: 'turn' } });
      }
      if (perm.kind === 'legacy') {
        return p.write({ jsonrpc: '2.0', id: msg.id, result: { decision: allow ? 'approved' : 'denied' } });
      }
      return p.write({ jsonrpc: '2.0', id: msg.id, result: { decision: allow ? 'accept' : 'decline' } });
    }
    // Notificações do turno
    if (msg.method === 'error') {
      const em = msg.params?.error?.message || msg.params?.message;
      if (em) lastError = em;
      return;
    }
    if (msg.method === 'turn/completed') {
      if (activeThreadId && msg.params?.threadId && msg.params.threadId !== activeThreadId) return;
      const turn = msg.params?.turn || {};
      if (turn.status === 'failed') return finishTurn(new Error(turn.error?.message || lastError || 'erro no codex'));
      if (turn.status === 'interrupted' && signal?.aborted) return finishTurn(new Error('cancelado'));
      return finishTurn(null);
    }
    for (const e of codexAppEvents(msg)) {
      if (e.type === 'text') {
        emitText(e.text, e.itemId);
      } else if (e.type === 'agent_message_done') {
        if (!streamedItems.has(e.id)) emitText(e.text, e.id);
      } else {
        emit(e);
      }
    }
  });

  const call = (method, params) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    p.write({ jsonrpc: '2.0', id, method, params });
  });

  p.done.then(({ code, stderr }) => {
    const err = new Error(signal?.aborted ? 'cancelado' : lastError || stderr || `codex saiu com código ${code}`);
    for (const r of pending.values()) r.reject(err);
    pending.clear();
    finishTurn(err);
  }, err => {
    const wrapped = String(err?.message || '').includes('CLI não encontrado') ? new Error(CODEX_MISSING_MSG) : err;
    for (const r of pending.values()) r.reject(wrapped);
    pending.clear();
    finishTurn(wrapped);
  });

  try {
    await call('initialize', {
      clientInfo: { name: 'aquino-code', version: '1.0.0' },
      capabilities: { experimentalApi: true },
    });
    p.write({ jsonrpc: '2.0', method: 'initialized' });

    const threadOpts = {
      cwd,
      approvalPolicy: cfg.approvalPolicy,
      ...(cfg.approvalsReviewer ? { approvalsReviewer: cfg.approvalsReviewer } : {}),
      sandbox: cfg.sandbox,
      ...(variant ? { model: variant } : {}),
    };
    let started = null;
    if (session) {
      try { started = await call('thread/resume', { threadId: session, ...threadOpts }); } catch {}
    }
    if (!started) started = await call('thread/start', threadOpts);

    activeThreadId = started.thread?.id || session;
    if (activeThreadId) emit({ type: 'session', id: activeThreadId });
    if (started.model) emit({ type: 'model', id: started.model });

    await call('turn/start', {
      threadId: activeThreadId,
      input: [{ type: 'text', text: prompt }],
      cwd,
      approvalPolicy: cfg.approvalPolicy,
      ...(cfg.approvalsReviewer ? { approvalsReviewer: cfg.approvalsReviewer } : {}),
      sandboxPolicy: cfg.sandboxPolicy,
      ...(variant ? { model: variant } : {}),
      ...(effort ? { effort } : {}),
    });
    await turnDone;
  } finally {
    killTree(p.child);
  }
  if (signal?.aborted) throw new Error('cancelado');
}

/**
 * Roda um turno do agente na pasta cwd. A mensagem vai só pelo stdin, nunca pela linha de comando.
 * onEvent(evento) recebe texto e ferramentas; askPermission(evento) → Promise<boolean>.
 * Resolve com {text, sessionId, tools}.
 */
export async function run({ model, variant, effort, mode = 'default', history, message, session, cwd, addDirs, mcpConfigPath, mcpServers, claudeAiConnectors, webSearch = true, onEvent, askPermission, onInjectReady, signal }) {
  const resume = session && SESSION_RE.test(session) ? session : null;
  let prompt = buildPrompt(resume ? missedTurns(history, model) : history, message);
  // shortcut: o agy não tem flag nem pede permissão para a busca, então no Antigravity o bloqueio é só por instrução.
  if (!webSearch) prompt += `\n\n[Pesquisa na web desligada nas configurações: não use ferramentas de busca nem leia páginas da internet. Responda sem consultar a web e avise se precisar dela.]`;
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
      if (t.status === 'denied' && e.denied && !e.output) return;
      if (t.status === 'running') t.status = e.denied ? 'denied' : (e.error ? 'error' : 'done');
      if (e.output) t.output = e.output;
    }
    onEvent(e);
  };
  const ask = async e => {
    if (!tools.has(e.id)) emit({ type: 'tool', id: e.id, name: e.name, title: e.title, input: e.input });
    if (!webSearch && WEB_TOOLS.test(e.name)) { tools.get(e.id).status = 'denied'; onEvent({ type: 'tool_done', id: e.id, denied: true }); return false; } // rede de segurança: o Antigravity não tem flag
    if (mode === 'turbo') return true;
    const decision = await askPermission(e);
    const allow = typeof decision === 'object' && decision !== null ? decision.allow === true : Boolean(decision);
    if (!allow) { tools.get(e.id).status = 'denied'; onEvent({ type: 'tool_done', id: e.id, denied: true }); }
    return decision;
  };
  const modeName = MODES.find(m => m.id === mode)?.[model] || 'default';
  const runner = model === 'claude' ? runClaude : model === 'chatgpt' ? runChatgpt : runGemini;
  await runner({ cwd, session: resume, variant, effort, mode: modeName, prompt, addDirs, mcpConfigPath, mcpServers, claudeAiConnectors, webSearch, emit, askPermission: ask, onInjectReady, signal });
  // O agy encerra o turno logo depois de uma ação negada, deixando ferramentas sem fim.
  for (const t of tools.values()) if (t.status === 'running') t.status = 'stopped';
  return { text, sessionId, tools: [...tools.values()], meta: { modelId, requested: variant || null, mismatch: isMismatch(variant, modelId), usage } };
}
