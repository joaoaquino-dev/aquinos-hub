// Chama os CLIs oficiais (que usam o login da sua assinatura)
const { spawn } = require('node:child_process');

const MODELS = [
  { id: 'claude', label: 'Claude', cli: 'claude' },
  { id: 'gemini', label: 'Gemini', cli: 'gemini' },
];

const isWin = process.platform === 'win32';

function buildCommand(model, sessionId) {
  if (model === 'claude') {
    const args = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages'];
    if (sessionId) args.push('--resume', sessionId);
    return { cmd: 'claude', args };
  }
  // Gemini lê a mensagem pelo stdin; -p só dá a instrução
  return { cmd: 'gemini', args: ['-p', 'Responda a conversa recebida pela entrada padrão.'] };
}

// Gemini não guarda sessão no modo -p, então mandamos o histórico junto
function geminiPrompt(history, message) {
  if (!history.length) return message;
  const past = history.map((m) => `${m.role === 'user' ? 'Usuário' : 'Assistente'}: ${m.content}`).join('\n\n');
  return `Histórico da conversa:\n\n${past}\n\nNova mensagem do usuário:\n${message}`;
}

function runModel({ model, message, history, sessionId, onText, onSession }) {
  const { cmd, args } = buildCommand(model, sessionId);
  // No Windows os CLIs do npm são .cmd, então precisam de shell. Os argumentos são fixos; a mensagem vai pelo stdin.
  const child = spawn(cmd, args, { shell: isWin, windowsHide: true });

  const done = new Promise((resolve, reject) => {
    let buffer = '';
    let stderr = '';
    let streamed = false;

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      if (model !== 'claude') return onText(chunk);
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        let ev;
        try { ev = JSON.parse(line); } catch { continue; }
        if (ev.session_id && ev.type === 'system') onSession(ev.session_id);
        if (ev.type === 'stream_event' && ev.event?.delta?.type === 'text_delta') {
          streamed = true;
          onText(ev.event.delta.text);
        }
        if (ev.type === 'result') {
          if (ev.session_id) onSession(ev.session_id);
          if (!streamed && ev.result) onText(ev.result);
          if (ev.is_error) stderr += ev.result || 'erro no Claude';
        }
      }
    });
    child.stderr.on('data', (c) => { stderr += c; });
    child.on('error', (err) => reject(new Error(`Não consegui rodar "${cmd}". Ele está instalado e logado? (${err.message})`)));
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || `${cmd} saiu com código ${code}`));
    });
  });

  child.stdin.write(model === 'gemini' ? geminiPrompt(history, message) : message);
  child.stdin.end();

  return { done, cancel: () => { if (child.exitCode === null) child.kill(); } };
}

module.exports = { MODELS, runModel, geminiPrompt };
