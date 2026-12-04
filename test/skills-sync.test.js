import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { diferencas } from '../scripts/sync-skills.js';

test('.agents/skills espelha .claude/skills', () => {
  const { faltando, sobrando } = diferencas();
  assert.deepEqual({ faltando, sobrando }, { faltando: [], sobrando: [] }, 'rode: node scripts/sync-skills.js');
});

test('toda skill tem SKILL.md com name e description', () => {
  const dir = new URL('../.claude/skills/', import.meta.url);
  for (const nome of readdirSync(dir)) {
    const arq = new URL(`${nome}/SKILL.md`, dir);
    assert.ok(existsSync(arq), `${nome} sem SKILL.md`);
    const txt = readFileSync(arq, 'utf8');
    assert.match(txt, new RegExp(`^---\\r?\\nname: ${nome}\\r?\\n`), `${nome}: frontmatter name`);
    assert.match(txt, /\ndescription: .{20,}/, `${nome}: description`);
  }
});

test('AGENTS.md fica abaixo de 200 linhas', () => {
  const linhas = readFileSync(new URL('../AGENTS.md', import.meta.url), 'utf8').split('\n').length;
  assert.ok(linhas < 200, `AGENTS.md com ${linhas} linhas`);
});
