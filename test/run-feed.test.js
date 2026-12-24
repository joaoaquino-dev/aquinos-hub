import test from 'node:test';
import assert from 'node:assert/strict';
import { createRunFeed } from '../public/run-feed.js';

// Servidor falso com a mesma regra da rota: responde quando há evento novo, fim ou execução desconhecida.
function fakeServer() {
  const runs = new Map(), waiting = new Set();
  const stats = { open: 0, maxOpen: 0 };
  const poke = () => [...waiting].forEach(f => f());
  const request = (url, { signal }) => new Promise((ok, fail) => {
    stats.maxOpen = Math.max(stats.maxOpen, ++stats.open);
    const asked = url.split('r=')[1].split(',').map(x => x.split(':'));
    const end = fn => { waiting.delete(tryNow); stats.open--; fn(); };
    const tryNow = () => {
      const out = asked.map(([id, after]) => { const r = runs.get(id); return r ? { events: r.events.filter(e => e.id > Number(after)), done: r.done } : null; });
      if (out.some(r => !r || r.done || r.events.length)) end(() => ok({ ok: true, json: async () => out }));
    };
    signal.addEventListener('abort', () => waiting.has(tryNow) && end(() => fail(signal.reason)));
    waiting.add(tryNow);
    tryNow();
  });
  return {
    stats, request,
    add: id => runs.set(id, { events: [], done: false }),
    emit(id, text) { const r = runs.get(id); r.events.push({ id: r.events.length + 1, event: 'text', data: { text } }); poke(); },
    finish(id) { runs.get(id).done = true; poke(); },
  };
}
const read = async it => { let s = ''; for await (const e of it) s += e.data.text; return s; };
const tick = () => new Promise(r => setTimeout(r, 5));

test('várias respostas dividem uma conexão, sem perder nem repetir evento', async () => {
  const srv = fakeServer(), runEvents = createRunFeed({ request: srv.request });
  const ids = ['a', 'b', 'c', 'd', 'e'];
  const outs = [];
  for (const id of ids) { srv.add(id); srv.emit(id, '1'); outs.push(read(runEvents(id))); await tick(); }
  for (const n of ['2', '3']) for (const id of ids) { srv.emit(id, n); if (id === 'c') await tick(); }
  ids.forEach(id => srv.finish(id));
  assert.deepEqual(await Promise.all(outs), Array(5).fill('123'));
  assert.equal(srv.stats.maxOpen, 1);
  // O canal volta a funcionar depois de ficar vazio, e `after` pula o que já foi lido.
  assert.equal(await read(runEvents('a', 2)), '3');
});

test('parar uma resposta não derruba as outras; execução desconhecida vira erro só dela', async () => {
  const srv = fakeServer(), runEvents = createRunFeed({ request: srv.request });
  srv.add('a'); srv.add('b');
  const stop = new AbortController();
  const a = read(runEvents('a', 0, stop.signal)), b = read(runEvents('b')), x = read(runEvents('x'));
  await assert.rejects(x, /não encontrada/);
  stop.abort();
  await assert.rejects(a, { name: 'AbortError' });
  srv.emit('b', 'ok'); srv.finish('b');
  assert.equal(await b, 'ok');
});
