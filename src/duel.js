// Duelo cego em git worktree: executa a mesma tarefa em Claude e Antigravity isoladamente,
// oculta a autoria (A vs B), roda o verificador nos dois e aplica o vencedor com um clique.
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const activeDuels = new Map();

function runCmd(bin, args, cwd, timeout = 60_000) {
  return new Promise((res, rej) => {
    execFile(bin, args, { cwd, windowsHide: true, timeout, maxBuffer: 4 << 20 }, (err, stdout, stderr) => {
      if (err) rej(Object.assign(new Error((stderr || err.message || '').trim()), { code: err.code, stdout, stderr }));
      else res({ stdout, stderr });
    });
  });
}

async function runCheckIn(cwd, checkCmd) {
  if (!checkCmd?.trim()) return null;
  const started = Date.now();
  const bin = process.platform === 'win32' ? (process.env.COMSPEC || 'cmd.exe') : '/bin/sh';
  const args = process.platform === 'win32' ? ['/d', '/s', '/c', checkCmd] : ['-lc', checkCmd];
  try {
    const { stdout, stderr } = await runCmd(bin, args, cwd, 60_000);
    return { ok: true, durationMs: Date.now() - started, output: [stdout, stderr].filter(Boolean).join('\n').slice(-4000) };
  } catch (err) {
    return { ok: false, durationMs: Date.now() - started, output: [err.stdout, err.stderr, err.message].filter(Boolean).join('\n').slice(-4000) };
  }
}

async function removeWorktree(cwd, dir) {
  try { await runCmd('git', ['worktree', 'remove', '--force', dir], cwd, 10_000); } catch {}
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
}

export async function runBlindDuel({ projectId, cwd, prompt, checkCmd = '', runModel }) {
  // Garante que é repo Git válido com HEAD
  await runCmd('git', ['rev-parse', '--verify', 'HEAD'], cwd, 5000);

  const duelId = randomUUID();
  const base = join(tmpdir(), `aquino-duel-${duelId.slice(0, 8)}`);
  const dirA = join(base, 'A');
  const dirB = join(base, 'B');
  mkdirSync(base, { recursive: true });

  await runCmd('git', ['worktree', 'add', '--detach', dirA, 'HEAD'], cwd, 15_000);
  await runCmd('git', ['worktree', 'add', '--detach', dirB, 'HEAD'], cwd, 15_000);

  const flip = Math.random() < 0.5;
  const mapping = flip ? { A: 'claude', B: 'gemini' } : { A: 'gemini', B: 'claude' };

  const execSlot = async (slot, dir, model) => {
    const started = Date.now();
    try {
      const result = await runModel({
        model,
        mode: 'turbo',
        history: [],
        message: prompt,
        cwd: dir,
        onEvent: () => {},
        askPermission: async () => true,
      });
      const { stdout: diff } = await runCmd('git', ['diff', 'HEAD', '--no-color'], dir, 10_000).catch(() => ({ stdout: '' }));
      const check = await runCheckIn(dir, checkCmd);
      return {
        slot,
        ok: true,
        elapsedMs: Date.now() - started,
        text: result.text || '',
        diff: diff.slice(0, 80_000),
        diffTruncated: diff.length > 80_000,
        check,
        toolsCount: result.tools?.length || 0,
      };
    } catch (err) {
      return {
        slot,
        ok: false,
        elapsedMs: Date.now() - started,
        error: err.message,
        text: '',
        diff: '',
        check: null,
        toolsCount: 0,
      };
    }
  };

  const [resA, resB] = await Promise.all([
    execSlot('A', dirA, mapping.A),
    execSlot('B', dirB, mapping.B),
  ]);

  const entry = {
    duelId,
    projectId,
    cwd,
    prompt,
    mapping,
    dirs: { A: dirA, B: dirB, base },
    diffs: { A: resA.diff, B: resB.diff },
    createdAt: Date.now(),
  };
  activeDuels.set(duelId, entry);
  // Limpa worktrees automaticamente após 30 minutos se abandonado
  entry.timer = setTimeout(() => cancelDuel(duelId), 30 * 60_000);
  entry.timer.unref?.();

  return {
    duelId,
    A: resA,
    B: resB,
  };
}

export async function pickDuelWinner(duelId, choice) {
  const entry = activeDuels.get(duelId);
  if (!entry) throw new Error('duelo não encontrado ou expirado');
  if (choice !== 'A' && choice !== 'B') throw new Error('escolha inválida (use A ou B)');
  clearTimeout(entry.timer);
  activeDuels.delete(duelId);

  const winnerModel = entry.mapping[choice];
  const loserModel = entry.mapping[choice === 'A' ? 'B' : 'A'];
  const patch = entry.diffs[choice] || '';
  let applied = false;
  let applyError = null;

  if (patch.trim()) {
    try {
      await new Promise((res, rej) => {
        const child = execFile('git', ['apply', '--whitespace=nowarn', '-'], { cwd: entry.cwd, windowsHide: true, timeout: 10_000 }, (err, _o, stderr) => {
          if (err) rej(new Error((stderr || err.message || '').trim()));
          else res();
        });
        child.stdin.end(patch);
      });
      applied = true;
    } catch (err) {
      applyError = err.message;
    }
  }

  await removeWorktree(entry.cwd, entry.dirs.A);
  await removeWorktree(entry.cwd, entry.dirs.B);
  try { rmSync(entry.dirs.base, { recursive: true, force: true }); } catch {}

  return {
    duelId,
    projectId: entry.projectId,
    prompt: entry.prompt,
    choice,
    winnerModel,
    loserModel,
    mapping: entry.mapping,
    applied,
    applyError,
  };
}

export async function cancelDuel(duelId) {
  const entry = activeDuels.get(duelId);
  if (!entry) return false;
  clearTimeout(entry.timer);
  activeDuels.delete(duelId);
  await removeWorktree(entry.cwd, entry.dirs.A);
  await removeWorktree(entry.cwd, entry.dirs.B);
  try { rmSync(entry.dirs.base, { recursive: true, force: true }); } catch {}
  return true;
}
