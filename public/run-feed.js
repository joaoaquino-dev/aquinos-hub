// Eventos de todas as respostas em andamento por UMA conexão (long poll).
// O navegador só abre 6 conexões por endereço em HTTP/1.1: com um stream por resposta, 4 conversas rodando
// ocupavam todas e trocar de conversa ficava na fila até alguma terminar.
export function createRunFeed({ request = (...a) => fetch(...a) } = {}) {
  const subs = new Set();
  let ctl = null, pumping = false;

  const close = (sub, error = null) => { sub.error = error; sub.done = true; subs.delete(sub); sub.wake?.(); };

  async function pump() {
    if (pumping) { ctl?.abort(); return; } // refaz o pedido já incluindo a resposta nova
    pumping = true;
    while (subs.size) {
      const asked = [...subs];
      const mine = ctl = new AbortController();
      let replies;
      try {
        const res = await request(`/api/runs/events?r=${asked.map(s => `${s.runId}:${s.after}`).join(',')}`, { signal: mine.signal });
        if (!res.ok) throw new Error(`erro ${res.status}`);
        replies = await res.json();
      } catch (err) {
        if (!mine.signal.aborted) for (const s of asked) close(s, err);
        continue;
      }
      asked.forEach((s, i) => {
        const r = replies[i];
        if (!r) return close(s, new Error('execução não encontrada'));
        for (const ev of r.events) if (ev.id > s.after) { s.queue.push(ev); s.after = ev.id; }
        if (r.done) close(s); else s.wake?.();
      });
    }
    pumping = false;
  }

  // Itera { id, event, data } de uma resposta a partir de `after`; termina quando ela termina.
  return async function* runEvents(runId, after = 0, signal = null) {
    const sub = { runId, after, queue: [], done: false, error: null, wake: null };
    const onAbort = () => sub.wake?.();
    signal?.addEventListener('abort', onAbort);
    subs.add(sub);
    pump();
    try {
      for (;;) {
        if (signal?.aborted) throw signal.reason;
        if (sub.queue.length) { yield sub.queue.shift(); continue; }
        if (sub.error) throw sub.error;
        if (sub.done) return;
        await new Promise(r => { sub.wake = r; });
        sub.wake = null;
      }
    } finally {
      subs.delete(sub);
      signal?.removeEventListener('abort', onAbort);
    }
  };
}
