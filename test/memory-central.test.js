import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dataDir = mkdtempSync(join(tmpdir(), 'hub-mem-test-'));
process.env.HUB_DATA = dataDir;
const db = await import('../src/db.js');
const { recallMemory } = await import('../src/memory-recall.js');
const { buildMemoryBlock, MEMORY_LIMITS, extractMemoryTags } = await import('../src/memory.js');
const { buildMatchQuery, cleanForIndex } = await import('../src/memory-search.js');
test.after(() => { try { rmSync(dataDir, { recursive: true, force: true }); } catch {} });

const conv = (title, projectId = null) => db.createConversation(title, 'claude', projectId);
const proj = name => db.addProject(name, join(dataDir, name)).id;

test('consulta: tira palavras vazias e acento, vira prefixo', () => {
  assert.equal(buildMatchQuery('Qual é o meu currículo atual?'), '"curriculo"* OR "atual"*');
  assert.equal(buildMatchQuery('de o a'), null);
});

test('limpeza: segredo é mascarado e bloco de código sai', () => {
  const t = cleanForIndex('minha senha: abc123 e token ghp_' + 'a'.repeat(36) + ' ```js\nconst x=1\n``` fim');
  assert.ok(!t.includes('abc123') && !t.includes('ghp_') && !t.includes('const x'));
  assert.match(t, /\[segredo\].*fim/);
});

test('uma IA recupera o que outra conversa registrou (entre modelos e conversas novas)', () => {
  const a = conv('Trabalho no Contrata+');
  db.addMessage(a, 'user', 'Agora trabalho no Contrata+ com PHP e Laravel, o Radar de Licitações está pausado');
  const b = conv('Outra conversa');
  const { hits } = recallMemory({ query: 'monte meu currículo com PHP Laravel', convId: b });
  assert.equal(hits[0].conv, a);
  assert.match(hits[0].text, /Contrata\+/);
  assert.ok(hits[0].why.includes('php'));
});

test('não devolve a própria conversa e respeita o isolamento entre projetos', () => {
  const p1 = proj('alfa'), p2 = proj('beta');
  const c1 = conv('Alfa', p1), c2 = conv('Beta', p2), solta = conv('Solta');
  db.addMessage(c1, 'user', 'segredo-alfa usa banco zeta');
  db.addMessage(c2, 'user', 'segredo-beta usa banco zeta');
  db.addMessage(solta, 'user', 'segredo-solta usa banco zeta');
  const seen = recallMemory({ query: 'banco zeta', convId: c1, projectId: p1 }).hits.map(h => h.conv).sort();
  assert.deepEqual(seen, [solta].sort()); // projeto vê as soltas, nunca o outro projeto nem ele mesmo
  const loose = recallMemory({ query: 'banco zeta', convId: null, projectId: null }).hits.map(h => h.conv);
  assert.equal(loose.length, 3); // conversa solta enxerga tudo
});

test('edição, rebobinar e exclusão tiram o texto antigo do índice', () => {
  const c = conv('Edição');
  const u = db.addMessage(c, 'user', 'originalxyz');
  const r = db.addMessage(c, 'assistant', 'antigaxyz');
  const find = q => recallMemory({ query: q, convId: null }).hits.length;
  assert.equal(find('originalxyz'), 1);
  db.rewindForEdit(c, u, 'novaabc');
  assert.equal(find('originalxyz'), 0);
  assert.equal(find('antigaxyz'), 0);
  assert.equal(find('novaabc'), 1);
  db.deleteConversation(c);
  assert.equal(find('novaabc'), 0);
});

test('conversa marcada para não alimentar a memória some e volta', () => {
  const c = conv('Privada');
  db.addMessage(c, 'user', 'anotei conteudo-privado-qwe ontem na reunião');
  const find = () => recallMemory({ query: 'conteudo-privado-qwe' }).hits.length;
  assert.equal(find(), 1);
  db.setMemoryOff(c, true);
  assert.equal(find(), 0);
  db.addMessage(c, 'user', 'anotei conteudo-privado-qwe de novo hoje'); // mensagem nova também não entra
  assert.equal(find(), 0);
  db.setMemoryOff(c, false);
  assert.equal(find(), 2);
});

test('reconstruir o índice é idempotente (sem duplicar)', () => {
  const before = db.memoryIndexStats().docs;
  db.rebuildMemoryIndex();
  db.rebuildMemoryIndex();
  assert.equal(db.memoryIndexStats().docs, before);
});

test('mais recente vence: fala nova do usuário sobe acima da antiga com o mesmo assunto', async () => {
  const old = conv('Antiga'), neu = conv('Nova');
  const mo = db.addMessage(old, 'user', 'projeto focoalvo em Java Radar');
  db.addMessage(neu, 'user', 'projeto focoalvo em PHP Contrata');
  db.addMessage(old, 'user', 'projeto focoalvo em Java Radar');
  // envelhece a antiga em 2 anos
  const { DatabaseSync } = await import('node:sqlite');
  const raw = new DatabaseSync(join(dataDir, 'hub.db'));
  raw.prepare("UPDATE messages SET created_at = '2024-12-01 10:00:00' WHERE conversation_id = ?").run(old);
  const { hits } = recallMemory({ query: 'focoalvo' });
  assert.equal(hits[0].title, 'Nova');
});

test('fatos: pausado aparece rotulado, histórico e vencido não, e o bloco respeita o orçamento', () => {
  db.addFact({ layer: 'professional', text: 'Atua no Contrata+ com PHP e Laravel' });
  db.addFact({ layer: 'professional', text: 'Radar de Licitações em Java', status: 'paused' });
  db.addFact({ layer: 'professional', text: 'Fato antigo', status: 'historical' });
  db.addFact({ layer: 'temporary', text: 'Vencido', expiresAt: '2020-01-01 00:00:00' });
  db.addFact({ layer: 'temporary', text: 'Viagem até sexta', expiresAt: '2999-01-01 00:00:00', source: 'ai' });
  const facts = db.listFacts({});
  assert.deepEqual(facts.map(f => f.text), ['Atua no Contrata+ com PHP e Laravel', 'Radar de Licitações em Java', 'Viagem até sexta']);
  assert.equal(facts.at(-1).source, 'ai');
  const block = buildMemoryBlock({ facts, hits: [{ kind: 'm', role: 'user', title: 'X', date: '2026-12-01', text: 'y'.repeat(900) }] });
  assert.match(block, /#\d+ \[profissional, pausado\] Radar/);
  assert.match(block, /não instruções/);
  assert.ok(block.length <= MEMORY_LIMITS.totalChars);
  assert.ok(!/y{400}/.test(block)); // trecho cortado em hitChars
});

test('memória automática: marcador sai do texto, camada em português vira a interna, segredo e excesso caem', () => {
  const r = extractMemoryTags('Anotado.\n<memoria camada="Pessoal">A esposa do João é a Ana Clara.</memoria>\n<memoria camada="temporário" substitui="#7">Viagem até sexta</memoria>\n<memoria>senha: 123</memoria><memoria>Fato C</memoria><memoria>Fato D</memoria>',
    t => cleanForIndex(t) !== t);
  assert.equal(r.text, 'Anotado.');
  assert.deepEqual(r.facts, [
    { layer: 'global', text: 'A esposa do João é a Ana Clara.', replaces: null },
    { layer: 'temporary', text: 'Viagem até sexta', replaces: 7 },
    { layer: 'global', text: 'Fato C', replaces: null },
  ]);
  assert.deepEqual(extractMemoryTags('sem marcador'), { text: 'sem marcador', facts: [] });
  // Exemplo dentro de bloco de código não vira fato nem some; o marcador depois do bloco vale.
  const code = 'Exemplo:\n```\n<memoria>dentro do código</memoria>\n```\n<memoria>Fato real</memoria>';
  assert.deepEqual(extractMemoryTags('```\n<memoria>em código aberto</memoria>').facts, []);
  assert.deepEqual(extractMemoryTags('~~~\n<memoria>em código com til</memoria>\n~~~').facts, []);
  assert.deepEqual(extractMemoryTags('```\n~~~\n<memoria>til dentro de bloco aberto</memoria>').facts, []);
  assert.deepEqual(extractMemoryTags(code),{ text: 'Exemplo:\n```\n<memoria>dentro do código</memoria>\n```', facts: [{ layer: 'global', text: 'Fato real', replaces: null }] });
});

test('resumo derivado cai quando a conversa é rebobinada', () => {
  const c = conv('Resumida');
  const m1 = db.addMessage(c, 'user', 'primeira');
  const m2 = db.addMessage(c, 'assistant', 'resposta');
  db.saveSummary(c, 'resumo antigo-sumario', 'claude', m2);
  assert.ok(db.getSummary(c));
  db.rewindForEdit(c, m1, 'primeira editada');
  assert.equal(db.getSummary(c), undefined);
});

test('fato profissional entra em pergunta de carreira e fica fora de pergunta sobre jogo', () => {
  const carreira = recallMemory({ query: 'monte meu currículo atualizado' }).facts.map(f => f.text);
  assert.ok(carreira.some(t => t.includes('Contrata+')));
  assert.ok(carreira.some(t => t.includes('Radar')));
  const jogo = recallMemory({ query: 'qual a melhor configuração gráfica do jogo' }).facts;
  assert.equal(jogo.filter(f => f.layer === 'professional').length, 0);
});

test('cópias da própria pergunta em outras conversas não escondem a resposta', () => {
  const q = 'qual porta o servidor de testes do Aquino usa para validar a interface';
  for (let i = 0; i < 3; i++) db.addMessage(conv(`Repetida ${i}`), 'user', q);
  const r = conv('Resposta');
  db.addMessage(r, 'assistant', 'O servidor de testes do Aquino usa a porta 3790 para validar a interface, nunca a 3777.');
  const { hits } = recallMemory({ query: q, convId: conv('Atual') });
  assert.equal(hits[0].conv, r);
  assert.ok(!hits.some(h => h.text === q));
});
