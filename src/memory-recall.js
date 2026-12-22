// Recuperação da memória central: junta busca por assunto (FTS5) com os fatos que o usuário registrou.
import * as db from './db.js';
import { buildMatchQuery, rankHits, cleanForIndex, matchedTerms, queryTerms, fold } from './memory-search.js';

const toMs = at => (at ? Date.parse(`${String(at).replace(' ', 'T')}Z`) : NaN);

// Escopo: conversa de projeto enxerga o próprio projeto e as conversas soltas; conversa solta enxerga tudo.
// Conversas de projetos diferentes nunca se misturam.
export function recallMemory({ query, convId = null, projectId = null, exclude = new Set(), limit = 6, now = Date.now() } = {}) {
  const terms = queryTerms(query);
  // Fato profissional só entra quando o assunto é carreira (ou o texto dele casa com a pergunta): pergunta sobre jogo não carrega currículo.
  const career = /curricul|vagas?|emprego|linkedin|carreira|portfolio|candidat|entrevista|experienc|estagi|profission|stack|tecnologi|habilidad|competenc/.test(fold(query));
  const facts = db.listFacts({ projectId }).filter(f => f.layer !== 'professional' || career || terms.some(t => fold(f.text).includes(t)));
  const match = buildMatchQuery(query);
  if (!match) return { hits: [], facts };
  const raw = db.searchMemoryRaw(match, 60)
    .filter(r => r.conv !== convId)
    .filter(r => projectId == null || r.project_id == null || r.project_id === projectId)
    .filter(r => !exclude.has(`${r.kind}:${r.rid}`))
    .map(r => ({ ...r, ts: toMs(r.at) || now }));
  const hits = rankHits(raw, { now, limit }).map(h => ({
    key: `${h.kind}:${h.rid}`, kind: h.kind, role: h.role, conv: h.conv, title: h.title || null, date: String(h.at || '').slice(0, 10),
    // Segredos são mascarados na saída; o índice guarda o texto como está no banco.
    text: cleanForIndex(h.snippet) || '', why: matchedTerms(query, h.snippet), score: Math.round(h.score * 100) / 100,
  })).filter(h => h.text);
  return { hits, facts };
}
