import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve, relative, isAbsolute } from 'node:path';

const MAX_DIFF_CHARS = 150_000;

function runGit(cwd, args, timeout = 6000) {
  return new Promise((resolvePromise, reject) => {
    execFile('git', args, { cwd, windowsHide: true, timeout, maxBuffer: 4 << 20 }, (err, stdout, stderr) => {
      if (err) {
        const msg = (stderr || err.message || '').trim();
        reject(Object.assign(new Error(msg), { code: err.code }));
      } else {
        resolvePromise(stdout);
      }
    });
  });
}

function statusKind(xy) {
  const x = xy[0] || ' ', y = xy[1] || ' ';
  if (xy === '??') return 'untracked';
  if (x === 'U' || y === 'U' || xy === 'AA' || xy === 'DD') return 'conflict';
  if (x === 'R' || y === 'R') return 'renamed';
  if (x === 'D' || y === 'D') return 'deleted';
  if (x === 'A') return 'added';
  return 'modified';
}

export function parseGitStatus(output = '') {
  const lines = String(output || '').split(/\r?\n/).filter(Boolean);
  let branch = '', upstream = '', ahead = 0, behind = 0;
  const files = [];
  let staged = 0, unstaged = 0, untracked = 0;

  for (const line of lines) {
    if (line.startsWith('## ')) {
      const head = line.slice(3).trim();
      const noCommits = /^No commits yet on (.+)$/.exec(head);
      if (noCommits) {
        branch = noCommits[1].trim();
        continue;
      }
      const m = /^([^.\s]+(?:\s+\([^)]+\))?)(?:\.\.\.([^\s]+))?(?:\s+\[([^\]]+)\])?/.exec(head);
      if (m) {
        branch = m[1].trim();
        upstream = m[2] || '';
        const info = m[3] || '';
        ahead = Number(/ahead (\d+)/.exec(info)?.[1] || 0);
        behind = Number(/behind (\d+)/.exec(info)?.[1] || 0);
      } else {
        branch = head;
      }
      continue;
    }
    if (line.length < 4) continue;
    const xy = line.slice(0, 2);
    let path = line.slice(3).trim();
    // Remove aspas se git escapou o caminho e pega destino em rename ("a -> b")
    if (path.includes(' -> ')) path = path.split(' -> ').pop();
    if (path.startsWith('"') && path.endsWith('"')) path = path.slice(1, -1);
    const x = xy[0], y = xy[1];
    if (xy === '??') untracked++;
    else {
      if (x !== ' ' && x !== '?') staged++;
      if (y !== ' ' && y !== '?') unstaged++;
    }
    files.push({ code: xy, status: statusKind(xy), path });
  }

  return {
    isRepo: true,
    branch: branch || 'HEAD',
    upstream,
    ahead,
    behind,
    dirtyCount: files.length,
    staged,
    unstaged,
    untracked,
    files,
  };
}

export async function getGitStatus(cwd) {
  if (!cwd) return { isRepo: false };
  try {
    const out = await runGit(cwd, ['status', '--porcelain=v1', '-b', '-uall']);
    return parseGitStatus(out);
  } catch {
    return { isRepo: false };
  }
}

export function safeRelativePath(cwd, filePath) {
  if (!filePath || typeof filePath !== 'string') return null;
  const full = resolve(cwd, filePath);
  const rel = relative(cwd, full);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null;
  return rel.replaceAll('\\', '/');
}

export async function getGitDiff(cwd, filePath = '') {
  if (!cwd) return { diff: '', truncated: false };
  const rel = filePath ? safeRelativePath(cwd, filePath) : null;
  if (filePath && !rel) throw new Error('caminho inválido');

  const pathArgs = rel ? ['--', rel] : [];
  let diff = '';
  try {
    diff = await runGit(cwd, ['diff', 'HEAD', '--no-color', ...pathArgs], 10_000);
  } catch {
    // Repositório sem commits (HEAD inexistente): combina unstaged + staged
    const a = await runGit(cwd, ['diff', '--no-color', ...pathArgs], 10_000).catch(() => '');
    const b = await runGit(cwd, ['diff', '--cached', '--no-color', ...pathArgs], 10_000).catch(() => '');
    diff = [b, a].filter(Boolean).join('\n');
  }

  // Se pediram um arquivo específico e o diff veio vazio, pode ser untracked: mostra prévia como adição.
  if (!diff.trim() && rel) {
    try {
      const buf = await readFile(resolve(cwd, rel));
      if (buf.includes(0)) {
        diff = `--- /dev/null\n+++ b/${rel}\n(arquivo binário, ${buf.length} bytes)`;
      } else {
        const text = buf.subarray(0, 32_000).toString('utf8');
        const body = text.split(/\r?\n/).map(l => `+${l}`).join('\n');
        diff = `--- /dev/null\n+++ b/${rel}\n@@ -0,0 +1,${text.split(/\r?\n/).length} @@\n${body}${buf.length > 32_000 ? '\n… (arquivo truncado)' : ''}`;
      }
    } catch {}
  }

  const truncated = diff.length > MAX_DIFF_CHARS;
  return { diff: truncated ? `${diff.slice(0, MAX_DIFF_CHARS)}\n… (diff truncado)` : diff, truncated };
}

const SHA_RE = /^[0-9a-f]{7,40}$/i;

export async function createCheckpoint(cwd) {
  if (!cwd) return null;
  try {
    const head = (await runGit(cwd, ['rev-parse', '--verify', 'HEAD'], 4000)).trim();
    if (!SHA_RE.test(head)) return null;
    const stash = (await runGit(cwd, ['stash', 'create'], 5000)).trim();
    return {
      head,
      ref: SHA_RE.test(stash) ? stash : head,
      isStash: SHA_RE.test(stash),
      createdAt: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export async function restoreCheckpoint(cwd, checkpoint) {
  if (!cwd || !checkpoint || !SHA_RE.test(String(checkpoint.ref || ''))) {
    return { ok: false, error: 'checkpoint inválido' };
  }
  try {
    await runGit(cwd, ['checkout', '--', '.'], 8000);
    if (checkpoint.isStash) {
      await runGit(cwd, ['stash', 'apply', checkpoint.ref], 8000);
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message || 'falha ao restaurar checkpoint' };
  }
}
