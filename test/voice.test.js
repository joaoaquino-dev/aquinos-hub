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

test('termos técnicos e nomes de projetos do dia a dia', () => {
  assert.equal(dictate('', 'abre o laravel e o pê agá pê no postgres sequel'), 'Abre o Laravel e o PHP no PostgreSQL');
  assert.equal(dictate('', 'usa spring boot com s q lite e gêmini'), 'Usa Spring Boot com SQLite e Gemini');
  assert.equal(dictate('', 'pergunta pro chat g p t e o context mode'), 'Pergunta pro ChatGPT e o Context Mode');
});

test('números, versões e arquivos ditados', () => {
  assert.equal(dictate('', 'versão 2 ponto 1 do package ponto json'), 'Versão 2.1 do package.json');
  assert.equal(dictate('', 'dia 5 barra 12 manda para ana arroba exemplo ponto com'), 'Dia 5/12 manda para ana@exemplo.com');
  assert.equal(dictate('', 'o ponto de vista é outro'), 'O ponto de vista é outro');
});

test('interrogação e exclamação ditas sozinhas', () => {
  assert.equal(dictate('', 'funcionou interrogação'), 'Funcionou?');
  assert.equal(dictate('', 'que bom exclamação'), 'Que bom!');
});

test('descarta repetição de 3 palavras ou mais vinda do reconhecedor, sem comer fala legítima', () => {
  assert.equal(dictate('Preciso falar com o João sobre o ', 'falar com o João sobre o projeto novo'), 'projeto novo');
  assert.equal(dictate('Eu quero ', 'eu quero café'), 'eu quero café'); // 2 palavras: pode ser fala real
  assert.equal(dictate('Teste ', 'teste teste teste'), 'teste teste teste'); // não chega a 3 palavras iguais ao final
});
