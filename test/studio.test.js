import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createReplayRecorder, listReplays, readReplay, exportReplayHtml } from '../src/replay.js';
import { parseGitBlamePorcelain, getRepoTree } from '../src/radar.js';
import { render } from '../public/md.js';

test('replay: grava JSONL, lista, lê e exporta HTML autocontido', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-replay-'));
  try {
    const rec = createReplayRecorder({
      dataDir: dir,
      conversationId: 7,
      runId: 'run-123',
      model: 'claude',
      title: 'Teste replay',
      prompt: 'Crie uma função',
    });
    rec.record('text', { text: 'Olá ' });
    rec.record('tool', { id: 't1', name: 'Read', title: 'server.js' });
    rec.record('tool_done', { id: 't1' });
    rec.record('text', { text: 'mundo!' });
    rec.finish('done');

    const list = listReplays(7, dir);
    assert.equal(list.length, 1);
    assert.equal(list[0].id, '7-run-123');

    const full = readReplay('7-run-123', dir);
    assert.equal(full.model, 'claude');
    assert.ok(full.events.length >= 4);

    const html = exportReplayHtml(full);
    assert.ok(html.includes('<!doctype html>'));
    assert.ok(html.includes('Aquino Code Replay'));
    assert.ok(html.includes('Teste replay'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('radar: parseGitBlamePorcelain extrai linha, autor, commit e texto', () => {
  const sample = [
    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa 1 1 1',
    'author Joao Aquino',
    'author-time 1700000000',
    'summary feat: inicial',
    '\tconst x = 1;',
    'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb 2 2 1',
    'author Claude',
    'author-time 1700000010',
    'summary fix: ajusta x',
    '\tconst y = 2;',
  ].join('\n');
  const parsed = parseGitBlamePorcelain(sample);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].line, 1);
  assert.equal(parsed[0].author, 'Joao Aquino');
  assert.equal(parsed[0].text, 'const x = 1;');
  assert.equal(parsed[1].commit, 'bbbbbbb');
  assert.equal(parsed[1].text, 'const y = 2;');
});

test('radar: getRepoTree lista arquivos rastreados do próprio repositório', async () => {
  const tree = await getRepoTree(process.cwd());
  assert.equal(tree.isRepo, true);
  assert.ok(tree.files.some(f => f.path === 'server.js'));
});

test('md: blocos de código renderizam gutter de linhas e botão recolher acima de 25 linhas', () => {
  const longCode = Array.from({ length: 30 }, (_, i) => `const a${i} = ${i};`).join('\n');
  const html = render(`\`\`\`js\n${longCode}\n\`\`\``);
  assert.ok(html.includes('class="code-editor collapsible"'));
  assert.ok(html.includes('class="code-gutter"'));
  assert.ok(html.includes('class="fold-code"'));
  assert.ok(html.includes('30 linhas'));
});
