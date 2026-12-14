// Radar do repositório (treemap), alterações da sessão com revert por arquivo e procedência por linha (git blame).
import { execFile } from 'node:child_process';
import { statSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getGitStatus, safeRelativePath } from './git.js';

function runGit(cwd, args, timeout = 8000) {
  return new Promise((res, rej) => {
    execFile('git', args, { cwd, windowsHide: true, timeout, maxBuffer: 6 << 20 }, (err, stdout, stderr) => {
      if (err) rej(new Error((stderr || err.message || '').trim()));
      else res(stdout);
    });
  });
}

export async function getRepoTree(cwd) {
  if (!cwd) return { isRepo: false, files: [] };
  try {
    const out = await runGit(cwd, ['ls-files']);
    const list = out.split(/\r?\n/).filter(Boolean).slice(0, 400);
    const files = list.map(path => {
      let size = 400;
      try { size = Math.max(120, statSync(resolve(cwd, path)).size); } catch {}
      const parts = path.split('/');
      const dir = parts.length > 1 ? parts[0] : '(raiz)';
      return { path, dir, size };
    });
    return { isRepo: true, files };
  } catch {
    return { isRepo: false, files: [] };
  }
}

export async function getSessionChanges(cwd) {
  const st = await getGitStatus(cwd);
  if (!st.isRepo) return { isRepo: false, branch: '', files: [] };
  const statsMap = new Map();
  try {
    const numstat = await runGit(cwd, ['diff', 'HEAD', '--numstat']).catch(() =>
      runGit(cwd, ['diff', '--numstat']).catch(() => ''),
    );
    for (const line of numstat.split(/\r?\n/)) {
      const m = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(line);
      if (!m) continue;
      statsMap.set(m[3].trim(), {
        added: m[1] === '-' ? 0 : Number(m[1]),
        removed: m[2] === '-' ? 0 : Number(m[2]),
      });
    }
  } catch {}
  const files = st.files.map(f => ({
    ...f,
    added: statsMap.get(f.path)?.added || 0,
    removed: statsMap.get(f.path)?.removed || 0,
  }));
  return { isRepo: true, branch: st.branch, files };
}

export async function revertProjectFile(cwd, filePath) {
  const rel = safeRelativePath(cwd, filePath);
  if (!rel) return { ok: false, error: 'caminho inválido' };
  try {
    await runGit(cwd, ['checkout', '--', rel]);
    return { ok: true, path: rel };
  } catch (err) {
    return { ok: false, error: err.message || 'falha ao reverter arquivo' };
  }
}

export function parseGitBlamePorcelain(output = '') {
  const lines = String(output || '').split(/\r?\n/);
  const result = [];
  const metaBySha = new Map();
  let curSha = null;
  let curLine = 0;

  for (const raw of lines) {
    const head = /^([0-9a-f]{40})\s+\d+\s+(\d+)/.exec(raw);
    if (head) {
      curSha = head[1];
      curLine = Number(head[2]);
      if (!metaBySha.has(curSha)) metaBySha.set(curSha, { author: '', summary: '', time: 0 });
      continue;
    }
    if (!curSha) continue;
    if (raw.startsWith('author ')) metaBySha.get(curSha).author = raw.slice(7).trim();
    else if (raw.startsWith('author-time ')) metaBySha.get(curSha).time = Number(raw.slice(12).trim()) || 0;
    else if (raw.startsWith('summary ')) metaBySha.get(curSha).summary = raw.slice(8).trim();
    else if (raw.startsWith('\t')) {
      const meta = metaBySha.get(curSha) || {};
      result.push({
        line: curLine,
        commit: curSha.slice(0, 7),
        author: meta.author || 'local',
        summary: meta.summary || '',
        text: raw.slice(1),
      });
    }
  }
  return result;
}

export async function getFileProvenance(cwd, filePath, agentEdits = []) {
  const rel = safeRelativePath(cwd, filePath);
  if (!rel) throw new Error('caminho inválido');
  let blamed = [];
  try {
    const out = await runGit(cwd, ['blame', '--porcelain', '--', rel], 10_000);
    blamed = parseGitBlamePorcelain(out);
  } catch {
    // Arquivo ainda não comitado: lê direto do disco
    const content = readFileSync(resolve(cwd, rel), 'utf8');
    blamed = content.split(/\r?\n/).map((text, i) => ({
      line: i + 1,
      commit: '0000000',
      author: 'Não comitado',
      summary: 'Alteração local',
      text,
    }));
  }

  // Cruza linhas com edições feitas por agentes (new_string/content) para marcar procedência
  const editsNorm = agentEdits.map(e => ({
    ...e,
    snippets: (e.snippets || []).map(s => String(s).trim()).filter(s => s.length >= 6),
  }));

  return blamed.slice(0, 400).map(row => {
    const trimmed = row.text.trim();
    let agent = null;
    if (trimmed.length >= 6) {
      for (const ed of editsNorm) {
        if (ed.snippets.some(s => s.includes(trimmed))) {
          agent = { model: ed.model, convId: ed.convId, title: ed.title, prompt: ed.prompt };
          break;
        }
      }
    }
    if (!agent && row.commit === '0000000' && editsNorm[0]) {
      agent = { model: editsNorm[0].model, convId: editsNorm[0].convId, title: editsNorm[0].title, prompt: editsNorm[0].prompt };
    }
    return { ...row, agent };
  });
}
