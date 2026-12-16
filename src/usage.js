import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { CLAUDE_BIN, GEMINI_BIN, CODEX_BIN, isCliAvailable, cleanEnv } from './models.js';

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

const HOUR = 3600e3, DAY = 864e5;

// Duração da janela: do próprio texto ("12m of 5h", "day 3 of 7") ou, na falta, pelo nome.
export function windowLength(label, extra = '') {
  const h = /\bof (\d+)h\b/.exec(extra), d = /\bday \d+ of (\d+)\b/.exec(extra);
  if (h) return Number(h[1]) * HOUR;
  if (d) return Number(d[1]) * DAY;
  return /session|5h/i.test(label) ? 5 * HOUR : /week|semana/i.test(label) ? 7 * DAY : null;
}

// Texto do `claude -p /usage` → grupos. Linhas tipo "Current week (all models): 46% used · day 3 of 7 · resets Dec 3, 3:59am (America/Sao_Paulo)".
// Depois vêm as dicas de consumo: "Last 24h · 27 requests · 2 sessions" seguido de "  32%  texto" e "  Top subagents: ...".
export function parseClaudeUsage(text, now = new Date()) {
  const windows = [], tips = [];
  let period = null;
  for (const line of text.split('\n')) {
    const head = /^(Last [^·]+?)\s*·\s*(.+?)\s*$/.exec(line);
    if (head) { tips.push(period = { period: head[1], summary: head[2], items: [], tops: [] }); continue; }
    if (period) {
      const item = /^\s+(\d+(?:\.\d+)?)%\s+(.+?)\s*$/.exec(line), top = /^\s+(Top [^:]+:.+?)\s*$/.exec(line);
      if (item) period.items.push({ used: Number(item[1]) / 100, text: item[2] });
      else if (top) period.tops.push(top[1]);
      continue;
    }
    // Entre "used" e "resets" o CLI pode pôr outros trechos ("· 12m of 5h", "· day 3 of 7").
    const m = /^\s*(.+?):\s*(\d+(?:\.\d+)?)% used\b(.*)$/.exec(line);
    if (!m) continue;
    const label = m[1].trim(), reset = /·\s*resets\s+(.+?)\s*(?:\([^)]*\))?\s*$/.exec(m[3])?.[1] || '';
    windows.push({ label, used: Number(m[2]) / 100, resetsAt: reset ? parseResetTime(reset, now) : null, resetText: reset, windowMs: windowLength(label, m[3]) });
  }
  return [{ group: 'Plano Claude', windows, tips }];
}

// JSON do `agy -p /usage --output-format json` → grupos (o agy informa quanto RESTA, aqui vira quanto foi usado).
export function parseAgyUsage(json) {
  return (json?.command?.data?.groups || []).map(g => ({
    group: g.name,
    note: g.description || '',
    windows: (g.buckets || []).map(b => {
      const t = Date.parse(b.reset_time);
      const label = b.window === 'weekly' ? 'Semana' : b.window === '5h' || /five|5/i.test(b.name) ? 'Janela de 5h' : b.name;
      return { label, used: 1 - b.remaining_fraction, resetsAt: t > 0 ? t : null, resetText: '', windowMs: windowLength(label) };
    }),
  }));
}

// Ritmo: quanto da janela já passou e, se o consumo seguir igual, quando a cota acaba (só se for antes de renovar).
// Com menos de 10% da janela passada a projeção é ruído, então não projeta.
export function withPace(w, now = Date.now()) {
  if (!w.resetsAt || !w.windowMs) return { ...w, elapsed: null, runsOutAt: null };
  const elapsed = Math.min(1, Math.max(0, 1 - (w.resetsAt - now) / w.windowMs));
  let runsOutAt = null;
  if (elapsed >= 0.1 && w.used > 0 && w.used < 1) {
    const at = now + (1 - w.used) / (w.used / elapsed) * w.windowMs;
    if (at < w.resetsAt) runsOutAt = Math.round(at);
  }
  return { ...w, elapsed, runsOutAt };
}
const paced = groups => groups.map(g => ({ ...g, windows: g.windows.map(w => withPace(w)) }));

// Detecta quando o CLI devolveu texto mas o parser não reconheceu nenhuma janela (mudança de formato).
export function detectFormatChange(groups, raw = '') {
  if (groups.some(g => g.windows.length > 0)) return null;
  const text = typeof raw === 'string' ? raw : raw ? JSON.stringify(raw) : '';
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (!lines.length) return null;
  const sample = lines.slice(0, 4).join('\n').slice(0, 260);
  return { formatChanged: true, sample };
}

const exec = (bin, args, input) => new Promise((resolve, reject) => {
  const child = execFile(bin, args, { cwd: tmpdir(), env: cleanEnv(), windowsHide: true, timeout: 60_000, maxBuffer: 4 << 20 }, (err, out) => err ? reject(err) : resolve(out));
  child.stdin.end(input || '');
});

async function claudeUsage() {
  const out = JSON.parse(await exec(CLAUDE_BIN, ['-p', '--output-format', 'json'], '/usage'));
  if (out.is_error) throw new Error(out.result || 'erro no claude');
  const raw = out.result || '';
  const groups = paced(parseClaudeUsage(raw));
  return { groups, ...(detectFormatChange(groups, raw) || {}) };
}

async function agyUsage() {
  const rawText = await exec(GEMINI_BIN, ['-p', '/usage', '--output-format', 'json']);
  const parsed = JSON.parse(rawText);
  const groups = paced(parseAgyUsage(parsed));
  return { groups, ...(detectFormatChange(groups, rawText) || {}) };
}

const settle = p => p.then(r => (Array.isArray(r) ? { groups: r } : r), err => ({ groups: [], error: err.message.split('\n')[0] }));

// Cache curto: o painel atualiza sozinho e cada consulta sobe dois CLIs.
let cache = null;
export async function getUsage({ force = false } = {}) {
  if (!force && cache && Date.now() - cache.at < 60_000) return cache.data;
  const chatgptAvailable = isCliAvailable(CODEX_BIN);
  const chatgpt = {
    groups: [],
    available: chatgptAvailable,
    note: chatgptAvailable
      ? 'O Codex CLI ainda não informa percentual de cota do plano ChatGPT; o consumo de tokens aparece em cada conversa.'
      : 'CLI do ChatGPT (Codex) não instalado. Rode npm i -g @openai/codex e codex login.',
  };
  const p = Promise.all([settle(claudeUsage()), settle(agyUsage())]).then(([claude, gemini]) => ({ claude, gemini, chatgpt, at: Date.now() }));
  cache = { at: Date.now(), data: p };
  p.catch(() => { cache = null; });
  return p;
}
export const invalidateUsage = () => { cache = null; };
