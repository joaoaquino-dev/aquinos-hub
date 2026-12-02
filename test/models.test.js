const test = require('node:test');
const assert = require('node:assert');
const { geminiPrompt, MODELS } = require('../src/models');

test('modelos disponíveis', () => {
  assert.deepStrictEqual(MODELS.map((m) => m.id), ['claude', 'gemini']);
});
test('gemini sem histórico manda só a mensagem', () => {
  assert.strictEqual(geminiPrompt([], 'oi'), 'oi');
});
test('gemini com histórico inclui as falas anteriores', () => {
  const p = geminiPrompt([{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }], 'c');
  assert.match(p, /Usuário: a/);
  assert.match(p, /Assistente: b/);
  assert.match(p, /c$/);
});
