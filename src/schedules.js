// Tarefas agendadas: quando rodar de novo. Funções puras (o banco e o disparo ficam em db.js e server.js).
export const REPEATS = ['', 'daily', 'weekly'];
const STEP = { daily: 86_400_000, weekly: 7 * 86_400_000 };

// Próximo horário depois de `now`. Sem repetição devolve null (a tarefa acaba). Se o app ficou fechado,
// pula as execuções perdidas em vez de disparar todas de uma vez.
export function nextRun(runAtMs, repeat, now = Date.now()) {
  const step = STEP[repeat];
  if (!step) return null;
  const missed = Math.max(0, Math.floor((now - runAtMs) / step) + 1);
  return runAtMs + missed * step;
}
