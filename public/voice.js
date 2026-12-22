// Pós-processamento do ditado por voz (puro, testável). O reconhecimento do navegador erra nomes próprios
// e não pontua; aqui entram pontuação falada, correção de termos conhecidos, espaçamento e maiúsculas.

// [padrão, troca]. Só frases que não são palavras comuns do português, para não "corrigir" o que estava certo.
const TERMS = [
  [/\b(?:aqui no|aquinos?|aquino|aquinho)\s+(?:code|cod|co[uo]d|k[oó]d)\b/gi, 'Aquino Code'],
  [/\b(?:cl?o+ud|cl?aud[ei]?|cl?ode|claude|clo[ud]e)\s+(?:code|cod|co[uo]d|k[oó]d)\b/gi, 'Claude Code'],
  [/\bclaud[ei]\b|\bclode\b/gi, 'Claude'],
  [/\bc[oó]dex\b/gi, 'Codex'],
  [/\banti\s?gravit(?:y|e|ei)\b|\bantigravidade\b/gi, 'Antigravity'],
  [/\bpel+[uú]m\b|\bpel+un\b|\bpeluns?\b/gi, 'Pellum'],
  [/\bsuper\s?base\b|\bsupa\s?base\b/gi, 'Supabase'],
  [/\bnet\s?lif(?:y|ai|ay)\b/gi, 'Netlify'],
  [/\btail\s?wind\b/gi, 'Tailwind'],
  [/\bgit\s?hub\b/gi, 'GitHub'],
  [/\btype\s?script\b/gi, 'TypeScript'],
  [/\bjava\s?script\b/gi, 'JavaScript'],
  [/\bnode\s?\.?\s?js\b/gi, 'Node.js'],
  [/\bmongo\s?db\b|\bmongo\s?d\s?b\b/gi, 'MongoDB'],
  [/\bmaria\s?db\b/gi, 'MariaDB'],
  [/\bpull\s?request\b|\bpul\s?request\b/gi, 'pull request'],
  [/\bcara de ar\b/gi, 'cara de IA'],
  [/\ba\s?p\s?i\b/gi, 'API'],
  [/\bs\s?q\s?l\b/gi, 'SQL'],
  [/\bh\s?t\s?m\s?l\b/gi, 'HTML'],
  [/\bc\s?s\s?s\b/gi, 'CSS'],
  [/\bm\s?c\s?p\b/gi, 'MCP'],
  [/\bi\s?n\s?s\s?s\b/gi, 'INSS'],
  [/\bg[eê]\s?mi?ni\b|\bjemini\b|\bg[eê]mine\b/gi, 'Gemini'],
  [/\b[oó]pus\b/gi, 'Opus'],
  [/\blar[aá]v[eé][lu]\b|\blaravel\b/gi, 'Laravel'],
  [/\bp\s?h\s?p\b|(?<!\p{L})p[eê] ag[aá] p[eê](?!\p{L})/giu, 'PHP'],
  [/\bpost\s?gr[eé]s\s?(?:s\s?q\s?l|sequel|esse que ele)\b|\bpostgre\s?sql\b/gi, 'PostgreSQL'],
  [/\bs\s?q\s?lite\b|\bsequel\s?lite\b|\bsq\s?light\b/gi, 'SQLite'],
  [/\bs?pring\s?bo+t\b/gi, 'Spring Boot'],
  [/\bfull\s?-?\s?e?stack\b/gi, 'Full Stack'],
  [/\bcontext(?:o)?\s?mode\b/gi, 'Context Mode'],
  [/\bchat\s?g\s?p\s?t\b|\bchat\s?gpt\b|\bchat\s?jipiti\b/gi, 'ChatGPT'],
];

// Números, versões e nomes de arquivo ditados com a palavra: "2 ponto 1" vira 2.1, "package ponto json" vira package.json.
const SPOKEN_SYMBOLS = [
  [/(\d)\s+ponto\s+(?=\d)/gi, '$1.'],
  [/(\d{1,2})\s+barra\s+(?=\d{1,4}\b)/gi, '$1/'],
  [/([\p{L}\d_-]+)\s+ponto\s+(json|js|ts|tsx|jsx|md|txt|env|html|css|java|php|py|sql|docx|pdf|png|jpg|com|dev|app|io|br)\b/giu, '$1.$2'],
  [/([\p{L}\d._-]+)\s+arroba\s+(?=[\p{L}\d])/giu, '$1@'],
];

// Pontuação falada. "ponto" sozinho e "dois pontos" no meio da frase ficam como palavra normal.
const SPOKEN = [
  [/\s*\b(?:ponto de )?interroga[cç][aã]o\b\s*/gi, '? '],
  [/\s*\b(?:ponto de )?exclama[cç][aã]o\b\s*/gi, '! '],
  [/\s*\bponto e v[ií]rgula\b\s*/gi, '; '],
  [/\s*\bponto final\b\s*/gi, '. '],
  [/\s*\bv[ií]rgula\b\s*/gi, ', '],
  [/\s*\breticências\b\s*/gi, '... '],
  [/\s*\bdois pontos\s*$/gi, ': '],
  [/\s*\bnovo par[aá]grafo\b\s*/gi, '\n\n'],
  [/\s*\bnova linha\b\s*/gi, '\n'],
  [/\babre par[eê]nteses?\s*/gi, '('],
  [/\s*\bfecha par[eê]nteses?\b/gi, ')'],
  [/\babre aspas\s*/gi, '"'],
  [/\s*\bfecha aspas\b/gi, '"'],
];

const capitalizeAfter = (text, atStart) => {
  let out = text.replace(/([.!?]\s+|\n\s*)(\p{Ll})/gu, (_, sep, ch) => sep + ch.toUpperCase());
  if (atStart) out = out.replace(/^(\s*)(\p{Ll})/u, (_, sp, ch) => sp + ch.toUpperCase());
  return out;
};

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// O reconhecedor às vezes reenvia o final do que já foi aceito (ao reabrir a sessão, por exemplo).
// Se o começo do trecho repete 3 palavras ou mais do fim do texto, descarta a repetição.
const words = t => t.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
export function dropOverlap(before, piece) {
  const tail = words(String(before || '')).slice(-8);
  const raw = String(piece || '').trim().split(/\s+/);
  const head = raw.map(w => words(w).join(''));
  for (let n = Math.min(tail.length, raw.length, 8); n >= 3; n--) {
    if (tail.slice(-n).every((w, i) => w === head[i])) return raw.slice(n).join(' ');
  }
  return raw.join(' ');
}

// Devolve o texto a anexar depois de `before` (já com o espaço de ligação, se precisar).
export function dictate(before, raw, customReplacements = []) {
  let t = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  t = dropOverlap(before, t);
  if (!t) return '';
  for (const [re, to] of SPOKEN) t = t.replace(re, to);
  for (const [re, to] of SPOKEN_SYMBOLS) t = t.replace(re, to);
  if (Array.isArray(customReplacements) && customReplacements.length) {
    const ordered = [...customReplacements]
      .filter(r => r && r.from && r.to)
      .sort((a, b) => b.from.length - a.from.length);
    for (const { from, to } of ordered) {
      const re = new RegExp(`(?<!\\p{L})${escapeRe(from.trim())}(?!\\p{L})`, 'giu');
      t = t.replace(re, to);
    }
  }
  for (const [re, to] of TERMS) t = t.replace(re, to);
  t = t
    .replace(/[ \t]+([,.;:!?)])/g, '$1')
    .replace(/([,;!?])(?=\p{L})/gu, '$1 ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]*\n[ \t]*/g, '\n');
  const ctx = String(before || '');
  const atStart = !ctx.trim() || /[.!?]\s*$/.test(ctx) || /\n\s*$/.test(ctx);
  t = capitalizeAfter(t.replace(/^[ 	]+|[ 	]+$/g, ""), atStart);
  if (!t) return '';
  const glue = !ctx || /[\s(\[]$/.test(ctx) || /^[,.;:!?)\n]/.test(t) ? '' : ' ';
  return glue + t;
}
