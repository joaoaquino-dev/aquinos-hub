// Painéis avançados do Aquino Code: Radar do repositório (Canvas), Replay (gravador de voo),
// Duelo cego (git worktree), Alterações da sessão + Procedência (git blame) e Grafo de forks (SVG).

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

export function createStudio({ api, postJson, toast, openConversation, activeProjectId, currentConvId, refreshGitChip }) {
  // Estado vivo do Radar: path -> { kind: 'read'|'edit', models: Set<'claude'|'gemini'>, ts }
  const radarHits = new Map();
  let radarFiles = [];
  let radarAnim = 0;

  function normRel(p) {
    return String(p || '').replaceAll('\\', '/').replace(/^\.?\//, '').toLowerCase();
  }

  function notifyFileActivity(filePath, kind = 'read', model = 'claude') {
    if (!filePath) return;
    const norm = normRel(filePath);
    const prev = radarHits.get(norm) || { kind: 'read', models: new Set(), ts: 0 };
    prev.models.add(model);
    if (kind === 'edit' || prev.kind !== 'edit') prev.kind = kind;
    prev.ts = Date.now();
    radarHits.set(norm, prev);
  }

  // ---------- 1. Radar do repositório (Canvas treemap) ----------
  function layoutTreemap(items, x, y, w, h) {
    if (!items.length || w <= 2 || h <= 2) return [];
    const total = items.reduce((s, i) => s + i.size, 0) || 1;
    const rects = [];
    let cx = x, cy = y, rw = w, rh = h;
    // Slice-and-dice alternado por proporção (rápido, determinístico e zero deps)
    const sorted = [...items].sort((a, b) => b.size - a.size);
    let rem = total;
    for (const item of sorted) {
      const ratio = item.size / (rem || 1);
      if (rw >= rh) {
        const bw = Math.max(2, rw * ratio);
        rects.push({ item, x: cx, y: cy, w: bw, h: rh });
        cx += bw; rw -= bw;
      } else {
        const bh = Math.max(2, rh * ratio);
        rects.push({ item, x: cx, y: cy, w: rw, h: bh });
        cy += bh; rh -= bh;
      }
      rem -= item.size;
    }
    return rects;
  }

  function drawHatch(ctx, x, y, w, h, color) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    for (let d = -h; d < w + h; d += 7) {
      ctx.beginPath();
      ctx.moveTo(x + d, y);
      ctx.lineTo(x + d - h, y + h);
      ctx.stroke();
    }
    ctx.restore();
  }

  async function renderRadar(body) {
    const pid = activeProjectId();
    if (!pid) {
      body.replaceChildren(el('p', 'studio-empty', 'Selecione um projeto para visualizar o Radar do repositório.'));
      return;
    }
    body.replaceChildren(el('p', 'studio-empty', 'Carregando mapa de arquivos…'));
    const data = await api(`/api/projects/${pid}/radar`).catch(() => null);
    if (!data?.isRepo || !data.files?.length) {
      body.replaceChildren(el('p', 'studio-empty', 'Esta pasta não é um repositório Git com arquivos rastreados.'));
      return;
    }
    radarFiles = data.files;

    const wrap = el('div', 'radar-wrap');
    const legend = el('div', 'radar-legend');
    legend.innerHTML = `
      <span><i class="rl-swatch read"></i> Lido</span>
      <span><i class="rl-swatch edit"></i> Editado (--signal)</span>
      <span><i class="rl-swatch claude"></i> Claude (hachura)</span>
      <span><i class="rl-swatch agy"></i> Antigravity (sólido)</span>
      <span><i class="rl-swatch collide"></i> Colisão (ambos)</span>
      <span class="radar-hover mono" id="radar-hover">Passe o mouse sobre um bloco</span>
    `;
    const canvas = el('canvas', 'radar-canvas');
    wrap.append(legend, canvas);
    body.replaceChildren(wrap);

    let lastRects = [];
    const draw = () => {
      if (!canvas.isConnected) { cancelAnimationFrame(radarAnim); return; }
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cw = canvas.clientWidth || 760;
      const ch = canvas.clientHeight || 420;
      if (canvas.width !== cw * dpr || canvas.height !== ch * dpr) {
        canvas.width = cw * dpr;
        canvas.height = ch * dpr;
      }
      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const isLight = document.documentElement.dataset.theme === 'light';
      ctx.fillStyle = isLight ? '#f2f2f4' : '#0c0c0e';
      ctx.fillRect(0, 0, cw, ch);

      lastRects = layoutTreemap(radarFiles, 2, 2, cw - 4, ch - 4);
      const now = Date.now();
      for (const r of lastRects) {
        const key = normRel(r.item.path);
        // Casa tanto por caminho relativo exato quanto por sufixo
        let hit = radarHits.get(key);
        if (!hit) {
          for (const [hk, hv] of radarHits) {
            if (hk.endsWith(`/${key}`) || hk === key) { hit = hv; break; }
          }
        }
        const age = hit ? Math.max(0, (now - hit.ts) / 1000) : 999;
        const glow = hit ? Math.max(0.18, 1 - age / 25) : 0;
        const x = r.x + 1, y = r.y + 1, w = Math.max(1, r.w - 2), h = Math.max(1, r.h - 2);

        ctx.fillStyle = isLight ? '#ffffff' : '#16161a';
        ctx.fillRect(x, y, w, h);

        if (hit) {
          const isEdit = hit.kind === 'edit';
          const isClaude = hit.models.has('claude');
          const isAgy = hit.models.has('gemini');
          const isChatgpt = hit.models.has('chatgpt');
          const baseColor = isEdit
            ? `rgba(230, 109, 52, ${(0.22 + 0.55 * glow).toFixed(2)})`
            : (isLight ? `rgba(20, 20, 22, ${(0.08 + 0.14 * glow).toFixed(2)})` : `rgba(237, 237, 239, ${(0.1 + 0.18 * glow).toFixed(2)})`);
          if (isAgy || isChatgpt || !isClaude) {
            ctx.fillStyle = baseColor;
            ctx.fillRect(x, y, w, h);
          }
          if (isClaude) {
            drawHatch(ctx, x, y, w, h, isEdit ? `rgba(230,109,52,${(0.45 + 0.45 * glow).toFixed(2)})` : baseColor);
          }
          if (hit.models.size > 1) {
            ctx.save();
            ctx.setLineDash([4, 3]);
            ctx.strokeStyle = '#e66d34';
            ctx.lineWidth = 1.5;
            ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
            ctx.restore();
          }
        }

        ctx.strokeStyle = isLight ? 'rgba(0,0,0,0.09)' : 'rgba(255,255,255,0.07)';
        ctx.lineWidth = 1;
        ctx.strokeRect(x, y, w, h);

        if (w > 56 && h > 18) {
          ctx.fillStyle = isLight ? '#1a1a1d' : '#d2d2d8';
          ctx.font = '11px "Cascadia Code", Consolas, monospace';
          const label = r.item.path.split('/').pop();
          ctx.fillText(label.slice(0, Math.floor((w - 8) / 6.8)), x + 5, y + 14);
        }
      }
      radarAnim = requestAnimationFrame(draw);
    };
    canvas.onmousemove = e => {
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left, my = e.clientY - rect.top;
      const found = lastRects.find(r => mx >= r.x && mx <= r.x + r.w && my >= r.y && my <= r.y + r.h);
      const lbl = wrap.querySelector('#radar-hover');
      if (lbl) lbl.textContent = found ? `${found.item.path} (${(found.item.size / 1024).toFixed(1)} KB)` : 'Passe o mouse sobre um bloco';
    };
    draw();
  }

  // ---------- 2. Replay do turno (Gravador de voo + Export HTML) ----------
  async function renderReplays(body) {
    const cid = currentConvId();
    const list = await api(cid ? `/api/replays?conversationId=${cid}` : '/api/replays').catch(() => []);
    if (!list.length) {
      body.replaceChildren(el('p', 'studio-empty', 'Nenhum turno gravado ainda. Envie uma mensagem para gerar automaticamente o gravador de voo.'));
      return;
    }
    const shell = el('div', 'replay-shell');
    const side = el('div', 'replay-list');
    const stage = el('div', 'replay-stage');
    shell.append(side, stage);
    body.replaceChildren(shell);

    let animId = 0;
    const loadOne = async id => {
      cancelAnimationFrame(animId);
      side.querySelectorAll('.replay-item').forEach(b => b.classList.toggle('active', b.dataset.id === id));
      stage.replaceChildren(el('p', 'studio-empty', 'Carregando replay…'));
      const rep = await api(`/api/replays/${encodeURIComponent(id)}`).catch(() => null);
      if (!rep) { stage.replaceChildren(el('p', 'studio-empty', 'Não foi possível ler este replay.')); return; }

      const head = el('div', 'replay-head');
      head.append(el('strong', null, rep.title || 'Turno gravado'));
      const expBtn = el('a', 'btn', 'Exportar .html único');
      expBtn.href = `/api/replays/${encodeURIComponent(rep.id)}/html`;
      expBtn.download = `replay-${rep.id}.html`;
      head.append(expBtn);

      const cols = el('div', 'replay-cols');
      const textPane = el('div', 'replay-text mono');
      const toolsPane = el('div', 'replay-tools');
      cols.append(textPane, toolsPane);

      const controls = el('div', 'replay-controls');
      const playBtn = el('button', 'btn', 'Pausar'); playBtn.type = 'button';
      const speedBtn = el('button', 'btn ghost', '2x'); speedBtn.type = 'button';
      const scrub = el('canvas', 'replay-scrub');
      const timeEl = el('span', 'mono replay-time', '0.0s');
      controls.append(playBtn, speedBtn, scrub, timeEl);
      stage.replaceChildren(head, cols, controls);

      const total = Math.max(100, rep.durationMs || 100);
      let cur = 0, playing = true, speed = 2, lastTs = performance.now();

      const drawAt = t => {
        let txt = '';
        const tools = new Map();
        for (const ev of rep.events) {
          if (ev.t > t) break;
          if (ev.event === 'text') txt += ev.data?.text || '';
          if (ev.event === 'tool') tools.set(ev.data.id, { ...ev.data, status: 'running' });
          if (ev.event === 'tool_done' && tools.has(ev.data.id)) {
            tools.get(ev.data.id).status = ev.data.denied ? 'denied' : ev.data.error ? 'error' : 'done';
          }
        }
        textPane.textContent = txt || '(aguardando resposta…)';
        toolsPane.replaceChildren(...[...tools.values()].map(item => {
          const row = el('div', `replay-tool ${item.status}`);
          row.append(el('strong', null, item.name), el('span', 'mono', item.title || item.status));
          return row;
        }));
        timeEl.textContent = `${(t / 1000).toFixed(1)}s / ${(total / 1000).toFixed(1)}s`;

        const w = scrub.width = scrub.clientWidth || 320;
        const h = scrub.height = 24;
        const ctx = scrub.getContext('2d');
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = 'rgba(255,255,255,0.12)';
        ctx.fillRect(0, 10, w, 4);
        ctx.fillStyle = '#e66d34';
        ctx.fillRect(0, 10, w * Math.min(1, t / total), 4);
        for (const ev of rep.events) {
          if (ev.event !== 'tool') continue;
          ctx.fillStyle = ev.t <= t ? '#ededef' : 'rgba(255,255,255,0.3)';
          ctx.fillRect((ev.t / total) * w, 5, 2, 14);
        }
      };

      playBtn.onclick = () => { playing = !playing; playBtn.textContent = playing ? 'Pausar' : 'Reproduzir'; lastTs = performance.now(); };
      speedBtn.onclick = () => { speed = speed === 1 ? 2 : speed === 2 ? 4 : 1; speedBtn.textContent = `${speed}x`; };
      scrub.onclick = e => {
        const r = scrub.getBoundingClientRect();
        cur = Math.max(0, Math.min(total, ((e.clientX - r.left) / r.width) * total));
        drawAt(cur);
      };
      const tick = now => {
        if (!scrub.isConnected) return;
        const dt = now - lastTs; lastTs = now;
        if (playing) {
          cur += dt * speed;
          if (cur >= total) { cur = total; playing = false; playBtn.textContent = 'Reproduzir'; }
          drawAt(cur);
        }
        animId = requestAnimationFrame(tick);
      };
      drawAt(0);
      animId = requestAnimationFrame(tick);
    };

    for (const item of list) {
      const b = el('button', 'replay-item');
      b.type = 'button';
      b.dataset.id = item.id;
      b.append(el('strong', null, item.title), el('span', 'mono', `${item.model} · ${item.prompt || 'turno'}`));
      b.onclick = () => loadOne(item.id);
      side.append(b);
    }
    loadOne(list[0].id);
  }

  // ---------- 3. Duelo Cego (git worktree) ----------
  async function renderDuel(body) {
    const pid = activeProjectId();
    const stats = await api('/api/duels/stats').catch(() => ({ total: 0, wins: { claude: 0, gemini: 0 } }));
    const wrap = el('div', 'duel-wrap');

    const score = el('div', 'duel-score');
    const cPct = stats.total ? Math.round((stats.wins.claude / stats.total) * 100) : 0;
    const gPct = stats.total ? Math.round((stats.wins.gemini / stats.total) * 100) : 0;
    score.textContent = stats.total
      ? `Placar pessoal (${stats.total} duelos): Claude ${stats.wins.claude} (${cPct}%) · Antigravity ${stats.wins.gemini} (${gPct}%)`
      : 'Placar pessoal: nenhum duelo votado ainda. Claude e Antigravity rodam em worktrees isolados e anônimos (A vs B).';

    const form = el('form', 'duel-form');
    const inp = el('textarea');
    inp.rows = 2;
    inp.placeholder = pid
      ? 'Descreva a tarefa para Claude e Antigravity competirem às cegas neste projeto…'
      : 'Selecione um projeto primeiro para iniciar um duelo em git worktree.';
    inp.disabled = !pid;
    const goBtn = el('button', 'btn allow', 'Iniciar duelo cego');
    goBtn.type = 'submit';
    goBtn.disabled = !pid;
    form.append(inp, goBtn);

    const arena = el('div', 'duel-arena');
    wrap.append(score, form, arena);
    body.replaceChildren(wrap);

    form.onsubmit = async e => {
      e.preventDefault();
      const prompt = inp.value.trim();
      if (!prompt || !pid) return;
      goBtn.disabled = true;
      goBtn.textContent = 'Rodando A e B em worktrees…';
      arena.replaceChildren(el('p', 'studio-empty', 'Executando Claude e Antigravity em paralelo nos dois worktrees isolados…'));
      try {
        const res = await postJson('/api/duels/start', { projectId: pid, prompt });
        const grid = el('div', 'duel-grid');
        const makeCol = (slot, data) => {
          const card = el('div', 'duel-card');
          const head = el('div', 'duel-card-head');
          const chkBadge = data.check
            ? (data.check.ok ? ' · testes OK' : ' · testes falharam')
            : '';
          head.append(
            el('strong', null, `Candidato ${slot}`),
            el('span', 'mono', `${(data.elapsedMs / 1000).toFixed(1)}s · ${data.toolsCount} ações${chkBadge}`),
          );
          const pre = el('pre', 'duel-diff mono', data.diff || data.text || data.error || '(sem alterações)');
          const pick = el('button', 'btn allow', `Escolher ${slot} e aplicar`);
          pick.type = 'button';
          pick.onclick = async () => {
            pick.disabled = true;
            try {
              const r = await postJson(`/api/duels/${res.duelId}/pick`, { choice: slot });
              const winName = r.winnerModel === 'gemini' ? 'Antigravity' : 'Claude';
              toast(`Vencedor: ${winName} (era ${slot})${r.applied ? ' · patch aplicado' : ''}`);
              refreshGitChip?.(true);
              renderDuel(body);
            } catch (err) {
              toast(err.message, 'error');
              pick.disabled = false;
            }
          };
          card.append(head, pre, pick);
          return card;
        };
        grid.append(makeCol('A', res.A), makeCol('B', res.B));
        const cancelBtn = el('button', 'btn ghost', 'Descartar ambos');
        cancelBtn.type = 'button';
        cancelBtn.onclick = async () => {
          await postJson(`/api/duels/${res.duelId}/cancel`, {}).catch(() => {});
          arena.replaceChildren();
          toast('Worktrees limpos');
        };
        arena.replaceChildren(grid, cancelBtn);
      } catch (err) {
        arena.replaceChildren(el('p', 'studio-empty', `Erro no duelo: ${err.message}`));
      } finally {
        goBtn.disabled = false;
        goBtn.textContent = 'Iniciar duelo cego';
      }
    };
  }

  // ---------- 4. Alterações da sessão + Procedência por linha ----------
  async function renderChanges(body) {
    const pid = activeProjectId();
    if (!pid) {
      body.replaceChildren(el('p', 'studio-empty', 'Selecione um projeto para acompanhar as alterações da sessão.'));
      return;
    }
    const data = await api(`/api/projects/${pid}/changes`).catch(() => null);
    if (!data?.isRepo) {
      body.replaceChildren(el('p', 'studio-empty', 'Esta pasta não é um repositório Git.'));
      return;
    }
    if (!data.files.length) {
      body.replaceChildren(el('p', 'studio-empty', `Working tree limpa na branch ${data.branch}.`));
      return;
    }
    const shell = el('div', 'changes-shell');
    const list = el('div', 'changes-list');
    const detail = el('div', 'changes-detail');
    shell.append(list, detail);
    body.replaceChildren(shell);

    const showDiff = async file => {
      detail.replaceChildren(el('p', 'studio-empty', `Carregando diff de ${file}…`));
      const { diff } = await api(`/api/projects/${pid}/git/diff?file=${encodeURIComponent(file)}`).catch(() => ({ diff: '' }));
      detail.replaceChildren(el('pre', 'duel-diff mono', diff || '(sem diff)'));
    };

    const showProvenance = async file => {
      detail.replaceChildren(el('p', 'studio-empty', `Lendo procedência (git blame) de ${file}…`));
      const res = await api(`/api/projects/${pid}/provenance?file=${encodeURIComponent(file)}`).catch(err => ({ error: err.message }));
      if (res.error) { detail.replaceChildren(el('p', 'studio-empty', res.error)); return; }
      const box = el('div', 'prov-box');
      const head = el('div', 'prov-head', `Procedência · ${file} (ponto laranja = IA, círculo vazio = humano)`);
      const table = el('div', 'prov-lines mono');
      for (const row of res.lines) {
        const line = el('div', `prov-line${row.agent ? ' is-agent' : ''}`);
        const dot = el('span', `prov-dot${row.agent ? ' ai' : ''}`);
        dot.title = row.agent
          ? `${row.agent.model === 'gemini' ? 'Antigravity' : 'Claude'} · "${row.agent.prompt || row.agent.title}" (clique para abrir)`
          : `${row.author} · ${row.commit} · ${row.summary}`;
        if (row.agent?.convId) {
          dot.classList.add('clickable');
          dot.onclick = () => {
            document.querySelector('#studio-dialog')?.close();
            openConversation(row.agent.convId);
          };
        }
        line.append(dot, el('span', 'prov-num', String(row.line)), el('span', 'prov-code', row.text));
        table.append(line);
      }
      box.append(head, table);
      detail.replaceChildren(box);
    };

    for (const f of data.files) {
      const row = el('div', 'change-row');
      const nameBtn = el('button', 'change-name mono', f.path);
      nameBtn.type = 'button';
      nameBtn.onclick = () => showDiff(f.path);
      const stats = el('span', 'change-stats mono', `+${f.added} -${f.removed}`);
      const provBtn = el('button', 'btn ghost', 'Blame');
      provBtn.type = 'button';
      provBtn.title = 'Ver procedência por linha';
      provBtn.onclick = () => showProvenance(f.path);
      const revBtn = el('button', 'btn ghost', 'Reverter');
      revBtn.type = 'button';
      revBtn.onclick = async () => {
        if (!confirm(`Reverter alterações em "${f.path}"?`)) return;
        const r = await postJson(`/api/projects/${pid}/revert`, { file: f.path });
        if (r.ok) {
          toast(`Revertido: ${f.path}`);
          refreshGitChip?.(true);
          renderChanges(body);
        }
      };
      row.append(nameBtn, stats, provBtn, revBtn);
      list.append(row);
    }
    showDiff(data.files[0].path);
  }

  // ---------- 5. Grafo visual de ramificações (fork SVG) ----------
  async function renderForkTree(body) {
    const cid = currentConvId();
    if (!cid) {
      body.replaceChildren(el('p', 'studio-empty', 'Abra uma conversa para visualizar a árvore de ramificações.'));
      return;
    }
    const tree = await api(`/api/conversations/${cid}/tree`).catch(() => null);
    if (!tree?.nodes?.length) {
      body.replaceChildren(el('p', 'studio-empty', 'Conversa sem histórico de ramificações.'));
      return;
    }
    const byDepth = new Map();
    for (const n of tree.nodes) {
      if (!byDepth.has(n.depth)) byDepth.set(n.depth, []);
      byDepth.get(n.depth).push(n);
    }
    const pos = new Map();
    const rowH = 68, colW = 220;
    let maxW = 300, maxH = 120;
    for (const [depth, list] of byDepth) {
      list.forEach((n, i) => {
        const x = 36 + depth * colW;
        const y = 36 + i * rowH;
        pos.set(n.id, { x, y, n });
        maxW = Math.max(maxW, x + 200);
        maxH = Math.max(maxH, y + 64);
      });
    }
    const wrap = el('div', 'tree-wrap');
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('width', String(maxW));
    svg.setAttribute('height', String(maxH));
    svg.classList.add('tree-svg');

    for (const { x, y, n } of pos.values()) {
      if (n.parentId && pos.has(n.parentId)) {
        const p = pos.get(n.parentId);
        const path = document.createElementNS(svgNS, 'path');
        const mx = (p.x + 150 + x) / 2;
        path.setAttribute('d', `M ${p.x + 150} ${p.y + 20} C ${mx} ${p.y + 20}, ${mx} ${y + 20}, ${x} ${y + 20}`);
        path.setAttribute('fill', 'none');
        path.setAttribute('stroke', 'currentColor');
        path.setAttribute('stroke-opacity', '0.28');
        path.setAttribute('stroke-width', '1.5');
        svg.append(path);
      }
    }
    wrap.append(svg);

    for (const { x, y, n } of pos.values()) {
      const btn = el('button', `tree-node${n.current ? ' active' : ''}`);
      btn.type = 'button';
      btn.style.left = `${x}px`;
      btn.style.top = `${y}px`;
      btn.append(
        el('span', 'tree-badge', n.model === 'gemini' ? 'AGY' : 'CL'),
        el('span', 'tree-title', n.title || 'Sem título'),
      );
      btn.onclick = () => {
        document.querySelector('#studio-dialog')?.close();
        openConversation(n.id);
      };
      wrap.append(btn);
    }
    body.replaceChildren(wrap);
  }

  function open(tab = 'radar') {
    const dlg = document.querySelector('#studio-dialog');
    const body = document.querySelector('#studio-body');
    if (!dlg || !body) return;
    dlg.querySelectorAll('.studio-tab').forEach(b => {
      b.classList.toggle('active', b.dataset.tab === tab);
      b.onclick = () => open(b.dataset.tab);
    });
    if (!dlg.open) dlg.showModal();
    if (tab === 'radar') renderRadar(body);
    else if (tab === 'replay') renderReplays(body);
    else if (tab === 'duel') renderDuel(body);
    else if (tab === 'changes') renderChanges(body);
    else if (tab === 'tree') renderForkTree(body);
  }

  return { open, notifyFileActivity };
}
