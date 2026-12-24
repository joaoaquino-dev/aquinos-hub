import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCompactPrompt,
  fallbackCompactSummary,
  buildSecondOpinionPrompt,
  compactConversationData,
  getSecondOpinion,
  oppositeModel,
  quickClaudeArgs,
} from '../src/assistant-aux.js';

test('oppositeModel alterna claude e gemini', () => {
  assert.equal(oppositeModel('claude'), 'gemini');
  assert.equal(oppositeModel('gemini'), 'claude');
});

test('buildCompactPrompt inclui primeira mensagem e mensagens recentes', () => {
  const msgs = [
    { role: 'user', content: 'Objetivo inicial: criar API de tarefas' },
    { role: 'assistant', model: 'claude', content: 'Criei src/tasks.js' },
    { role: 'user', content: 'Agora falta testar' },
  ];
  const p = buildCompactPrompt('API de tarefas', msgs);
  assert.match(p, /Objetivo inicial: criar API de tarefas/);
  assert.match(p, /Agora falta testar/);
  assert.match(p, /## Próximo passo/);
});

test('compactConversationData usa modelo econômico e cai para fallback se ambos falharem', async () => {
  const msgs = [
    { role: 'user', content: 'Refatorar parser' },
    { role: 'assistant', model: 'claude', content: 'Ajustei regex e testes.' },
  ];
  const calls = [];
  const ok = await compactConversationData({
    title: 'Parser',
    messages: msgs,
    model: 'claude',
    runner: async opts => { calls.push(opts.model); return '## Objetivo\nRefatorar parser'; },
  });
  assert.equal(ok.generatedBy, 'claude');
  assert.deepEqual(calls, ['claude']);

  const fb = await compactConversationData({
    title: 'Parser',
    messages: msgs,
    model: 'claude',
    runner: async () => { throw new Error('offline'); },
  });
  assert.equal(fb.generatedBy, 'fallback');
  assert.match(fb.summary, /Refatorar parser/);
  assert.equal(fallbackCompactSummary('X', msgs).includes('Ajustei regex'), true);
});

test('getSecondOpinion chama a IA oposta com a pergunta anterior e a resposta alvo', async () => {
  const msgs = [
    { id: 1, role: 'user', content: 'Devo usar SQLite ou JSON?' },
    { id: 2, role: 'assistant', model: 'claude', content: 'Use SQLite pela concorrência.' },
  ];
  let captured = null;
  const res = await getSecondOpinion({
    messages: msgs,
    messageId: 2,
    runner: async opts => { captured = opts; return 'Concordo, mas lembre de backup.'; },
  });
  assert.equal(res.model, 'gemini');
  assert.equal(res.sourceModel, 'claude');
  assert.equal(captured.model, 'gemini');
  assert.match(captured.prompt, /Devo usar SQLite ou JSON\?/);
  assert.match(captured.prompt, /Use SQLite pela concorrência/);
  assert.equal(buildSecondOpinionPrompt({ userMessage: 'Q', assistantReply: 'A', sourceModel: 'gemini' }).includes('Antigravity'), true);
});

test('chamada auxiliar do Claude não carrega plugins, MCP nem instruções', () => {
  const args = quickClaudeArgs('haiku');
  for (const flag of ['--restricted', '--strict-mcp-config', '--no-session-persistence']) assert.ok(args.includes(flag), flag);
  assert.equal(args[args.indexOf('--model') + 1], 'haiku');
});
