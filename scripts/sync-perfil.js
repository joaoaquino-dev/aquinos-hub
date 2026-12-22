// Gera as instruções globais do Claude, do Antigravity e do Codex a partir de UM perfil compartilhado.
// Fonte (fora do git, é pessoal): ~/.aquino/perfil.md
// Saídas: ~/.claude/CLAUDE.md, ~/.gemini/config/GEMINI.md e ~/.codex/AGENTS.md (ou $CODEX_HOME/AGENTS.md)
// Uso: node scripts/sync-perfil.js [--check]
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const home = homedir();
export const FONTE = join(home, '.aquino', 'perfil.md');
export const ALVOS = [
  { arquivo: join(home, '.claude', 'CLAUDE.md'), titulo: '# Instruções globais — João Aquino (Claude)' },
  { arquivo: join(home, '.gemini', 'config', 'GEMINI.md'), titulo: '# Diretrizes globais — João Aquino (Antigravity/Gemini)' },
  { arquivo: join(process.env.CODEX_HOME || join(home, '.codex'), 'AGENTS.md'), titulo: '# Instruções globais — João Aquino (Codex)' },
];
const AVISO = '<!-- GERADO por scripts/sync-perfil.js a partir de ~/.aquino/perfil.md. Não edite aqui. -->';

export function montar(alvo, perfil) {
  return `${alvo.titulo}\n${AVISO}\n\n${perfil.trim()}\n`;
}

export function sincronizar({ somenteChecar = false } = {}) {
  if (!existsSync(FONTE)) throw new Error(`Perfil não encontrado: ${FONTE}`);
  const perfil = readFileSync(FONTE, 'utf8');
  const defasados = [];
  for (const alvo of ALVOS) {
    const novo = montar(alvo, perfil);
    const atual = existsSync(alvo.arquivo) ? readFileSync(alvo.arquivo, 'utf8') : null;
    if (atual === novo) continue;
    defasados.push(alvo.arquivo);
    if (!somenteChecar) {
      mkdirSync(dirname(alvo.arquivo), { recursive: true });
      writeFileSync(alvo.arquivo, novo);
    }
  }
  return defasados;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const checar = process.argv.includes('--check');
  const d = sincronizar({ somenteChecar: checar });
  if (checar && d.length) { console.error('Defasado:\n' + d.join('\n')); process.exit(1); }
  console.log(d.length ? `atualizado: ${d.join(', ')}` : 'já sincronizado');
}
