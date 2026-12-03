// Extração, classificação e preview seguro (srcdoc) de artefatos em blocos de código.
import { render } from './md.js';

const LANG_ALIASES = {
  htm: 'html',
  md: 'markdown',
  js: 'javascript',
  mjs: 'javascript',
  ts: 'typescript',
  py: 'python',
  sh: 'bash',
  shell: 'bash',
  ps1: 'powershell',
  yml: 'yaml',
};

const EXT_MAP = {
  html: 'html',
  svg: 'svg',
  markdown: 'md',
  javascript: 'js',
  typescript: 'ts',
  css: 'css',
  json: 'json',
  python: 'py',
  java: 'java',
  sql: 'sql',
  bash: 'sh',
  powershell: 'ps1',
  xml: 'xml',
  yaml: 'yml',
  c: 'c',
  cpp: 'cpp',
  cs: 'cs',
  go: 'go',
  rust: 'rs',
};

const PREVIEWABLE = new Set(['html', 'svg', 'markdown']);
const FENCE_RE = /^\s*(```|~~~)\s*(.*)$/;

export function normalizeLang(raw = '') {
  const clean = String(raw || '').trim().toLowerCase().replace(/^language-/, '');
  return LANG_ALIASES[clean] || clean;
}

export function parseFenceInfo(raw = '') {
  const s = String(raw || '').trim();
  if (!s) return { lang: '', rawLang: '', title: '' };
  const m = s.match(/^([\w+#.-]+)(?:\s+(.*))?$/);
  if (!m) return { lang: '', rawLang: '', title: '' };
  const rawLang = m[1];
  const rest = (m[2] || '').trim();
  let title = '';
  if (rest) {
    const kv = rest.match(/(?:title|name|file)\s*=\s*(?:"([^"]+)"|'([^']+)'|(\S+))/i);
    if (kv) title = (kv[1] || kv[2] || kv[3] || '').trim();
    else title = rest.replace(/^["']|["']$/g, '').trim();
  }
  return { lang: normalizeLang(rawLang), rawLang, title };
}

export function isPreviewable(lang) {
  return PREVIEWABLE.has(normalizeLang(lang));
}

export function artifactExtension(lang) {
  const norm = normalizeLang(lang);
  return EXT_MAP[norm] || 'txt';
}

export function inferTitle(lang, code, explicitTitle = '', index = 1) {
  if (explicitTitle && explicitTitle.trim()) return explicitTitle.trim();
  const norm = normalizeLang(lang);
  const src = String(code || '');
  if (norm === 'html' || norm === 'svg') {
    const t = src.match(/<title[^>]*>([^<]{1,80})<\/title>/i);
    if (t && t[1].trim()) return t[1].trim();
  }
  if (norm === 'html') {
    const h = src.match(/<h1[^>]*>([^<]{1,80})<\/h1>/i);
    if (h && h[1].trim()) return h[1].trim();
  }
  if (norm === 'markdown') {
    const h = src.match(/^\s*#\s+(.{1,80})$/m);
    if (h && h[1].trim()) return h[1].replace(/[*_`#]/g, '').trim();
  }
  const label = norm ? norm.toUpperCase() : 'CÓDIGO';
  return `Artefato ${label} #${index}`;
}

export function artifactFilename(artifact) {
  const base = String(artifact?.title || 'artefato')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'artefato';
  const ext = artifactExtension(artifact?.lang);
  return base.endsWith(`.${ext}`) ? base : `${base}.${ext}`;
}

export function extractArtifactsFromText(src, startIndex = 0) {
  const lines = String(src || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  for (let i = 0; i < lines.length;) {
    const m = lines[i].match(FENCE_RE);
    if (!m) { i++; continue; }
    const marker = m[1];
    const info = parseFenceInfo(m[2]);
    const body = [];
    for (i++; i < lines.length && !lines[i].trim().startsWith(marker); i++) body.push(lines[i]);
    i++;
    const code = body.join('\n');
    if (!code.trim()) continue;
    const index = startIndex + out.length + 1;
    out.push({
      id: `art-${index}`,
      index,
      lang: info.lang || 'text',
      rawLang: info.rawLang || 'código',
      title: inferTitle(info.lang, code, info.title, index),
      code,
      previewable: isPreviewable(info.lang),
      ext: artifactExtension(info.lang),
    });
  }
  return out;
}

export function extractArtifactsFromMessages(messages = []) {
  const all = [];
  messages.forEach((msg, messageIndex) => {
    if (!msg || msg.role !== 'assistant' || !msg.content) return;
    const items = extractArtifactsFromText(msg.content, all.length);
    for (const item of items) {
      all.push({ ...item, messageIndex });
    }
  });
  return all;
}

export function buildPreviewSrcdoc(artifact, theme = 'dark') {
  const lang = normalizeLang(artifact?.lang);
  const code = String(artifact?.code || '');
  const dark = theme !== 'light';
  const bg = dark ? '#0b0f18' : '#ffffff';
  const fg = dark ? '#e5ecf6' : '#0f172a';
  const muted = dark ? '#8b97ad' : '#5b667a';
  const border = dark ? 'rgba(148,163,184,0.22)' : 'rgba(15,23,42,0.14)';
  const codeBg = dark ? '#111827' : '#f1f5f9';
  const accent = dark ? '#2dd4bf' : '#0d9488';

  if (lang === 'html') {
    if (/<!doctype\s+html|<html[\s>]/i.test(code)) return code;
    return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  *, *::before, *::after { box-sizing: border-box; }
  html, body { margin: 0; padding: 16px; min-height: 100%; background: ${bg}; color: ${fg}; font: 15px/1.6 "Segoe UI", system-ui, sans-serif; }
  a { color: ${accent}; }
</style>
</head>
<body>
${code}
</body>
</html>`;
  }

  if (lang === 'svg') {
    const grid = dark ? 'rgba(148,163,184,0.08)' : 'rgba(15,23,42,0.06)';
    return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<style>
  html, body {
    margin: 0; height: 100%; display: grid; place-items: center; padding: 20px; box-sizing: border-box;
    background-color: ${bg};
    background-image: radial-gradient(${grid} 1px, transparent 1px);
    background-size: 16px 16px;
    color: ${fg};
  }
  svg { max-width: 100%; max-height: 100%; height: auto; }
</style>
</head>
<body>${code}</body>
</html>`;
  }

  if (lang === 'markdown') {
    const html = render(code);
    return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0 auto; max-width: 740px; padding: 24px 28px 40px;
    background: ${bg}; color: ${fg};
    font: 15px/1.68 "Segoe UI", system-ui, sans-serif;
  }
  h1, h2, h3 { line-height: 1.3; margin: 1.2em 0 .5em; }
  h1 { font-size: 1.65em; border-bottom: 1px solid ${border}; padding-bottom: .3em; }
  p, ul, ol, blockquote, pre, table { margin: .8em 0; }
  a { color: ${accent}; }
  code { font-family: "Cascadia Code", Consolas, monospace; font-size: .9em; background: ${codeBg}; padding: 2px 5px; border-radius: 5px; }
  pre { background: ${codeBg}; border: 1px solid ${border}; border-radius: 10px; overflow: hidden; }
  pre code { display: block; padding: 12px 14px; overflow-x: auto; background: none; }
  .code-head { display: flex; justify-content: space-between; padding: 6px 12px; border-bottom: 1px solid ${border}; font-size: 12px; color: ${muted}; }
  .code-head button { display: none; }
  blockquote { border-left: 3px solid ${accent}; margin-left: 0; padding: 2px 0 2px 14px; color: ${muted}; }
  table { border-collapse: collapse; width: 100%; font-size: 14px; }
  th, td { border: 1px solid ${border}; padding: 7px 11px; text-align: left; }
  th { background: ${codeBg}; }
  hr { border: 0; border-top: 1px solid ${border}; margin: 1.4em 0; }
</style>
</head>
<body>${html}</body>
</html>`;
  }

  return '';
}
