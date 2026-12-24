import { spawn, execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { CLAUDE_BIN, GEMINI_BIN, cleanEnv } from './models.js';

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {});
  else child.kill();
}

export function oppositeModel(model) {
  return model === 'claude' ? 'gemini' : 'claude';
}

export function buildCompactPrompt(title = '', messages = []) {
  const MAX_TOTAL = 18_000;
  const parts = messages.map((m, idx) => {
    const who = m.role === 'user' ? 'Usuário' : (m.model === 'gemini' ? 'Antigravity' : m.model === 'chatgpt' ? 'ChatGPT' : 'Claude');
    const body = String(m.content || '').trim();
    const limit = idx === 0 ? 2400 : 3200;
    const clipped = body.length > limit ? `${body.slice(0, limit)}\n…` : body;
    return `[${who}]\n${clipped}`;
  });

  // Mantém a primeira mensagem (objetivo inicial) e o máximo possível das mais recentes.
  let transcript = '';
  if (parts.length) {
    const first = parts[0];
    const tail = [];
    let budget = MAX_TOTAL - first.length - 120;
    for (let i = parts.length - 1; i >= 1; i--) {
      if (parts[i].length > budget && tail.length > 0) break;
      tail.unshift(parts[i]);
      budget -= parts[i].length + 4;
    }
    const omitted = parts.length - 1 - tail.length;
    transcript = [first, omitted > 0 ? `(... ${omitted} mensagens intermediárias omitidas ...)` : '', ...tail]
      .filter(Boolean)
      .join('\n\n');
  }

  return [
    'Resuma esta conversa para continuar o trabalho em uma nova conversa com o contexto limpo.',
    'Escreva em português, direto ao ponto, preservando caminhos de arquivos, nomes de funções, decisões técnicas e pendências exatas.',
    'Use exatamente estas 4 seções curtas em Markdown:',
    '## Objetivo',
    '## O que já foi feito',
    '## Decisões e arquivos relevantes',
    '## Próximo passo',
    '',
    title ? `Título da conversa: ${title}` : '',
    '',
    transcript,
  ].filter(Boolean).join('\n');
}

export function fallbackCompactSummary(title = '', messages = []) {
  const users = messages.filter(m => m.role === 'user').map(m => String(m.content || '').trim()).filter(Boolean);
  const assistants = messages.filter(m => m.role !== 'user').map(m => String(m.content || '').trim()).filter(Boolean);
  const firstGoal = (users[0] || title || 'Continuar trabalho anterior').slice(0, 600);
  const lastUser = users.length > 1 ? users[users.length - 1].slice(0, 600) : '';
  const lastReply = (assistants[assistants.length - 1] || '').slice(0, 1200);
  return [
    '## Objetivo',
    firstGoal,
    '',
    '## Último estado registrado',
    lastUser ? `Último pedido: ${lastUser}` : '',
    lastReply || 'Sem resposta anterior registrada.',
    '',
    '## Próximo passo',
    'Continuar a partir deste contexto (resumo automático local).',
  ].filter(Boolean).join('\n');
}

export function buildSecondOpinionPrompt({ userMessage = '', assistantReply = '', sourceModel = 'claude' } = {}) {
  const sourceName = sourceModel === 'gemini' ? 'Antigravity' : 'Claude';
  const q = String(userMessage || '').trim().slice(0, 3000);
  const a = String(assistantReply || '').trim().slice(0, 6500);
  return [
    `Você está dando uma segunda opinião rápida sobre uma resposta dada pelo ${sourceName}.`,
    'Seja direto, prático e escreva em português. Não repita o que já está bom.',
    'Aponte apenas: (1) eventuais erros, riscos ou pontos cegos, (2) se existe alternativa mais simples, ou (3) confirme brevemente se a abordagem está sólida.',
    '',
    q ? `[Pergunta do usuário]\n${q}` : '',
    `[Resposta do ${sourceName}]\n${a}`,
  ].filter(Boolean).join('\n\n');
}

/**
 * Executa uma consulta avulsa via stdin (sem shell, sem ferramentas, sem sessão persistida).
 */
// --restricted e --strict-mcp-config: sem CLAUDE.md, hooks, plugins e MCP, que multiplicavam a entrada de um resumo curto.
export const quickClaudeArgs = variant => [
  '-p',
  ...(variant ? ['--model', variant] : []),
  '--restricted',
  '--strict-mcp-config',
  '--no-session-persistence',
  '--disable-slash-commands',
  '--tools', '',
  '--output-format', 'text',
];

export async function runQuickPrompt({ model = 'claude', variant = null, prompt, cwd = tmpdir(), timeoutMs = 90_000 } = {}) {
  if (!prompt || !String(prompt).trim()) throw new Error('prompt vazio');
  const isClaude = model === 'claude';
  const bin = isClaude ? CLAUDE_BIN : GEMINI_BIN;
  const args = isClaude
    ? quickClaudeArgs(variant)
    : [
        '-p',
        ...(variant ? ['--model', variant] : []),
        '--input-format', 'text',
        '--output-format', 'text',
        '--disable-slash-commands',
        '--mode', 'plan',
        '--effort', 'low',
        '--print-timeout', `${Math.max(15, Math.round(timeoutMs / 1000))}s`,
      ];

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      err ? reject(err) : resolve(value);
    };

    let child;
    try {
      child = spawn(bin, args, { cwd: cwd || tmpdir(), env: cleanEnv(), windowsHide: true });
    } catch (err) {
      return finish(err);
    }

    let out = '', errText = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', c => { out += c; });
    child.stderr.on('data', c => { errText += c; });
    child.stdin.on('error', () => {});
    child.on('error', err => finish(err));
    child.on('close', code => {
      if (code !== 0) return finish(new Error(errText.trim() || `${model} saiu com código ${code}`));
      const text = out.trim();
      if (!text) return finish(new Error(`${model} devolveu resposta vazia`));
      finish(null, text);
    });

    const timer = setTimeout(() => {
      killTree(child);
      finish(new Error('tempo esgotado'));
    }, timeoutMs);

    try {
      child.stdin.write(String(prompt));
      child.stdin.end();
    } catch (err) {
      killTree(child);
      finish(err);
    }
  });
}

export async function compactConversationData({ title = '', messages = [], model = 'claude', cwd, runner = runQuickPrompt } = {}) {
  if (!messages.length) throw new Error('conversa vazia');
  const prompt = buildCompactPrompt(title, messages);
  const attempts = model === 'gemini'
    ? [{ model: 'gemini', variant: null }, { model: 'claude', variant: 'haiku' }]
    : [{ model: 'claude', variant: 'haiku' }, { model: 'gemini', variant: null }];

  for (const a of attempts) {
    try {
      const summary = await runner({ model: a.model, variant: a.variant, prompt, cwd, timeoutMs: 75_000 });
      if (summary && summary.trim()) return { summary: summary.trim(), generatedBy: a.model };
    } catch {}
  }
  return { summary: fallbackCompactSummary(title, messages), generatedBy: 'fallback' };
}

export async function getSecondOpinion({ messages = [], messageId, cwd, runner = runQuickPrompt } = {}) {
  const idx = messages.findIndex(m => Number(m.id) === Number(messageId));
  if (idx < 0) throw new Error('mensagem não encontrada');
  const target = messages[idx];
  if (target.role !== 'assistant' || !String(target.content || '').trim()) {
    throw new Error('só é possível pedir segunda opinião de uma resposta da IA');
  }
  let userMessage = '';
  for (let i = idx - 1; i >= 0; i--) {
    if (messages[i].role === 'user') { userMessage = messages[i].content; break; }
  }
  const sourceModel = target.model === 'gemini' ? 'gemini' : 'claude';
  const targetModel = oppositeModel(sourceModel);
  const prompt = buildSecondOpinionPrompt({ userMessage, assistantReply: target.content, sourceModel });
  const content = await runner({
    model: targetModel,
    variant: targetModel === 'claude' ? 'sonnet' : null,
    prompt,
    cwd,
    timeoutMs: 120_000,
  });
  return { model: targetModel, sourceModel, content: content.trim(), at: Date.now() };
}
