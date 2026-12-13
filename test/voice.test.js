import test from 'node:test';
import assert from 'node:assert/strict';
import { dictate } from '../public/voice.js';

test('corrige nomes que o reconhecimento erra', () => {
  assert.equal(dictate('', 'o aqui no code está com cara de ar'), 'O Aquino Code está com cara de IA');
  assert.equal(dictate('', 'nível cloud code e codex'), 'Nível Claude Code e Codex');
  assert.equal(dictate('x', 'usa super base e net lify com type script'), ' usa Supabase e Netlify com TypeScript');
  assert.equal(dictate('x', 'chamei a a p i do node js'), ' chamei a API do Node.js');
});

test('nao mexe em palavras comuns', () => {
  assert.equal(dictate('a', 'o ponto de vista e a nuvem cloud'), ' o ponto de vista e a nuvem cloud');
});

test('pontuação falada', () => {
  assert.equal(dictate('', 'olá vírgula tudo bem ponto de interrogação'), 'Olá, tudo bem?');
  assert.equal(dictate('Oi', 'ponto final então vamos'), '. Então vamos');
  assert.equal(dictate('', 'linha um nova linha linha dois'), 'Linha um\nLinha dois');
  assert.equal(dictate('', 'lista dois pontos'), 'Lista:');
});

test('espaçamento e maiúsculas conforme o texto anterior', () => {
  assert.equal(dictate('Olá', 'mundo'), ' mundo');
  assert.equal(dictate('Olá ', 'mundo'), 'mundo');
  assert.equal(dictate('Acabou.', 'agora outra coisa'), ' Agora outra coisa');
  assert.equal(dictate('Olá', ', tudo'), ', tudo');
  assert.equal(dictate('', '   '), '');
});

test('aplica vocabulário personalizado do usuário antes das regras padrão', () => {
  const custom = [
    { from: 'cláudio duarte', to: 'Claude e Antigravity' },
    { from: 'soma app', to: 'Soma' },
  ];
  assert.equal(dictate('', 'os ícones do cláudio duarte no soma app', custom), 'Os ícones do Claude e Antigravity no Soma');
});
