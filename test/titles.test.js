import test from 'node:test';
import assert from 'node:assert/strict';
import { fallbackTitle, cleanGeneratedTitle } from '../src/titles.js';

test('fallbackTitle remove saudações, muletas e markdown e corta em palavra inteira', () => {
  assert.equal(fallbackTitle('oi, por favor pode me ajudar a corrigir o login no supabase?'), 'Corrigir o login no supabase');
  assert.equal(fallbackTitle('olá!'), 'Nova conversa');
  assert.equal(fallbackTitle('fala claude, dá uma olhada no `server.js` e arruma o erro'), 'Server.js e arruma o erro');
  assert.ok(fallbackTitle('Preciso criar uma integração completa de pagamentos com webhook assíncrono e fila de retry').length <= 52);
});

test('cleanGeneratedTitle limpa aspas, prefixos e pontuação final', () => {
  assert.equal(cleanGeneratedTitle('Título: "Correção do login no Supabase."'), 'Correção do login no Supabase');
  assert.equal(cleanGeneratedTitle('Título da conversa: Teste da branch'), 'Teste da branch');
  assert.equal(cleanGeneratedTitle('  '), null);
  assert.equal(cleanGeneratedTitle('Refatoração da sidebar\nExplicação extra'), 'Refatoração da sidebar');
});
