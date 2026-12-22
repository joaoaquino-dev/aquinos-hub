// Prévia aproximada de .docx: lê o ZIP (OOXML) e converte texto, títulos, listas, tabelas, links e imagens em HTML.
// Nada é executado: macros e conteúdo ativo são ignorados, e todo texto passa por esc().
import { listZipEntries, readZipEntry } from './zip.js';
import { render } from '../public/md.js';

const esc = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const unxml = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&amp;/g, '&');
const attr = (xml, name) => xml.match(new RegExp(`${name}="([^"]*)"`))?.[1];
const MAX_BLOCKS = 4000;
const MAX_IMG = 2 * 1024 * 1024;
const IMG_MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif' };

function readPart(buf, entries, name) {
  const e = entries.find(x => x.name === name);
  return e ? readZipEntry(buf, e) : null;
}

function parseRels(xml) {
  const map = new Map();
  for (const m of (xml || '').matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attr(m[0], 'Id');
    if (id) map.set(id, { target: attr(m[0], 'Target') || '', external: /TargetMode="External"/.test(m[0]) });
  }
  return map;
}

// numId → true se a lista é numerada (decimal, letras...), false se for marcador.
function parseNumbering(xml) {
  const abstract = new Map();
  for (const m of (xml || '').matchAll(/<w:abstractNum\b[^>]*w:abstractNumId="(\d+)"[\s\S]*?<\/w:abstractNum>/g)) {
    const fmt = m[0].match(/<w:numFmt\b[^>]*w:val="([^"]*)"/)?.[1];
    abstract.set(m[1], !!fmt && fmt !== 'bullet');
  }
  const nums = new Map();
  for (const m of (xml || '').matchAll(/<w:num\b[^>]*w:numId="(\d+)"[^>]*>[\s\S]*?<w:abstractNumId w:val="(\d+)"/g)) nums.set(m[1], abstract.get(m[2]) ?? false);
  return nums;
}

const on = (rpr, tag) => {
  const m = rpr.match(new RegExp(`<w:${tag}(?:\\s[^>]*)?/?>`));
  return !!m && !/w:val="(0|false|none)"/.test(m[0]);
};

export function docxToHtml(buf) {
  const entries = listZipEntries(buf);
  const doc = readPart(buf, entries, 'word/document.xml');
  if (!doc) throw new Error('Não parece um arquivo .docx (sem word/document.xml)');
  const xml = doc.toString('utf8');
  const rels = parseRels(readPart(buf, entries, 'word/_rels/document.xml.rels')?.toString('utf8'));
  const numbering = parseNumbering(readPart(buf, entries, 'word/numbering.xml')?.toString('utf8'));
  const body = xml.match(/<w:body>([\s\S]*)<\/w:body>/)?.[1] || xml;

  const image = rid => {
    const rel = rels.get(rid);
    if (!rel || rel.external) return '';
    const name = `word/${rel.target.replace(/^\/?(word\/)?/, '')}`;
    const ext = name.split('.').pop().toLowerCase();
    const entry = entries.find(x => x.name === name);
    if (!entry || !IMG_MIME[ext] || entry.uncompSize > MAX_IMG) return '';
    return `<img alt="" src="data:${IMG_MIME[ext]};base64,${readZipEntry(buf, entry).toString('base64')}">`;
  };

  const runHtml = r => {
    const rpr = r.match(/<w:rPr>[\s\S]*?<\/w:rPr>/)?.[0] || '';
    let out = '';
    for (const t of r.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br\/>|<a:blip\b[^>]*r:embed="([^"]+)"/g)) {
      if (t[0].startsWith('<w:tab')) out += '&emsp;';
      else if (t[0].startsWith('<w:br')) out += '<br>';
      else if (t[2]) out += image(t[2]);
      else out += esc(unxml(t[1] || ''));
    }
    if (!out) return '';
    if (on(rpr, 'b')) out = `<strong>${out}</strong>`;
    if (on(rpr, 'i')) out = `<em>${out}</em>`;
    if (on(rpr, 'u')) out = `<u>${out}</u>`;
    return out;
  };

  const inlineHtml = p => {
    let out = '';
    for (const m of p.matchAll(/<w:hyperlink\b[^>]*>[\s\S]*?<\/w:hyperlink>|<w:r[ >][\s\S]*?<\/w:r>/g)) {
      if (m[0].startsWith('<w:hyperlink')) {
        const inner = [...m[0].matchAll(/<w:r[ >][\s\S]*?<\/w:r>/g)].map(r => runHtml(r[0])).join('');
        const href = rels.get(attr(m[0], 'r:id') || '')?.target || '';
        out += /^(https?:|mailto:)/i.test(href) ? `<a href="${esc(href)}" target="_blank" rel="noreferrer noopener">${inner}</a>` : inner;
      } else out += runHtml(m[0]);
    }
    return out;
  };

  const paragraph = p => {
    const ppr = p.match(/<w:pPr>[\s\S]*?<\/w:pPr>/)?.[0] || '';
    const style = attr(ppr.match(/<w:pStyle\b[^>]*>/)?.[0] || '', 'w:val') || '';
    const html = inlineHtml(p);
    const num = ppr.match(/<w:numId w:val="(\d+)"/)?.[1];
    if (num && num !== '0' && html) {
      const lvl = Number(ppr.match(/<w:ilvl w:val="(\d+)"/)?.[1] || 0);
      return { list: numbering.get(num) ? 'ol' : 'ul', html: `<li style="margin-left:${lvl * 1.4}em">${html}</li>` };
    }
    const h = style.match(/^Heading(\d)$/i)?.[1] || (/^Title$/i.test(style) ? '1' : null);
    if (h) return { html: `<h${Math.min(6, Number(h))}>${html}</h${Math.min(6, Number(h))}>` };
    if (!html) return { html: '' };
    const align = attr(ppr.match(/<w:jc\b[^>]*>/)?.[0] || '', 'w:val');
    const al = { center: 'center', right: 'right', both: 'justify' }[align];
    return { html: `<p${al ? ` style="text-align:${al}"` : ''}>${html}</p>` };
  };

  const table = t => {
    const rows = [...t.matchAll(/<w:tr[ >][\s\S]*?<\/w:tr>/g)].map(tr => {
      const cells = [...tr[0].matchAll(/<w:tc>[\s\S]*?<\/w:tc>/g)].map(tc => {
        const span = Number(attr(tc[0].match(/<w:gridSpan\b[^>]*>/)?.[0] || '', 'w:val') || 1);
        const inner = [...tc[0].matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)].map(p => paragraph(p[0]).html).join('');
        return `<td${span > 1 ? ` colspan="${span}"` : ''}>${inner}</td>`;
      });
      return `<tr>${cells.join('')}</tr>`;
    });
    return `<table>${rows.join('')}</table>`;
  };

  const out = [];
  let openList = null, count = 0, truncated = false;
  const closeList = () => { if (openList) { out.push(`</${openList}>`); openList = null; } };
  for (const m of body.matchAll(/<w:tbl>[\s\S]*?<\/w:tbl>|<w:p[ >][\s\S]*?<\/w:p>/g)) {
    if (++count > MAX_BLOCKS) { truncated = true; break; }
    if (m[0].startsWith('<w:tbl>')) { closeList(); out.push(table(m[0])); continue; }
    const r = paragraph(m[0]);
    if (r.list) {
      if (openList !== r.list) { closeList(); out.push(`<${r.list}>`); openList = r.list; }
      out.push(r.html);
    } else { closeList(); if (r.html) out.push(r.html); }
  }
  closeList();
  if (truncated) out.push('<p><em>Prévia cortada: o documento tem mais conteúdo.</em></p>');
  return out.join('\n');
}

export function docxPage(buf, name = 'documento.docx') {
  let content;
  try { content = docxToHtml(buf); } catch (e) { return errorPage(`Não foi possível abrir ${name}: ${e.message}`); }
  return `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>${esc(name)}</title><style>
body{margin:0;background:#2a2a2a;font:15px/1.5 Calibri,Segoe UI,Arial,sans-serif;color:#1a1a1a}
.note{background:#1d1d1d;color:#bbb;font:12px Segoe UI,sans-serif;padding:8px 16px;position:sticky;top:0}
.page{background:#fff;max-width:820px;margin:16px auto;padding:48px 56px;box-shadow:0 2px 12px #0006;overflow-wrap:anywhere}
h1,h2,h3,h4{line-height:1.25;margin:1.1em 0 .4em}h1{font-size:1.7em}h2{font-size:1.35em}h3{font-size:1.15em}
p{margin:.4em 0}ul,ol{margin:.4em 0;padding-left:1.6em}table{border-collapse:collapse;width:100%;margin:.6em 0}
td{border:1px solid #bbb;padding:4px 8px;vertical-align:top}img{max-width:100%}a{color:#0b5cad}
</style><div class="note">Prévia aproximada do DOCX (texto, listas, tabelas, links e imagens). O arquivo original não foi alterado.</div>
<div class="page">${content || '<p><em>Documento sem texto.</em></p>'}</div></html>`;
}

export function errorPage(message) {
  return `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><style>body{font:14px Segoe UI,sans-serif;background:#161616;color:#ddd;display:grid;place-items:center;height:100vh;margin:0;text-align:center;padding:24px}</style><p>${esc(message)}</p></html>`;
}

// Prévia de texto no painel: .md vira página renderizada com alternador Visualizar/Código (só CSS, a página roda sem script); demais textos mostram o código.
export function textPage(name, text, markdown) {
  const code = `<pre class="src">${esc(text)}</pre>`;
  const style = `body{margin:0;font:15px/1.6 Segoe UI,sans-serif;color:#1d1d1f;background:#fff}
input{position:absolute;opacity:0;pointer-events:none}
nav{position:sticky;top:0;display:flex;gap:4px;padding:8px 16px;background:#fff;border-bottom:1px solid #e4e4e7}
nav label{padding:4px 12px;border-radius:6px;cursor:pointer;color:#52525b;font-size:13px}
#v:checked~nav label[for=v],#c:checked~nav label[for=c]{background:#eee;color:#111}
main{max-width:760px;margin:0 auto;padding:24px 28px 56px}
.view,.src{display:none}#v:checked~main .view,#c:checked~main .src{display:block}
.src{white-space:pre-wrap;word-break:break-word;font:13px/1.55 Consolas,monospace;margin:0}
h1,h2,h3{line-height:1.25}code{font-family:Consolas,monospace;background:#f1f1f3;padding:1px 5px;border-radius:4px;font-size:.9em}
pre{background:#f6f6f8;padding:12px 14px;border-radius:8px;overflow:auto}pre code{background:none;padding:0}
.code-actions,.gutter{display:none}table{border-collapse:collapse}td,th{border:1px solid #ddd;padding:4px 10px}blockquote{margin:0;padding-left:14px;border-left:3px solid #ddd;color:#555}img{max-width:100%}`;
  if (!markdown) return `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>${esc(name)}</title><style>${style}.src{display:block;padding:20px 24px}</style>${code}</html>`;
  return `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>${esc(name)}</title><style>${style}</style>
<input type="radio" name="m" id="v" checked><input type="radio" name="m" id="c">
<nav><label for="v">Visualizar</label><label for="c">Código</label></nav>
<main><div class="view">${render(text)}</div>${code}</main></html>`;
}
