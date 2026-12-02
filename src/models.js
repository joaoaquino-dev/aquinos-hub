import { spawn, execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

// Os instaladores nativos nem sempre põem os binários no PATH.
const find = (env, path, fallback) => process.env[env] || (existsSync(path) ? path : fallback);
const CLAUDE_BIN = find('CLAUDE_BIN', join(homedir(), '.local', 'bin', 'claude.exe'), 'claude');
// O Gemini CLI não aceita mais contas pessoais; o Google AI Pro roda pelo CLI do Antigravity (agy).
const GEMINI_BIN = find('GEMINI_BIN', join(process.env.LOCALAPPDATA || '', 'agy', 'bin', 'agy.exe'), 'agy');
const SESSION_RE = /^[0-9a-f-]{36}$/i; // o id da sessão entra no comando: só UUID passa

export const MODELS = [{ id: 'claude' }, { id: 'gemini' }];
export const isModel = id => MODELS.some(m => m.id === id);

// Histórico + nova mensagem em texto, para a primeira mensagem de um modelo na conversa.
export function buildPrompt(history, message) {
  if (!history.length) return message;
  const turns = history.map(m => `[${m.role === 'user' ? 'usuário' : (m.model || 'assistente')}]\n${m.content}`);
  return `${turns.join('\n\n')}\n\n[usuário]\n${message}`;
}

// Uma linha do stream-json do Claude Code → {sessionId?, delta?, error?}
export function parseClaudeLine(line) {
  let ev;
  try { ev = JSON.parse(line); } catch { return {}; }
  const out = {};
  if (ev.session_id) out.sessionId = ev.session_id;
  if (ev.type === 'stream_event' && ev.event?.delta?.type === 'text_delta') out.delta = ev.event.delta.text;
  if (ev.type === 'result' && ev.is_error) out.error = ev.result || 'erro no claude';
  return out;
}

// Uma linha do stream-json do agy → {sessionId?, delta?, error?}
export function parseAgyLine(line) {
  let ev;
  try { ev = JSON.parse(line); } catch { return {}; }
  const data = ev[ev.event] || {};
  const out = {};
  if (data.conversation_id) out.sessionId = data.conversation_id;
  if (ev.event === 'step_update' && data.step_type === 'agent_response' && data.text_delta) out.delta = data.text_delta;
  if (ev.event === 'result' && data.status !== 'SUCCESS') out.error = data.error || 'erro no gemini';
  return out;
}

const CLIS = {
  claude: {
    cmd: s => `"${CLAUDE_BIN}" -p --output-format stream-json --verbose --include-partial-messages${s ? ` --resume ${s}` : ''}`,
    stdin: prompt => prompt,
    parse: parseClaudeLine,
  },
  gemini: {
    cmd: s => `"${GEMINI_BIN}" --input-format stream-json --output-format stream-json${s ? ` --conversation ${s}` : ''} -p=`,
    stdin: prompt => `${JSON.stringify({ event: 'user', message: { role: 'user', content: prompt } })}\n`,
    parse: parseAgyLine,
  },
};

// No Windows, shell:true cria um cmd.exe; matar só ele deixaria o CLI vivo.
function killTree(child) {
  if (child.exitCode !== null) return;
  if (process.platform === 'win32') execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {});
  else child.kill();
}

/**
 * Roda o CLI do modelo. A mensagem vai só pelo STDIN.
 * session: id salvo da conversa naquele CLI (retoma o contexto lá).
 * Resolve com {text, sessionId}. Aborta (mata o processo) quando signal dispara.
 */
export function run({ model, history, message, session, onDelta, signal }) {
  const cli = CLIS[model];
  const resume = session && SESSION_RE.test(session) ? session : null;
  // shortcut: com sessão retomada, o CLI não vê as respostas do outro modelo dadas depois; mandar o trecho que falta se isso incomodar.
  const prompt = resume ? message : buildPrompt(history, message);

  return new Promise((resolve, reject) => {
    const child = spawn(cli.cmd(resume), { shell: true, windowsHide: true });
    let text = '', buf = '', stderr = '', sessionId = resume, cliError = null;
    const onAbort = () => killTree(child);
    signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      buf += chunk;
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const line of lines) {
        const r = cli.parse(line);
        if (r.sessionId) sessionId = r.sessionId;
        if (r.delta) { text += r.delta; onDelta(r.delta); }
        if (r.error) cliError = r.error;
      }
    });
    child.stderr.on('data', d => { stderr += d; });
    child.stdin.on('error', () => {}); // processo morto antes de ler o stdin: o erro real vem no close
    child.on('error', reject);
    child.on('close', code => {
      signal?.removeEventListener('abort', onAbort);
      if (signal?.aborted) return reject(new Error('cancelado'));
      if (cliError) return reject(new Error(cliError));
      // Comando inexistente: a mensagem do cmd vem em cp850 e fica ilegível, então troca por uma clara
      if (code === 127 || /reconhecido|not recognized/i.test(stderr)) return reject(new Error(`CLI do ${model} não encontrado: instale e faça login (veja o README)`));
      if (code !== 0) return reject(new Error(stderr.trim() || `${model} saiu com código ${code}`));
      resolve({ text, sessionId });
    });
    child.stdin.end(cli.stdin(prompt), 'utf8');
  });
}
