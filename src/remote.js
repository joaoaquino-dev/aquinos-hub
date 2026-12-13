import { execFile } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const REMOTE_COOKIE = 'aquino_remote';

export function normalizeIp(addr) {
  const raw = String(addr || '').trim();
  if (raw.startsWith('::ffff:')) return raw.slice(7);
  return raw;
}

export function isLoopbackIp(addr) {
  const ip = normalizeIp(addr);
  return ip === '127.0.0.1' || ip === '::1';
}

// Tailscale usa CGNAT 100.64.0.0/10 (100.64.0.0 – 100.127.255.255) e IPv6 fd7a:115c:a1e0::/48.
export function isTailscaleIp(addr) {
  const ip = normalizeIp(addr).toLowerCase();
  if (ip.startsWith('fd7a:115c:a1e0:')) return true;
  const m = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const parts = m.slice(1).map(Number);
  if (parts.some(n => n > 255)) return false;
  return parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127;
}

export function isAllowedClientIp(addr, remoteEnabled = false) {
  if (isLoopbackIp(addr)) return true;
  return Boolean(remoteEnabled) && isTailscaleIp(addr);
}

export function generateRemoteToken() {
  return randomBytes(24).toString('base64url');
}

export function parseCookie(header, name) {
  const raw = String(header || '');
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return '';
}

export function safeTokenEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

export function extractRequestToken(req, searchParams = null) {
  const auth = String(req.headers?.authorization || '');
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  const fromCookie = parseCookie(req.headers?.cookie, REMOTE_COOKIE);
  if (fromCookie) return fromCookie;
  if (searchParams) {
    const q = searchParams.get('token');
    if (q) return q.trim();
  }
  return '';
}

export function isAuthorizedRemote(req, expectedToken, searchParams = null) {
  if (!expectedToken) return false;
  const provided = extractRequestToken(req, searchParams);
  return safeTokenEqual(provided, expectedToken);
}

export async function getTailscaleInfo({ execFn = execFileAsync } = {}) {
  const candidates = process.platform === 'win32'
    ? ['tailscale', 'C:\\Program Files\\Tailscale\\tailscale.exe']
    : ['tailscale'];

  for (const bin of candidates) {
    try {
      const { stdout } = await execFn(bin, ['status', '--json'], { timeout: 2500, windowsHide: true });
      const parsed = JSON.parse(stdout || '{}');
      const ips = Array.isArray(parsed?.TailscaleIPs) ? parsed.TailscaleIPs : [];
      const ipv4 = ips.find(ip => isTailscaleIp(ip) && !ip.includes(':')) || ips[0] || '';
      const dnsName = String(parsed?.Self?.DNSName || '').replace(/\.$/, '');
      const state = String(parsed?.BackendState || '');
      return {
        installed: true,
        running: state === 'Running' && Boolean(ipv4),
        state,
        ip: ipv4,
        dnsName,
      };
    } catch (err) {
      if (err?.code === 'ENOENT') continue;
      // Instalado mas parado ou sem sessão
      return { installed: true, running: false, state: 'Stopped', ip: '', dnsName: '' };
    }
  }
  return { installed: false, running: false, state: 'NotInstalled', ip: '', dnsName: '' };
}

export function buildRemoteUrl({ ip, dnsName, port, token }) {
  const host = ip || dnsName;
  if (!host || !token) return '';
  return `http://${host}:${port}/?token=${encodeURIComponent(token)}`;
}
