// Gravador de voo (Replay do turno): grava eventos SSE + diffs + frames em JSONL
// e exporta um único arquivo .html autocontido com player Canvas (zero dependências).
import { existsSync, mkdirSync, appendFileSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';
import { DATA_DIR } from './db.js';

const SAFE_ID_RE = /^[a-z0-9_-]{3,80}$/i;

function replaysDir(dataDir = DATA_DIR) {
  const dir = join(dataDir, 'replays');
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function createReplayRecorder({ dataDir = DATA_DIR, conversationId, runId, model, title = '', prompt = '', checkpoint = null }) {
  const safeRun = String(runId || '').replace(/[^a-z0-9_-]/gi, '').slice(0, 48);
  const id = `${conversationId}-${safeRun}`;
  const file = join(replaysDir(dataDir), `${id}.jsonl`);
  const startedAt = Date.now();
  const header = {
    type: 'header',
    id,
    conversationId,
    runId: safeRun,
    model,
    title: String(title || '').slice(0, 120),
    prompt: String(prompt || '').slice(0, 2000),
    checkpoint,
    startedAt: new Date(startedAt).toISOString(),
  };
  try {
    appendFileSync(file, `${JSON.stringify(header)}\n`, 'utf8');
  } catch {}

  let count = 0;
  return {
    id,
    file,
    record(event, data) {
      if (count > 3000) return;
      // Limita payloads enormes para o arquivo .jsonl continuar ágil
      if (event === 'limits') return;
      count++;
      const entry = { t: Date.now() - startedAt, event, data };
      try {
        appendFileSync(file, `${JSON.stringify(entry)}\n`, 'utf8');
      } catch {}
    },
    finish(status = 'done') {
      const entry = { t: Date.now() - startedAt, event: 'replay_end', data: { status, durationMs: Date.now() - startedAt } };
      try {
        appendFileSync(file, `${JSON.stringify(entry)}\n`, 'utf8');
      } catch {}
    },
  };
}

export function listReplays(conversationId = null, dataDir = DATA_DIR) {
  const dir = replaysDir(dataDir);
  if (!existsSync(dir)) return [];
  const prefix = conversationId != null ? `${conversationId}-` : '';
  const items = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.jsonl')) continue;
    if (prefix && !name.startsWith(prefix)) continue;
    const full = join(dir, name);
    try {
      const raw = readFileSync(full, 'utf8');
      const firstLine = raw.split('\n', 1)[0];
      const h = JSON.parse(firstLine);
      const st = statSync(full);
      items.push({
        id: h.id || basename(name, '.jsonl'),
        conversationId: h.conversationId,
        model: h.model,
        title: h.title || 'Turno gravado',
        prompt: (h.prompt || '').slice(0, 120),
        startedAt: h.startedAt || st.mtime.toISOString(),
        size: st.size,
      });
    } catch {}
  }
  return items.sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt))).slice(0, 40);
}

export function readReplay(replayId, dataDir = DATA_DIR) {
  const id = String(replayId || '').trim();
  if (!SAFE_ID_RE.test(id)) return null;
  const file = join(replaysDir(dataDir), `${id}.jsonl`);
  if (!existsSync(file)) return null;
  const lines = readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
  if (!lines.length) return null;
  const header = JSON.parse(lines[0]);
  const events = [];
  for (let i = 1; i < lines.length; i++) {
    try { events.push(JSON.parse(lines[i])); } catch {}
  }
  const durationMs = events.length ? events[events.length - 1].t : 0;
  return { ...header, durationMs, events };
}

function escHtml(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function exportReplayHtml(replay) {
  const safeJson = JSON.stringify(replay).replace(/</g, '\\u003c');
  const title = escHtml(replay.title || 'Replay Aquino Code');
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · Replay Aquino Code</title>
<style>
:root{--bg:#0c0c0e;--side:#111114;--surface:#18181c;--border:rgba(255,255,255,.1);--text:#ededef;--muted:#8a8a93;--signal:#e66d34;--ok:#3fb950;--danger:#f85149}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:14px/1.55 "Segoe UI",system-ui,sans-serif;display:grid;grid-template-rows:auto 1fr auto;height:100vh}
header{display:flex;align-items:center;gap:12px;padding:12px 18px;border-bottom:1px solid var(--border);background:var(--side)}
header h1{margin:0;font-size:15px;font-weight:600;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.badge{font-size:11px;padding:2px 8px;border-radius:99px;border:1px solid var(--border);background:var(--surface);color:var(--muted)}
main{display:grid;grid-template-columns:1fr 340px;gap:14px;padding:16px;min-height:0;overflow:hidden}
@media(max-width:860px){main{grid-template-columns:1fr}}
.pane{border:1px solid var(--border);border-radius:12px;background:var(--surface);display:flex;flex-direction:column;min-height:0;overflow:hidden}
.pane-head{padding:9px 12px;border-bottom:1px solid var(--border);font-size:12px;font-weight:600;color:var(--muted);text-transform:uppercase;letter-spacing:.05em}
.pane-body{padding:14px;overflow:auto;flex:1;white-space:pre-wrap;overflow-wrap:anywhere}
.prompt{padding:10px 12px;border-left:2px solid var(--signal);background:var(--bg);border-radius:0 8px 8px 0;margin-bottom:14px;font-size:13.5px}
.tool{padding:7px 10px;border:1px solid var(--border);border-radius:8px;background:var(--bg);margin-bottom:6px;font-size:12px}
.tool.running{border-color:var(--signal)}
.tool .n{font-weight:600;color:var(--text)}
.tool .w{font-family:Consolas,monospace;color:var(--muted);display:block;margin-top:2px;font-size:11.5px}
footer{padding:12px 18px;border-top:1px solid var(--border);background:var(--side);display:flex;align-items:center;gap:12px}
button{padding:6px 12px;border-radius:8px;border:1px solid var(--border);background:var(--surface);color:var(--text);font:inherit;cursor:pointer}
button:hover{border-color:var(--signal)}
canvas{flex:1;height:28px;cursor:pointer;display:block}
.time{font-family:Consolas,monospace;font-size:12px;color:var(--muted);min-width:96px;text-align:right;font-variant-numeric:tabular-nums}
</style>
</head>
<body>
<header>
  <h1>${title}</h1>
  <span class="badge">${escHtml(replay.model || 'ia')}</span>
  <span class="badge">Aquino Code Replay</span>
</header>
<main>
  <section class="pane">
    <div class="pane-head">Resposta</div>
    <div class="pane-body">
      <div class="prompt" id="prompt"></div>
      <div id="text"></div>
    </div>
  </section>
  <section class="pane">
    <div class="pane-head">Linha do tempo</div>
    <div class="pane-body" id="tools"></div>
  </section>
</main>
<footer>
  <button id="play" type="button">Pausar</button>
  <button id="speed" type="button">2x</button>
  <canvas id="scrub" height="28"></canvas>
  <span class="time" id="time">0.0s / 0.0s</span>
</footer>
<script>
const R = ${safeJson};
const total = Math.max(100, R.durationMs || 100);
let cur = 0, playing = true, speed = 2, lastTs = performance.now();
const playBtn = document.getElementById('play');
const speedBtn = document.getElementById('speed');
const canvas = document.getElementById('scrub');
const ctx = canvas.getContext('2d');
const textEl = document.getElementById('text');
const toolsEl = document.getElementById('tools');
const timeEl = document.getElementById('time');
document.getElementById('prompt').textContent = R.prompt || '';

function renderAt(t) {
  let text = '';
  const tools = new Map();
  for (const ev of R.events) {
    if (ev.t > t) break;
    if (ev.event === 'text') text += ev.data?.text || '';
    if (ev.event === 'tool') tools.set(ev.data.id, { ...ev.data, status: 'running' });
    if (ev.event === 'tool_done' && tools.has(ev.data.id)) {
      tools.get(ev.data.id).status = ev.data.denied ? 'denied' : ev.data.error ? 'error' : 'done';
    }
  }
  textEl.textContent = text;
  toolsEl.replaceChildren(...[...tools.values()].map(item => {
    const d = document.createElement('div');
    d.className = 'tool ' + item.status;
    const n = document.createElement('span'); n.className = 'n'; n.textContent = item.name + ' (' + item.status + ')';
    const w = document.createElement('span'); w.className = 'w'; w.textContent = item.title || '';
    d.append(n, w);
    return d;
  }));
  timeEl.textContent = (t / 1000).toFixed(1) + 's / ' + (total / 1000).toFixed(1) + 's';
  drawScrubber(t);
}

function drawScrubber(t) {
  const w = canvas.width = canvas.clientWidth || 400;
  const h = canvas.height = 28;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#18181c';
  ctx.fillRect(0, 11, w, 6);
  const pct = Math.min(1, Math.max(0, t / total));
  ctx.fillStyle = '#e66d34';
  ctx.fillRect(0, 11, w * pct, 6);
  for (const ev of R.events) {
    if (ev.event !== 'tool') continue;
    const x = (ev.t / total) * w;
    ctx.fillStyle = ev.t <= t ? '#ededef' : 'rgba(255,255,255,.28)';
    ctx.fillRect(x, 6, 2, 16);
  }
}

playBtn.onclick = () => { playing = !playing; playBtn.textContent = playing ? 'Pausar' : 'Reproduzir'; lastTs = performance.now(); };
speedBtn.onclick = () => { speed = speed === 1 ? 2 : speed === 2 ? 4 : 1; speedBtn.textContent = speed + 'x'; };
canvas.onclick = e => {
  const r = canvas.getBoundingClientRect();
  cur = Math.max(0, Math.min(total, ((e.clientX - r.left) / r.width) * total));
  renderAt(cur);
};

function loop(now) {
  const dt = now - lastTs; lastTs = now;
  if (playing) {
    cur += dt * speed;
    if (cur >= total) { cur = total; playing = false; playBtn.textContent = 'Reproduzir'; }
    renderAt(cur);
  }
  requestAnimationFrame(loop);
}
renderAt(0);
requestAnimationFrame(loop);
</script>
</body>
</html>`;
}
