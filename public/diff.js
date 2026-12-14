// Diff visual simples (sem dependências) para inspecionar ações Edit / Write.

export function extractDiffSpec(input) {
  if (!input || typeof input !== 'object') return null;
  const file = input.file_path || input.path || input.Path || input.TargetFile || '';

  // Edit / edit_file (um único bloco)
  if (typeof input.old_string === 'string' && typeof input.new_string === 'string') {
    return { file, hunks: [{ before: input.old_string, after: input.new_string }] };
  }
  if (typeof input.Target === 'string' && typeof input.Replacement === 'string') {
    return { file, hunks: [{ before: input.Target, after: input.Replacement }] };
  }

  // MultiEdit / Edits (vários blocos)
  const list = Array.isArray(input.edits) ? input.edits : Array.isArray(input.Edits) ? input.Edits : null;
  if (list?.length) {
    const hunks = list
      .map(e => ({
        before: typeof e?.old_string === 'string' ? e.old_string : typeof e?.Target === 'string' ? e.Target : null,
        after: typeof e?.new_string === 'string' ? e.new_string : typeof e?.Replacement === 'string' ? e.Replacement : null,
      }))
      .filter(h => h.before !== null && h.after !== null);
    if (hunks.length) return { file, hunks };
  }

  // Write / write_file (arquivo novo ou sobrescrito)
  const content = typeof input.content === 'string' ? input.content : typeof input.Content === 'string' ? input.Content : null;
  if (content !== null && file) {
    return { file, hunks: [{ before: '', after: content }], isWrite: true };
  }

  return null;
}

export function computeLineDiff(before = '', after = '', maxLines = 180) {
  const a = before ? String(before).replace(/\r\n?/g, '\n').split('\n') : [];
  const b = after ? String(after).replace(/\r\n?/g, '\n').split('\n') : [];

  if (!a.length) {
    const lines = b.slice(0, maxLines).map(text => ({ type: 'add', text }));
    return { lines, added: b.length, removed: 0, truncated: b.length > maxLines };
  }
  if (!b.length) {
    const lines = a.slice(0, maxLines).map(text => ({ type: 'del', text }));
    return { lines, added: 0, removed: a.length, truncated: a.length > maxLines };
  }

  // Para blocos muito grandes, evita matriz LCS pesada e mostra bloco removido + adicionado
  if (a.length * b.length > 40_000) {
    const combined = [
      ...a.map(text => ({ type: 'del', text })),
      ...b.map(text => ({ type: 'add', text })),
    ];
    return {
      lines: combined.slice(0, maxLines),
      added: b.length,
      removed: a.length,
      truncated: combined.length > maxLines,
    };
  }

  const m = a.length, n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const out = [];
  let i = 0, j = 0, added = 0, removed = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push({ type: 'ctx', text: a[i] });
      i++; j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ type: 'del', text: a[i] });
      removed++; i++;
    } else {
      out.push({ type: 'add', text: b[j] });
      added++; j++;
    }
  }
  while (i < m) { out.push({ type: 'del', text: a[i++] }); removed++; }
  while (j < n) { out.push({ type: 'add', text: b[j++] }); added++; }

  return {
    lines: out.slice(0, maxLines),
    added,
    removed,
    truncated: out.length > maxLines,
  };
}

/**
 * Divide um diff de linhas em blocos (hunks) independentes para revisão parcial.
 * Cada hunk contém suas linhas (ctx/del/add) e os índices no array completo de diff.
 */
export function buildLineHunks(before = '', after = '', context = 2) {
  const full = computeLineDiff(before, after, 10_000);
  const lines = full.lines;
  const segments = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i].type === 'ctx') {
      const start = i;
      while (i < lines.length && lines[i].type === 'ctx') i++;
      segments.push({ kind: 'ctx', lines: lines.slice(start, i) });
    } else {
      const start = i;
      while (i < lines.length && lines[i].type !== 'ctx') i++;
      segments.push({ kind: 'change', lines: lines.slice(start, i) });
    }
  }
  const hunks = [];
  segments.forEach((seg, idx) => {
    if (seg.kind !== 'change') return;
    const prevCtx = segments[idx - 1]?.kind === 'ctx' ? segments[idx - 1].lines.slice(-context) : [];
    const nextCtx = segments[idx + 1]?.kind === 'ctx' ? segments[idx + 1].lines.slice(0, context) : [];
    const added = seg.lines.filter(l => l.type === 'add').length;
    const removed = seg.lines.filter(l => l.type === 'del').length;
    hunks.push({
      index: hunks.length,
      segmentIndex: idx,
      added,
      removed,
      lines: [...prevCtx, ...seg.lines, ...nextCtx],
    });
  });
  return { segments, hunks, added: full.added, removed: full.removed };
}

/**
 * Reconstrói o texto resultante aplicando apenas os hunks marcados como aceitos.
 */
export function applySelectedLineHunks(before = '', after = '', accepted = []) {
  const { segments, hunks } = buildLineHunks(before, after);
  if (!hunks.length) return after;
  const acceptedBySeg = new Map();
  hunks.forEach((h, idx) => acceptedBySeg.set(h.segmentIndex, accepted[idx] !== false));
  const out = [];
  segments.forEach((seg, idx) => {
    if (seg.kind === 'ctx') {
      for (const l of seg.lines) out.push(l.text);
      return;
    }
    const keepNew = acceptedBySeg.get(idx) !== false;
    for (const l of seg.lines) {
      if (keepNew && l.type === 'add') out.push(l.text);
      else if (!keepNew && l.type === 'del') out.push(l.text);
    }
  });
  return out.join('\n');
}
