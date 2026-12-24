// Arquivos locais que o usuário pode visualizar no app. O caminho dito pelo modelo nunca autoriza nada sozinho:
// só entram arquivos escritos por ferramenta da conversa, gerados durante a resposta (producedFiles) ou confirmados pelo usuário (ver server.js).
import { statSync, realpathSync } from 'node:fs';
import { extname, isAbsolute, resolve, sep, basename, relative, dirname } from 'node:path';

export const FILE_TYPES = {
  '.docx': { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', kind: 'docx' },
  '.pdf': { mime: 'application/pdf', kind: 'pdf' },
  '.txt': { mime: 'text/plain; charset=utf-8', kind: 'text' },
  '.log': { mime: 'text/plain; charset=utf-8', kind: 'text' },
  '.md': { mime: 'text/plain; charset=utf-8', kind: 'text' },
  '.csv': { mime: 'text/plain; charset=utf-8', kind: 'text' },
  '.json': { mime: 'text/plain; charset=utf-8', kind: 'text' },
  '.html': { mime: 'text/html; charset=utf-8', kind: 'html' },
  '.htm': { mime: 'text/html; charset=utf-8', kind: 'html' },
  '.svg': { mime: 'image/svg+xml', kind: 'image' },
  '.png': { mime: 'image/png', kind: 'image' },
  '.jpg': { mime: 'image/jpeg', kind: 'image' },
  '.jpeg': { mime: 'image/jpeg', kind: 'image' },
  '.webp': { mime: 'image/webp', kind: 'image' },
  '.gif': { mime: 'image/gif', kind: 'image' },
  '.mp4': { mime: 'video/mp4', kind: 'video' },
  '.webm': { mime: 'video/webm', kind: 'video' },
};
export const MAX_FILE_BYTES = 50 * 1024 * 1024;
const SENSITIVE_SEGMENTS = new Set(['.ssh', '.aws', '.gnupg', '.kube']);

// Chave de comparação: o mesmo arquivo escrito com / ou \ e com maiúsculas diferentes é um só.
export const pathKey = p => String(p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

// Pega o caminho absoluto que uma ferramenta de escrita informou (Claude, Antigravity e Codex usam nomes diferentes).
export function writtenPathFromTool(ev) {
  if (!ev || !/write|create|edit|patch|replace/i.test(ev.name || '')) return null;
  const i = ev.input || {};
  const p = [i.file_path, i.path, i.AbsolutePath, i.TargetFile, i.notebook_path].find(v => typeof v === 'string' && isAbsolute(v));
  return p || null;
}

// Link Markdown que aponta para disco local: "C:/a%20b/c.txt", "C:\a\c.txt" ou "file:///C:/a/c.txt".
export function localPathFromHref(href) {
  let s = String(href || '').trim();
  s = s.replace(/^file:\/\/\//i, '');
  try { s = decodeURIComponent(s); } catch { /* mantém o texto cru */ }
  return /^[a-zA-Z]:[\\/]/.test(s) ? s : null;
}

export function checkViewable(rawPath) {
  const p = String(rawPath || '');
  if (!isAbsolute(p)) return { ok: false, status: 400, error: 'caminho precisa ser absoluto' };
  const asked = resolve(p);
  let full = asked; // daqui em diante vale o destino real: link simbólico com nome inocente não escapa das checagens
  try { full = realpathSync(asked); } catch { /* não existe: o statSync abaixo responde */ }
  const ext = extname(full).toLowerCase();
  const type = FILE_TYPES[ext];
  if (!type) return { ok: false, status: 415, error: `tipo ${ext || 'sem extensão'} não é visualizável` };
  if ([asked, full].some(p => p.toLowerCase().split(sep).some(x => SENSITIVE_SEGMENTS.has(x)) || basename(p).toLowerCase().startsWith('.env'))) {
    return { ok: false, status: 403, error: 'arquivo sensível' };
  }
  let st;
  try { st = statSync(full); } catch { return { ok: false, status: 404, error: 'arquivo não encontrado (movido ou excluído)', full, ext, type }; }
  if (!st.isFile()) return { ok: false, status: 400, error: 'não é um arquivo' };
  if (st.size > MAX_FILE_BYTES) return { ok: false, status: 413, error: 'arquivo maior que 50 MB' };
  return { ok: true, full, ext, type, size: st.size, mtimeMs: st.mtimeMs, birthtimeMs: st.birthtimeMs };
}

// Nome solto ("arte.png") que o agente citou: procura nas pastas dadas, na ordem; sem achar, fica na última (o erro mostra onde procurou).
export function resolveRelative(rel, dirs) {
  const cands = [...new Set(dirs.filter(Boolean))].map(d => resolve(d, rel));
  return cands.find(p => { try { return statSync(p).isFile(); } catch { return false; } }) || cands.at(-1) || null;
}

const EXTS = Object.keys(FILE_TYPES).map(e => e.slice(1)).join('|');
const QUOTED = /[`"']([^`"'\n<>|*?]{2,260})[`"']/g;
const BARE = /[^\s`"'<>|*?(){}[\]=;,]+/g;
const IS_FILE = new RegExp(`\\.(?:${EXTS})$`, 'i');
const IS_ABS = /^[a-zA-Z]:[\\/]/;

// Caminhos citados num texto: entre aspas/crases (aceita espaço) ou soltos; "/c/dev" (Git Bash) vira "c:/dev".
function pathsIn(text) {
  const raw = [...[...text.matchAll(QUOTED)].map(m => m[1]), ...(text.match(BARE) || [])];
  return [...new Set(raw.map(p => (localPathFromHref(p) || p).replace(/^\/([a-zA-Z])\//, '$1:/').replace(/[.:]+$/, '').trim()))];
}
const stringsOf = v => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(stringsOf) : []);

// Arquivos que uma resposta produziu por qualquer meio (script, Bash, outra IA). O texto só indica candidatos;
// quem autoriza é o disco: o arquivo precisa ter sido criado ou alterado entre `from` e `to` (ms), durante a resposta.
export function producedFiles({ text = '', tools = [], cwd, from, to }) {
  const said = pathsIn(text);
  const used = [...tools].reverse().flatMap(t => pathsIn([...stringsOf(t.input), String(t.output || '')].join('\n')));
  const all = [...new Set([...said, ...used])];
  // shortcut: 60 pastas e 40 nomes por resposta, para a checagem no disco não pesar; subir se faltar arquivo em resposta enorme.
  const dirs = [...new Set([...all.filter(p => IS_ABS.test(p)).map(p => (IS_FILE.test(p) ? dirname(p) : p)), cwd,
    ...all.filter(p => !IS_ABS.test(p) && IS_FILE.test(p) && /[\\/]/.test(p)).map(p => resolve(cwd, dirname(p)))].map(d => resolve(d)))].slice(0, 60);
  const fresh = p => {
    const c = checkViewable(p);
    return c.ok && [c.mtimeMs, c.birthtimeMs].some(ms => ms >= from - 2000 && ms <= to + 2000); // o banco guarda só segundos
  };
  const find = names => [...new Set(names.filter(p => IS_FILE.test(p)).slice(0, 40)
    .map(p => (IS_ABS.test(p) ? [resolve(p)] : dirs.map(d => resolve(d, p))).find(fresh)).filter(Boolean))];
  const cited = find(said);
  const isMedia = p => ['image', 'video', 'pdf', 'docx'].includes(FILE_TYPES[extname(p).toLowerCase()]?.kind);
  // Resposta que não cita nenhuma mídia: mostra a que ela gerou (se citou, rascunhos e miniaturas ficam de fora).
  return cited.some(isMedia) ? cited : [...new Set([...cited, ...find(used.filter(isMedia))])];
}

// Arquivo que o agente pode anexar num formulário: só documentos e imagens de dentro da pasta do projeto (links simbólicos resolvidos).
export const UPLOAD_EXTS = new Set([...Object.keys(FILE_TYPES), '.doc', '.odt', '.rtf']);
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
export function checkUploadable(rawPath, root) {
  const p = String(rawPath || '');
  if (!isAbsolute(p)) return { ok: false, error: 'caminho precisa ser absoluto' };
  let full, base;
  try { full = realpathSync(resolve(p)); } catch { return { ok: false, error: 'arquivo não encontrado' }; }
  try { base = realpathSync(resolve(root)); } catch { return { ok: false, error: 'pasta do projeto não encontrada' }; }
  const rel = relative(base, full);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return { ok: false, error: 'o arquivo precisa estar dentro da pasta do projeto' };
  const ext = extname(full).toLowerCase();
  if (!UPLOAD_EXTS.has(ext)) return { ok: false, error: 'tipo ' + (ext || 'sem extensão') + ' não pode ser anexado' };
  if (full.split(sep).some(x => SENSITIVE_SEGMENTS.has(x.toLowerCase())) || basename(full).toLowerCase().startsWith('.env')) return { ok: false, error: 'arquivo sensível' };
  const st = statSync(full);
  if (!st.isFile()) return { ok: false, error: 'não é um arquivo' };
  if (st.size > MAX_UPLOAD_BYTES) return { ok: false, error: 'arquivo maior que 25 MB' };
  return { ok: true, full, name: basename(full), size: st.size };
}
