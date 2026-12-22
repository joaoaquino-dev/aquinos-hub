// Memória compartilhada entre Claude, Antigravity e Codex.
// Global: ~/.aquino/perfil.md, que cada CLI já lê sozinho (CLAUDE.md, GEMINI.md, ~/.codex/AGENTS.md); não vai no prompt.
// Projeto e conversas: tabela `memories` (src/db.js), injetada aqui no começo de cada sessão de CLI.

export const MEMORY_LIMITS = { totalChars: 3500, noteChars: 600, summaryChars: 900, summaries: 2 };
export const SUMMARY_MIN_NEW_MESSAGES = 4;
export const SUMMARY_IDLE_MS = 5 * 60_000;

const clip = (text, max) => {
  const t = String(text || '').trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
};

// Monta o bloco [Memória] com o que é relevante: notas do projeto e os últimos resumos do mesmo projeto.
// shortcut: relevância = mesmo projeto + mais recentes; trocar por FTS5 se as notas passarem de dezenas.
export function buildMemoryBlock({ notes = [], summaries = [] } = {}, limits = MEMORY_LIMITS) {
  const parts = [];
  let used = 0;
  const push = line => {
    if (used + line.length > limits.totalChars) return false;
    parts.push(line);
    used += line.length + 1;
    return true;
  };
  if (notes.length) {
    push('Notas do projeto (decisões, arquitetura, problemas resolvidos, pendências):');
    for (const n of notes) if (!push(`- ${clip(n.content, limits.noteChars).replace(/\r?\n/g, ' ')}`)) break;
  }
  const recent = summaries.slice(0, limits.summaries);
  if (recent.length) {
    push('Resumo das últimas conversas (podem ter sido com outra IA; continue de onde pararam se for o mesmo assunto):');
    for (const s of recent) {
      if (!push(`### ${s.title || 'Conversa'} (${String(s.updated_at || '').slice(0, 10)})\n${clip(s.content, limits.summaryChars)}`)) break;
    }
  }
  return parts.length ? parts.join('\n') : '';
}

export const shouldSummarize = newMessages => Number(newMessages) >= SUMMARY_MIN_NEW_MESSAGES;

// Agenda o resumo para quando a conversa ficar parada (resposta nova reinicia a contagem).
// shortcut: timers vivem só na memória do processo; reiniciar o servidor perde os pendentes (o próximo turno reagenda).
export function createSummaryScheduler({ delayMs = SUMMARY_IDLE_MS, run, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  const timers = new Map();
  return {
    schedule(convId) {
      clearTimer(timers.get(convId));
      const t = setTimer(() => {
        timers.delete(convId);
        Promise.resolve().then(() => run(convId)).catch(() => {});
      }, delayMs);
      t?.unref?.();
      timers.set(convId, t);
    },
    cancel(convId) { clearTimer(timers.get(convId)); timers.delete(convId); },
    pending: () => [...timers.keys()],
  };
}
