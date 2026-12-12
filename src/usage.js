import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { CLAUDE_BIN, GEMINI_BIN, cleanEnv } from './models.js';

// Uso dos planos lido dos próprios CLIs: o comando /usage não chama modelo nem gasta tokens.
// Formato comum: [{ group, windows: [{ label, used (0 a 1), resetsAt (ms ou null), resetText }] }]

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

// "Dec 3, 12:09am" ou "4am" (hoje), no fuso local da máquina → ms. null se não reconhecer.
export function parseResetTime(text, now = new Date()) {
  const m = /^(?:([A-Za-z]{3})\w* (\d{1,2})(?:,\s*|$))?(?:(\d{1,2})(?::(\d{2}))?\s*([ap]m))?/i.exec(text.trim());
  if (!m || (!m[1] && !m[3])) return null;
  const month = m[1] ? MONTHS.indexOf(m[1].toLowerCase()) : now.getMonth();
  if (month < 0) return null;
  const hour = m[3] ? (Number(m[3]) % 12) + (m[5].toLowerCase() === 'pm' ? 12 : 0) : 0;
  const d = new Date(now.getFullYear(), month, m[2] ? Number(m[2]) : now.getDate(), hour, Number(m[4] || 0));
  if (d < now - 864e5) d.setFullYear(d.getFullYear() + 1); // virada de ano
  return d.getTime();
}

// Texto do `claude -p /usage` → grupos. Linhas tipo "Current week (all models): 46% used · resets Dec 3, 3:59am (America/Sao_Paulo)".
export function parseClaudeUsage(text, now = new Date()) {
  const windows = [];
  for (const line of text.split('\n')) {
    // Entre "used" e "resets" o CLI pode pôr outros trechos ("· 12m of 5h", "· day 3 of 7").
    const m = /^\s*(.+?):\s*(\d+(?:\.\d+)?)% used\b(.*)$/.exec(line);
    if (!m) continue;
    const reset = /·\s*resets\s+(.+?)\s*(?:\([^)]*\))?\s*$/.exec(m[3])?.[1] || '';
    windows.push({ label: m[1].trim(), used: Number(m[2]) / 100, resetsAt: reset ? parseResetTime(reset, now) : null, resetText: reset });
  }
  return [{ group: 'Plano Claude', windows }];
}

// JSON do `agy -p /usage --output-format json` → grupos (o agy informa quanto RESTA, aqui vira quanto foi usado).
export function parseAgyUsage(json) {
  return (json?.command?.data?.groups || []).map(g => ({
    group: g.name,
    note: g.description || '',
    windows: (g.buckets || []).map(b => {
      const t = Date.parse(b.reset_time);
      return { label: b.window === 'weekly' ? 'Semana' : b.window === '5h' || /five|5/i.test(b.name) ? 'Janela de 5h' : b.name, used: 1 - b.remaining_fraction, resetsAt: t > 0 ? t : null, resetText: '' };
    }),
  }));
}

const exec = (bin, args, input) => new Promise((resolve, reject) => {
  const child = execFile(bin, args, { cwd: tmpdir(), env: cleanEnv(), windowsHide: true, timeout: 60_000, maxBuffer: 4 << 20 }, (err, out) => err ? reject(err) : resolve(out));
  child.stdin.end(input || '');
});

async function claudeUsage() {
  const out = JSON.parse(await exec(CLAUDE_BIN, ['-p', '--output-format', 'json'], '/usage'));
  if (out.is_error) throw new Error(out.result || 'erro no claude');
  return parseClaudeUsage(out.result || '');
}

async function agyUsage() {
  return parseAgyUsage(JSON.parse(await exec(GEMINI_BIN, ['-p', '/usage', '--output-format', 'json'])));
}

const settle = p => p.then(groups => ({ groups }), err => ({ groups: [], error: err.message.split('\n')[0] }));

// Cache curto: o painel atualiza sozinho e cada consulta sobe dois CLIs.
let cache = null;
export async function getUsage({ force = false } = {}) {
  if (!force && cache && Date.now() - cache.at < 60_000) return cache.data;
  const p = Promise.all([settle(claudeUsage()), settle(agyUsage())]).then(([claude, gemini]) => ({ claude, gemini, at: Date.now() }));
  cache = { at: Date.now(), data: p };
  p.catch(() => { cache = null; });
  return p;
}
export const invalidateUsage = () => { cache = null; };
