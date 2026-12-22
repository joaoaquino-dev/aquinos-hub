import { readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, parse, resolve, sep } from 'node:path';

const SYSTEM_SKIP = new Set(['$recycle.bin', 'system volume information', 'recovery', 'config.msi']);

const isDir = async p => (await stat(p).catch(() => null))?.isDirectory() ?? false;

// Normaliza caminhos colados pelo usuário (aspas, barra normal, "C:" sem barra) e rejeita entradas perigosas.
export function sanitizePath(raw) {
  if (typeof raw !== 'string') return null;
  let p = raw.trim().replace(/^["']|["']$/g, '').trim();
  if (!p || p.includes('\0')) return null;
  if (/^\\\\[.?]\\/.test(p)) return null; // bloqueia caminhos de dispositivo do Windows (\\.\, \\?\)
  if (/^[a-zA-Z]:$/.test(p)) p += '\\';
  if (!isAbsolute(p)) return null;
  return resolve(p);
}

// Raiz do disco (C:\ ou /) nunca é uma pasta de projeto: o agente rodaria com cwd na máquina inteira.
export const isDriveRoot = p => typeof p === 'string' && resolve(p) === parse(resolve(p)).root;

export function buildBreadcrumbs(dirPath) {
  const { root } = parse(dirPath);
  const crumbs = [{ name: root, path: root }];
  const rest = dirPath.slice(root.length).split(/[\\/]+/).filter(Boolean);
  let acc = root;
  for (const part of rest) {
    acc = join(acc, part);
    crumbs.push({ name: part, path: acc });
  }
  return crumbs;
}

async function firstExisting(candidates) {
  for (const c of candidates) {
    if (c && await isDir(c)) return resolve(c);
  }
  return null;
}

let drivesCache = { at: 0, list: [] };
export async function listDrives() {
  if (Date.now() - drivesCache.at < 15_000 && drivesCache.list.length) return drivesCache.list;
  if (process.platform !== 'win32') return [{ name: '/', path: '/' }];
  const letters = Array.from({ length: 26 }, (_, i) => `${String.fromCharCode(65 + i)}:\\`);
  const found = await Promise.all(letters.map(async d => (await isDir(d) ? { name: d, path: d } : null)));
  const list = found.filter(Boolean);
  drivesCache = { at: Date.now(), list };
  return list;
}

export async function getShortcuts() {
  const home = homedir();
  const defs = [
    { id: 'desktop', name: 'Área de trabalho', icon: 'desktop', candidates: [join(home, 'OneDrive', 'Desktop'), join(home, 'OneDrive', 'Área de Trabalho'), join(home, 'Desktop')] },
    { id: 'documents', name: 'Documentos', icon: 'docs', candidates: [join(home, 'OneDrive', 'Documentos'), join(home, 'OneDrive', 'Documents'), join(home, 'Documentos'), join(home, 'Documents')] },
    { id: 'downloads', name: 'Downloads', icon: 'download', candidates: [join(home, 'Downloads')] },
    { id: 'dev', name: 'C:\\dev', icon: 'code', candidates: ['C:\\dev'] },
  ];
  const resolved = await Promise.all(defs.map(async d => {
    const path = await firstExisting(d.candidates);
    return path ? { id: d.id, name: d.name, icon: d.icon, path } : null;
  }));
  return resolved.filter(Boolean);
}

export async function defaultStartPath() {
  return (await firstExisting(['C:\\dev', homedir()])) || resolve(sep);
}

// Lista SOMENTE subpastas de um diretório validado (nunca retorna arquivos nem conteúdo).
export async function listFolders(rawPath, { includeRoots = false } = {}) {
  let target;
  if (rawPath == null || String(rawPath).trim() === '') {
    target = await defaultStartPath();
  } else {
    target = sanitizePath(String(rawPath));
    if (!target) return { ok: false, status: 400, error: 'caminho inválido' };
  }

  let info;
  try {
    info = await stat(target);
  } catch (err) {
    if (err?.code === 'EACCES' || err?.code === 'EPERM') return { ok: false, status: 403, error: 'sem permissão para abrir esta pasta' };
    return { ok: false, status: 404, error: 'pasta não encontrada' };
  }
  if (!info.isDirectory()) return { ok: false, status: 400, error: 'o caminho não é uma pasta' };

  let entries;
  try {
    entries = await readdir(target, { withFileTypes: true });
  } catch (err) {
    if (err?.code === 'EACCES' || err?.code === 'EPERM') return { ok: false, status: 403, error: 'sem permissão para listar esta pasta' };
    return { ok: false, status: 500, error: 'não consegui ler esta pasta' };
  }

  const folders = [];
  for (const entry of entries) {
    if (SYSTEM_SKIP.has(entry.name.toLowerCase())) continue;
    const full = join(target, entry.name);
    let dir = entry.isDirectory();
    if (!dir && entry.isSymbolicLink()) dir = await isDir(full);
    if (!dir) continue;
    folders.push({ name: entry.name, path: full, hidden: entry.name.startsWith('.') });
  }

  folders.sort((a, b) => {
    if (a.hidden !== b.hidden) return a.hidden ? 1 : -1;
    return a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base', numeric: true });
  });

  const parentDir = dirname(target);
  const data = {
    path: target,
    parent: parentDir === target ? null : parentDir,
    breadcrumbs: buildBreadcrumbs(target),
    folders,
  };

  if (includeRoots) {
    const [shortcuts, drives] = await Promise.all([getShortcuts(), listDrives()]);
    data.shortcuts = shortcuts;
    data.drives = drives;
  }

  return { ok: true, status: 200, data };
}

const FILE_SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', '.next', 'target', 'coverage', '.cache', '__pycache__', 'venv', '.venv', 'data']);

export async function listProjectFiles(rootDir, query = '', limit = 30) {
  const root = sanitizePath(rootDir);
  if (!root || !(await isDir(root))) return [];
  const q = String(query || '').trim().toLowerCase().replace(/\\/g, '/');
  const found = [];
  const queue = [{ dir: root, rel: '', depth: 0 }];
  let scanned = 0;

  while (queue.length && scanned < 800) {
    const { dir, rel, depth } = queue.shift();
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (scanned >= 800) break;
      const name = e.name;
      if (e.isDirectory()) {
        if (depth < 4 && !FILE_SKIP_DIRS.has(name.toLowerCase()) && !SYSTEM_SKIP.has(name.toLowerCase())) {
          queue.push({ dir: join(dir, name), rel: rel ? `${rel}/${name}` : name, depth: depth + 1 });
        }
        continue;
      }
      if (!e.isFile()) continue;
      scanned++;
      const relPath = rel ? `${rel}/${name}` : name;
      const low = relPath.toLowerCase();
      if (!q || low.includes(q)) {
        const baseLow = name.toLowerCase();
        const score = !q ? 0 : baseLow.startsWith(q) ? 3 : baseLow.includes(q) ? 2 : 1;
        found.push({ path: relPath, name, score });
      }
    }
  }
  found.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path, 'pt-BR', { sensitivity: 'base' }));
  return found.slice(0, limit).map(({ path, name }) => ({ path, name }));
}
