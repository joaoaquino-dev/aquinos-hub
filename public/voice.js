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
];

// Pontuação falada. "ponto" sozinho e "dois pontos" no meio da frase ficam como palavra normal.
const SPOKEN = [
  [/\s*\bponto de interroga[cç][aã]o\b\s*/gi, '? '],
  [/\s*\bponto de exclama[cç][aã]o\b\s*/gi, '! '],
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

// Devolve o texto a anexar depois de `before` (já com o espaço de ligação, se precisar).
export function dictate(before, raw, customReplacements = []) {
  let t = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  for (const [re, to] of SPOKEN) t = t.replace(re, to);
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
