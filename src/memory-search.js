// Busca na memória central: limpeza do texto indexado, consulta FTS5 e ordenação. Funções puras, sem acesso ao banco.

const STOP = new Set(('a o as os um uma uns umas de do da dos das em no na nos nas por para pra com sem sob sobre entre ate ao aos que qual quais quem como quando onde ' +
  'e ou mas se nao sim ja so mais menos muito muita muitos tambem ainda entao porque isso isto esse essa esses essas este esta estes estas aquele aquela ' +
  'eu voce vc tu ele ela nos eles elas meu minha meus minhas seu sua seus suas me te lhe vai vou ser sou era foi tem ter tinha fazer faz faca feito ' +
  'quero preciso pode podem pedi pedido ver veja agora aqui la isso tudo todo toda todos todas coisa algo qualquer outro outra outros outras').split(' '));

export const fold = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

// Termos úteis da pergunta: sem acento, sem palavras vazias, no máximo 12. Prefixo (*) pega plural e conjugação.
export function queryTerms(text) {
  const seen = new Set();
  for (const w of fold(text).match(/[\p{L}\p{N}]{3,}/gu) || []) {
    if (!STOP.has(w)) seen.add(w);
    if (seen.size >= 12) break;
  }
  return [...seen];
}

export function buildMatchQuery(text) {
  const terms = queryTerms(text);
  return terms.length ? terms.map(t => `"${t}"*`).join(' OR ') : null;
}

const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{20,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\beyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}/gi,
  /\b(?:senha|password|passwd|secret|token|api[_-]?key)\s*[:=]\s*\S+/gi,
  /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g,
];

// Texto que entra no índice: sem blocos de código, sem segredos óbvios, no máximo 6000 caracteres. null = não indexar.
export function cleanForIndex(raw) {
  let t = String(raw ?? '').replace(/```[\s\S]*?(?:```|$)/g, ' ');
  for (const re of SECRETS) t = t.replace(re, '[segredo]');
  t = t.replace(/\s+/g, ' ').trim().slice(0, 6000);
  return t.length >= 3 ? t : null;
}

const WEIGHT = { n: 1.6, s: 1.4 };

// hits: { kind: 'm'|'s'|'n', role, rank (bm25, menor é melhor), ts (ms), conv, snippet }.
// Pontuação = relevância × peso do tipo (nota > resumo > fala do usuário > resposta da IA) × recência (meia-vida ~4 meses).
export function rankHits(hits, { now = Date.now(), perConversation = 2, limit = 6 } = {}) {
  const scored = hits.map(h => {
    const w = WEIGHT[h.kind] ?? (h.role === 'user' ? 1.25 : 1);
    const ageDays = Math.max(0, (now - (h.ts || now)) / 86_400_000);
    return { ...h, score: -h.rank * w / (1 + ageDays / 120) };
  }).sort((a, b) => b.score - a.score);
  const perConv = new Map();
  const out = [];
  for (const h of scored) {
    const n = perConv.get(h.conv) || 0;
    if (n >= perConversation) continue;
    perConv.set(h.conv, n + 1);
    out.push(h);
    if (out.length >= limit) break;
  }
  return out;
}

export const matchedTerms = (query, snippet) => {
  const f = fold(snippet);
  return queryTerms(query).filter(t => f.includes(t)).slice(0, 4);
};
