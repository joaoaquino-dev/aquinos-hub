// Confere o /usage de verdade nos dois CLIs: falha se algum respondeu mas o parser não achou nenhuma janela.
// Fica fora do `npm test` porque sobe os CLIs. Rode depois de atualizar o Claude Code ou o agy: npm run check:usage
import { getUsage } from '../src/usage.js';

const usage = await getUsage({ force: true });
let ok = true;
for (const [name, src] of [['Claude', usage.claude], ['Antigravity', usage.gemini]]) {
  const windows = src.groups.flatMap(g => g.windows);
  if (src.error) { ok = false; console.log(`✗ ${name}: ${src.error}`); continue; }
  if (!windows.length) { ok = false; console.log(`✗ ${name}: o CLI respondeu mas nenhuma janela foi reconhecida (formato do /usage mudou?)`); continue; }
  console.log(`✓ ${name}: ${windows.map(w => `${w.label} ${Math.round(w.used * 100)}%${w.resetsAt ? '' : ' (sem reset)'}`).join(' · ')}`);
}
process.exit(ok ? 0 : 1);
