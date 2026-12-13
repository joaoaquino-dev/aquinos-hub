import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { FONTE, sincronizar } from '../scripts/sync-perfil.js';

const SECTION_RE = /^##\s+Aprendizados\s*$/i;
const NEXT_HEADING_RE = /^##\s+/;

export function parseLearnings(md = '') {
  const lines = String(md || '').split(/\r?\n/);
  const headIdx = lines.findIndex(l => SECTION_RE.test(l.trim()));
  if (headIdx < 0) return { items: [], found: false };
  let endIdx = lines.length;
  for (let i = headIdx + 1; i < lines.length; i++) {
    if (NEXT_HEADING_RE.test(lines[i])) { endIdx = i; break; }
  }
  const items = [];
  for (let i = headIdx + 1; i < endIdx; i++) {
    const m = /^\s*[-*]\s+(.+?)\s*$/.exec(lines[i]);
    if (m && m[1].trim()) items.push(m[1].trim());
  }
  return { items, found: true };
}

export function replaceLearnings(md = '', rawItems = []) {
  const eol = String(md || '').includes('\r\n') ? '\r\n' : '\n';
  const items = rawItems.map(s => String(s || '').replace(/\r?\n/g, ' ').trim()).filter(Boolean).slice(0, 100);
  const lines = String(md || '').split(/\r?\n/);
  const headIdx = lines.findIndex(l => SECTION_RE.test(l.trim()));
  const bulletLines = items.map(t => `- ${t}`);

  if (headIdx < 0) {
    const base = String(md || '').trimEnd();
    const block = ['## Aprendizados', ...bulletLines].join(eol);
    return `${base ? `${base}${eol}${eol}` : ''}${block}${eol}`;
  }

  let endIdx = lines.length;
  for (let i = headIdx + 1; i < lines.length; i++) {
    if (NEXT_HEADING_RE.test(lines[i])) { endIdx = i; break; }
  }

  // Preserva comentários HTML imediatamente após o cabeçalho ## Aprendizados
  const preservedComments = [];
  for (let i = headIdx + 1; i < endIdx; i++) {
    if (/^\s*<!--.*-->\s*$/.test(lines[i])) preservedComments.push(lines[i]);
  }

  const before = lines.slice(0, headIdx + 1);
  const after = lines.slice(endIdx);
  const middle = [...preservedComments, ...bulletLines];
  if (after.length && middle.length) middle.push('');
  return [...before, ...middle, ...after].join(eol).replace(/\r?\n*$/, eol);
}

export function readProfile({ file = FONTE, checkFn = () => sincronizar({ somenteChecar: true }) } = {}) {
  if (!existsSync(file)) {
    return { exists: false, path: file, content: '', learnings: [], outOfSync: [] };
  }
  const content = readFileSync(file, 'utf8');
  const { items } = parseLearnings(content);
  let outOfSync = [];
  try { outOfSync = checkFn(); } catch {}
  return { exists: true, path: file, content, learnings: items, outOfSync };
}

export function saveLearnings(items, { file = FONTE, syncFn = () => sincronizar() } = {}) {
  if (!Array.isArray(items)) throw new Error('lista de aprendizados inválida');
  const current = existsSync(file) ? readFileSync(file, 'utf8') : '# Perfil\n\n## Aprendizados\n';
  const next = replaceLearnings(current, items);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, next, 'utf8');
  const updatedTargets = syncFn();
  return { learnings: parseLearnings(next).items, content: next, updatedTargets, outOfSync: [] };
}

export function saveFullProfile(content, { file = FONTE, syncFn = () => sincronizar() } = {}) {
  if (typeof content !== 'string' || !content.trim()) throw new Error('conteúdo do perfil vazio');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
  const updatedTargets = syncFn();
  return { learnings: parseLearnings(content).items, content, updatedTargets, outOfSync: [] };
}

export function syncProfileNow({ syncFn = () => sincronizar() } = {}) {
  const updatedTargets = syncFn();
  return { updatedTargets, outOfSync: [] };
}
