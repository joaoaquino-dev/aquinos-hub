import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

// Notificações nativas do Windows via helper WinForms (NotifyIcon) fora do navegador,
// garantindo que o clique sempre traga a janela do Aquino Code para frente (em vez do Chrome/Brave).
export function createWinNotifier({
  platform = process.platform,
  dataDir,
  publicDir,
  port = 3777,
  scriptPath = join(import.meta.dirname, '..', 'scripts', 'notify-helper.ps1'),
  onClick = () => {},
  spawnFn = spawn,
} = {}) {
  let child = null;
  let stdoutBuf = '';
  let closed = false;

  const isSupported = () => platform === 'win32' && existsSync(scriptPath);

  function resolveIconPath() {
    const candidates = [
      publicDir && join(publicDir, 'icon-256.png'),
      dataDir && join(dataDir, 'aquinos-hub.ico'),
      publicDir && join(publicDir, 'favicon.ico'),
    ].filter(Boolean);
    return candidates.find(p => existsSync(p)) || '';
  }

  function ensureProcess() {
    if (closed || !isSupported()) return null;
    if (child && !child.killed && child.exitCode === null) return child;

    const profileDir = join(dataDir, 'navegador');
    const iconPath = resolveIconPath();
    const args = [
      '-NoProfile',
      '-WindowStyle', 'Hidden',
      '-ExecutionPolicy', 'Bypass',
      '-STA',
      '-File', scriptPath,
      '-ProfileDir', profileDir,
      '-Port', String(port),
    ];
    if (iconPath) args.push('-IconPath', iconPath);

    try {
      const proc = spawnFn('powershell.exe', args, {
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true,
      });
      child = proc;
      stdoutBuf = '';

      proc.stdout?.setEncoding('utf8');
      proc.stdout?.on('data', chunk => {
        stdoutBuf += chunk;
        let idx;
        while ((idx = stdoutBuf.indexOf('\n')) !== -1) {
          const line = stdoutBuf.slice(0, idx).trim();
          stdoutBuf = stdoutBuf.slice(idx + 1);
          if (!line) continue;
          try {
            const ev = JSON.parse(line);
            if (ev?.type === 'click') {
              onClick({ id: ev.id ?? null, convId: ev.convId ?? null });
            }
          } catch {}
        }
      });

      proc.on('exit', () => {
        if (child === proc) child = null;
      });
      proc.on('error', () => {
        if (child === proc) child = null;
      });
      return proc;
    } catch {
      child = null;
      return null;
    }
  }

  function send(payload) {
    const proc = ensureProcess();
    if (!proc || !proc.stdin?.writable) return false;
    try {
      proc.stdin.write(`${JSON.stringify(payload)}\n`);
      return true;
    } catch {
      return false;
    }
  }

  function notify({ id = null, title = 'Aquino Code', body = '', convId = null, port: targetPort = null } = {}) {
    return send({ type: 'notify', id, title: String(title || 'Aquino Code'), body: String(body || ''), convId, port: targetPort ?? port });
  }

  function focus() {
    return send({ type: 'focus' });
  }

  function dismiss(id) {
    if (!id || !child) return false;
    return send({ type: 'dismiss', id });
  }

  function close() {
    closed = true;
    if (!child) return;
    const proc = child;
    child = null;
    try { proc.stdin?.end(); } catch {}
    setTimeout(() => {
      try { if (proc.exitCode === null) proc.kill(); } catch {}
    }, 600).unref?.();
  }

  function warmup() {
    return Boolean(ensureProcess());
  }

  return { isSupported, warmup, notify, focus, dismiss, close };
}
