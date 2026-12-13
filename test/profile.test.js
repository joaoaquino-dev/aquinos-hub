import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parseLearnings, replaceLearnings, readProfile, saveLearnings, saveFullProfile } from '../src/profile.js';

test('parseLearnings extrai apenas os itens da seção Aprendizados', () => {
  const md = [
    '# Perfil',
    '## Quem sou',
    '- Dev',
    '',
    '## Aprendizados',
    '<!-- comentário -->',
    '- Usar agy -p no lugar de gemini',
    '- Commits em português',
    '',
    '## Outra seção',
    '- Não entra aqui',
  ].join('\n');
  assert.deepEqual(parseLearnings(md), {
    found: true,
    items: ['Usar agy -p no lugar de gemini', 'Commits em português'],
  });
});

test('replaceLearnings preserva outras seções e comentários HTML', () => {
  const md = '# Perfil\n\n## Aprendizados\n<!-- nota -->\n- Antigo\n\n## Fim\nTexto.\n';
  const next = replaceLearnings(md, ['Novo 1', 'Novo 2']);
  assert.match(next, /<!-- nota -->/);
  assert.match(next, /- Novo 1\n- Novo 2/);
  assert.match(next, /## Fim\nTexto\./);
  assert.equal(next.includes('- Antigo'), false);
});

test('saveLearnings e saveFullProfile gravam no arquivo temporário e disparam sync', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-profile-'));
  try {
    const file = join(dir, 'perfil.md');
    let synced = 0;
    const syncFn = () => { synced++; return ['claude.md', 'gemini.md']; };
    saveFullProfile('# Perfil\n\n## Aprendizados\n- Item A\n', { file, syncFn });
    assert.equal(synced, 1);

    const res = saveLearnings(['Item A', 'Item B'], { file, syncFn });
    assert.equal(synced, 2);
    assert.deepEqual(res.learnings, ['Item A', 'Item B']);
    assert.match(readFileSync(file, 'utf8'), /- Item B/);

    const read = readProfile({ file, checkFn: () => [] });
    assert.equal(read.exists, true);
    assert.deepEqual(read.learnings, ['Item A', 'Item B']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
