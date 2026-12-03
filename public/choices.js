// Extração de perguntas com opções clicáveis ([1], [2], ...) e formatação da resposta.

const FENCE_RE = /^\s*(```|~~~)/;
const CHOICE_RE = /^\s*(?:[-*+]\s+)?\[(\d+)\]\s+(.+)$/;
const RECOMMENDED_RE = /^\((?:recomendado|recommended)\)\s*/i;

function cleanHeading(raw = '') {
  return String(raw || '')
    .replace(/^#{1,6}\s+/, '')
    .trim();
}

/**
 * Detecta grupos de opções numeradas explícitas ([1], [2], ...) fora de blocos de código
 * e devolve também o texto restante sem os blocos duplicados de pergunta + opções.
 * Retorna { groups: [{ id, question, options: [{ index, label, recommended }] }], remainderText }.
 */
export function parseChoiceMessage(text = '') {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const groups = [];
  const removed = new Set();
  let inFence = false;
  let fenceMarker = '';
  let lastQuestion = []; // [{ idx, text }]

  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    const fence = line.match(FENCE_RE);
    if (fence) {
      if (!inFence) {
        inFence = true;
        fenceMarker = fence[1];
      } else if (line.trim().startsWith(fenceMarker)) {
        inFence = false;
        fenceMarker = '';
      }
      lastQuestion = [];
      i++;
      continue;
    }
    if (inFence) { i++; continue; }

    const firstMatch = line.match(CHOICE_RE);
    if (firstMatch && Number(firstMatch[1]) === 1) {
      const options = [];
      let j = i;
      while (j < lines.length) {
        const cur = lines[j];
        if (!cur.trim()) {
          const next = lines[j + 1]?.match(CHOICE_RE);
          if (next && Number(next[1]) === options.length + 1) { j++; continue; }
          break;
        }
        const m = cur.match(CHOICE_RE);
        if (m) {
          const idx = Number(m[1]);
          if (idx !== options.length + 1) break;
          let label = m[2].trim();
          const recommended = RECOMMENDED_RE.test(label);
          if (recommended) label = label.replace(RECOMMENDED_RE, '').trim();
          options.push({ index: idx, label, recommended });
          j++;
          continue;
        }
        if (options.length && /^\s{2,}\S/.test(cur)) {
          options[options.length - 1].label = `${options[options.length - 1].label} ${cur.trim()}`;
          j++;
          continue;
        }
        break;
      }

      if (options.length >= 2) {
        const question = cleanHeading(lastQuestion.map(q => q.text).join(' '));
        groups.push({ id: groups.length, question, options });
        for (const q of lastQuestion) removed.add(q.idx);
        for (let k = i; k < j; k++) removed.add(k);
        lastQuestion = [];
        i = j;
        continue;
      }
    }

    if (!line.trim()) {
      const nextLine = lines[i + 1] || '';
      if (!CHOICE_RE.test(nextLine)) lastQuestion = [];
      i++;
      continue;
    }

    lastQuestion.push({ idx: i, text: line.trim() });
    if (lastQuestion.length > 3) lastQuestion = lastQuestion.slice(-3);
    i++;
  }

  const remainderText = groups.length
    ? lines
        .filter((_, idx) => !removed.has(idx))
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
    : String(text || '').trim();

  return { groups, remainderText };
}

export function extractChoiceGroups(text = '') {
  return parseChoiceMessage(text).groups;
}

/**
 * Formata as opções selecionadas (+ observação opcional) em uma resposta clara para o agente.
 * `selections` pode ser Map<groupIndex, optionIndex> ou objeto/array simples.
 */
export function formatChoiceReply(groups = [], selections = new Map(), note = '') {
  const getSel = idx => (selections instanceof Map ? selections.get(idx) : selections?.[idx]);
  const lines = [];

  if (groups.length === 1) {
    const optIdx = getSel(0);
    const opt = groups[0].options.find(o => o.index === optIdx);
    if (opt) lines.push(`[${opt.index}] ${opt.label}`);
  } else {
    for (let i = 0; i < groups.length; i++) {
      const optIdx = getSel(i);
      if (optIdx == null) continue;
      const opt = groups[i].options.find(o => o.index === optIdx);
      if (opt) lines.push(`${i + 1}) [${opt.index}] ${opt.label}`);
    }
  }

  const extra = String(note || '').trim();
  if (extra) {
    if (lines.length) lines.push('', extra);
    else lines.push(extra);
  }
  return lines.join('\n');
}
