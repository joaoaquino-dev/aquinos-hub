// Extração de perguntas com opções clicáveis ([1], [2], ...) e formatação da resposta.

const FENCE_RE = /^\s*(```|~~~)/;
const CHOICE_RE = /^\s*(?:[-*+]\s+)?\[(\d+)\]\s+(.+)$/;
const RECOMMENDED_RE = /^\((?:recomendado|recommended)\)\s*/i;

function cleanHeading(raw = '') {
  return String(raw || '')
    .replace(/^#{1,6}\s+/, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}

/**
 * Detecta grupos de opções numeradas explícitas ([1], [2], ...) fora de blocos de código.
 * Retorna [{ id, question, options: [{ index, label, recommended }] }].
 */
export function extractChoiceGroups(text = '') {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const groups = [];
  let inFence = false;
  let fenceMarker = '';
  let lastQuestionLines = [];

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
      lastQuestionLines = [];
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
          // Permite uma linha em branco entre opções consecutivas se a próxima continuar a sequência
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
        // Continuação indentada da opção anterior
        if (options.length && /^\s{2,}\S/.test(cur)) {
          options[options.length - 1].label = `${options[options.length - 1].label} ${cur.trim()}`;
          j++;
          continue;
        }
        break;
      }

      if (options.length >= 2) {
        const question = cleanHeading(lastQuestionLines.join(' '));
        groups.push({ id: groups.length, question, options });
        lastQuestionLines = [];
        i = j;
        continue;
      }
    }

    if (!line.trim()) {
      // Mantém a última pergunta se vier logo seguida de opções após linha em branco
      const nextLine = lines[i + 1] || '';
      if (!CHOICE_RE.test(nextLine)) lastQuestionLines = [];
      i++;
      continue;
    }

    lastQuestionLines.push(line.trim());
    if (lastQuestionLines.length > 3) lastQuestionLines = lastQuestionLines.slice(-3);
    i++;
  }

  return groups;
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
