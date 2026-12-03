import test from 'node:test';
import assert from 'node:assert/strict';
import { extractChoiceGroups, parseChoiceMessage, formatChoiceReply } from '../public/choices.js';

test('extractChoiceGroups detecta múltiplas perguntas com opções [1], [2] e badge Recomendado', () => {
  const md = [
    'Há alterações locais não commitadas na branch. Como prefere prosseguir?',
    '',
    '- [1] (Recomendado) Commitar e publicar feat/artifacts-and-ui-polish',
    '- [2] Manter local intocada e atualizar apenas README',
    '',
    'Sobre os metadados do repositório no GitHub:',
    '',
    '- [1] (Recommended) Adicionar licença MIT e atualizar topics',
    '- [2] Atualizar apenas topics',
  ].join('\n');

  const groups = extractChoiceGroups(md);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].question, 'Há alterações locais não commitadas na branch. Como prefere prosseguir?');
  assert.equal(groups[0].options.length, 2);
  assert.deepEqual(groups[0].options[0], {
    index: 1,
    label: 'Commitar e publicar feat/artifacts-and-ui-polish',
    recommended: true,
  });
  assert.deepEqual(groups[0].options[1], {
    index: 2,
    label: 'Manter local intocada e atualizar apenas README',
    recommended: false,
  });
  assert.equal(groups[1].question, 'Sobre os metadados do repositório no GitHub:');
  assert.equal(groups[1].options[0].recommended, true);
  assert.equal(groups[1].options[0].label, 'Adicionar licença MIT e atualizar topics');
});

test('extractChoiceGroups aceita opções sem bullet e continuação indentada', () => {
  const md = [
    '**Qual banco usar?**',
    '[1] SQLite local',
    '  com zero dependências',
    '[2] PostgreSQL',
  ].join('\n');

  const { groups, remainderText } = parseChoiceMessage(md);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].question, '**Qual banco usar?**');
  assert.equal(groups[0].options[0].label, 'SQLite local com zero dependências');
  assert.equal(groups[0].options[1].label, 'PostgreSQL');
  assert.equal(remainderText, '');
});

test('parseChoiceMessage preserva introdução e remove blocos duplicados de opções', () => {
  const md = [
    'Teste rápido antes das perguntas:',
    '',
    'Como prefere continuar?',
    '',
    '- [1] (Recomendado) Opção A',
    '- [2] Opção B',
    '',
    'Observação final.',
  ].join('\n');

  const { groups, remainderText } = parseChoiceMessage(md);
  assert.equal(groups.length, 1);
  assert.equal(remainderText, 'Teste rápido antes das perguntas:\n\nObservação final.');
});

test('extractChoiceGroups ignora blocos de código e listas comuns', () => {
  const md = [
    'Passos para rodar:',
    '1. Rode npm start',
    '2. Abra o navegador',
    '',
    'Lista comum:',
    '- Item A',
    '- Item B',
    '',
    '```markdown',
    '- [1] Exemplo dentro de código',
    '- [2] Não deve virar botão',
    '```',
  ].join('\n');

  assert.deepEqual(extractChoiceGroups(md), []);
});

test('formatChoiceReply formata resposta única, múltipla e com observação', () => {
  const one = [{ id: 0, question: 'Qual?', options: [{ index: 1, label: 'Opção A', recommended: true }, { index: 2, label: 'Opção B', recommended: false }] }];
  assert.equal(formatChoiceReply(one, new Map([[0, 1]])), '[1] Opção A');
  assert.equal(formatChoiceReply(one, new Map([[0, 2]]), 'faça rápido'), '[2] Opção B\n\nfaça rápido');
  assert.equal(formatChoiceReply(one, new Map(), 'só texto'), 'só texto');
  assert.equal(formatChoiceReply(one, new Map(), ''), '');

  const two = [
    { id: 0, question: 'P1', options: [{ index: 1, label: 'Sim', recommended: true }, { index: 2, label: 'Não', recommended: false }] },
    { id: 1, question: 'P2', options: [{ index: 1, label: 'MIT', recommended: true }, { index: 2, label: 'Nenhuma', recommended: false }] },
  ];
  assert.equal(
    formatChoiceReply(two, new Map([[0, 1], [1, 1]]), 'deixa organizado'),
    '1) [1] Sim\n2) [1] MIT\n\ndeixa organizado'
  );
});
