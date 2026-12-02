import test from 'node:test';
import assert from 'node:assert/strict';
import { MODELS, isModel, buildPrompt, parseClaudeLine, parseAgyLine } from '../src/models.js';

test('stream-json do agy (gemini): só a resposta vira delta, conversa e erro', () => {
  const step = (type, text) => JSON.stringify({ event: 'step_update', step_update: { conversation_id: 'c1', step_type: type, text_delta: text } });
  assert.deepEqual(parseAgyLine(step('agent_response', 'oi')), { sessionId: 'c1', delta: 'oi' });
  assert.deepEqual(parseAgyLine(step('user_input', 'eco')), { sessionId: 'c1' });
  assert.deepEqual(parseAgyLine(JSON.stringify({ event: 'result', result: { conversation_id: 'c1', status: 'ERROR', error: 'falhou' } })), { sessionId: 'c1', error: 'falhou' });
  assert.deepEqual(parseAgyLine(JSON.stringify({ event: 'result', result: { status: 'SUCCESS' } })), {});
});

test('lista de modelos', () => {
  assert.deepEqual(MODELS, [{ id: 'claude' }, { id: 'gemini' }]);
  assert.ok(isModel('gemini'));
  assert.ok(!isModel('gpt'));
});

test('prompt do gemini: sem histórico é só a mensagem', () => {
  assert.equal(buildPrompt([], 'oi'), 'oi');
});

test('prompt do gemini: histórico em ordem + nova mensagem no fim', () => {
  const history = [
    { role: 'user', content: 'quanto é 2+2?' },
    { role: 'assistant', model: 'claude', content: '4' },
  ];
  assert.equal(buildPrompt(history, 'e 3+3?'), '[usuário]\nquanto é 2+2?\n\n[claude]\n4\n\n[usuário]\ne 3+3?');
});

test('stream-json do claude: delta, session_id e erro', () => {
  const delta = JSON.stringify({ type: 'stream_event', session_id: 'abc', event: { delta: { type: 'text_delta', text: 'oi' } } });
  assert.deepEqual(parseClaudeLine(delta), { sessionId: 'abc', delta: 'oi' });
  assert.deepEqual(parseClaudeLine(JSON.stringify({ type: 'result', is_error: true, result: 'Not logged in' })), { error: 'Not logged in' });
  assert.deepEqual(parseClaudeLine('não é json'), {});
});
