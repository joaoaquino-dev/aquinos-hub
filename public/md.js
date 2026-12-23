// Markdown → HTML, sem dependências. Todo texto passa por esc(): a saída pode ir para innerHTML.
const esc = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = u => /^(https?:|mailto:)/i.test(u);
// Link para disco local ("C:/a%20b/c.docx", "C:\a\c.docx", "file:///C:/..."): vira botão; quem decide se abre é o servidor.
const localPath = u => {
  let s = u.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/^file:\/\/\//i, '');
  try { s = decodeURIComponent(s); } catch { /* mantém o texto cru */ }
  return /^[a-zA-Z]:[\\/]/.test(s) ? s : null;
};

// Caminho entre crases (absoluto ou relativo, sem espaço) de tipo que o painel sabe abrir.
const CODE_PATH = /^(?:[a-zA-Z]:[\\/]|\.{0,2}[\\/])?(?:[\w.@-]+[\\/])*[\w@-][\w.@-]*\.(?:pdf|docx|txt|log|md|csv|json|html?|svg|png|jpe?g|webp|gif|mp4|webm)$/i;

export function inline(src) {
  const codes = [], files = [];
  let s = src.replace(/`([^`\n]+)`/g, (_, c) => `\u0000${codes.push(c) - 1}\u0000`);
  s = esc(s)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, text, url) => {
      if (safeUrl(url)) return `<a href="${url}" target="_blank" rel="noreferrer">${text}</a>`;
      const path = localPath(url);
      // Marcador no lugar do <a>: o caminho pode ter _ ou * que a ênfase mexeria dentro do atributo.
      return path ? `\u0001${files.push(path) - 1}\u0001${text}\u0002` : text;
    })
    .replace(/(?<=^|[\s(])(https?:\/\/[^\s<)]+)/g, '<a href="$1" target="_blank" rel="noreferrer">$1</a>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/~~(.+?)~~/g, '<del>$1</del>')
    .replace(/(?<![*\w])\*(?![\s*])(.+?)(?<!\s)\*(?!\*)/g, '<em>$1</em>')
    .replace(/(?<!\w)_(?![\s_])(.+?)(?<!\s)_(?!\w)/g, '<em>$1</em>');
  return s.replace(/\u0001(\d+)\u0001/g, (_, i) => `<a href="#" class="file-link" data-file="${esc(files[i])}" title="${esc(files[i])}">`)
    .replace(/\u0002/g, '</a>')
    .replace(/\u0000(\d+)\u0000/g, (_, i) => {
      const code = `<code>${esc(codes[i])}</code>`;
      return CODE_PATH.test(codes[i]) ? `<a href="#" class="file-link" data-file="${esc(codes[i])}" title="Abrir no painel">${code}</a>` : code;
    });
}

// Fecha com a mesma marca e tamanho igual ou maior (cerca de 4 crases pode conter blocos de 3).
const isFenceClose = (line, open) => {
  const t = line.trim();
  return t.length >= open.length && t[0] === open[0] && t.split(open[0]).join('') === '';
};
const FENCE =/^\s*(`{3,}|~{3,})\s*([\w+#.-]*)(?:\s+(.*))?$/;
const PREVIEW_LANGS = new Set(['html', 'htm', 'svg', 'md', 'markdown']);
const LIST = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const isBlockStart = (line, next = '') => FENCE.test(line) || /^#{1,6}\s/.test(line) || /^>/.test(line) || LIST.test(line)
  || /^\s*([-*_])(\s*\1){2,}\s*$/.test(line) || (line.includes('|') && TABLE_SEP.test(next));
const cells = row => row.trim().replace(/^\||\|$/g, '').split('|').map(c => inline(c.trim()));

export function render(src) {
  return renderTail(src).blocks.join('\n');
}

// Se a resposta ainda está chegando, só a parte após os blocos estáveis precisa ser relida.
export function renderTail(src) {
  const lines = String(src).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let stable = 0, start = 0;
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    const fence = line.match(FENCE);
    if (fence) {
      const body = [];
      for (i++; i < lines.length && !isFenceClose(lines[i], fence[1]); i++) body.push(lines[i]);
      i++; // fecha a cerca (ou passa do fim, se a resposta ainda está chegando)
      const rawLang = fence[2] || '';
      const rest = (fence[3] || '').trim();
      const titleMatch = rest.match(/(?:title|name|file)\s*=\s*(?:"([^"]+)"|'([^']+)'|(\S+))/i);
      const title = titleMatch ? (titleMatch[1] || titleMatch[2] || titleMatch[3] || '').trim() : rest.replace(/^["']|["']$/g, '').trim();
      const canPreview = PREVIEW_LANGS.has(rawLang.toLowerCase());
      const openLabel = canPreview ? 'Preview' : 'Artefato';
      const titleAttr = title ? ` data-title="${esc(title)}"` : '';
      const lineCount = body.length;
      const collapsible = lineCount > 25;
      const linesMeta = `<span class="code-lines-count">${lineCount} ${lineCount === 1 ? 'linha' : 'linhas'}</span>`;
      const labelHtml = title
        ? `<span class="code-label"><span>${esc(rawLang || 'código')}</span><em class="code-title">${esc(title)}</em>${linesMeta}</span>`
        : `<span class="code-label"><span>${esc(rawLang || 'código')}</span>${linesMeta}</span>`;
      const foldBtn = collapsible ? `<button class="fold-code" type="button" aria-expanded="true">Recolher</button>` : '';
      const gutter = lineCount > 1
        ? `<span class="code-gutter" aria-hidden="true">${body.map((_, idx) => idx + 1).join('\n')}</span>`
        : '';
      out.push(`<pre class="code-editor${collapsible ? ' collapsible' : ''}" data-lang="${esc(rawLang)}"${titleAttr}><div class="code-head">${labelHtml}<div class="code-actions">${foldBtn}<button class="open-artifact${canPreview ? ' previewable' : ''}" type="button" title="Abrir no painel de artefatos">${openLabel}</button><button class="copy" type="button">Copiar</button></div></div><div class="code-body">${gutter}<code>${esc(body.join('\n'))}</code></div></pre>`);
    } else if (!line.trim()) {
      i++;
    } else if (/^#{1,6}\s/.test(line)) {
      const [, hashes, text] = line.match(/^(#{1,6})\s+(.*)$/);
      out.push(`<h${hashes.length}>${inline(text)}</h${hashes.length}>`);
      i++;
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      out.push('<hr>');
      i++;
    } else if (/^>/.test(line)) {
      const body = [];
      for (; i < lines.length && /^>/.test(lines[i]); i++) body.push(lines[i].replace(/^>\s?/, ''));
      out.push(`<blockquote>${render(body.join('\n'))}</blockquote>`);
    } else if (line.includes('|') && TABLE_SEP.test(lines[i + 1] || '')) {
      const head = cells(line);
      const rows = [];
      for (i += 2; i < lines.length && lines[i].includes('|') && lines[i].trim(); i++) rows.push(cells(lines[i]));
      out.push(`<div class="table"><table><thead><tr>${head.map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>${
        rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
    } else if (LIST.test(line)) {
      const base = line.match(LIST)[1].length;
      const ordered = /\d/.test(line.match(LIST)[2]);
      const items = [];
      for (; i < lines.length; i++) {
        const l = lines[i];
        const m = l.match(LIST);
        if (m && m[1].length <= base + 1) items.push([m[3]]);
        else if (l.trim() && (/^\s/.test(l) || !isBlockStart(l))) items.at(-1).push(l.replace(new RegExp(`^\\s{0,${base + 3}}`), ''));
        else if (!l.trim() && LIST.test(lines[i + 1] || '') && lines[i + 1].match(LIST)[1].length >= base) continue;
        else break;
      }
      const li = items.map(([first, ...rest]) => {
        const sub = rest.length ? render(rest.join('\n')) : '';
        return `<li>${inline(first)}${sub}</li>`;
      });
      out.push(ordered ? `<ol>${li.join('')}</ol>` : `<ul>${li.join('')}</ul>`);
    } else {
      const para = [];
      for (; i < lines.length && lines[i].trim() && !(para.length && isBlockStart(lines[i], lines[i + 1])); i++) para.push(lines[i]);
      out.push(`<p>${para.map(inline).join('<br>')}</p>`);
    }
    // Tabelas e listas consultam a linha seguinte. Ambas precisam estar completas.
    if (i + 2 < lines.length) {
      stable = out.length;
      start = i;
    }
  }
  let tail = lines.slice(start).join('\n');
  // O próximo fragmento pode completar um CRLF.
  if (String(src).endsWith('\r')) tail = tail.slice(0, -1) + '\r';
  return { blocks: out, stable, tail };
}
