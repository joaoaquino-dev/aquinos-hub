import test from 'node:test';
import assert from 'node:assert/strict';
import { createQueue } from '../public/queue.js';

test('fila mantém ordem FIFO e gera ids crescentes', () => {
  const q = createQueue();
  const a = q.enqueue({ message: 'primeira' });
  const b = q.enqueue({ message: 'segunda' });
  assert.equal(q.length, 2);
  assert.notEqual(a.id, b.id);
  assert.deepEqual(q.list().map(x => x.message), ['primeira', 'segunda']);
  assert.equal(q.shift().message, 'primeira');
  assert.equal(q.shift().message, 'segunda');
  assert.equal(q.shift(), null);
  assert.equal(q.length, 0);
});

test('unshift coloca mensagem prioritária na frente da fila', () => {
  const q = createQueue();
  q.enqueue({ message: 'depois' });
  q.unshift({ message: 'agora' });
  assert.deepEqual(q.list().map(x => x.message), ['agora', 'depois']);
  assert.equal(q.shift().message, 'agora');
});

test('remove apaga um item específico e devolve o removido', () => {
  const q = createQueue();
  const a = q.enqueue({ message: 'um' });
  const b = q.enqueue({ message: 'dois', attachments: ['/a.txt'] });
  const c = q.enqueue({ message: 'três' });

  const removed = q.remove(b.id);
  assert.equal(removed.message, 'dois');
  assert.deepEqual(removed.attachments, ['/a.txt']);
  assert.deepEqual(q.list().map(x => x.id), [a.id, c.id]);
  assert.equal(q.remove(999), null);
});

test('shouldDrain só dispara quando termina sem abortar nem errar', () => {
  const q = createQueue();
  assert.equal(q.shouldDrain({ aborted: false, errored: false }), false);

  q.enqueue({ message: 'próxima' });
  assert.equal(q.shouldDrain({ aborted: false, errored: false }), true);
  assert.equal(q.shouldDrain({ aborted: true, errored: false }), false);
  assert.equal(q.shouldDrain({ aborted: false, errored: true }), false);

  q.clear();
  assert.equal(q.length, 0);
  assert.equal(q.shouldDrain({ aborted: false, errored: false }), false);
});
