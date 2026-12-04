// Espelha .claude/skills (fonte) em .agents/skills (lido pelo Antigravity/agy).
// Uso: node scripts/sync-skills.js           -> copia
//      node scripts/sync-skills.js --check   -> só confere (código 1 se defasado)
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync, rmSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const FONTE = join(raiz, '.claude', 'skills');
const DESTINO = join(raiz, '.agents', 'skills');

function listar(dir, base = dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((nome) => {
    const p = join(dir, nome);
    return statSync(p).isDirectory() ? listar(p, base) : [relative(base, p)];
  });
}

export function diferencas() {
  const a = listar(FONTE);
  const b = listar(DESTINO);
  const faltando = a.filter((f) => !b.includes(f) || !readFileSync(join(FONTE, f)).equals(readFileSync(join(DESTINO, f))));
  const sobrando = b.filter((f) => !a.includes(f));
  return { faltando, sobrando };
}

export function sincronizar() {
  const { faltando, sobrando } = diferencas();
  for (const f of faltando) {
    mkdirSync(dirname(join(DESTINO, f)), { recursive: true });
    writeFileSync(join(DESTINO, f), readFileSync(join(FONTE, f)));
  }
  for (const f of sobrando) rmSync(join(DESTINO, f));
  return { copiados: faltando.length, removidos: sobrando.length };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (process.argv.includes('--check')) {
    const { faltando, sobrando } = diferencas();
    if (faltando.length || sobrando.length) {
      console.error('.agents/skills defasado. Rode: node scripts/sync-skills.js');
      process.exit(1);
    }
  } else {
    const r = sincronizar();
    console.log(`skills sincronizadas: ${r.copiados} copiado(s), ${r.removidos} removido(s)`);
  }
}
