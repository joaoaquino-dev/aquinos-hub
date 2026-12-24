import { render, renderTail, inline } from './md.js';
// Marcador de memória automática (o servidor grava e remove); some da tela já durante o streaming, mesmo sem fechar.
// Mesma regra de codeEnd (src/memory.js): ``` fecha só com ```, ~~~ só com ~~~; bloco aberto não esconde nada.
const codeEnd = t => { let open = null, end = 0; for (const m of t.matchAll(/```|~~~/g)) { if (!open) open = m[0]; else if (m[0] === open) { open = null; end = m.index + 3; } } return open ? -1 : end; };
const hideMemory = t => { const cut = codeEnd(t); if (cut < 0) return t; return t.slice(0, cut) + t.slice(cut).replace(/<memoria\b[^>]*>[\s\S]*?(?:<\/memoria>[ \t]*\n?|$)/gi, ''); };
import { createRunFeed } from './run-feed.js';
import { DEFAULT_PREFS, normalizePrefs, previewText, formatTabTitle, projectAttention, createNotifier, limitAlerts } from './notify.js';
import { createQueue } from './queue.js';
import { exportFilename, formatConversationMarkdown } from './export.js';
import { normalizeLang, isPreviewable, inferTitle, artifactFilename, artifactVersions, artifactMarkdown, buildPreviewSrcdoc } from './artifacts.js';
import { extractDiffSpec, computeLineDiff, buildLineHunks, applySelectedLineHunks } from './diff.js';
import { dictate } from './voice.js';
import { parseChoiceMessage, formatChoiceReply } from './choices.js';
import { sound, isSoundEnabled, toggleSound } from './sound.js';
import { createStudio } from './studio.js';

const $ = s => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

// Ícones de traço (estilo lucide), injetados nos [data-icon]
const ICONS = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>',
  clip: '<path d="m21 11-8.5 8.5a5 5 0 0 1-7-7L14 4a3.5 3.5 0 0 1 5 5l-8.6 8.6a2 2 0 0 1-2.8-2.8L15.5 7"/>',
  up: '<path d="M12 19V5M5 12l7-7 7 7"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/>',
  theme: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  pin: '<path d="M12 17v5M9 3h6l-1 7 4 3H6l4-3z"/>',
  pencil: '<path d="M17 3a2.85 2.85 0 0 1 4 4L7.5 20.5 2 22l1.5-5.5z"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  desktop: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>',
  docs: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h5"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
  code: '<path d="m16 18 6-6-6-6M8 6l-6 6 6 6"/>',
  drive: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 12h.01M10 12h.01"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  arrowUp: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.77 1.02 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>',
  arrowLeft: '<path d="M19 12H5M12 19l-7-7 7-7"/>',
  arrowRight: '<path d="M5 12h14M12 5l7 7-7 7"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-2.64-6.36L21 8"/><path d="M21 3v5h-5"/>',
  archive: '<rect x="2" y="4" width="20" height="5" rx="1"/><path d="M4 9v9a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9M10 13h4"/>',
  fork: '<circle cx="6" cy="6" r="3"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M6 9v6M18 9a9 9 0 0 1-9 9"/>',
  mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 19v3M8 22h8"/>',
  sidebar: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18"/>',
  layers: '<path d="m12 2 9 5-9 5-9-5 9-5z"/><path d="m3 12 9 5 9-5"/><path d="m3 17 9 5 9-5"/>',
  external: '<path d="M14 3h7v7M10 14 21 3M19 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5"/>',
  maximize: '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>',
  minimize: '<path d="M4 14h6v6M20 10h-6V4M14 10l7-7M10 14l-7 7"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  arrowDown: '<path d="M12 5v14M19 12l-7 7-7-7"/>',
  more: '<circle cx="5" cy="12" r="1.5" fill="currentColor"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/><circle cx="19" cy="12" r="1.5" fill="currentColor"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  radar: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="M12 3v4M12 12l6-4"/>',
  columns: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M12 3v18"/>',
  volume: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a9 9 0 0 1 0 14"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  play: '<polygon points="6 4 20 12 6 20 6 4"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>',
};
const icon = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
const paintIcons = (root = document) => root.querySelectorAll('[data-icon]:empty').forEach(e => { e.innerHTML = icon(e.dataset.icon); });

const TOOL_NAMES = {
  Read: 'Ler arquivo', read_file: 'Ler arquivo', view_file: 'Ler arquivo',
  Write: 'Criar arquivo', write_file: 'Criar arquivo', write_to_file: 'Criar arquivo',
  Edit: 'Editar arquivo', MultiEdit: 'Editar arquivo', NotebookEdit: 'Editar notebook', replace_file_content: 'Editar arquivo', edit: 'Editar arquivo',
  Bash: 'Rodar comando', PowerShell: 'Rodar comando', run_command: 'Rodar comando', execute: 'Rodar comando',
  Glob: 'Buscar arquivos', Grep: 'Buscar no código', list_dir: 'Listar pasta', find_by_name: 'Buscar arquivos', grep_search: 'Buscar no código',
  WebFetch: 'Abrir página', read_url_content: 'Abrir página', WebSearch: 'Pesquisar na web', search_web: 'Pesquisar na web',
  TodoWrite: 'Atualizar tarefas', Task: 'Subagente',
  browser_navigate: 'Navegar', browser_snapshot: 'Ler página', browser_click: 'Clicar na página',
  browser_type: 'Digitar na página', browser_press_key: 'Pressionar tecla', browser_scroll: 'Rolar página',
  browser_back: 'Voltar página', browser_wait: 'Aguardar página', browser_screenshot: 'Capturar página', browser_eval: 'Executar JS na página',
};
const toolName = n => TOOL_NAMES[n] || TOOL_NAMES[String(n || '').replace(/^mcp__[^_]+__/, '')] || n;
const STATUS = { running: 'executando', done: 'feito', error: 'falhou', denied: 'negado', stopped: 'interrompido' };

const store = {
  get: (k, d) => { try { return JSON.parse(localStorage[k]) ?? d; } catch { return d; } },
  set: (k, v) => { localStorage[k] = JSON.stringify(v); },
};

const state = {
  models: [], modes: [], projects: [], conversations: [],
  current: null,           // conversa aberta {id, title, project_id, messages}
  newProjectId: store.get('newProjectId', null), // pasta escolhida para a próxima conversa nova
  closed: new Set(store.get('closedProjects', [])),
  archivedOpen: store.get('archivedOpen', false),
  pinnedOpen: store.get('pinnedOpen', true),
  sideFilter: store.get('sideFilter', 'all'),
  chatsOpen: store.get('chatsOpen', true),
  dateGroupsClosed: store.get('dateGroupsClosed', {}),
  projectsOpen: store.get('projectsOpen', true),
  attachments: [],         // [{name, path?, loading}]
  runs: new Map(),         // key (convId ou 'pending:N') → execução ativa em background
  queues: new Map(),       // key (convId ou 'pending:N') → createQueue()
  viewKey: null,           // key temporária quando a conversa nova recém-enviada ainda está visível antes do 'start'
  openSeq: 0,              // evita corrida ao clicar rápido entre conversas
  unread: new Set(),       // conversas que receberam resposta/erro em segundo plano
  activityOpen: false,     // painel expansível de execução aberto/fechado
  activityItems: [],       // ferramentas da execução atual ou última execução na conversa aberta
  activityDismissed: false,
  settings: null,
  browser: { running: false, aiActive: false, url: 'about:blank', title: '', viewport: { width: 1280, height: 800 }, history: [] },
};
let pendingSeq = 0;
const currentRun = () => (state.current ? state.runs.get(state.current.id) : state.viewKey ? state.runs.get(state.viewKey) : null) || null;
const currentQueueKey = () => (state.current ? state.current.id : state.viewKey);
const getQueue = (key, create = false) => {
  if (key == null) return null;
  let q = state.queues.get(key);
  if (!q && create) { q = createQueue(); state.queues.set(key, q); }
  return q || null;
};

// ---------- notificações nativas, som e título dinâmico ----------
const getNotifyPrefs = () => normalizePrefs(store.get('notifyPrefs', DEFAULT_PREFS));
function setNotifyPrefs(patch) {
  store.set('notifyPrefs', normalizePrefs({ ...getNotifyPrefs(), ...patch }));
  renderNotifySettings();
}
let nativeNotifyReady = false;
const notifier = createNotifier({
  getPrefs: getNotifyPrefs,
  onOpenConversation: id => openConversation(id),
  onFocusWindow: () => { fetch('/api/focus', { method: 'POST', keepalive: true }).catch(() => {}); },
  isNativeAvailable: () => nativeNotifyReady,
  nativeNotify: ({ id, title, body, convId }) => fetch('/api/notify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, title, body, convId }),
    keepalive: true,
  }).then(r => r.ok ? r.json() : null).then(d => Boolean(d?.ok)).catch(() => false),
  nativeDismiss: id => {
    fetch('/api/notify/dismiss', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
      keepalive: true,
    }).catch(() => {});
  },
});

if (typeof EventSource !== 'undefined') {
  const notifyEs = new EventSource('/api/notify/events');
  notifyEs.addEventListener('ready', e => {
    try {
      const data = JSON.parse(e.data);
      nativeNotifyReady = Boolean(data?.native);
      renderNotifySettings();
    } catch {}
  });
  notifyEs.addEventListener('click', e => {
    try {
      const data = JSON.parse(e.data);
      try { window.focus(); } catch {}
      const id = data?.convId != null ? Number(data.convId) : NaN;
      if (Number.isFinite(id)) openConversation(id);
    } catch {}
  });
}

const isTypingTarget = target => {
  if (!target) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
};
const anyDialogOpen = () => Boolean(document.querySelector('dialog[open]'));

function totalPendingPerms() {
  let n = 0;
  for (const run of state.runs.values()) n += run.pendingPerms || 0;
  return n;
}

function updateDocumentTitle() {
  const baseTitle = state.current ? `${state.current.title} · Aquino Code` : 'Aquino Code';
  document.title = formatTabTitle({ baseTitle, pendingPerms: totalPendingPerms(), unreadCount: state.unread.size });
}

function clearCurrentAttention() {
  if (!notifier.isFocused()) return;
  const id = state.current?.id;
  if (id != null) {
    const had = state.unread.delete(id);
    notifier.dismissConversation(id);
    if (had) renderSidebar();
  }
  updateDocumentTitle();
}
window.addEventListener('focus', clearCurrentAttention);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') clearCurrentAttention(); });

function maybePromptNotifications() {
  if (notifier.permissionState() !== 'default' || store.get('notifyPrompted', false)) return;
  store.set('notifyPrompted', true);
  toast('Quer receber notificações quando a IA responder ou pedir aprovação?', '', {
    duration: 9000,
    action: {
      label: 'Ativar',
      onClick: async () => {
        const res = await notifier.requestPermission();
        renderNotifySettings();
        if (res === 'granted') toast('Notificações ativadas', 'ok');
        else if (res === 'denied') toast('Notificações bloqueadas. Libere para 127.0.0.1 nas configurações do navegador.', 'error');
      },
    },
  });
}

async function api(path, opts = {}) {
  const res = await fetch(path, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Erro ${res.status}`);
  return data;
}
const postJson = (path, body, method = 'POST') => api(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
// Falhas de API sem tratamento viram aviso em vez de sumir em silêncio.
window.addEventListener('unhandledrejection', e => toast(e.reason?.message || 'Ocorreu uma falha inesperada', 'error'));

// ---------- avisos, esqueletos e estados de erro ----------
function toast(text, kind = '', opts = {}) {
  const msg = String(text || '').trim();
  if (!msg) return;
  const host = $('#toasts');
  if (!host) return;
  const normKind = kind === 'error' || kind === 'warn' || kind === 'ok' ? kind : '';
  const sig = `${normKind}:${msg}:${opts.action?.label || ''}`;
  const existing = [...host.querySelectorAll('.toast:not(.out)')].find(n => n.dataset.sig === sig);
  if (!opts.action && existing?._resetTimer) {
    existing._resetTimer();
    return;
  }
  const active = [...host.querySelectorAll('.toast:not(.out)')];
  if (active.length >= 4) active[0]?._close?.();

  const t = el('div', `toast${normKind ? ` ${normKind}` : ''}`);
  t.dataset.sig = sig;
  t.setAttribute('role', normKind === 'error' || normKind === 'warn' ? 'alert' : 'status');
  const ico = el('span', 'toast-ico');
  ico.innerHTML = icon(normKind === 'error' || normKind === 'warn' ? 'alert' : normKind === 'ok' ? 'check' : 'info');
  t.append(ico, el('span', 'toast-text', msg));

  let closed = false, timer = 0;
  const ms = opts.duration ?? (normKind === 'error' ? 6500 : normKind === 'warn' ? 5000 : 3500);
  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    t.classList.add('out');
    setTimeout(() => t.remove(), matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 200);
  };
  const arm = () => { clearTimeout(timer); if (!closed) timer = setTimeout(close, ms); };
  t._close = close;
  t._resetTimer = arm;

  if (opts.action) {
    const b = el('button', 'toast-action', opts.action.label);
    b.type = 'button';
    b.onclick = () => { close(); opts.action.onClick(); };
    t.append(b);
  }
  const xBtn = el('button', 'icon-btn toast-close');
  xBtn.type = 'button';
  xBtn.title = xBtn.ariaLabel = 'Fechar aviso';
  xBtn.innerHTML = icon('x');
  xBtn.onclick = close;
  t.append(xBtn);

  t.addEventListener('mouseenter', () => clearTimeout(timer));
  t.addEventListener('mouseleave', arm);
  t.addEventListener('focusin', () => clearTimeout(timer));
  t.addEventListener('focusout', arm);
  host.append(t);
  arm();
}

function makeSkeleton(variant = 'lines', count = 3, extraCls = '') {
  const sizes = ['lg', 'md', 'sm'];
  const wrap = el('div', `skel-wrap${extraCls ? ` ${extraCls}` : ''}`);
  wrap.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < count; i++) {
    if (variant === 'sidebar') {
      const row = el('div', 'skel-row');
      row.append(el('span', 'skel-dot'), el('span', `skel-bar ${sizes[i % sizes.length]}`));
      wrap.append(row);
    } else if (variant === 'cards') {
      const card = el('div', 'skel-card');
      card.append(el('span', 'skel-bar xs'), el('span', 'skel-bar md'), el('span', 'skel-bar lg'));
      wrap.append(card);
    } else {
      wrap.append(el('span', `skel-bar ${sizes[i % sizes.length]}`));
    }
  }
  return wrap;
}

function errorCard({ title = 'Não foi possível concluir a ação', detail = '', actions = [], compact = false, fullSpan = false } = {}) {
  const box = el('div', `state-error${compact ? ' compact' : ''}${fullSpan ? ' full-span' : ''}`);
  box.setAttribute('role', 'alert');
  const ico = el('span', 'state-error-ico');
  ico.innerHTML = icon('alert');
  const body = el('div', 'state-error-body');
  body.append(el('strong', 'state-error-title', title));
  const cleanDetail = String(detail || '').trim();
  if (cleanDetail && cleanDetail !== title) body.append(el('p', 'state-error-detail', cleanDetail));
  if (actions.length) {
    const row = el('div', 'state-error-actions');
    for (const act of actions) {
      const b = el('button', `btn${act.ghost ? ' ghost' : ''}`, act.label);
      b.type = 'button';
      b.onclick = act.onClick;
      row.append(b);
    }
    body.append(row);
  }
  box.append(ico, body);
  return box;
}

// Resolve com true (confirmação), o texto digitado (quando há value) ou null (cancelou).
function ask({ title, text = '', value, ok = 'Confirmar', danger = false, multiline = false, placeholder = '', allowEmpty = false }) {
  const d = $('#modal'), input = d.querySelector('input'), ta = d.querySelector('textarea'), okBtn = d.querySelector('.ok');
  const field = multiline ? ta : input;
  d.classList.toggle('wide', multiline);
  d.querySelector('h2').textContent = title;
  d.querySelector('p').textContent = text;
  input.hidden = value === undefined || multiline;
  ta.hidden = value === undefined || !multiline;
  field.value = value ?? '';
  field.placeholder = placeholder;
  okBtn.textContent = ok;
  okBtn.classList.toggle('danger', danger);
  d.returnValue = '';
  d.showModal();
  if (value === undefined) okBtn.focus();
  else if (multiline) { field.focus(); field.setSelectionRange(field.value.length, field.value.length); }
  else field.select();
  return new Promise(r => d.addEventListener('close', () => {
    d.classList.remove('wide');
    if (d.returnValue !== 'ok') return r(null);
    if (value === undefined) return r(true);
    const trimmed = field.value.trim();
    r(allowEmpty ? trimmed : (trimmed || null));
  }, { once: true }));
}

// ---------- aprovação automática, por conversa: "permitir tudo" ou "sempre permitir" uma ação ----------
const allowKey = (id = state.current?.id) => `allow:${id ?? 'new'}`;
const getAllow = (id = state.current?.id) => store.get(allowKey(id), { all: false, tools: [] });
function setAllow(a, id = state.current?.id) {
  store.set(allowKey(id), a);
  if ((id ?? null) === (state.current?.id ?? null)) renderAllow();
}
const autoAllowed = (p, id = state.current?.id) => {
  const a = getAllow(id);
  return !p.outside && !p.alwaysAsk && (a.all || a.tools.includes(toolName(p.name)));
};
const MODE_DESC = {
  default: 'Confirma antes de editar arquivos ou rodar comandos',
  acceptEdits: 'Aplica edições direto; pede aprovação só para comandos',
  turbo: 'Executa tudo sem pausar para confirmação',
  plan: 'Apenas lê e planeja, sem alterar nada',
};
function closeComposerPopovers(except = null) {
  let closed = false;
  for (const [popSel, trigSel] of [
    ['#model-popover', '#model-trigger'],
    ['#proj-popover', '#proj-trigger'],
    ['#mode-popover', '#mode-trigger'],
    ['#topbar-more-menu', '#topbar-more'],
  ]) {
    const p = $(popSel), t = $(trigSel);
    if (p && p !== except && !p.hidden) {
      p.hidden = true;
      t?.setAttribute('aria-expanded', 'false');
      closed = true;
    }
  }
  return closed;
}

function focusPopoverFirst(pop) {
  if (!pop || pop.hidden) return;
  const target = pop.querySelector('button.active:not([hidden]):not(:disabled), button:not([hidden]):not(:disabled)');
  target?.focus();
}

function bindPopoverKeyboard(pop, trigger) {
  if (!pop) return;
  pop.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeComposerPopovers();
      trigger?.focus();
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const items = [...pop.querySelectorAll('button:not([hidden]):not(:disabled)')];
      if (!items.length) return;
      e.preventDefault();
      const idx = items.indexOf(document.activeElement);
      const next = e.key === 'ArrowDown'
        ? (idx < 0 ? 0 : (idx + 1) % items.length)
        : (idx <= 0 ? items.length - 1 : idx - 1);
      items[next]?.focus();
    }
  });
}
function syncModeUi() {
  const mode = $('#mode');
  if (!mode) return;
  const isTurbo = mode.value === 'turbo';
  mode.classList.toggle('turbo', isTurbo);
  const trig = $('#mode-trigger');
  const lbl = $('#mode-trigger-label');
  if (trig) trig.classList.toggle('turbo', isTurbo);
  if (lbl) {
    lbl.textContent = mode.options[mode.selectedIndex]?.textContent || 'Pedir aprovação';
    lbl.dataset.short = ({ default: 'Manual', acceptEdits: 'Edições', turbo: 'Turbo', plan: 'Plano' })[mode.value] || lbl.textContent;
    trig.setAttribute('aria-label', lbl.textContent);
  }
  const list = $('#mode-list');
  if (list && state.modes?.length) {
    list.replaceChildren(...state.modes.map(m => {
      const b = el('button', `pp-item${m.id === mode.value ? ' active' : ''}${m.id === 'turbo' ? ' is-turbo' : ''}`);
      b.type = 'button';
      b.append(el('span', 'pp-title', m.name), el('span', 'pp-sub', MODE_DESC[m.id] || ''));
      b.onclick = () => {
        mode.value = m.id;
        mode.dispatchEvent(new Event('change'));
        closeComposerPopovers();
      };
      return b;
    }));
  }
  renderAllow();
}
function renderAllow() {
  const bar = $('#allow');
  if (!bar) return;
  if ($('#mode')?.value === 'turbo') {
    const turbo = el('button', 'chip toggle turbo', 'Modo Turbo');
    turbo.type = 'button';
    turbo.setAttribute('aria-pressed', 'true');
    turbo.title = 'Modo Turbo ativo: todas as ações rodam sem pedir aprovação. Clique para voltar a pedir aprovação.';
    turbo.onclick = () => {
      const m = $('#mode');
      m.value = 'default';
      store.set('mode', 'default');
      syncModeUi();
      toast('Modo Turbo desativado');
    };
    bar.replaceChildren(turbo);
    return;
  }
  const a = getAllow();
  const all = el('button', `chip toggle${a.all ? ' on' : ''}`, a.all ? 'Permitindo tudo' : 'Aprovação manual');
  all.type = 'button';
  all.setAttribute('aria-pressed', a.all);
  all.title = a.all ? 'Clique para voltar a pedir aprovação' : 'Permitir todas as ações nesta conversa';
  all.onclick = async () => {
    if (!a.all && !await ask({ title: 'Permitir tudo nesta conversa?', text: 'As ações dentro da pasta do projeto rodam sem perguntar. Ações fora da pasta continuam pedindo. Dá para desligar a qualquer momento por aqui.', ok: 'Permitir tudo' })) return;
    setAllow({ ...a, all: !a.all });
    toast(a.all ? 'Voltei a pedir aprovação' : 'Permitindo tudo nesta conversa');
  };
  bar.replaceChildren(all, ...a.tools.map(t => {
    const b = el('button', 'chip rule', `Sempre: ${t}`);
    b.type = 'button';
    b.title = `Parar de permitir "${t}" automaticamente`;
    b.append(el('span', 'x', '×'));
    b.onclick = () => { setAllow({ ...a, tools: a.tools.filter(x => x !== t) }); toast(`"${t}" volta a pedir aprovação`); };
    return b;
  }));
}

// ---------- tema ----------
function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.theme = theme;
  $('#theme-label').textContent = theme === 'dark' ? 'Tema claro' : 'Tema escuro';
  document.querySelector('meta[name=theme-color]').content = theme === 'dark' ? '#070708' : '#e6e6e8';
  if (typeof refreshArtifactPreviewTheme === 'function') refreshArtifactPreviewTheme();
}
$('#theme').onclick = () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');

// ---------- sidebar ----------
const CONV_DRAG_TYPE = 'application/x-hub-conversation';
let draggingConvId = null;

function isConvDrag(e) {
  return draggingConvId != null || Boolean(e.dataTransfer?.types?.includes(CONV_DRAG_TYPE));
}

async function moveConversation(convId, targetProjectId) {
  const conv = state.conversations.find(c => c.id === convId);
  if (!conv || (conv.project_id ?? null) === (targetProjectId ?? null)) return;
  try {
    await postJson(`/api/conversations/${convId}`, { projectId: targetProjectId }, 'PATCH');
    if (state.current?.id === convId) {
      state.current.project_id = targetProjectId;
      renderHeader();
    }
    if (targetProjectId != null) {
      state.closed.delete(targetProjectId);
      store.set('closedProjects', [...state.closed]);
    }
    await loadSidebar();
    const targetName = targetProjectId != null ? (projectOf(targetProjectId)?.name || 'Projeto') : 'Conversas';
    toast(`Conversa movida para "${targetName}"`);
  } catch (err) {
    toast(err.message, 'error');
  }
}

function bindConvDropZone(zone, targetProjectId) {
  zone.ondragover = e => {
    if (!isConvDrag(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    zone.classList.add('drop-target');
  };
  zone.ondragleave = e => {
    if (!zone.contains(e.relatedTarget)) zone.classList.remove('drop-target');
  };
  zone.ondrop = e => {
    if (!isConvDrag(e)) return;
    e.preventDefault();
    zone.classList.remove('drop-target');
    const id = Number(e.dataTransfer.getData(CONV_DRAG_TYPE) || draggingConvId);
    draggingConvId = null;
    if (id) moveConversation(id, targetProjectId);
  };
}

function convItem(c, { showProject = false } = {}) {
  const run = state.runs.get(c.id);
  const unread = !run && state.unread.has(c.id);
  const archived = !!c.archived;
  const li = el('li', `item${state.current?.id === c.id ? ' active' : ''}${run ? ' running' : ''}${run?.pendingPerms ? ' needs-perm' : ''}${archived ? ' archived' : ''}`);
  li.tabIndex = 0;
  li.draggable = !archived;
  li.dataset.convId = String(c.id);
  li.ondragstart = e => {
    draggingConvId = c.id;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData(CONV_DRAG_TYPE, String(c.id));
    li.classList.add('dragging');
  };
  li.ondragend = () => {
    draggingConvId = null;
    li.classList.remove('dragging');
    document.querySelectorAll('#sidebar .drop-target').forEach(z => z.classList.remove('drop-target'));
  };
  const dot = run
    ? `<span class="dot" title="${run.pendingPerms ? 'Aguardando aprovação' : 'Respondendo…'}"></span>`
    : unread ? '<span class="dot unread" title="Nova resposta"></span>' : '';
  const pinBtn = archived ? '' : `<button class="icon-btn pin${c.pinned ? ' on' : ''}" type="button" title="${c.pinned ? 'Desafixar' : 'Fixar no topo'}" aria-label="${c.pinned ? 'Desafixar' : 'Fixar no topo'}">${icon('pin')}</button>`;
  const archTitle = archived ? 'Desarquivar conversa' : 'Arquivar conversa';
  const projName = showProject && c.project_id ? state.projects.find(p => p.id === c.project_id)?.name : '';
  const projBadge = projName ? '<span class="conv-proj"></span>' : '';
  li.innerHTML = `${dot}<span class="label"></span>${projBadge}<span class="tag"></span><span class="actions">${pinBtn}<button class="icon-btn arch" type="button" title="${archTitle}" aria-label="${archTitle}">${icon('archive')}</button><button class="icon-btn ren" type="button" title="Renomear conversa" aria-label="Renomear conversa">${icon('pencil')}</button><button class="icon-btn del" type="button" title="Apagar conversa" aria-label="Apagar conversa">${icon('x')}</button></span>`;
  li.querySelector('.label').textContent = c.title;
  if (projName) li.querySelector('.conv-proj').textContent = projName;
  const aiTag = li.querySelector('.tag');
  const tagClass = c.model === 'gemini' ? 'ai-gem' : c.model === 'chatgpt' ? 'ai-chatgpt' : 'ai-claude';
  const tagName = state.models.find(m => m.id === c.model)?.name || (c.model === 'gemini' ? 'Antigravity' : c.model === 'chatgpt' ? 'ChatGPT' : 'Claude');
  const tagShort = c.model === 'gemini' ? 'AGY' : c.model === 'chatgpt' ? 'GPT' : 'CL';
  aiTag.className = `tag ai-tag ${tagClass}`;
  aiTag.title = tagName;
  aiTag.innerHTML = `<img src="${aiIcon(c.model)}" alt=""><span>${tagShort}</span>`;
  li.onclick = () => openConversation(c.id);
  const pinEl = li.querySelector('.pin');
  if (pinEl) {
    pinEl.onclick = async e => {
      e.stopPropagation();
      await postJson(`/api/conversations/${c.id}`, { pinned: !c.pinned }, 'PATCH');
      await loadSidebar();
    };
  }
  li.querySelector('.arch').onclick = async e => {
    e.stopPropagation();
    const next = !archived;
    await postJson(`/api/conversations/${c.id}`, { archived: next }, 'PATCH');
    await loadSidebar();
    if (next) {
      toast('Conversa arquivada', '', {
        action: {
          label: 'Desfazer',
          onClick: async () => {
            await postJson(`/api/conversations/${c.id}`, { archived: false }, 'PATCH');
            await loadSidebar();
          },
        },
      });
    } else {
      toast('Conversa restaurada');
    }
  };
  li.querySelector('.ren').onclick = e => { e.stopPropagation(); renameConversation(c); };
  li.ondblclick = () => renameConversation(c);
  li.onkeydown = e => { if (e.key === 'Enter') openConversation(c.id); if (e.key === 'F2') renameConversation(c); };
  li.querySelector('.del').onclick = async e => {
    e.stopPropagation();
    if (!await ask({ title: 'Apagar conversa?', text: `"${c.title}" some do Aquino Code.`, ok: 'Apagar', danger: true })) return;
    stopRun(state.runs.get(c.id));
    await api(`/api/conversations/${c.id}`, { method: 'DELETE' });
    if (state.current?.id === c.id) newConversation(state.current.project_id);
    await loadSidebar();
  };
  return li;
}

// Abas de conversas abertas: trocar entre 2 ou 3 conversas sem rolar a barra lateral.
const MAX_TABS = 8;
let openTabs = (store.get('openTabs', []) || []).map(Number).filter(Number.isFinite);
function saveTabs() { store.set('openTabs', openTabs); }
function touchTab(id) {
  id = Number(id);
  if (!openTabs.includes(id)) {
    openTabs.push(id);
    if (openTabs.length > MAX_TABS) openTabs.splice(openTabs.findIndex(t => t !== id), 1);
    saveTabs();
  }
}
function closeTab(id) {
  const i = openTabs.indexOf(id);
  if (i < 0) return;
  openTabs.splice(i, 1);
  saveTabs();
  if (state.current?.id === id) {
    const next = openTabs[Math.min(i, openTabs.length - 1)];
    if (next != null) { openConversation(next); return; }
    newConversation(state.current.project_id ?? null);
    return;
  }
  renderTabs();
}
function renderTabs() {
  const bar = $('#tabstrip');
  if (!bar) return;
  if (state.current?.id != null) touchTab(state.current.id);
  if (!state.conversations.length) return;
  const live = openTabs.filter(id => state.conversations.some(c => c.id === id && !c.archived));
  if (live.length !== openTabs.length) { openTabs = live; saveTabs(); }
  bar.hidden = openTabs.length < 2;
  bar.replaceChildren();
  openTabs.forEach((id, n) => {
    const c = state.conversations.find(x => x.id === id);
    const run = state.runs.get(id);
    const st = run?.pendingPerms ? ' needs-perm' : run ? ' running' : state.unread.has(id) ? ' unread' : '';
    const tab = el('div', `tab${state.current?.id === id ? ' active' : ''}${st}`);
    tab.setAttribute('role', 'tab');
    tab.title = `${c.title || 'Conversa'} (Alt+${n + 1})`;
    tab.innerHTML = '<span class="tab-dot"></span><span class="tab-label"></span><button class="tab-x" type="button" aria-label="Fechar aba"></button>';
    tab.querySelector('.tab-label').textContent = c.title || 'Conversa';
    tab.querySelector('.tab-x').innerHTML = icon('x');
    tab.onclick = () => openConversation(id);
    tab.onauxclick = e => { if (e.button === 1) closeTab(id); };
    tab.querySelector('.tab-x').onclick = e => { e.stopPropagation(); closeTab(id); };
    bar.append(tab);
  });
  bar.querySelector('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
document.addEventListener('keydown', e => {
  if (!e.altKey || e.ctrlKey || e.metaKey || !/^[1-9]$/.test(e.key)) return;
  const id = openTabs[Number(e.key) - 1];
  if (id != null) { e.preventDefault(); openConversation(id); }
});

function renderSidebar() {
  renderTabs();
  let filterProjectId = null;
  if (typeof state.sideFilter === 'string' && state.sideFilter.startsWith('p:')) {
    const id = Number(state.sideFilter.slice(2));
    if (state.projects.some(p => p.id === id)) filterProjectId = id;
    else { state.sideFilter = 'all'; store.set('sideFilter', 'all'); }
  } else if (state.sideFilter !== 'all' && state.sideFilter !== 'loose') {
    state.sideFilter = 'all';
  }
  const filterWrap = $('#side-filter');
  const filterSel = $('#side-project-filter');
  if (filterWrap && filterSel) {
    filterWrap.hidden = state.projects.length === 0;
    const opts = [
      new Option('Todos os projetos', 'all'),
      ...state.projects.map(p => new Option(p.name, `p:${p.id}`)),
      new Option('Só conversas soltas', 'loose'),
    ];
    filterSel.replaceChildren(...opts);
    filterSel.value = state.sideFilter;
    $('#side-filter-clear').hidden = state.sideFilter === 'all';
  }
  const matchesFilter = c => {
    if (state.sideFilter === 'all') return true;
    if (state.sideFilter === 'loose') return !c.project_id;
    return c.project_id === filterProjectId;
  };

  const activeConvs = state.conversations.filter(c => !c.archived);
  const archivedConvs = state.conversations.filter(c => c.archived && matchesFilter(c));
  const pinnedConvs = activeConvs.filter(c => c.pinned && matchesFilter(c));

  const pinnedSec = $('#pinned-section');
  if (pinnedSec) {
    pinnedSec.hidden = pinnedConvs.length === 0;
    pinnedSec.classList.toggle('open', state.pinnedOpen);
    $('#pinned-count').textContent = String(pinnedConvs.length);
    $('#pinned-toggle').setAttribute('aria-expanded', String(state.pinnedOpen));
    const pinnedList = $('#pinned-chats');
    pinnedList.hidden = !state.pinnedOpen;
    pinnedList.replaceChildren(...pinnedConvs.map(c => convItem(c, { showProject: state.sideFilter === 'all' })));
  }

  const projectsSec = $('#projects-section');
  const projects = $('#projects');
  projects.replaceChildren();
  projectsSec.hidden = state.sideFilter === 'loose';
  const visibleProjects = filterProjectId != null ? state.projects.filter(p => p.id === filterProjectId) : state.projects;
  for (const p of visibleProjects) {
    const allProjConvs = activeConvs.filter(c => c.project_id === p.id);
    const convs = allProjConvs.filter(c => !c.pinned);
    const attn = projectAttention({
      projectId: p.id,
      convIds: allProjConvs.map(c => c.id),
      runs: state.runs,
      unread: state.unread,
    });
    const isClosed = filterProjectId === p.id ? false : state.closed.has(p.id);
    const li = el('li', `project${isClosed ? ' closed' : ''}`);
    const row = el('div', `item${attn?.kind === 'needs-perm' ? ' needs-perm' : ''}${attn?.kind === 'running' ? ' running' : ''}`);
    row.title = p.path;
    const dot = attn
      ? `<span class="dot${attn.kind === 'unread' ? ' unread' : ''}" title="${attn.title}"></span>`
      : '';
    const hasInst = Boolean(p.instructions?.trim());
    const hasCheck = Boolean(p.check_cmd?.trim());
    row.innerHTML = `<span data-icon="folder"></span><span class="label"></span>${dot}<span class="actions">
      <button class="icon-btn new" type="button" title="Nova conversa neste projeto" aria-label="Nova conversa neste projeto">${icon('plus')}</button>
      <button class="icon-btn chk${hasCheck ? ' on' : ''}" type="button" title="${hasCheck ? `Checagem: ${p.check_cmd}` : 'Configurar comando de checagem (ex.: npm test)'}" aria-label="Comando de checagem do projeto">${icon('check')}</button>
      <button class="icon-btn inst${hasInst ? ' on' : ''}" type="button" title="${hasInst ? 'Instruções do projeto (ativas)' : 'Instruções do projeto'}" aria-label="Instruções do projeto">${icon('docs')}</button>
      <button class="icon-btn ren" type="button" title="Renomear projeto" aria-label="Renomear projeto">${icon('pencil')}</button>
      <button class="icon-btn del" type="button" title="Remover projeto da lista" aria-label="Remover projeto da lista">${icon('x')}</button></span>`;
    row.querySelector('.label').textContent = p.name;
    row.onclick = () => {
      state.closed.has(p.id) ? state.closed.delete(p.id) : state.closed.add(p.id);
      store.set('closedProjects', [...state.closed]);
      li.classList.toggle('closed');
    };
    row.querySelector('.new').onclick = e => { e.stopPropagation(); newConversation(p.id); };
    row.querySelector('.chk').onclick = async e => {
      e.stopPropagation();
      const checkCmd = await ask({
        title: `Checagem · ${p.name}`,
        text: 'Comando executado ao clicar em "Checar" no topo (ex.: npm test, mvn test). Deixe vazio para remover.',
        value: p.check_cmd || '',
        ok: 'Salvar comando',
        allowEmpty: true,
        placeholder: 'npm test',
      });
      if (checkCmd === null) return;
      await postJson(`/api/projects/${p.id}`, { checkCmd }, 'PATCH');
      await loadSidebar();
      renderHeader();
      toast(checkCmd.trim() ? 'Comando de checagem salvo' : 'Comando de checagem removido');
    };
    row.querySelector('.inst').onclick = async e => {
      e.stopPropagation();
      const instructions = await ask({
        title: `Instruções · ${p.name}`,
        text: 'Prompt de sistema enviado automaticamente ao iniciar conversas neste projeto. Deixe vazio para remover.',
        value: p.instructions || '',
        ok: 'Salvar instruções',
        multiline: true,
        allowEmpty: true,
        placeholder: 'Ex.: Use Node 22 puro sem dependências, responda em português direto e rode npm test ao final.',
      });
      if (instructions === null) return;
      await postJson(`/api/projects/${p.id}`, { instructions }, 'PATCH');
      await loadSidebar();
      toast(instructions ? 'Instruções do projeto salvas' : 'Instruções do projeto removidas');
    };
    const renameProject = async () => {
      const name = (await ask({ title: 'Renomear projeto', text: 'Muda só o nome no Aquino Code. A pasta no disco continua igual.', value: p.name, ok: 'Salvar' }))?.trim();
      if (!name || name === p.name) return;
      await postJson(`/api/projects/${p.id}`, { name }, 'PATCH');
      await loadSidebar();
    };
    row.querySelector('.ren').onclick = e => { e.stopPropagation(); renameProject(); };
    row.ondblclick = e => { e.preventDefault(); renameProject(); };
    row.querySelector('.del').onclick = async e => {
      e.stopPropagation();
      if (!await ask({ title: `Remover "${p.name}" do Aquino Code?`, text: 'As conversas desse projeto no Aquino Code serão apagadas. Os arquivos da pasta não são tocados.', ok: 'Remover', danger: true })) return;
      for (const run of state.runs.values()) if (run.projectId === p.id) stopRun(run);
      await api(`/api/projects/${p.id}`, { method: 'DELETE' });
      if (state.current?.project_id === p.id || state.newProjectId === p.id) newConversation(null);
      await loadSidebar();
    };
    const list = el('ul');
    convs.forEach(c => list.append(convItem(c)));
    if (!convs.length) list.append(el('li', 'empty-note', allProjConvs.length ? 'Fixadas no topo' : 'Nenhuma conversa ainda'));
    li.append(row, list);
    bindConvDropZone(li, p.id);
    projects.append(li);
  }
  if (!state.projects.length) projects.append(el('li', 'empty-note', 'Adicione uma pasta para trabalhar nela'));

  const chatsSec = $('#chats-section');
  const chats = $('#chats');
  chatsSec.hidden = filterProjectId != null;
  const looseAll = activeConvs.filter(c => !c.project_id);
  const looseUnpinned = looseAll.filter(c => !c.pinned);
  chats.replaceChildren();
  if (!looseUnpinned.length) {
    chats.append(el('li', 'empty-note', looseAll.length ? 'Fixadas no topo' : 'Sem conversas soltas'));
  } else {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const dayMs = 86400e3;
    const bucketOf = c => {
      const raw = c.updated_at || c.created_at || '';
      const ts = raw ? new Date(raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`).getTime() : 0;
      if (!ts || Number.isNaN(ts)) return 'Mais antigas';
      if (ts >= startOfToday) return 'Hoje';
      if (ts >= startOfToday - dayMs) return 'Ontem';
      if (ts >= startOfToday - 7 * dayMs) return 'Últimos 7 dias';
      return 'Mais antigas';
    };
    const groups = [];
    const byBucket = new Map();
    for (const c of looseUnpinned) {
      const b = bucketOf(c);
      let g = byBucket.get(b);
      if (!g) { g = { label: b, items: [] }; byBucket.set(b, g); groups.push(g); }
      g.items.push(c);
    }
    const closedMap = state.dateGroupsClosed || {};
    for (const g of groups) {
      const collapsed = !!closedMap[g.label];
      const hd = el('li', 'side-date-group');
      const btn = el('button', 'side-date-toggle');
      btn.type = 'button';
      btn.setAttribute('aria-expanded', String(!collapsed));
      btn.title = collapsed ? `Expandir ${g.label}` : `Recolher ${g.label}`;
      btn.innerHTML = `<span class="side-date-chev" data-icon="chevron"></span><span class="side-date-name"></span><span class="side-date-count"></span>`;
      btn.querySelector('.side-date-name').textContent = g.label;
      btn.querySelector('.side-date-count').textContent = String(g.items.length);
      btn.onclick = () => {
        const next = { ...(state.dateGroupsClosed || {}) };
        if (next[g.label]) delete next[g.label];
        else next[g.label] = true;
        state.dateGroupsClosed = next;
        store.set('dateGroupsClosed', next);
        renderSidebar();
      };
      hd.append(btn);
      chats.append(hd);
      if (!collapsed) {
        for (const c of g.items) chats.append(convItem(c));
      }
    }
  }
  for (const [k, list] of [['chats', chats], ['projects', projects]]) {
    const open = k === 'projects' && filterProjectId != null ? true : state[k + 'Open'];
    list.hidden = !open;
    $(`#${k}-section`).classList.toggle('open', open);
    $(`#${k}-toggle`).setAttribute('aria-expanded', String(open));
  }
  bindConvDropZone(chats.closest('.side-section'), null);

  const archSec = $('#archived-section');
  if (archSec) {
    archSec.hidden = archivedConvs.length === 0;
    archSec.classList.toggle('open', state.archivedOpen);
    $('#archived-count').textContent = String(archivedConvs.length);
    $('#archived-toggle').setAttribute('aria-expanded', String(state.archivedOpen));
    const archList = $('#archived-chats');
    archList.hidden = !state.archivedOpen;
    archList.replaceChildren(...archivedConvs.map(c => convItem(c)));
  }

  paintIcons($('#sidebar'));
  renderProjectPick();
}

for (const k of ['chats', 'projects']) $(`#${k}-toggle`).onclick = () => {
  state[k + 'Open'] = !state[k + 'Open'];
  store.set(k + 'Open', state[k + 'Open']);
  renderSidebar();
};

// Ctrl+R / Ctrl+Shift+R: reinicia o servidor e recarrega quando ele voltar.
document.addEventListener('keydown', async e => {
  if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'r' || e.altKey) return;
  e.preventDefault();
  const restart = force => fetch('/api/restart', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ force }) }).catch(() => null);
  let r = await restart(false);
  if (r?.status === 409 && (await r.clone().json().catch(() => ({}))).busy) {
    if (!confirm('Tem agente respondendo agora. Reiniciar o servidor vai interromper. Continuar?')) return;
    r = await restart(true);
  }
  // espera o servidor velho cair e o novo responder; sem supervisor (409) só recarrega
  for (let i = 0, down = !r?.ok; i < 50; i++) {
    await new Promise(res => setTimeout(res, 200));
    try { if ((await fetch('/api/models')).ok && down) break; } catch { down = true; }
  }
  location.reload();
});

$('#archived-toggle').onclick = () => {
  state.archivedOpen = !state.archivedOpen;
  store.set('archivedOpen', state.archivedOpen);
  renderSidebar();
};
$('#pinned-toggle').onclick = () => {
  state.pinnedOpen = !state.pinnedOpen;
  store.set('pinnedOpen', state.pinnedOpen);
  renderSidebar();
};
$('#side-project-filter').onchange = e => {
  state.sideFilter = e.target.value;
  store.set('sideFilter', state.sideFilter);
  renderSidebar();
};
$('#side-filter-clear').onclick = () => {
  state.sideFilter = 'all';
  store.set('sideFilter', 'all');
  renderSidebar();
};

function fmtRelTime(iso) {
  if (!iso) return '';
  const ts = Date.parse(String(iso).includes('T') ? iso : `${iso}Z`);
  if (!Number.isFinite(ts)) return '';
  const mins = Math.max(0, Math.round((Date.now() - ts) / 60000));
  if (mins < 1) return 'agora';
  if (mins < 60) return `${mins} min`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.round(hrs / 24)}d`;
}

function renderHomeActions() {
  const bar = $('#home-actions');
  const sub = $('#home-sub');
  const proj = projectOf(state.newProjectId);
  if (sub) {
    sub.textContent = proj
      ? `Pasta ativa: ${proj.name}. Envie uma tarefa abaixo ou use um atalho do projeto.`
      : 'Abra uma pasta, retome uma conversa ou escreva abaixo.';
  }
  if (!bar) return;
  const defs = [
    { label: proj ? 'Adicionar pasta' : 'Abrir pasta', ico: 'folder', onClick: () => $('#add-project')?.click() },
    ...(proj ? [{ label: 'Status Git', ico: 'fork', onClick: () => openGitDialog() }] : []),
    ...(proj?.check_cmd?.trim() ? [{ label: 'Checar projeto', ico: 'check', title: `Rodar: ${proj.check_cmd}`, onClick: () => runProjectCheck() }] : []),
    { label: 'Buscar', ico: 'search', kbd: 'Ctrl K', onClick: () => $('#open-search')?.click() },
    { label: 'Estúdio', ico: 'radar', onClick: () => studio.open('radar') },
    { label: 'Artefatos', ico: 'layers', onClick: () => $('#open-artifacts')?.click() },
    ...(!state.conversations.length ? [{
      label: 'Importar histórico',
      ico: 'upload',
      onClick: () => { paintIcons($('#settings')); setSettingsTab('import'); $('#settings').showModal(); },
    }] : []),
  ];
  bar.replaceChildren(...defs.map(d => {
    const b = el('button', 'home-action');
    b.type = 'button';
    if (d.title) b.title = d.title;
    const ic = el('span');
    ic.dataset.icon = d.ico;
    b.append(ic, el('span', null, d.label), ...(d.kbd ? [el('kbd', null, d.kbd)] : []));
    b.onclick = d.onClick;
    return b;
  }));
  paintIcons(bar);
}

function renderHomeResume() {
  const box = $('#home-resume');
  if (!box) return;
  api('/api/projects/resume').then(map => {
    const entries = state.projects
      .map(p => ({ p, r: map?.[p.id] }))
      .filter(x => x.r)
      .sort((a, b) => String(b.r.updatedAt || '').localeCompare(String(a.r.updatedAt || '')))
      .slice(0, 3);
    box.hidden = !entries.length;
    if (!entries.length) { box.replaceChildren(); return; }
    const grid = el('div', 'home-resume-grid');
    for (const { p, r } of entries) {
      const card = el('div', 'home-resume-card');
      const head = el('div', 'hr-head');
      head.append(el('span', 'hr-proj', p.name), el('span', 'hr-time', fmtRelTime(r.updatedAt)));
      const title = el('div', 'hr-title', r.title || 'Conversa recente');
      const summary = el('div', 'hr-summary', r.lastSummary || r.lastPrompt || 'Retomar conversa');
      card.append(head, title, summary);
      if (r.touchedFiles?.length) {
        const files = el('div', 'hr-files');
        for (const f of r.touchedFiles.slice(0, 3)) {
          const short = String(f).split(/[\\/]/).pop() || f;
          const chip = el('span', 'hr-file-chip', short);
          chip.title = f;
          files.append(chip);
        }
        card.append(files);
      }
      const foot = el('div', 'hr-foot');
      const aiLabel = r.model === 'gemini' ? 'Antigravity' : r.model === 'chatgpt' ? 'ChatGPT' : 'Claude';
      const aiBadge = el('span', 'hr-time', aiLabel);
      const go = el('button', 'hr-go', 'Continuar');
      go.type = 'button';
      go.onclick = () => openConversation(r.conversationId);
      foot.append(aiBadge, go);
      card.append(foot);
      grid.append(card);
    }
    box.replaceChildren(el('div', 'recent-head', 'Onde parei'), grid);
  }).catch(() => {
    box.hidden = true;
    box.replaceChildren();
  });
}

function renderHomeProjects() {
  renderHomeActions();
  renderHomeResume();
  const box = $('#home-projects');
  if (!box) return;
  const projs = state.projects.slice(0, 6);
  box.hidden = !projs.length;
  if (!projs.length) { box.replaceChildren(); return; }
  const grid = el('div', 'home-proj-grid');
  for (const p of projs) {
    const card = el('button', 'home-proj-card');
    card.type = 'button';
    card.title = p.path;
    const head = el('div', 'home-proj-head');
    const ico = el('span'); ico.dataset.icon = 'folder';
    head.append(ico, el('span', 'home-proj-name', p.name));
    const git = el('div', 'home-proj-git mono', '…');
    git.dataset.projGit = String(p.id);
    card.append(head, git);
    card.onclick = () => {
      newConversation(p.id);
      $('#input')?.focus();
    };
    grid.append(card);
  }
  box.replaceChildren(el('div', 'recent-head', 'Projetos'), grid);
  paintIcons(box);
  // Carrega branch/status Git em segundo plano sem travar a abertura
  for (const p of projs) {
    api(`/api/projects/${p.id}/git`).then(st => {
      const slot = box.querySelector(`[data-proj-git="${p.id}"]`);
      if (!slot) return;
      if (!st?.isRepo) { slot.textContent = folderBase(p.path); return; }
      const dirty = st.files?.length || 0;
      slot.textContent = dirty ? `${st.branch || 'HEAD'} · ${dirty} alt.` : (st.branch || 'HEAD');
      slot.classList.toggle('is-dirty', dirty > 0);
    }).catch(() => {
      const slot = box.querySelector(`[data-proj-git="${p.id}"]`);
      if (slot) slot.textContent = folderBase(p.path);
    });
  }
}

function renderRecent() {
  renderHomeProjects();
  const box = $('#recent');
  if (!box) return;
  const items = state.conversations.filter(c => !c.archived).slice(0, 5);
  box.hidden = !items.length;
  box.replaceChildren(el('div', 'recent-head', 'Recentes'), ...items.map(c => {
    const row = el('button', 'recent-row');
    row.type = 'button';
    const img = el('img');
    img.src = aiIcon(c.model);
    img.alt = '';
    row.append(img, el('span', 'recent-title', c.title || 'Sem título'), el('span', 'recent-meta', state.projects.find(p => p.id === c.project_id)?.name || 'Solta'));
    row.onclick = () => openConversation(c.id);
    return row;
  }));
}

async function loadSidebar() {
  [state.projects, state.conversations] = await Promise.all([api('/api/projects'), api('/api/conversations')]);
  renderRecent();
  if (state.newProjectId && !state.projects.some(p => p.id === state.newProjectId)) state.newProjectId = null;
  renderSidebar();
}

// ---------- seletor de pasta integrado ----------
const normPath = p => String(p || '').replace(/[\\/]+$/, '').toLowerCase();
const isProjectPath = p => state.projects.some(pr => normPath(pr.path) === normPath(p));
const folderBase = p => String(p || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p;

function getRecentFolders() {
  const saved = store.get('recentFolders', []);
  if (saved.length) return saved;
  return state.projects.slice(0, 5).map(p => ({ name: p.name, path: p.path }));
}
function rememberRecentFolder(path) {
  if (!path) return;
  const list = getRecentFolders().filter(r => normPath(r.path) !== normPath(path));
  list.unshift({ name: folderBase(path), path });
  store.set('recentFolders', list.slice(0, 6));
}

function openFolderPicker() {
  const d = $('#folder-picker');
  const upBtn = $('#fp-up'), crumbsEl = $('#fp-crumbs'), pathForm = $('#fp-path-form');
  const pathInput = $('#fp-path'), searchInput = $('#fp-search'), sideEl = $('#fp-side');
  const recentEl = $('#fp-recent'), statusEl = $('#fp-status'), listEl = $('#fp-list');
  const targetEl = $('#fp-target'), openBtn = $('#fp-open');
  const closeBtn = $('#fp-close'), cancelBtn = $('#fp-cancel'), nativeBtn = $('#fp-native');

  const fp = { path: '', parent: null, breadcrumbs: [], folders: [], filtered: [], selected: -1, shortcuts: [], drives: [], seq: 0 };
  let finish;
  const done = result => {
    if (!finish) return;
    const resolve = finish;
    finish = null;
    if (d.open) d.close();
    resolve(result);
  };

  const currentTarget = () => (fp.selected >= 0 && fp.filtered[fp.selected] ? fp.filtered[fp.selected].path : fp.path);

  function updateTarget() {
    const t = currentTarget();
    targetEl.textContent = t || '';
    targetEl.title = t || '';
    openBtn.disabled = !t;
  }

  function renderSide() {
    const group = (title, items, fallbackIcon) => {
      if (!items.length) return null;
      const g = el('div', 'fp-side-group');
      g.append(el('div', 'fp-side-label', title));
      for (const item of items) {
        const b = el('button', `fp-side-btn${normPath(item.path) === normPath(fp.path) ? ' active' : ''}`);
        b.type = 'button';
        b.title = item.path;
        b.innerHTML = `<span data-icon="${item.icon || fallbackIcon}"></span><span></span>`;
        b.lastChild.textContent = item.name;
        b.onclick = () => loadDir(item.path);
        g.append(b);
      }
      return g;
    };
    const groups = [group('Atalhos', fp.shortcuts, 'folder'), group('Unidades', fp.drives, 'drive')].filter(Boolean);
    sideEl.replaceChildren(...groups);
    paintIcons(sideEl);
  }

  function renderCrumbs() {
    upBtn.disabled = !fp.parent;
    const nodes = [];
    fp.breadcrumbs.forEach((c, i) => {
      if (i > 0) nodes.push(el('span', 'fp-sep', '›'));
      const b = el('button', `fp-crumb${i === fp.breadcrumbs.length - 1 ? ' current' : ''}`, c.name);
      b.type = 'button';
      b.title = c.path;
      b.onclick = () => loadDir(c.path);
      nodes.push(b);
    });
    crumbsEl.replaceChildren(...nodes);
    crumbsEl.scrollLeft = crumbsEl.scrollWidth;
  }

  function renderRecent() {
    const q = searchInput.value.trim().toLowerCase();
    const recents = getRecentFolders().filter(r => !q || r.name.toLowerCase().includes(q) || r.path.toLowerCase().includes(q));
    if (!recents.length) { recentEl.hidden = true; recentEl.replaceChildren(); return; }
    recentEl.hidden = false;
    const head = el('div', 'fp-sec-label');
    head.innerHTML = `<span data-icon="clock"></span><span>Recentes</span>`;
    const wrap = el('div', 'fp-recent-list');
    for (const r of recents) {
      const b = el('button', 'fp-recent-item');
      b.type = 'button';
      b.title = `${r.path} (clique para navegar, duplo clique para abrir)`;
      b.innerHTML = `<span data-icon="folder"></span><span class="name"></span>`;
      b.querySelector('.name').textContent = r.name;
      if (isProjectPath(r.path)) b.append(el('span', 'fp-badge', 'Projeto'));
      b.onclick = () => loadDir(r.path);
      b.ondblclick = () => done({ path: r.path });
      wrap.append(b);
    }
    recentEl.replaceChildren(head, wrap);
    paintIcons(recentEl);
  }

  function renderList(errorMsg = '') {
    if (errorMsg) {
      listEl.replaceChildren();
      statusEl.className = 'fp-status';
      statusEl.replaceChildren(errorCard({
        compact: true,
        title: 'Não foi possível abrir esta pasta',
        detail: errorMsg,
        actions: [
          { label: 'Tentar novamente', onClick: () => loadDir(pathInput.value.trim() || fp.path) },
          { label: 'Pasta inicial', ghost: true, onClick: () => loadDir('', { includeRoots: true }) },
        ],
      }));
      statusEl.hidden = false;
      updateTarget();
      return;
    }
    const q = searchInput.value.trim().toLowerCase();
    fp.filtered = q ? fp.folders.filter(f => f.name.toLowerCase().includes(q)) : fp.folders;
    if (fp.selected >= fp.filtered.length) fp.selected = fp.filtered.length - 1;
    if (!fp.filtered.length) {
      listEl.replaceChildren();
      statusEl.textContent = q ? `Nenhuma pasta encontrada para "${searchInput.value.trim()}".` : 'Nenhuma subpasta aqui. Clique em "Abrir projeto" para usar esta pasta.';
      statusEl.className = 'fp-status';
      statusEl.hidden = false;
      updateTarget();
      return;
    }
    statusEl.hidden = true;
    const rows = fp.filtered.map((f, idx) => {
      const proj = isProjectPath(f.path);
      const li = el('li', `fp-row${idx === fp.selected ? ' selected' : ''}${proj ? ' is-project' : ''}${f.hidden ? ' hidden-dir' : ''}`);
      li.role = 'option';
      li.setAttribute('aria-selected', String(idx === fp.selected));
      li.dataset.index = String(idx);
      li.title = f.path;
      li.innerHTML = `<span data-icon="folder"></span><span class="name"></span>`;
      li.querySelector('.name').textContent = f.name;
      if (proj) li.append(el('span', 'fp-badge', 'Projeto'));
      const go = el('span', 'fp-enter');
      go.innerHTML = icon('chevron');
      go.title = 'Abrir subpasta';
      go.onclick = e => { e.stopPropagation(); loadDir(f.path); };
      li.append(go);
      li.onclick = () => selectIndex(idx);
      li.ondblclick = () => loadDir(f.path);
      return li;
    });
    listEl.replaceChildren(...rows);
    paintIcons(listEl);
    updateTarget();
  }

  function selectIndex(idx) {
    if (!fp.filtered.length) { fp.selected = -1; updateTarget(); return; }
    fp.selected = Math.max(-1, Math.min(idx, fp.filtered.length - 1));
    listEl.querySelectorAll('.fp-row').forEach((row, i) => {
      const on = i === fp.selected;
      row.classList.toggle('selected', on);
      row.setAttribute('aria-selected', String(on));
      if (on) row.scrollIntoView({ block: 'nearest' });
    });
    updateTarget();
  }

  async function loadDir(targetPath = '', { includeRoots = false } = {}) {
    const seq = ++fp.seq;
    statusEl.hidden = true;
    listEl.replaceChildren(makeSkeleton('sidebar', 5));
    const qs = new URLSearchParams();
    if (targetPath) qs.set('path', targetPath);
    if (includeRoots) qs.set('roots', '1');
    try {
      const data = await api(`/api/fs/list${qs.toString() ? `?${qs}` : ''}`);
      if (seq !== fp.seq) return;
      fp.path = data.path;
      fp.parent = data.parent;
      fp.breadcrumbs = data.breadcrumbs || [];
      fp.folders = data.folders || [];
      fp.selected = -1;
      if (data.shortcuts) fp.shortcuts = data.shortcuts;
      if (data.drives) fp.drives = data.drives;
      pathInput.value = fp.path;
      searchInput.value = '';
      store.set('lastPickerPath', fp.path);
      renderSide();
      renderCrumbs();
      renderRecent();
      renderList();
    } catch (err) {
      if (seq !== fp.seq) return;
      // Se o último caminho salvo sumiu, tenta abrir o padrão.
      if (targetPath && includeRoots) return loadDir('', { includeRoots: true });
      renderList(err.message);
    }
  }

  const onKeyDown = e => {
    const tag = document.activeElement?.tagName;
    const inPath = document.activeElement === pathInput;
    const inSearch = document.activeElement === searchInput;
    if (e.key === 'ArrowDown' && !inPath) {
      e.preventDefault();
      if (fp.filtered.length) selectIndex(fp.selected < fp.filtered.length - 1 ? fp.selected + 1 : 0);
    } else if (e.key === 'ArrowUp' && !inPath) {
      e.preventDefault();
      if (fp.filtered.length) selectIndex(fp.selected > 0 ? fp.selected - 1 : fp.filtered.length - 1);
    } else if (e.key === 'Enter' && !inPath && tag !== 'BUTTON') {
      e.preventDefault();
      if (fp.selected >= 0 && fp.filtered[fp.selected]) {
        if (e.ctrlKey || e.metaKey) done({ path: fp.filtered[fp.selected].path });
        else loadDir(fp.filtered[fp.selected].path);
      } else if (fp.path) {
        done({ path: fp.path });
      }
    } else if (e.key === 'Backspace' && !inPath && (!inSearch || !searchInput.value)) {
      if (fp.parent) { e.preventDefault(); loadDir(fp.parent); }
    }
  };

  pathForm.onsubmit = e => { e.preventDefault(); const v = pathInput.value.trim(); if (v) loadDir(v); };
  searchInput.oninput = () => { fp.selected = -1; renderRecent(); renderList(); };
  upBtn.onclick = () => { if (fp.parent) loadDir(fp.parent); };
  openBtn.onclick = () => { const t = currentTarget(); if (t) done({ path: t }); };
  closeBtn.onclick = cancelBtn.onclick = () => done(null);
  nativeBtn.onclick = () => done({ native: true });
  d.onclick = e => { if (e.target === d) done(null); };
  d.addEventListener('keydown', onKeyDown);

  return new Promise(resolve => {
    finish = resolve;
    d.addEventListener('close', () => {
      d.removeEventListener('keydown', onKeyDown);
      if (finish) { const r = finish; finish = null; r(null); }
    }, { once: true });
    paintIcons(d);
    d.showModal();
    searchInput.focus();
    loadDir(store.get('lastPickerPath', ''), { includeRoots: true });
  });
}

$('#add-project').onclick = async () => {
  const btn = $('#add-project');
  btn.disabled = true;
  try {
    const choice = await openFolderPicker();
    if (!choice) return;
    let p;
    if (choice.native) {
      p = await postJson('/api/projects', { pick: true });
      if (p.cancelled) {
        const typed = await ask({ title: 'Nenhuma pasta escolhida', text: 'Se preferir, cole o caminho completo da pasta:', value: '', ok: 'Adicionar' });
        if (!typed) return;
        p = await postJson('/api/projects', { path: typed });
      }
    } else {
      p = await postJson('/api/projects', { path: choice.path });
    }
    rememberRecentFolder(p.path);
    await loadSidebar();
    state.closed.delete(p.id);
    newConversation(p.id);
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
};

// ---------- busca / barra de comando (Ctrl+K, estilo Raycast) ----------
{
  const d = $('#search'), input = $('#search-input'), list = $('#search-results');
  let sel = 0, timer, seq = 0, actionsMap = [], rowMeta = [];
  const items = () => [...list.querySelectorAll('li[data-idx]')];
  const mark = i => items().forEach((li, j) => {
    li.setAttribute('aria-selected', String(j === i));
    if (j === i) input.setAttribute('aria-activedescendant', li.id);
  });
  const exec = idx => { const fn = actionsMap[idx]; if (fn) { d.close(); fn(); } };

  function renderHighlighted(text, needle) {
    const span = el('span', 's-title');
    const str = String(text || '');
    const q = String(needle || '').trim().toLowerCase();
    if (!q) { span.textContent = str; return span; }
    const idx = str.toLowerCase().indexOf(q);
    if (idx < 0) { span.textContent = str; return span; }
    if (idx > 0) span.append(document.createTextNode(str.slice(0, idx)));
    span.append(el('mark', 's-match', str.slice(idx, idx + q.length)));
    if (idx + q.length < str.length) span.append(document.createTextNode(str.slice(idx + q.length)));
    return span;
  }

  function buildCommands() {
    const curAi = $('#ai')?.value;
    const cmds = [
      { title: 'Nova conversa', sub: 'Começar chat limpo', kbd: 'Ctrl+Shift+O', ico: 'plus', run: () => newConversation(state.current ? state.current.project_id : state.newProjectId) },
      { title: 'Trocar modelo', sub: 'Escolher IA, modelo e raciocínio', ico: 'code', run: () => $('#model-trigger').click() },
      { title: 'Alternar tema claro / escuro', sub: 'Muda a aparência da interface', ico: 'theme', run: () => $('#theme').click() },
      { title: 'Abrir Estúdio · Radar do repositório', sub: 'Mapa de arquivos ao vivo em Canvas', kbd: '', ico: 'radar', run: () => studio.open('radar') },
      { title: 'Abrir Estúdio · Replay do turno', sub: 'Gravador de voo e exportação em .html único', kbd: '', ico: 'play', run: () => studio.open('replay') },
      { title: 'Abrir Estúdio · Duelo cego (A vs B)', sub: 'Claude vs Antigravity em git worktree isolados', kbd: '', ico: 'fork', run: () => studio.open('duel') },
      { title: 'Abrir Estúdio · Alterações e Procedência', sub: 'Diff da sessão, blame por linha e revert por arquivo', kbd: '', ico: 'code', run: () => studio.open('changes') },
      { title: 'Abrir Estúdio · Grafo de ramificações', sub: 'Árvore visual de forks da conversa atual', kbd: '', ico: 'fork', run: () => studio.open('tree') },
      { title: 'Alternar Modo Zen', sub: 'Esconde distrações e foca na leitura', kbd: 'Ctrl+Shift+Z', ico: 'minimize', run: () => toggleZenMode() },
      { title: 'Alternar Mesa de Operações (Split)', sub: 'Duas conversas lado a lado no mesmo palco', kbd: 'Ctrl+\\', ico: 'columns', run: () => toggleSplitPane() },
      { title: 'Trocar para Claude', sub: curAi === 'claude' ? 'Ativo agora' : 'Alternar assistente', kbd: 'Alt+1', ico: 'code', run: () => { const s = $('#ai'); if (s) { s.value = 'claude'; s.dispatchEvent(new Event('change')); } } },
      { title: 'Trocar para Antigravity', sub: curAi === 'gemini' ? 'Ativo agora' : 'Alternar assistente', kbd: 'Alt+2', ico: 'code', run: () => { const s = $('#ai'); if (s) { s.value = 'gemini'; s.dispatchEvent(new Event('change')); } } },
      { title: 'Trocar para ChatGPT', sub: curAi === 'chatgpt' ? 'Ativo agora' : (state.models.find(m => m.id === 'chatgpt')?.available === false ? 'CLI Codex ainda não instalado' : 'Alternar assistente'), kbd: 'Alt+3', ico: 'code', run: () => { const s = $('#ai'); if (s) { s.value = 'chatgpt'; s.dispatchEvent(new Event('change')); } } },
      { title: 'Alternar som procedural', sub: isSoundEnabled() ? 'Ligado (Web Audio)' : 'Desligado', kbd: '', ico: 'volume', run: () => $('#sound-toggle')?.click() },
      { title: 'Alternar densidade da barra lateral', sub: 'Compacta (28px) ou confortável (34px)', kbd: '', ico: 'list', run: () => $('#density-toggle')?.click() },
      { title: 'Abrir Configurações', sub: 'Tema, voz, Tailscale e padrões', kbd: '', ico: 'settings', run: () => $('#open-settings')?.click() },
      { title: 'Ver uso dos planos', sub: 'Cotas do Claude e Antigravity', kbd: '', ico: 'clock', run: () => $('#limits')?.click() },
      { title: 'Biblioteca de artefatos', sub: 'Ver códigos e previews salvos', kbd: 'Ctrl+Shift+A', ico: 'layers', run: () => $('#open-artifacts')?.click() },
      { title: 'Navegador ao vivo da IA', sub: 'Abrir ou fechar painel lateral', kbd: '', ico: 'globe', run: () => $('#browser-toggle')?.click() },
      { title: 'Atalhos de teclado', sub: 'Ver lista completa de atalhos', kbd: '?', ico: 'menu', run: () => { const sd = $('#shortcuts'); if (sd) { paintIcons(sd); sd.showModal(); } } },
    ];
    if (state.current?.id && (state.current.messages?.length || 0) >= 2) {
      cmds.splice(1, 0, { title: 'Resumir conversa atual', sub: 'Continuar em nova conversa com contexto limpo', kbd: '', ico: 'minimize', run: () => compactCurrentConversation() });
    }
    if (!$('#git-chip')?.hidden) {
      cmds.splice(2, 0, { title: 'Ver status Git e diff local', sub: $('#git-branch')?.textContent || 'Repositório atual', kbd: '', ico: 'fork', run: () => $('#git-chip')?.click() });
    }
    for (const ai of state.models) {
      if (ai.available === false) continue;
      for (const variant of ai.variants) {
        cmds.push({
          title: `Modelo: ${variant.name}`, sub: ai.name, ico: 'code',
          run: () => {
            $('#ai').value = ai.id;
            $('#ai').dispatchEvent(new Event('change'));
            $('#model').value = variant.id;
            $('#model').dispatchEvent(new Event('change'));
            $('#input').focus();
          },
        });
      }
    }
    return cmds;
  }

  function addSection(title) {
    const h = el('li', 's-section', title);
    h.setAttribute('role', 'presentation');
    list.append(h);
  }
  function addRow({ title, sub = '', kbd = '', ico = 'chat', onPick, needle = '', conv = null }) {
    const idx = actionsMap.length;
    actionsMap.push(onPick);
    rowMeta.push({ conv });
    const li = el('li', 's-row');
    li.id = `search-option-${idx}`;
    li.dataset.idx = String(idx);
    li.setAttribute('role', 'option');
    const ic = el('span', 's-ico'); ic.innerHTML = icon(ico);
    const body = el('span', 's-body');
    body.append(renderHighlighted(title, needle), ...(sub ? [el('span', 's-snippet', sub)] : []));
    li.append(ic, body, ...(kbd ? [el('kbd', 's-kbd', kbd)] : []));
    li.onclick = e => { e.stopPropagation(); exec(idx); };
    list.append(li);
  }

  function removeSubactions() {
    d.querySelector('.s-subactions')?.remove();
  }

  function toggleSubactions() {
    if (d.querySelector('.s-subactions')) { removeSubactions(); return; }
    const curLi = items()[sel];
    const meta = curLi ? rowMeta[Number(curLi.dataset.idx)] : null;
    if (!meta?.conv) return;
    const c = meta.conv;
    const bar = el('div', 's-subactions');
    bar.append(el('span', null, `Ações para "${(c.title || 'conversa').slice(0, 28)}":`));
    const pinBtn = el('button', 'btn ghost', c.pinned ? 'Desafixar' : 'Fixar');
    pinBtn.type = 'button';
    pinBtn.onclick = async () => { await postJson(`/api/conversations/${c.id}`, { pinned: !c.pinned }, 'PATCH'); await loadSidebar(); d.close(); };
    const archBtn = el('button', 'btn ghost', c.archived ? 'Desarquivar' : 'Arquivar');
    archBtn.type = 'button';
    archBtn.onclick = async () => { await postJson(`/api/conversations/${c.id}`, { archived: !c.archived }, 'PATCH'); await loadSidebar(); d.close(); };
    const delBtn = el('button', 'btn ghost', 'Apagar');
    delBtn.type = 'button';
    delBtn.onclick = async () => {
      d.close();
      if (!await ask({ title: 'Apagar conversa?', text: `"${c.title}" some do Aquino Code.`, ok: 'Apagar', danger: true })) return;
      stopRun(state.runs.get(c.id));
      await api(`/api/conversations/${c.id}`, { method: 'DELETE' });
      if (state.current?.id === c.id) newConversation(c.project_id);
      await loadSidebar();
    };
    bar.append(pinBtn, archBtn, delBtn);
    d.append(bar);
    pinBtn.focus();
  }

  let pendingEnter = false;
  function invalidateResults() {
    pendingEnter = false;
    clearTimeout(timer);
    seq++;
    removeSubactions();
    input.removeAttribute('aria-activedescendant');
    list.inert = true;
  }

  function resetResults() {
    list.inert = false;
    list.replaceChildren();
    list.scrollTop = 0;
    actionsMap = [];
    rowMeta = [];
  }

  async function run() {
    const raw = input.value.trim(), my = seq;
    const prefix = /^[>@#]/.test(raw) ? raw[0] : '';
    const q = prefix ? raw.slice(1).trim() : raw;
    const ql = q.toLowerCase();

    // Prefixo @: busca arquivos do projeto atual
    if (prefix === '@') {
      const pid = activeProjectId();
      if (!pid) {
        resetResults();
        list.append(el('li', 's-empty', 'Selecione um projeto para buscar arquivos com @'));
        return;
      }
      const files = await api(`/api/projects/${pid}/files?q=${encodeURIComponent(q)}`).catch(() => []);
      if (my !== seq) return;
      resetResults();
      if (files.length) {
        addSection('Arquivos do projeto');
        for (const f of files.slice(0, 12)) {
          addRow({
            title: f.name,
            sub: f.path,
            ico: 'docs',
            needle: q,
            onPick: () => {
              const ta = $('#input');
              if (ta) {
                ta.value = `${ta.value}${ta.value && !ta.value.endsWith(' ') ? ' ' : ''}@${f.path} `;
                autosize();
                ta.focus();
              }
            },
          });
        }
      } else {
        list.append(el('li', 's-empty', 'Nenhum arquivo encontrado'));
      }
      sel = 0; mark(0);
      if (pendingEnter && actionsMap.length && d.open) exec(0);
      return;
    }

    const showCmds = !prefix || prefix === '>';
    const showProjs = !prefix;
    const showConvs = !prefix || prefix === '#';

    const rows = (showConvs && q) ? await api(`/api/search?q=${encodeURIComponent(q)}`).catch(() => []) : [];
    if (my !== seq) return;
    resetResults();

    if (showCmds) {
      const cmds = buildCommands().filter(c => !ql || c.title.toLowerCase().includes(ql) || c.sub.toLowerCase().includes(ql));
      if (cmds.length) {
        addSection('Ações rápidas (prefixo >)');
        for (const c of (prefix === '>' || q ? cmds : cmds.slice(0, 6))) {
          addRow({ title: c.title, sub: c.sub, kbd: c.kbd, ico: c.ico, needle: q, onPick: c.run });
        }
      }
    }

    if (showProjs) {
      const projs = state.projects.filter(p => !ql || p.name.toLowerCase().includes(ql) || p.path.toLowerCase().includes(ql));
      if (projs.length && (q || projs.length <= 5)) {
        addSection('Abrir projeto');
        for (const p of projs.slice(0, 4)) {
          addRow({ title: p.name, sub: p.path, ico: 'folder', needle: q, onPick: () => { newConversation(p.id); $('#input')?.focus(); } });
        }
      }
    }

    if (showConvs) {
      if (q) {
        if (rows.length) {
          addSection('Conversas (Tab para ações)');
          for (const r of rows) addRow({ title: r.title, sub: r.snippet || '', ico: 'chat', needle: q, conv: r, onPick: () => openConversation(r.id) });
        }
      } else {
        const recent = state.conversations.filter(c => !c.archived).slice(0, prefix === '#' ? 12 : 4);
        if (recent.length) {
          addSection('Recentes (Tab para ações)');
          for (const c of recent) {
            const pn = state.projects.find(p => p.id === c.project_id)?.name || 'Solta';
            addRow({ title: c.title || 'Sem título', sub: pn, ico: 'chat', conv: c, onPick: () => openConversation(c.id) });
          }
        }
      }
    }

    if (!actionsMap.length) list.append(el('li', 's-empty', 'Nada encontrado'));
    sel = 0; mark(0);
    if (pendingEnter && actionsMap.length && d.open) exec(0);
  }
  const open = () => { input.value = ''; d.showModal(); input.focus(); run(); };
  $('#open-search').onclick = open;
  d.onclose = () => { if (!d.open) invalidateResults(); };
  input.oninput = () => { invalidateResults(); timer = setTimeout(run, 100); };
  input.onkeydown = e => {
    if (e.isComposing) return;
    if (list.inert) {
      if (e.key === 'Enter') { e.preventDefault(); pendingEnter = true; }
      return;
    }
    const n = items().length;
    if (e.key === 'Tab' && !e.shiftKey && rowMeta[sel]?.conv) { e.preventDefault(); toggleSubactions(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); removeSubactions(); if (n) { sel = (sel + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; mark(sel); items()[sel].scrollIntoView({ block: 'nearest' }); } }
    if (e.key === 'Enter' && n) { e.preventDefault(); exec(Number(items()[sel].dataset.idx)); }
  };
  d.onclick = e => { if (e.target === d) d.close(); };
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (d.open) d.close();
      else if (!document.querySelector('dialog[open]')) { closeComposerPopovers(); open(); }
    }
  });
}

$('#new-chat').onclick = () => newConversation(state.current ? state.current.project_id : state.newProjectId);
$('#add-chat').onclick = () => newConversation(null);

const isMobileViewport = () => matchMedia('(max-width: 760px)').matches;
function syncSidebarUi() {
  const mobile = isMobileViewport();
  const expanded = mobile ? document.body.classList.contains('side-open') : !document.body.classList.contains('side-collapsed');
  $('#sidebar').inert = !expanded;
  $('#menu')?.setAttribute('aria-expanded', String(expanded));
  const bd = $('#side-backdrop');
  if (bd) bd.hidden = !(mobile && expanded);
}
function setMobileSideOpen(open) {
  document.body.classList.toggle('side-open', !!open);
  syncSidebarUi();
}
function toggleSidebar() {
  if (isMobileViewport()) {
    setMobileSideOpen(!document.body.classList.contains('side-open'));
  } else {
    const collapsed = document.body.classList.toggle('side-collapsed');
    store.set('sidebarCollapsed', collapsed);
    syncSidebarUi();
  }
}
if (store.get('sidebarCollapsed', false)) document.body.classList.add('side-collapsed');
syncSidebarUi();
$('#menu').onclick = toggleSidebar;
$('#side-collapse')?.addEventListener('click', toggleSidebar);
$('#side-backdrop')?.addEventListener('click', () => setMobileSideOpen(false));
matchMedia('(max-width: 760px)').addEventListener('change', syncSidebarUi);

// Redimensionamento da barra lateral arrastando a borda direita (240px..420px; duplo clique restaura 272px)
(() => {
  const DEFAULT_W = 272, MIN_W = 240, MAX_W = 420;
  const applyW = w => {
    const clamped = Math.max(MIN_W, Math.min(MAX_W, Math.round(w)));
    document.documentElement.style.setProperty('--sidebar-w', `${clamped}px`);
    return clamped;
  };
  const savedW = Number(store.get('sidebarWidth', 0));
  if (savedW >= MIN_W && savedW <= MAX_W) applyW(savedW);
  const handle = $('#sidebar-resize');
  const side = $('#sidebar');
  if (!handle || !side) return;
  let dragging = false, startX = 0, startW = DEFAULT_W;
  handle.addEventListener('pointerdown', e => {
    if (isMobileViewport() || document.body.classList.contains('side-collapsed')) return;
    dragging = true;
    startX = e.clientX;
    startW = side.getBoundingClientRect().width;
    handle.classList.add('dragging');
    side.classList.add('resizing');
    handle.setPointerCapture?.(e.pointerId);
    e.preventDefault();
  });
  handle.addEventListener('pointermove', e => {
    if (!dragging) return;
    applyW(startW + (e.clientX - startX));
  });
  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    handle.classList.remove('dragging');
    side.classList.remove('resizing');
    store.set('sidebarWidth', Math.round(side.getBoundingClientRect().width));
  };
  handle.addEventListener('pointerup', endDrag);
  handle.addEventListener('pointercancel', endDrag);
  handle.addEventListener('dblclick', () => {
    applyW(DEFAULT_W);
    store.set('sidebarWidth', DEFAULT_W);
  });
})();

// ---------- seletores do composer ----------
function renderProjectPick() {
  const pick = $('#project-pick');
  const wrap = $('#proj-picker');
  const hide = !!state.current;
  pick.hidden = true;
  if (wrap) wrap.hidden = hide;
  pick.replaceChildren(el('option', null, 'Sem pasta'), ...state.projects.map(p => {
    const o = el('option', null, p.name);
    o.value = p.id;
    return o;
  }));
  pick.firstChild.value = '';
  pick.value = state.newProjectId ?? '';

  const curProj = state.projects.find(p => p.id === state.newProjectId);
  const lbl = $('#proj-trigger-label');
  if (lbl) lbl.textContent = curProj ? curProj.name : 'Sem pasta';

  const list = $('#pp-list');
  if (list) {
    const opts = [{ id: '', name: 'Sem pasta', path: 'Conversa solta no workspace' }, ...state.projects];
    const rows = opts.map(p => {
      const active = String(state.newProjectId ?? '') === String(p.id);
      const b = el('button', `pp-item${active ? ' active' : ''}`);
      b.type = 'button';
      b.append(el('span', 'pp-title', p.name), el('span', 'pp-sub', p.path || ''));
      b.onclick = () => {
        pick.value = String(p.id);
        pick.dispatchEvent(new Event('change'));
        closeComposerPopovers();
      };
      return b;
    });
    const addBtn = el('button', 'pp-item pp-add');
    addBtn.type = 'button';
    addBtn.innerHTML = `${icon('plus')}<span class="pp-title">Adicionar pasta…</span>`;
    addBtn.onclick = () => { closeComposerPopovers(); openFolderPicker(); };
    list.replaceChildren(...rows, addBtn);
  }
}
$('#project-pick').onchange = e => {
  state.newProjectId = e.target.value ? Number(e.target.value) : null;
  store.set('newProjectId', state.newProjectId);
  renderProjectPick();
  renderHeader();
};

{
  for (const [trigSel, popSel] of [['#proj-trigger', '#proj-popover'], ['#mode-trigger', '#mode-popover']]) {
    const t = $(trigSel), p = $(popSel);
    if (!t || !p) continue;
    t.onclick = e => {
      e.stopPropagation();
      const willOpen = p.hidden;
      closeComposerPopovers(p);
      p.hidden = !willOpen;
      t.setAttribute('aria-expanded', String(willOpen));
      if (willOpen) focusPopoverFirst(p);
    };
    p.onclick = e => e.stopPropagation();
    bindPopoverKeyboard(p, t);
  }
  bindPopoverKeyboard($('#model-popover'), $('#model-trigger'));
  bindPopoverKeyboard($('#topbar-more-menu'), $('#topbar-more'));
  document.addEventListener('click', () => closeComposerPopovers());
}

function renderModelPick() {
  const option = (value, text) => { const o = el('option', null, text); o.value = value; return o; };
  const fill = (sel, items, key, fallback) => {
    sel.replaceChildren(...items.map(i => option(i.id, i.name)));
    sel.value = store.get(key, fallback);
    if (!sel.value) sel.selectedIndex = 0;
    sel.onchange = () => store.set(key, sel.value);
  };
  // IA → modelos e raciocínio daquela IA (salvos separadamente por IA)
  const ai = $('#ai'), model = $('#model'), effort = $('#effort');
  const effortOpts = [{ id: '', name: 'Raciocínio padrão' }, ...state.efforts];
  const syncModelPicker = () => {
    const trig = $('#model-trigger');
    const pop = $('#model-popover');
    if (!trig) return;
    const aiObj = state.models.find(m => m.id === ai.value) || state.models[0];
    const modOpt = model.options[model.selectedIndex];
    const effOpt = effort.options[effort.selectedIndex];
    const modShort = (modOpt?.textContent || '').replace(/^Padrão(?:\s*\([^)]*\))?$/i, 'Padrão').replace(/^Modelo padrão$/i, 'Padrão').replace(/^Claude\s+/i, '').replace(/^Gemini\s+/i, '');
    const effShort = effort.value ? (effOpt?.textContent || '').replace(/^Raciocínio\s+/i, '') : '';
    const iconEl = $('#model-trigger-icon');
    if (iconEl) iconEl.src = aiIcon(ai.value);
    const labelEl = $('#model-trigger-label');
    if (labelEl) {
      const pieces = [aiObj?.name || ai.value];
      if (modShort && modShort !== 'Padrão') pieces.push(modShort);
      if (effShort) pieces.push(effShort);
      labelEl.textContent = pieces.join(' · ');
      labelEl.dataset.short = pieces[1] && modShort !== 'Padrão' ? modShort : pieces[0];
      $('#model-trigger').setAttribute('aria-label', labelEl.textContent);
    }
    if (!pop) return;
    const aisWrap = $('#mp-ais');
    const modsWrap = $('#mp-models');
    const effsWrap = $('#mp-efforts');
    if (aisWrap) {
      aisWrap.replaceChildren(...state.models.map((m, idx) => {
        const missing = m.available === false;
        const b = el('button', `mp-card${m.id === ai.value ? ' active' : ''}${missing ? ' is-missing' : ''}`);
        b.type = 'button';
        const top = el('div', 'mp-card-top');
        const img = el('img'); img.src = aiIcon(m.id); img.alt = '';
        top.append(img, el('kbd', 'mp-kbd', `Alt+${idx + 1}`));
        b.append(top, el('span', 'mp-card-name', m.name));
        if (missing) b.append(el('span', 'mp-card-sub', 'Instalar CLI'));
        b.onclick = () => {
          ai.value = m.id;
          ai.dispatchEvent(new Event('change'));
        };
        return b;
      }));
    }
    const setupBox = $('#mp-setup');
    if (setupBox) {
      if (aiObj?.available === false && aiObj.setup) {
        setupBox.hidden = false;
        const head = el('div', 'mp-setup-head');
        const copyBtn = el('button', 'btn ghost mp-setup-copy', 'Copiar');
        copyBtn.type = 'button';
        copyBtn.onclick = async () => {
          await navigator.clipboard.writeText(`${aiObj.setup.install}\n${aiObj.setup.login}`);
          toast('Comandos de instalação copiados');
        };
        head.append(el('span', null, 'CLI do Codex ainda não instalado'), copyBtn);
        const cmds = el('div', 'mp-setup-cmds');
        cmds.append(el('code', 'mono', aiObj.setup.install), el('code', 'mono', aiObj.setup.login));
        setupBox.replaceChildren(head, cmds, el('span', null, aiObj.setup.note || ''));
      } else {
        setupBox.hidden = true;
        setupBox.replaceChildren();
      }
    }
    if (modsWrap) {
      modsWrap.replaceChildren(...Array.from(model.options).map(o => {
        const b = el('button', `mp-pill${o.value === model.value ? ' active' : ''}`, o.textContent);
        b.type = 'button';
        b.onclick = () => {
          model.value = o.value;
          model.dispatchEvent(new Event('change'));
        };
        return b;
      }));
    }
    if (effsWrap) {
      effsWrap.replaceChildren(...Array.from(effort.options).map(o => {
        const txt = o.value ? o.textContent.replace(/^Raciocínio\s+/i, '') : 'Padrão';
        const b = el('button', `mp-pill${o.value === effort.value ? ' active' : ''}`, txt);
        b.type = 'button';
        b.onclick = () => {
          effort.value = o.value;
          effort.dispatchEvent(new Event('change'));
        };
        return b;
      }));
    }
  };
  window.__syncModelPicker = syncModelPicker;

  const fillForAi = () => {
    fill(model, state.models.find(m => m.id === ai.value).variants, `model:${ai.value}`, '');
    const defEffort = ai.value === 'gemini' ? 'medium' : (state.settings?.general?.defaultEffort || '');
    fill(effort, effortOpts, `effort:${ai.value}`, defEffort);
    model.onchange = () => { store.set(`model:${ai.value}`, model.value); syncModelPicker(); };
    effort.onchange = () => { store.set(`effort:${ai.value}`, effort.value); syncModelPicker(); };
    syncModelPicker();
  };
  fill(ai, state.models, 'ai', 'claude');
  ai.onchange = () => { store.set('ai', ai.value); fillForAi(); syncLimitHint(); };
  fillForAi();
  syncLimitHint();

  const trig = $('#model-trigger');
  const pop = $('#model-popover');
  if (trig && pop) {
    trig.onclick = e => {
      e.stopPropagation();
      const willOpen = pop.hidden;
      closeComposerPopovers(pop);
      pop.hidden = !willOpen;
      trig.setAttribute('aria-expanded', String(willOpen));
      if (willOpen) { syncModelPicker(); focusPopoverFirst(pop); }
    };
    pop.onclick = e => e.stopPropagation();
  }
  const mode = $('#mode');
  mode.replaceChildren(...state.modes.map(m => { const o = el('option', null, m.name); o.value = m.id; return o; }));
  mode.value = store.get('mode', state.settings?.general?.defaultMode || 'default');
  if (!mode.value) mode.selectedIndex = 0;
  mode.onchange = () => {
    store.set('mode', mode.value);
    syncModeUi();
    if (mode.value === 'turbo') toast('Modo Turbo ativo: todas as ações rodam sem pedir aprovação', 'warn');
  };
  syncModeUi();
}

// ---------- conversa ----------
const aiIcon = model => ['claude', 'gemini', 'chatgpt'].includes(model) ? `/ai-${model}.svg` : '/icon.svg';
const projectOf = id => state.projects.find(p => p.id === id);

const fmt = n => n >= 1000 ? `${(n / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil` : String(n);

// Soma de tokens da conversa (o que os CLIs informaram; respostas antigas não têm).
function renderTotals(messages = []) {
  const t = { input: 0, cached: 0, output: 0 };
  for (const m of messages) if (m.meta?.usage) { t.input += m.meta.usage.input; t.cached += m.meta.usage.cached || 0; t.output += m.meta.usage.output; }
  const total = t.input + t.output;
  $('#totals').textContent = total ? `${fmt(total)} tokens` : '';
  $('#totals').title = `Nesta conversa: ${fmt(t.input)} novos, ${fmt(t.cached)} em cache, ${fmt(t.output)} de saída`;

  const meter = $('#context-meter');
  const bar = $('#context-meter-bar');
  if (meter && bar) {
    const pct = Math.min(100, Math.round((total / 200_000) * 100));
    meter.hidden = total < 1000;
    bar.style.width = `${Math.max(2, pct)}%`;
    meter.classList.toggle('warn', pct >= 65 && pct < 82);
    meter.classList.toggle('high', pct >= 82);
    meter.title = `Contexto estimado: ~${pct}% (${fmt(total)} / 200 mil tokens). Clique para resumir em nova conversa.`;
  }
}

// ---------- uso dos planos (o /usage dos CLIs: não gasta tokens) ----------
const LABELS = { 'Current session': 'Sessão atual (5h)', 'Current week (all models)': 'Semana · todos os modelos' };
const label = l => LABELS[l] || l.replace(/^Current week \((.+?)( only)?\)$/, 'Semana · $1');
function countdown(ms) {
  const m = Math.max(0, Math.round((ms - Date.now()) / 60000));
  const d = Math.floor(m / 1440), h = Math.floor(m % 1440 / 60), min = m % 60;
  return d ? `${d}d ${h}h` : h ? `${h}h ${min}min` : `${min}min`;
}
const resetText = w => w.resetsAt ? `renova em ${countdown(w.resetsAt)} · ${new Date(w.resetsAt).toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' })}`
  : w.resetText ? `renova ${w.resetText}` : 'sem uso na janela';

// Dicas do próprio /usage do Claude: o que mais consumiu a cota (texto do CLI, em inglês).
const PERIODS = { 'Last 24h': 'Últimas 24h', 'Last 7d': 'Últimos 7 dias' };
function usageTips(tips) {
  const box = el('details', 'usage-tips');
  box.append(el('summary', '', 'O que mais gastou'));
  for (const t of tips) {
    box.append(el('div', 'usage-group', `${PERIODS[t.period] || t.period} · ${t.summary}`));
    const ul = el('ul');
    for (const i of t.items) { const li = el('li'); li.append(el('b', '', `${Math.round(i.used * 100)}%`), el('span', '', i.text)); ul.append(li); }
    for (const top of t.tops) ul.append(el('li', 'usage-note', top));
    box.append(ul);
  }
  return box;
}

let usage = null;
let usageError = '';
function renderUsage() {
  const claude = usage?.claude.groups[0]?.windows || [];
  const gpt = usage?.chatgpt?.groups?.[0]?.windows || [];
  const gem = usage?.gemini.groups.find(g => /gemini/i.test(g.group))?.windows || [];
  const pct = w => `${Math.round(w.used * 100)}%`;
  const limBtn = $('#limits');
  if (limBtn) {
    const gem5h = gem.find(w => w.label.includes('5h')) || gem[0];
    const bars = [
      claude[0] && { name: 'Claude', w: claude[0] },
      gem5h && { name: 'AGY', w: gem5h },
      gpt[0] && { name: 'GPT', w: gpt[0] },
    ].filter(Boolean);
    if (!usage) {
      limBtn.textContent = usageError ? 'Uso dos planos' : 'Uso dos planos…';
    } else if (!bars.length) {
      limBtn.textContent = 'Uso dos planos';
    } else {
      limBtn.replaceChildren(...bars.map(({ name, w }) => {
        const val = Math.max(0, Math.min(100, Math.round(w.used * 100)));
        const lvl = w.used >= 0.9 ? 'hot' : w.used >= 0.7 ? 'warm' : '';
        const item = el('span', 'lim-item');
        const head = el('span', 'lim-head');
        head.append(el('span', 'lim-name', name), el('span', `lim-pct ${lvl}`, `${val}%`));
        const track = el('span', 'lim-track');
        const fillEl = el('i', `lim-fill ${lvl}`);
        fillEl.style.width = `${val}%`;
        track.append(fillEl);
        item.append(head, track);
        return item;
      }));
    }
  }

  const body = $('#usage-body');
  if (!usage) {
    if (usageError) {
      body.replaceChildren(errorCard({
        compact: true,
        title: 'Não foi possível consultar o uso dos planos',
        detail: usageError,
        actions: [{ label: 'Tentar novamente', onClick: () => loadUsage(true) }],
      }));
    } else {
      body.replaceChildren(makeSkeleton('lines', 4, 'padded'));
    }
    return;
  }
  const rawSections = [
    ['Claude', '/ai-claude.svg', usage.claude],
    ['Antigravity', '/ai-gemini.svg', usage.gemini],
    ...(usage.chatgpt ? [['ChatGPT', '/ai-chatgpt.svg', usage.chatgpt]] : []),
  ];
  const sections = rawSections.map(([name, img, src]) => {
    const sec = el('section', 'usage-sec');
    const h = el('h3'); h.innerHTML = `<img src="${img}" alt="">`; h.append(name); sec.append(h);
    if (src.error) {
      sec.append(errorCard({
        compact: true,
        title: `Não foi possível ler o uso de ${name}`,
        detail: src.error,
        actions: [{ label: 'Atualizar', onClick: () => loadUsage(true) }],
      }));
    }
    for (const g of src.groups || []) {
      if (src.groups.length > 1) sec.append(el('div', 'usage-group', g.group));
      for (const w of g.windows) {
        const row = el('div', 'usage-row');
        const level = w.used >= .9 ? 'hot' : w.used >= .7 ? 'warm' : '';
        const top = el('div', 'usage-top'); top.append(el('span', '', label(w.label)), el('b', level, pct(w)));
        const bar = el('div', `usage-bar ${level}`); bar.append(el('i')); bar.firstChild.style.width = pct(w);
        bar.setAttribute('role', 'progressbar'); bar.setAttribute('aria-valuenow', Math.round(w.used * 100));
        if (w.elapsed != null) { const tick = el('b', 'usage-tick'); tick.style.left = `${w.elapsed * 100}%`; tick.title = `${Math.round(w.elapsed * 100)}% do tempo da janela passou`; bar.append(tick); }
        row.append(top, bar, el('div', 'usage-reset', resetText(w)));
        if (w.runsOutAt) row.append(el('div', 'usage-reset warm', `Nesse ritmo acaba em ${countdown(w.runsOutAt)}, antes de renovar`));
        sec.append(row);
      }
      if (g.tips?.length) sec.append(usageTips(g.tips));
      if (g.note) sec.append(el('p', 'usage-note', `${g.note.replace(/^Models within this group:\s*/, 'Dividem a mesma cota: ')}.`));
    }
    if (!src.error && !(src.groups || []).some(g => g.windows.length)) {
      if (src.note) {
        sec.append(el('p', 'usage-note', src.note));
      } else if (src.formatChanged) {
        sec.append(el('p', 'usage-note warn', 'Formato do /usage alterado: nenhuma janela reconhecida.'));
        if (src.sample) {
          const pre = el('pre', 'usage-sample mono');
          pre.textContent = src.sample;
          sec.append(pre);
        }
      } else {
        sec.append(el('p', 'usage-note', 'O CLI não informou janelas de uso.'));
      }
    }
    return sec;
  });
  body.replaceChildren(...sections);
  $('#usage-at').textContent = `Atualizado ${new Date(usage.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
}
async function loadUsage(force = false) {
  $('#usage-refresh').disabled = true;
  usageError = '';
  if (!usage) renderUsage();
  try {
    usage = await api(`/api/usage${force ? '?force' : ''}`);
  } catch (err) {
    usageError = err.message;
    toast(`Uso dos planos: ${err.message}`, 'error');
  }
  $('#usage-refresh').disabled = false;
  renderUsage();
  if (usage) warnLimits();
  syncLimitHint();
}

// Aviso ao passar de 80% e 95% de uma janela, uma vez por ciclo. Com a janela em foco vira toast; fora dela, notificação.
function warnLimits() {
  if (!getNotifyPrefs().onLimit) return;
  const sources = [['Claude', usage.claude], ['Antigravity', usage.gemini], ...(usage.chatgpt?.groups ? [['ChatGPT', usage.chatgpt]] : [])];
  const windows = sources.flatMap(([name, src]) =>
    src.groups.flatMap(g => g.windows.map(w => ({ ...w, label: `${name}|${g.group}|${w.label}`, name, raw: w.label }))));
  const sent = Object.fromEntries(Object.entries(store.get('limitAlerts', {})).filter(([, v]) => v && Date.now() - v.at < 8 * 864e5));
  for (const { key, window: w } of limitAlerts(windows, sent)) {
    sent[key] = { resetsAt: w.resetsAt, at: Date.now() };
    const title = `${w.name}: ${label(w.raw)} em ${Math.round(w.used * 100)}%`;
    const otherLabel = w.name === 'Claude' ? 'Antigravity' : 'Claude';
    const body = `${resetText(w)}. Dá para continuar a conversa no ${otherLabel}.`;
    if (notifier.isFocused()) toast(`${title}. ${body}`, 'warn');
    else notifier.notify({ event: 'limit', title, body, tag: `limit:${key}`, viewing: false });
  }
  store.set('limitAlerts', sent);
}

// IA atual no limite (≥ 95% de uma janela, ou erro de limite no turno): oferece seguir na outra IA.
// A troca mantém o contexto: o servidor repassa o histórico da conversa para a outra IA.
function syncLimitHint(errorText = '') {
  const hint = $('#limit-hint');
  const cur = $('#ai').value;
  const fallbackObj = state.models.find(m => m.id !== cur && m.available !== false);
  const other = fallbackObj?.id || null;
  if (!other) { hint.hidden = true; return; }
  const curName = state.models.find(m => m.id === cur)?.name || cur;
  const otherName = fallbackObj.name;
  const windows = (usage?.[cur]?.groups || []).flatMap(g => g.windows || []);
  const hot = windows.filter(w => w.used >= 0.95).sort((a, b) => b.used - a.used)[0];
  const show = Boolean(hot || errorText);
  hint.hidden = !show;
  if (!show) return;
  hint.dataset.targetAi = other;
  hint.querySelector('span').textContent = hot
    ? `${curName} em ${Math.round(hot.used * 100)}% · ${label(hot.label)} · ${resetText(hot)}`
    : `${curName} atingiu o limite do plano.`;
  $('#limit-switch').textContent = `Continuar no ${otherName}`;
}
$('#limit-switch').onclick = () => {
  const ai = $('#ai');
  const target = $('#limit-hint').dataset.targetAi || (ai.value === 'claude' ? 'gemini' : 'claude');
  ai.value = target;
  ai.dispatchEvent(new Event('change'));
  $('#input').focus();
};
$('#limits').onclick = () => { $('#usage').showModal(); renderUsage(); loadUsage(); };
$('#usage-refresh').onclick = () => loadUsage(true);
// Painel aberto: atualiza a cada minuto (o servidor guarda 60s); fechado, só o resumo da barra lateral a cada 5 min, e nada com a janela oculta (cada consulta sobe três CLIs).
setInterval(() => $('#usage').open && !document.hidden ? loadUsage() : renderUsage(), 60_000);
setInterval(() => !$('#usage').open && !document.hidden && loadUsage(), 300_000);
// Voltou para a janela com a cota velha: atualiza na hora, sem esperar o próximo ciclo.
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - (usage?.at || 0) > 300_000) loadUsage(); });
loadUsage();

// ---------- configurações / importação de histórico ----------
let importing = false;

function setImportBusy(busy) {
  importing = busy;
  $('#imp-btn-claude-code').disabled = busy;
  $('#imp-btn-antigravity').disabled = busy;
  $('#imp-file-claude').disabled = busy;
  $('#imp-file-gemini').disabled = busy;
  $('#imp-lbl-claude-export').classList.toggle('disabled', busy);
  $('#imp-lbl-gemini-takeout').classList.toggle('disabled', busy);
}

async function scanImports() {
  $('#imp-scan-claude').textContent = 'Verificando sessões locais…';
  $('#imp-scan-agy').textContent = 'Verificando conversas locais…';
  try {
    const info = await api('/api/import/scan');
    $('#imp-scan-claude').textContent = info.claudeCode.found
      ? `${info.claudeCode.sessions} arquivo(s) .jsonl encontrados`
      : 'Pasta ~/.claude/projects não encontrada';
    if (info.antigravity.found) {
      const extra = info.antigravity.binaryOnly ? ` · ${info.antigravity.binaryOnly} só em .pb` : '';
      $('#imp-scan-agy').textContent = `${info.antigravity.sessions} transcript(s) encontrados${extra}`;
    } else {
      $('#imp-scan-agy').textContent = 'Pasta local do Antigravity não encontrada';
    }
  } catch (err) {
    $('#imp-scan-claude').textContent = err.message;
    $('#imp-scan-agy').textContent = err.message;
  }
}

function renderImportResult(res) {
  const box = $('#imp-result');
  box.hidden = false;
  const summary = el('div', 'import-summary');
  summary.append(
    el('span', `import-pill${res.imported > 0 ? ' ok' : ''}`, `${res.imported} importada(s)`),
    el('span', 'import-pill', `${res.duplicates} já existente(s)`),
  );
  const notImported = (res.skipped || 0) + (res.failed || 0);
  if (notImported > 0) {
    summary.append(el('span', `import-pill ${res.failed > 0 ? 'danger' : 'warn'}`, `${notImported} não importada(s)`));
  }
  const nodes = [summary];
  if (res.issues?.length) {
    const det = el('details', 'import-issues');
    det.open = res.imported === 0;
    det.append(el('summary', null, `Ver o que não foi possível importar (${res.issues.length})`));
    const ul = el('ul');
    for (const issue of res.issues) {
      const li = el('li');
      const code = el('code', 'mono', issue.item);
      li.append(code, `: ${issue.reason}`);
      ul.append(li);
    }
    det.append(ul);
    nodes.push(det);
  }
  box.replaceChildren(...nodes);
}

async function runImportStream(fetchPromise, label) {
  if (importing) return;
  setImportBusy(true);
  const prog = $('#imp-progress'), bar = $('#imp-progress-bar');
  const progLabel = $('#imp-progress-label'), progPct = $('#imp-progress-pct');
  const resultBox = $('#imp-result');
  prog.hidden = false;
  resultBox.hidden = true;
  progLabel.textContent = `Iniciando importação (${label})…`;
  progPct.textContent = '0%';
  bar.style.width = '0%';

  try {
    const res = await fetchPromise;
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `erro ${res.status}`);
    let finalResult = null;
    for await (const { event, data } of sse(res)) {
      if (event === 'progress') {
        const pct = data.total ? Math.round((data.current / data.total) * 100) : 100;
        progPct.textContent = `${pct}%`;
        bar.style.width = `${pct}%`;
        progLabel.textContent = `${data.current}/${data.total} · ${data.label || label}`;
      } else if (event === 'done') {
        finalResult = data;
      } else if (event === 'error') {
        throw new Error(data.message);
      }
    }
    progPct.textContent = '100%';
    bar.style.width = '100%';
    progLabel.textContent = `Importação concluída (${label})`;
    if (finalResult) {
      renderImportResult(finalResult);
      if (finalResult.imported > 0) {
        await loadSidebar();
        toast(`${finalResult.imported} conversa(s) importada(s) com sucesso`);
      } else if (finalResult.duplicates > 0) {
        toast('Nenhuma conversa nova: todas já estavam no Aquino Code');
      }
    }
  } catch (err) {
    prog.hidden = true;
    resultBox.hidden = false;
    resultBox.replaceChildren(el('p', 'usage-note warn', `Erro na importação: ${err.message}`));
    toast(err.message, 'error');
  } finally {
    setImportBusy(false);
  }
}

function setSettingsTab(tab) {
  document.querySelectorAll('#settings .settings-tab').forEach(b => {
    const on = b.dataset.tab === tab;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on);
  });
  document.querySelectorAll('#settings .settings-panel').forEach(p => { p.hidden = p.dataset.panel !== tab; });
  if (tab === 'import') scanImports();
  if (tab === 'notifications') renderNotifySettings();
  if (tab === 'schedules') loadSchedulesUi();
  if (tab === 'extensions') loadExtensions(activeExtTab);
  if (tab === 'profile') loadProfileAndSlashUi();
  if (tab === 'general' || tab === 'browser') loadSettingsUi();
}

// ---------- perfil compartilhado e comandos / personalizados ----------
let profileData = { learnings: [], content: '', exists: false, outOfSync: [] };
let editingSlashCmd = null;

function renderProfileLearnings() {
  const statusEl = $('#profile-sync-status');
  const syncBtn = $('#profile-sync-btn');
  const list = $('#profile-learnings-list');
  if (!list) return;
  if (!profileData.exists) {
    statusEl.textContent = 'perfil.md ainda não existe; adicionar um item cria e sincroniza.';
    syncBtn.hidden = true;
  } else if (profileData.outOfSync?.length) {
    statusEl.textContent = `Defasado em ${profileData.outOfSync.length} arquivo(s) de instrução.`;
    syncBtn.hidden = false;
  } else {
    statusEl.textContent = 'Sincronizado com Claude (CLAUDE.md), Antigravity (GEMINI.md) e Codex (AGENTS.md).';
    syncBtn.hidden = true;
  }
  $('#profile-path-note').textContent = profileData.path || '';
  $('#profile-raw-text').value = profileData.content || '';

  list.replaceChildren();
  if (!profileData.learnings.length) {
    list.append(el('li', 'empty-note', 'Nenhum aprendizado registrado ainda.'));
    return;
  }
  profileData.learnings.forEach((text, idx) => {
    const li = el('li', 'profile-item');
    const span = el('span', 'profile-item-text', text);
    const acts = el('div', 'profile-item-actions');
    const editBtn = el('button', 'icon-btn');
    editBtn.type = 'button';
    editBtn.title = 'Editar aprendizado';
    editBtn.setAttribute('aria-label', 'Editar aprendizado');
    editBtn.innerHTML = icon('pencil');
    editBtn.onclick = async () => {
      const next = (await ask({ title: 'Editar aprendizado', text: 'Regra curta com o motivo. Salva no perfil.md e sincroniza os dois CLIs.', value: text, ok: 'Salvar' }))?.trim();
      if (!next || next === text) return;
      const updated = [...profileData.learnings];
      updated[idx] = next;
      await persistLearnings(updated, 'Aprendizado atualizado e sincronizado');
    };
    const delBtn = el('button', 'icon-btn');
    delBtn.type = 'button';
    delBtn.title = 'Remover aprendizado';
    delBtn.setAttribute('aria-label', 'Remover aprendizado');
    delBtn.innerHTML = icon('x');
    delBtn.onclick = async () => {
      const updated = profileData.learnings.filter((_, i) => i !== idx);
      await persistLearnings(updated, 'Aprendizado removido e sincronizado');
    };
    acts.append(editBtn, delBtn);
    li.append(span, acts);
    list.append(li);
  });
}

async function persistLearnings(learnings, okMsg) {
  try {
    const res = await postJson('/api/profile/learnings', { learnings });
    profileData = { ...profileData, exists: true, learnings: res.learnings, content: res.content, outOfSync: res.outOfSync || [] };
    renderProfileLearnings();
    toast(okMsg);
  } catch (err) {
    toast(`Erro ao salvar perfil: ${err.message}`, 'error');
  }
}

function renderCustomSlashCommands() {
  const list = $('#slash-cmd-list');
  if (!list) return;
  const cmds = state.settings?.slashCommands || [];
  list.replaceChildren();
  if (!cmds.length) {
    list.append(el('li', 'empty-note', 'Nenhum comando personalizado salvo ainda.'));
    return;
  }
  for (const c of cmds) {
    const li = el('li', 'profile-item');
    const info = el('div', 'profile-cmd-info');
    info.append(el('strong', 'mono', c.cmd), el('span', 'profile-cmd-desc', c.desc));
    const acts = el('div', 'profile-item-actions');
    const editBtn = el('button', 'icon-btn');
    editBtn.type = 'button';
    editBtn.title = 'Editar comando';
    editBtn.setAttribute('aria-label', 'Editar comando');
    editBtn.innerHTML = icon('pencil');
    editBtn.onclick = () => {
      editingSlashCmd = c.cmd;
      $('#slash-cmd-name').value = c.cmd;
      $('#slash-cmd-desc').value = c.desc;
      $('#slash-cmd-template').value = c.template;
      $('#slash-cmd-cancel').hidden = false;
      $('#slash-cmd-name').focus();
    };
    const delBtn = el('button', 'icon-btn');
    delBtn.type = 'button';
    delBtn.title = 'Remover comando';
    delBtn.setAttribute('aria-label', 'Remover comando');
    delBtn.innerHTML = icon('x');
    delBtn.onclick = async () => {
      const next = (state.settings?.slashCommands || []).filter(x => x.cmd !== c.cmd);
      const updated = await postJson('/api/settings', { slashCommands: next }, 'PATCH');
      applySettings(updated);
      renderCustomSlashCommands();
      toast(`Comando ${c.cmd} removido`);
    };
    acts.append(editBtn, delBtn);
    li.append(info, acts);
    list.append(li);
  }
}

async function loadProfileAndSlashUi() {
  try {
    const [prof, setRes] = await Promise.all([api('/api/profile'), api('/api/settings')]);
    profileData = prof;
    applySettings(setRes.settings);
    renderProfileLearnings();
    renderCustomSlashCommands();
  } catch (err) {
    toast(`Não consegui carregar perfil: ${err.message}`, 'error');
  }
  loadMemoryUi();
}

// ---------- memória compartilhada (notas do projeto + resumos das conversas) ----------
function memoryActions(item, label) {
  const acts = el('div', 'profile-item-actions');
  const editBtn = el('button', 'icon-btn');
  editBtn.type = 'button';
  editBtn.title = editBtn.ariaLabel = `Editar ${label}`;
  editBtn.innerHTML = icon('pencil');
  editBtn.onclick = async () => {
    const next = (await ask({ title: `Editar ${label}`, value: item.content, ok: 'Salvar', multiline: true }))?.trim();
    if (!next || next === item.content) return;
    await postJson(`/api/memories/${item.id}`, { content: next }, 'PATCH');
    toast('Memória atualizada');
    loadMemoryUi();
  };
  const delBtn = el('button', 'icon-btn');
  delBtn.type = 'button';
  delBtn.title = delBtn.ariaLabel = `Apagar ${label}`;
  delBtn.innerHTML = icon('x');
  delBtn.onclick = async () => {
    if (!(await ask({ title: `Apagar ${label}?`, text: 'As IAs deixam de receber este contexto.', ok: 'Apagar', danger: true }))) return;
    await api(`/api/memories/${item.id}`, { method: 'DELETE' });
    toast('Memória apagada');
    loadMemoryUi();
  };
  acts.append(editBtn, delBtn);
  return acts;
}

async function loadMemoryUi() {
  const sel = $('#memory-project');
  if (!sel) return;
  loadMemoryExtras();
  const keep = sel.options.length ? sel.value : null; // primeira abertura: começa no primeiro projeto
  sel.replaceChildren(new Option('Conversas sem projeto', ''), ...state.projects.map(p => new Option(p.name, String(p.id))));
  sel.value = keep !== null && [...sel.options].some(o => o.value === keep) ? keep : (state.projects[0] ? String(state.projects[0].id) : '');
  const projectId = sel.value;
  $('#memory-note-form').hidden = !projectId;
  let data;
  try { data = await api(`/api/memories${projectId ? `?projectId=${projectId}` : ''}`); }
  catch (err) { toast(`Não consegui carregar a memória: ${err.message}`, 'error'); return; }

  const notes = $('#memory-notes-list');
  notes.replaceChildren();
  if (projectId && !data.notes.length) notes.append(el('li', 'empty-note', 'Nenhuma nota neste projeto ainda.'));
  for (const n of data.notes) {
    const li = el('li', 'profile-item');
    li.append(el('span', 'profile-item-text', n.content), memoryActions(n, 'nota'));
    notes.append(li);
  }

  const sums = $('#memory-summaries-list');
  sums.replaceChildren();
  if (!data.summaries.length) sums.append(el('li', 'empty-note', 'Nenhum resumo ainda. Aparece depois que uma conversa com 4 mensagens novas fica parada.'));
  for (const s of data.summaries) {
    const li = el('li', 'profile-item memory-summary');
    const det = el('details');
    det.append(el('summary', '', `${s.title} · ${String(s.updated_at).slice(0, 16)}`), el('p', 'memory-summary-text', s.content));
    li.append(det, memoryActions(s, 'resumo'));
    sums.append(li);
  }
}


// Fatos, busca, índice e conversas fora da memória.
const FACT_LAYER = { professional: 'Profissional', global: 'Geral', project: 'Projeto', temporary: 'Temporário' };
const FACT_STATUS = { current: 'atual', paused: 'pausado', historical: 'histórico' };
const NEXT_STATUS = { current: 'paused', paused: 'historical', historical: 'current' };

async function loadFactsUi() {
  const list = $('#memory-facts-list');
  if (!list) return;
  const facts = await api('/api/memory/facts').catch(() => []);
  list.replaceChildren();
  if (!facts.length) list.append(el('li', 'empty-note', 'Nenhum fato ainda.'));
  for (const f of facts) {
    const li = el('li', 'profile-item');
    li.append(el('span', 'profile-item-text', `[${FACT_LAYER[f.layer]}, ${FACT_STATUS[f.status]}] ${f.text}`));
    const acts = el('div', 'profile-item-actions');
    const st = el('button', 'btn ghost', FACT_STATUS[NEXT_STATUS[f.status]]);
    st.type = 'button';
    st.title = 'Mudar o estado do fato';
    st.onclick = async () => { await postJson(`/api/memory/facts/${f.id}`, { status: NEXT_STATUS[f.status] }, 'PATCH'); loadFactsUi(); };
    const del = el('button', 'icon-btn');
    del.type = 'button';
    del.title = del.ariaLabel = 'Apagar fato';
    del.innerHTML = icon('x');
    del.onclick = async () => { await api(`/api/memory/facts/${f.id}`, { method: 'DELETE' }); loadFactsUi(); };
    acts.append(st, del);
    li.append(acts);
    list.append(li);
  }
}

// Agendamentos: prompts que o servidor roda sozinho no horário.
const REPEAT_LABEL = { '': 'uma vez', daily: 'todo dia', weekly: 'toda semana' };
async function loadSchedulesUi() {
  const list = $('#schedule-list');
  const items = await api('/api/schedules').catch(() => []);
  list.replaceChildren();
  if (!items.length) list.append(el('li', 'empty-note', 'Nenhum agendamento.'));
  for (const t of items) {
    const li = el('li', 'profile-item');
    const when = new Date(t.run_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
    li.append(el('span', 'profile-item-text', `${t.done ? 'Feito' : when} · ${REPEAT_LABEL[t.repeat]} · ${t.model}: ${t.title}`));
    const acts = el('div', 'profile-item-actions');
    if (t.last_conversation_id) {
      const open = el('button', 'btn ghost', 'Abrir resultado');
      open.type = 'button';
      open.onclick = () => { $('#settings').close?.(); openConversation(t.last_conversation_id); };
      acts.append(open);
    }
    const del = el('button', 'icon-btn');
    del.type = 'button';
    del.title = del.ariaLabel = 'Apagar agendamento';
    del.innerHTML = icon('x');
    del.onclick = async () => { await api(`/api/schedules/${t.id}`, { method: 'DELETE' }); loadSchedulesUi(); };
    acts.append(del);
    li.append(acts);
    list.append(li);
  }
}
$('#schedule-form').onsubmit = async e => {
  e.preventDefault();
  const prompt = $('#schedule-prompt').value.trim();
  const runAt = new Date($('#schedule-when').value).getTime();
  if (!prompt || !Number.isFinite(runAt)) return toast('Escreva o prompt e escolha data e hora.', 'error');
  try {
    await postJson('/api/schedules', { prompt, runAt, repeat: $('#schedule-repeat').value, model: $('#schedule-model').value });
    $('#schedule-prompt').value = '';
    loadSchedulesUi();
  } catch (err) { toast(err.message, 'error'); }
};

async function loadMemoryExtras() {
  loadFactsUi();
  const meta = $('#memory-index-meta');
  if (meta) {
    const { stats } = await api('/api/memory/search?q=').catch(() => ({}));
    meta.textContent = stats ? `Índice local: ${stats.docs} trechos de ${stats.conversations} conversas (${stats.excluded} fora da memória). Atualiza sozinho a cada mensagem.` : '';
  }
  const off = state.conversations.filter(c => c.memory_off);
  const pick = $('#memory-off-pick');
  pick.replaceChildren(...state.conversations.filter(c => !c.memory_off).slice(0, 300).map(c => new Option(c.title, String(c.id))));
  const list = $('#memory-off-list');
  list.replaceChildren();
  for (const c of off) {
    const li = el('li', 'profile-item');
    li.append(el('span', 'profile-item-text', c.title));
    const back = el('button', 'btn ghost', 'Voltar para a memória');
    back.type = 'button';
    back.onclick = async () => { await postJson(`/api/conversations/${c.id}`, { memoryOff: false }, 'PATCH'); await loadSidebar(); loadMemoryExtras(); };
    const acts = el('div', 'profile-item-actions');
    acts.append(back);
    li.append(acts);
    list.append(li);
  }
}

$('#memory-fact-form').onsubmit = async e => {
  e.preventDefault();
  const inp = $('#memory-fact-input');
  const text = inp.value.trim();
  if (!text) return;
  try {
    await postJson('/api/memory/facts', { layer: $('#memory-fact-layer').value, text, projectId: Number($('#memory-project').value) || null });
    inp.value = '';
    loadFactsUi();
  } catch (err) { toast(err.message, 'error'); }
};
$('#memory-search-form').onsubmit = async e => {
  e.preventDefault();
  const q = $('#memory-search-input').value.trim();
  const list = $('#memory-search-list');
  list.replaceChildren();
  if (!q) return;
  const { hits } = await api(`/api/memory/search?q=${encodeURIComponent(q)}`);
  if (!hits.length) list.append(el('li', 'empty-note', 'Nada encontrado.'));
  for (const h of hits) {
    const li = el('li', 'profile-item');
    const det = el('details');
    const who = h.kind === 'n' ? 'nota' : h.kind === 's' ? 'resumo' : h.role === 'user' ? 'você' : 'IA';
    det.append(el('summary', '', `${h.title || 'Conversa'} · ${h.date} · ${who}`), el('p', 'memory-summary-text', h.text), el('p', 'import-meta', `Recuperado porque casou: ${h.why.join(', ') || 'assunto'}`));
    li.append(det);
    if (h.conv) { const open = el('button', 'btn ghost', 'Abrir'); open.type = 'button'; open.onclick = () => { $('#settings-close')?.click(); openConversation(h.conv); }; const acts = el('div', 'profile-item-actions'); acts.append(open); li.append(acts); }
    list.append(li);
  }
};
$('#memory-reindex').onclick = async () => {
  const st = await postJson('/api/memory/reindex', {});
  toast(`Índice reconstruído: ${st.docs} trechos`);
  loadMemoryExtras();
};
$('#memory-off-add').onclick = async () => {
  const id = Number($('#memory-off-pick').value);
  if (!id) return;
  await postJson(`/api/conversations/${id}`, { memoryOff: true }, 'PATCH');
  await loadSidebar();
  toast('Conversa removida da memória (já não aparece nas buscas)');
  loadMemoryExtras();
};

$('#memory-project').onchange = loadMemoryUi;
$('#memory-note-form').onsubmit = async e => {
  e.preventDefault();
  const inp = $('#memory-note-input');
  const content = inp.value.trim();
  if (!content) return;
  try {
    await postJson('/api/memories', { projectId: Number($('#memory-project').value), content });
    inp.value = '';
    toast('Nota salva na memória do projeto');
    loadMemoryUi();
  } catch (err) {
    toast(`Erro ao salvar nota: ${err.message}`, 'error');
  }
};

$('#profile-learning-form').onsubmit = async e => {
  e.preventDefault();
  const inp = $('#profile-learning-input');
  const val = inp.value.trim();
  if (!val) return;
  inp.value = '';
  await persistLearnings([...profileData.learnings, val], 'Aprendizado salvo e sincronizado com Claude, Antigravity e Codex');
};
$('#profile-sync-btn').onclick = async () => {
  try {
    await postJson('/api/profile/sync', {});
    profileData.outOfSync = [];
    renderProfileLearnings();
    toast('Perfil sincronizado com Claude, Antigravity e Codex');
  } catch (err) {
    toast(`Erro na sincronização: ${err.message}`, 'error');
  }
};
$('#profile-raw-save').onclick = async () => {
  const content = $('#profile-raw-text').value;
  if (!content.trim()) { toast('O perfil não pode ficar vazio.', 'warn'); return; }
  try {
    const res = await postJson('/api/profile/raw', { content });
    profileData = { ...profileData, exists: true, learnings: res.learnings, content: res.content, outOfSync: [] };
    renderProfileLearnings();
    toast('perfil.md salvo e sincronizado');
  } catch (err) {
    toast(`Erro ao salvar perfil.md: ${err.message}`, 'error');
  }
};
function resetSlashForm() {
  editingSlashCmd = null;
  $('#slash-cmd-name').value = '';
  $('#slash-cmd-desc').value = '';
  $('#slash-cmd-template').value = '';
  $('#slash-cmd-cancel').hidden = true;
}
$('#slash-cmd-cancel').onclick = resetSlashForm;
$('#slash-cmd-form').onsubmit = async e => {
  e.preventDefault();
  const slug = $('#slash-cmd-name').value.trim().replace(/^\/+/, '').toLowerCase().replace(/[^a-z0-9_-]/g, '');
  const desc = $('#slash-cmd-desc').value.trim();
  const template = $('#slash-cmd-template').value;
  if (!slug) { toast('Digite um nome válido para o comando (letras, números, - ou _).', 'warn'); return; }
  if (!template.trim()) { toast('Digite o texto do prompt.', 'warn'); return; }
  const cmd = `/${slug}`;
  const cur = (state.settings?.slashCommands || []).filter(x => x.cmd !== editingSlashCmd && x.cmd !== cmd);
  cur.push({ cmd, desc: desc || 'Prompt personalizado', template });
  try {
    const updated = await postJson('/api/settings', { slashCommands: cur }, 'PATCH');
    applySettings(updated);
    resetSlashForm();
    renderCustomSlashCommands();
    toast(`Comando ${cmd} salvo`);
  } catch (err) {
    toast(`Erro ao salvar comando: ${err.message}`, 'error');
  }
};

// ---------- configurações gerais, navegador e sistema ----------
const fmtBytes = b => b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : b >= 1024 ? `${Math.round(b / 1024)} KB` : `${b || 0} B`;

function applySettings(s) {
  if (!s) return;
  state.settings = s;
  const g = s.general || {};
  document.documentElement.dataset.density = g.density || 'normal';
  document.documentElement.dataset.fontSize = g.fontSize || 'medium';
  document.body.classList.toggle('hide-tokens', s.agent?.showTokens === false);
  if (g.theme === 'dark' || g.theme === 'light') setTheme(g.theme);
  else if (g.theme === 'system') setTheme(matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  greet();
}

async function loadSettingsUi() {
  try {
    const [{ settings }, info] = await Promise.all([api('/api/settings'), api('/api/system/info')]);
    applySettings(settings);
    const g = settings.general, b = settings.browser, a = settings.agent;
    $('#cfg-userName').value = g.userName;
    $('#cfg-theme').value = g.theme;
    $('#cfg-density').value = g.density;
    $('#cfg-fontSize').value = g.fontSize;
    $('#cfg-sendKey').value = g.sendKey;
    $('#cfg-defaultAi').value = g.defaultAi;
    $('#cfg-defaultMode').value = g.defaultMode;
    $('#cfg-defaultEffort').value = g.defaultEffort;
    $('#cfg-systemPrompt').value = a.systemPrompt || '';
    $('#cfg-showTokens').checked = a.showTokens !== false;
    $('#cfg-claudeAiConnectors').checked = !!a.claudeAiConnectors;
    for (const k of ['claude', 'gemini', 'chatgpt']) $(`#cfg-web-${k}`).checked = a.webSearch?.[k] !== false;
    renderVoiceReplacements(state.settings?.voice?.replacements || []);
    loadRemoteStatus();

    $('#cfg-b-enabled').checked = b.enabled !== false;
    $('#cfg-b-autoOpenPanel').checked = b.autoOpenPanel !== false;
    $('#cfg-b-persistProfile').checked = b.persistProfile !== false;
    $('#cfg-b-mode').value = b.mode;
    $('#cfg-b-executable').value = b.executable;
    $('#cfg-b-viewport').value = b.viewport;
    $('#cfg-b-quality').value = b.quality;

    const sys = $('#cfg-sys-info');
    if (sys && info) {
      const browsers = info.browsers?.length ? info.browsers.map(x => x.name).join(', ') : 'Nenhum Chromium detectado';
      sys.replaceChildren(
        el('div', 'cfg-sys-title', 'Sistema local'),
        el('div', 'cfg-sys-row', `Node ${info.node} · Claude CLI: ${info.clis?.claude?.found ? 'OK' : 'ausente'} · Antigravity CLI: ${info.clis?.gemini?.found ? 'OK' : 'ausente'} · ChatGPT CLI (Codex): ${info.clis?.chatgpt?.found ? 'OK' : 'não instalado'}`),
        el('div', 'cfg-sys-row', `Navegadores: ${browsers}`),
        el('div', 'cfg-sys-row', `Armazenamento: banco ${fmtBytes(info.storage?.dbBytes)} · anexos ${fmtBytes(info.storage?.uploadsBytes)} · perfil IA ${fmtBytes(info.storage?.profileBytes)} · perfil app ${fmtBytes(info.storage?.appProfileBytes)}`),
      );
    }
  } catch (err) {
    toast(`Configurações: ${err.message}`, 'error');
  }
}

$('#cfg-save-general').onclick = async () => {
  try {
    const saved = await postJson('/api/settings', {
      general: {
        userName: $('#cfg-userName').value.trim(),
        theme: $('#cfg-theme').value,
        density: $('#cfg-density').value,
        fontSize: $('#cfg-fontSize').value,
        sendKey: $('#cfg-sendKey').value,
        defaultAi: $('#cfg-defaultAi').value,
        defaultMode: $('#cfg-defaultMode').value,
        defaultEffort: $('#cfg-defaultEffort').value,
      },
      agent: {
        systemPrompt: $('#cfg-systemPrompt').value,
        showTokens: $('#cfg-showTokens').checked,
        claudeAiConnectors: $('#cfg-claudeAiConnectors').checked,
        webSearch: Object.fromEntries(['claude', 'gemini', 'chatgpt'].map(k => [k, $(`#cfg-web-${k}`).checked])),
      },
    }, 'PATCH');
    applySettings(saved);
    toast('Configurações salvas!');
  } catch (err) { toast(err.message, 'error'); }
};

// ---------- vocabulário editável do ditado por voz ----------
function renderVoiceReplacements(list = []) {
  const ul = $('#cfg-voice-list');
  if (!ul) return;
  if (!list.length) {
    ul.replaceChildren(el('li', 'empty-note', 'Nenhuma substituição personalizada ainda.'));
    return;
  }
  ul.replaceChildren(...list.map((item, idx) => {
    const li = el('li', 'profile-item');
    const txt = el('span', 'profile-item-text');
    const fromEl = el('code', 'mono', item.from);
    const arrow = el('span', 'voice-arrow', ' → ');
    const toEl = el('strong', '', item.to);
    txt.append(fromEl, arrow, toEl);
    const del = el('button', 'icon-btn');
    del.type = 'button';
    del.title = 'Remover regra';
    del.setAttribute('aria-label', 'Remover regra');
    del.innerHTML = icon('x');
    del.onclick = async () => {
      const next = (state.settings?.voice?.replacements || []).filter((_, i) => i !== idx);
      try {
        const saved = await postJson('/api/settings', { voice: { replacements: next } }, 'PATCH');
        applySettings(saved);
        renderVoiceReplacements(saved.voice?.replacements || []);
      } catch (err) { toast(err.message, 'error'); }
    };
    li.append(txt, del);
    return li;
  }));
}

{
  const addVoice = async () => {
    const fromIn = $('#cfg-voice-from'), toIn = $('#cfg-voice-to');
    const from = fromIn?.value.trim(), to = toIn?.value.trim();
    if (!from || !to) return toast('Preencha o termo errado e a correção.', 'warn');
    const cur = state.settings?.voice?.replacements || [];
    const next = [...cur.filter(r => r.from.toLowerCase() !== from.toLowerCase()), { from, to }];
    try {
      const saved = await postJson('/api/settings', { voice: { replacements: next } }, 'PATCH');
      applySettings(saved);
      renderVoiceReplacements(saved.voice?.replacements || []);
      fromIn.value = ''; toIn.value = ''; fromIn.focus();
      toast('Regra de ditado salva!');
    } catch (err) { toast(err.message, 'error'); }
  };
  const addBtn = $('#cfg-voice-add');
  if (addBtn) addBtn.onclick = addVoice;
  $('#cfg-voice-to')?.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addVoice(); } });
}

// ---------- acesso remoto via Tailscale ----------
async function loadRemoteStatus() {
  const statusEl = $('#cfg-remote-status');
  const toggleEl = $('#cfg-remote-enabled');
  const wrapEl = $('#cfg-remote-link-wrap');
  const urlEl = $('#cfg-remote-url');
  if (!statusEl) return;
  try {
    const st = await api('/api/remote/status');
    if (toggleEl) toggleEl.checked = !!st.enabled;
    if (!st.installed) {
      statusEl.textContent = 'Tailscale não encontrado neste PC. Instale em tailscale.com para acessar pelo celular.';
    } else if (!st.running || !st.ip) {
      statusEl.textContent = 'Tailscale instalado, mas desconectado. Entre na sua conta no Tailscale.';
    } else {
      statusEl.textContent = st.active
        ? `Ativo no Tailscale (${st.ip}${st.dnsName ? ` · ${st.dnsName}` : ''})`
        : `Tailscale pronto (${st.ip}). ${st.enabled ? 'Reinicie o Hub para ativar.' : 'Desligado.'}`;
    }
    if (wrapEl && urlEl) {
      wrapEl.hidden = !(st.enabled && st.url);
      if (st.url) urlEl.value = st.url;
    }
  } catch {
    statusEl.textContent = 'Não foi possível verificar o status do Tailscale.';
  }
}

$('#cfg-remote-refresh')?.addEventListener('click', () => loadRemoteStatus());
$('#cfg-remote-enabled')?.addEventListener('change', async e => {
  try {
    const st = await postJson('/api/remote/config', { enabled: e.target.checked });
    loadRemoteStatus();
    toast(st.enabled ? 'Acesso Tailscale salvo. Reinicie o Hub (Ctrl+R) para aplicar.' : 'Acesso Tailscale desativado. Reinicie o Hub (Ctrl+R).');
  } catch (err) {
    e.target.checked = !e.target.checked;
    toast(err.message, 'error');
  }
});
$('#cfg-remote-copy')?.addEventListener('click', async () => {
  const v = $('#cfg-remote-url')?.value;
  if (!v) return;
  try { await navigator.clipboard.writeText(v); toast('Link copiado! Abra no navegador do celular com Tailscale ligado.'); }
  catch { toast('Não foi possível copiar automaticamente.', 'warn'); }
});
$('#cfg-remote-rotate')?.addEventListener('click', async () => {
  try {
    await postJson('/api/remote/config', { rotateToken: true });
    await loadRemoteStatus();
    toast('Novo token gerado! Copie o novo link para o celular.');
  } catch (err) { toast(err.message, 'error'); }
});

$('#cfg-save-browser').onclick = async () => {
  try {
    const saved = await postJson('/api/settings', {
      browser: {
        enabled: $('#cfg-b-enabled').checked,
        autoOpenPanel: $('#cfg-b-autoOpenPanel').checked,
        persistProfile: $('#cfg-b-persistProfile').checked,
        mode: $('#cfg-b-mode').value,
        executable: $('#cfg-b-executable').value,
        viewport: $('#cfg-b-viewport').value,
        quality: $('#cfg-b-quality').value,
      },
    }, 'PATCH');
    applySettings(saved);
    toast('Configurações do navegador salvas!');
  } catch (err) { toast(err.message, 'error'); }
};

$('#cfg-clear-uploads').onclick = async () => {
  const r = await postJson('/api/system/clear-uploads', {});
  toast(`${r.removed} anexo(s) temporário(s) removidos`);
  loadSettingsUi();
};

$('#cfg-clear-cache')?.addEventListener('click', async () => {
  const btn = $('#cfg-clear-cache');
  btn.disabled = true;
  try {
    const r = await postJson('/api/system/clear-cache', {});
    toast(r.freedBytes > 0 ? `Cache limpo: ${fmtBytes(r.freedBytes)} liberados` : 'Cache já está limpo');
    loadSettingsUi();
  } catch (err) { toast(err.message, 'error'); }
  btn.disabled = false;
});

$('#cfg-b-clear-profile').onclick = async () => {
  if (!await ask({ title: 'Limpar perfil do navegador?', text: 'Cookies e logins salvos no navegador da IA serão apagados.', ok: 'Limpar', danger: true })) return;
  await postJson('/api/browser/clear-profile', {});
  toast('Perfil do navegador limpo');
  loadSettingsUi();
};

// ---------- visualizador ao vivo do navegador da IA ----------
let browserStreamStarted = false;

function setPanelExpanded(panel, btn, expanded) {
  if (!panel || !btn) return;
  panel.classList.toggle('expanded', !!expanded);
  btn.setAttribute('aria-pressed', String(!!expanded));
  btn.title = btn.ariaLabel = expanded ? 'Restaurar tamanho' : 'Expandir painel';
  const ic = btn.querySelector('[data-icon]');
  if (ic) ic.innerHTML = icon(expanded ? 'minimize' : 'maximize');
}

function initPanelResizers() {
  const savedBrowser = store.get('panelWidth:browser', null);
  const savedArtifact = store.get('panelWidth:artifact', null);
  if (savedBrowser) document.documentElement.style.setProperty('--browser-w', `${savedBrowser}px`);
  if (savedArtifact) document.documentElement.style.setProperty('--artifact-w', `${savedArtifact}px`);

  document.querySelectorAll('.panel-resizer').forEach(handle => {
    const kind = handle.dataset.resize;
    const cssVar = kind === 'browser' ? '--browser-w' : '--artifact-w';
    const storeKey = `panelWidth:${kind}`;
    handle.addEventListener('dblclick', () => {
      document.documentElement.style.removeProperty(cssVar);
      localStorage.removeItem(storeKey);
    });
    handle.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.preventDefault();
      handle.setPointerCapture(e.pointerId);
      document.body.classList.add('resizing-panel');
      let lastWidth = null;
      const onMove = ev => {
        const maxW = Math.round(window.innerWidth * 0.85);
        const w = Math.max(360, Math.min(maxW, Math.round(window.innerWidth - ev.clientX)));
        lastWidth = w;
        document.documentElement.style.setProperty(cssVar, `${w}px`);
      };
      const onUp = () => {
        document.body.classList.remove('resizing-panel');
        handle.removeEventListener('pointermove', onMove);
        handle.removeEventListener('pointerup', onUp);
        handle.removeEventListener('pointercancel', onUp);
        if (lastWidth) store.set(storeKey, lastWidth);
      };
      handle.addEventListener('pointermove', onMove);
      handle.addEventListener('pointerup', onUp);
      handle.addEventListener('pointercancel', onUp);
    });
  });
}
initPanelResizers();

function setBrowserPanelOpen(open) {
  const panel = $('#browser-panel');
  if (!panel) return;
  if (open && typeof setArtifactPanelOpen === 'function') setArtifactPanelOpen(false);
  panel.hidden = !open;
  if (!open) setPanelExpanded(panel, $('#bp-expand'), false);
  $('#browser-toggle').classList.toggle('on', open);
  $('#browser-toggle').setAttribute('aria-pressed', String(open));
  if (open) { paintIcons(panel); ensureBrowserStream(); }
}

function renderBrowserState(st) {
  state.browser = st;
  const dot = $('#browser-dot'), liveDot = $('#bp-live-dot'), txt = $('#bp-status-text');
  const power = $('#bp-power'), empty = $('#bp-empty'), frame = $('#bp-frame'), urlIn = $('#bp-url');
  if (dot) { dot.hidden = !st.running; dot.classList.toggle('ai', !!st.aiActive); }
  if (liveDot) { liveDot.classList.toggle('on', !!st.running); liveDot.classList.toggle('ai', !!st.aiActive); }
  if (txt) txt.textContent = st.aiActive ? 'IA controlando…' : st.running ? (st.title || st.browserName || 'Conectado') : 'Navegador parado';
  if (power) power.textContent = st.running ? 'Parar' : 'Iniciar';
  if (empty) empty.hidden = !!st.running;
  if (frame && !st.running) frame.hidden = true;
  if (urlIn && document.activeElement !== urlIn) urlIn.value = st.url && st.url !== 'about:blank' ? st.url : '';
  if (st.currentAction) $('#bp-action').textContent = `${st.currentAction.label}${st.currentAction.detail ? `: ${st.currentAction.detail}` : ''}`;
  else if (!st.running) $('#bp-action').textContent = 'Aguardando atividade…';
  const log = $('#bp-log');
  if (log && Array.isArray(st.history)) {
    log.replaceChildren(...st.history.slice(0, 15).map(h => {
      const li = el('li');
      li.textContent = `${h.byAi ? 'IA' : 'Você'} · ${h.label}${h.detail ? `: ${h.detail}` : ''}`;
      return li;
    }));
  }
  if (st.aiActive && state.settings?.browser?.autoOpenPanel !== false && $('#browser-panel')?.hidden) {
    setBrowserPanelOpen(true);
  }
}

function showBrowserCursor(x, y) {
  const cur = $('#bp-cursor'), frame = $('#bp-frame');
  if (!cur || !frame || frame.hidden || x == null || y == null) return;
  const vp = state.browser.viewport || { width: 1280, height: 800 };
  cur.style.left = `${(x / vp.width) * 100}%`;
  cur.style.top = `${(y / vp.height) * 100}%`;
  cur.hidden = false;
  cur.classList.remove('pop'); void cur.offsetWidth; cur.classList.add('pop');
  setTimeout(() => { cur.hidden = true; }, 900);
}

function ensureBrowserStream() {
  if (browserStreamStarted) return;
  browserStreamStarted = true;
  const es = new EventSource('/api/browser/stream');
  es.addEventListener('state', e => { try { renderBrowserState(JSON.parse(e.data)); } catch {} });
  es.addEventListener('frame', e => {
    try {
      const f = JSON.parse(e.data);
      const img = $('#bp-frame');
      if (img && f.data) { img.src = `data:image/jpeg;base64,${f.data}`; img.hidden = false; $('#bp-empty').hidden = true; }
    } catch {}
  });
  es.addEventListener('action', e => {
    try {
      const a = JSON.parse(e.data);
      if (a.x != null && a.y != null) showBrowserCursor(a.x, a.y);
    } catch {}
  });
  es.onerror = () => { browserStreamStarted = false; es.close(); setTimeout(ensureBrowserStream, 4000); };
}

$('#browser-toggle').onclick = () => setBrowserPanelOpen($('#browser-panel').hidden);
$('#bp-close').onclick = () => setBrowserPanelOpen(false);
$('#bp-expand')?.addEventListener('click', () => {
  const panel = $('#browser-panel');
  setPanelExpanded(panel, $('#bp-expand'), !panel.classList.contains('expanded'));
});

// ---------- painel de artefatos ----------
const artifactState = { items: [], files: [], activeIndex: -1, mode: 'preview' };

function collectDomArtifacts() {
  const pres = [...document.querySelectorAll('#messages .msg.assistant pre')];
  const out = [];
  pres.forEach(pre => {
    const code = pre.querySelector('code')?.textContent || '';
    if (!code.trim()) return;
    const rawLang = pre.dataset.lang || '';
    const lang = normalizeLang(rawLang) || 'text';
    const index = out.length + 1;
    out.push({
      id: `art-${index}`,
      index,
      lang,
      rawLang: rawLang || 'código',
      title: inferTitle(lang, code, pre.dataset.title || '', index),
      code,
      previewable: isPreviewable(lang),
      pre,
    });
  });
  return out;
}

function fileArtifacts() {
  return artifactState.files.map((f, i) => ({
    id: `file-${f.id}`, index: i + 1, lang: f.ext.replace('.', ''), rawLang: f.ext, title: f.name,
    code: '', previewable: true, file: f,
  }));
}

async function loadConversationFiles(convId, { selectLatest = false } = {}) {
  if (convId == null) { artifactState.files = []; return; }
  try {
    const files = await api(`/api/conversations/${convId}/files`);
    if (state.current?.id !== convId) return;
    const before = new Map(artifactState.files.map(f => [f.id, f.mtime]));
    artifactState.files = files;
    syncArtifactsUi();
    // Novo ou sobrescrito: a contagem não muda quando a IA refaz o mesmo arquivo.
    const fresh = selectLatest && files.findLast(f => f.exists && before.get(f.id) !== f.mtime);
    if (fresh) { artifactState.activeIndex = artifactState.items.findIndex(a => a.file?.id === fresh.id); artifactState.mode = 'preview'; renderActiveArtifact(); }
  } catch { /* sem arquivos registrados não é erro */ }
}

function renderActiveArtifact() {
  const art = artifactState.items[artifactState.activeIndex] || null;
  const fileFrame = $('#art-file-frame');
  const isFile = !!art?.file;
  const pdfBtn = $('#art-pdf');
  if (pdfBtn) pdfBtn.hidden = isFile || art?.lang !== 'html';
  for (const id of ['#art-md', '#art-docx']) { const b = $(id); if (b) b.hidden = isFile || !art; }
  const vers = artifactVersions(artifactState.items, artifactState.activeIndex), at = vers.indexOf(artifactState.activeIndex);
  const prevBtn = $('#art-prev');
  if (prevBtn) { prevBtn.hidden = at < 1; prevBtn.textContent = `Versão anterior (${at} de ${vers.length})`; }
  for (const id of ['#art-open', '#art-folder']) { const b = $(id); if (b) b.hidden = !isFile || !art.file.exists; }
  if (fileFrame) {
    fileFrame.hidden = !isFile;
    if (!isFile) fileFrame.removeAttribute('src');
    else {
      // O mtime entra na chave: arquivo alterado pelo agente recarrega a prévia.
      const ver = `${art.file.id}:${art.file.mtime}:${art.file.size}`;
      if (fileFrame.dataset.ver !== ver || art.forceReload) { fileFrame.dataset.ver = ver; art.forceReload = false; fileFrame.src = `/api/files/${art.file.id}/view`; }
    }
  }
  const empty = $('#art-empty');
  const frame = $('#art-frame');
  const codeWrap = $('#art-code-wrap');
  const codeEl = $('#art-code');
  const tabs = $('#art-tabs');
  const reloadBtn = $('#art-reload');
  const titleEl = $('#art-title');
  const langEl = $('#art-lang');
  const metaEl = $('#art-meta');
  const sel = $('#art-select');

  if (!art) {
    titleEl.textContent = 'Artefato';
    langEl.textContent = '';
    if (tabs) tabs.hidden = true;
    if (reloadBtn) reloadBtn.hidden = true;
    if (empty) empty.hidden = false;
    if (frame) { frame.hidden = true; frame.srcdoc = ''; }
    if (codeWrap) codeWrap.hidden = true;
    if (metaEl) metaEl.textContent = '';
    return;
  }

  titleEl.textContent = art.title;
  titleEl.title = art.title;
  langEl.textContent = art.lang;
  if (sel && sel.value !== String(artifactState.activeIndex)) sel.value = String(artifactState.activeIndex);
  if (metaEl) metaEl.textContent = `${artifactState.activeIndex + 1} de ${artifactState.items.length}`;

  const showPreview = !isFile && art.previewable && artifactState.mode === 'preview';
  if (tabs) tabs.hidden = !art.previewable || isFile;
  $('#art-tab-preview')?.setAttribute('aria-selected', String(showPreview));
  $('#art-tab-code')?.setAttribute('aria-selected', String(!showPreview));
  if (reloadBtn) reloadBtn.hidden = !(showPreview || isFile);
  const wrapBtn = $('#art-wrap');
  if (wrapBtn) wrapBtn.hidden = showPreview || isFile;
  if (empty) empty.hidden = true;

  if (showPreview) {
    const theme = document.documentElement.dataset.theme || 'dark';
    frame.srcdoc = buildPreviewSrcdoc(art, theme);
    frame.hidden = false;
    codeWrap.hidden = true;
  } else if (isFile) {
    codeWrap.hidden = true;
    frame.hidden = true;
  } else {
    codeEl.textContent = art.code;
    codeWrap.hidden = false;
    frame.hidden = true;
  }
}

function refreshArtifactPreviewTheme() {
  const panel = $('#artifact-panel');
  if (!panel || panel.hidden) return;
  const art = artifactState.items[artifactState.activeIndex];
  if (art?.previewable && artifactState.mode === 'preview') renderActiveArtifact();
}

function syncArtifactsUi({ selectLatest = false } = {}) {
  const prevCount = artifactState.items.length;
  artifactState.items = [...collectDomArtifacts(), ...fileArtifacts()];
  const count = artifactState.items.length;
  const badge = $('#artifacts-count');
  if (badge) badge.textContent = count > 0 ? String(count) : '';

  const bar = $('#art-bar');
  const sel = $('#art-select');
  if (sel) {
    sel.replaceChildren(...artifactState.items.map((a, idx) => {
      const o = el('option', null, `${idx + 1}. ${a.title} (${a.lang})`);
      o.value = String(idx);
      return o;
    }));
  }
  if (bar) bar.hidden = count <= 1;

  if (count === 0) {
    artifactState.activeIndex = -1;
    if (!$('#artifact-panel')?.hidden) renderActiveArtifact();
    return;
  }
  if (selectLatest && count > prevCount) {
    artifactState.activeIndex = count - 1;
    artifactState.mode = artifactState.items[artifactState.activeIndex].previewable ? 'preview' : 'code';
  } else if (artifactState.activeIndex >= count) {
    artifactState.activeIndex = count - 1;
  } else if (artifactState.activeIndex < 0) {
    artifactState.activeIndex = count - 1;
  }
  if (!$('#artifact-panel')?.hidden) renderActiveArtifact();
}

function setArtifactPanelOpen(open) {
  const panel = $('#artifact-panel');
  if (!panel) return;
  if (open && !$('#browser-panel')?.hidden) setBrowserPanelOpen(false);
  panel.hidden = !open;
  if (!open) setPanelExpanded(panel, $('#art-expand'), false);
  $('#artifacts-toggle')?.classList.toggle('on', open);
  $('#artifacts-toggle')?.setAttribute('aria-pressed', String(open));
  if (open) {
    paintIcons(panel);
    syncArtifactsUi();
    renderActiveArtifact();
  }
}

function openArtifactByPre(pre) {
  syncArtifactsUi();
  const idx = artifactState.items.findIndex(a => a.pre === pre);
  if (idx < 0) return;
  artifactState.activeIndex = idx;
  artifactState.mode = artifactState.items[idx].previewable ? 'preview' : 'code';
  setArtifactPanelOpen(true);
}

$('#artifacts-toggle')?.addEventListener('click', () => {
  const opening = $('#artifact-panel').hidden;
  if (opening) {
    syncArtifactsUi();
    if (artifactState.items.length && artifactState.activeIndex < 0) {
      artifactState.activeIndex = artifactState.items.length - 1;
    }
    const art = artifactState.items[artifactState.activeIndex];
    if (art) artifactState.mode = art.previewable ? 'preview' : 'code';
  }
  setArtifactPanelOpen(opening);
});
$('#art-close')?.addEventListener('click', () => setArtifactPanelOpen(false));
$('#art-expand')?.addEventListener('click', () => {
  const panel = $('#artifact-panel');
  setPanelExpanded(panel, $('#art-expand'), !panel.classList.contains('expanded'));
});
$('#art-tab-preview')?.addEventListener('click', () => { artifactState.mode = 'preview'; renderActiveArtifact(); });
$('#art-tab-code')?.addEventListener('click', () => { artifactState.mode = 'code'; renderActiveArtifact(); });
$('#art-reload')?.addEventListener('click', () => {
  const art = artifactState.items[artifactState.activeIndex];
  if (art?.file) art.forceReload = true;
  if (art?.previewable) renderActiveArtifact();
});
{
  const wrapBtn = $('#art-wrap');
  const codeWrap = $('#art-code-wrap');
  const applyWrap = on => {
    codeWrap?.classList.toggle('wrap', !!on);
    wrapBtn?.setAttribute('aria-pressed', String(!!on));
  };
  applyWrap(store.get('artifactWrap', false));
  wrapBtn?.addEventListener('click', () => {
    const next = !codeWrap.classList.contains('wrap');
    store.set('artifactWrap', next);
    applyWrap(next);
  });
}
$('#art-select')?.addEventListener('change', e => {
  artifactState.activeIndex = Number(e.target.value);
  const art = artifactState.items[artifactState.activeIndex];
  if (art && !art.previewable) artifactState.mode = 'code';
  renderActiveArtifact();
});
$('#art-prev')?.addEventListener('click', () => {
  const vers = artifactVersions(artifactState.items, artifactState.activeIndex), at = vers.indexOf(artifactState.activeIndex);
  if (at < 1) return;
  artifactState.activeIndex = vers[at - 1];
  renderActiveArtifact();
});
$('#art-md')?.addEventListener('click', () => {
  const art = artifactState.items[artifactState.activeIndex];
  if (art && !art.file) saveBlob(new Blob([artifactMarkdown(art)], { type: 'text/markdown;charset=utf-8' }), artifactFilename({ ...art, lang: 'markdown' }));
});
$('#art-docx')?.addEventListener('click', async () => {
  const art = artifactState.items[artifactState.activeIndex];
  if (!art || art.file) return;
  try { saveBlob(await docxBlob(artifactMarkdown(art)), artifactFilename({ ...art, lang: 'markdown' }).replace(/\.md$/, '.docx')); }
  catch (err) { toast(`Não consegui gerar o DOCX: ${err.message}`, 'error'); }
});
$('#art-copy')?.addEventListener('click', async () => {
  const art = artifactState.items[artifactState.activeIndex];
  if (!art) return;
  await navigator.clipboard.writeText(art.file ? art.file.path : art.code);
  toast(art.file ? 'Caminho copiado' : 'Artefato copiado');
});
for (const [id, action] of [['#art-open', 'open'], ['#art-folder', 'reveal']]) {
  $(id)?.addEventListener('click', () => {
    const f = artifactState.items[artifactState.activeIndex]?.file;
    if (f) postJson(`/api/files/${f.id}/${action}`, {}).catch(err => toast(err.message, 'error'));
  });
}
$('#art-download')?.addEventListener('click', () => {
  const art = artifactState.items[artifactState.activeIndex];
  if (!art) return;
  if (art.file) {
    const a = document.createElement('a');
    a.href = `/api/files/${art.file.id}/view?download=1`;
    a.download = art.file.name;
    a.click();
    return;
  }
  const blob = new Blob([art.code], { type: 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = artifactFilename(art);
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

// Biblioteca de artefatos (sidebar)
function openStandaloneArtifact(item) {
  artifactState.items = [{
    id: item.id,
    index: 1,
    lang: item.lang,
    rawLang: item.rawLang || item.lang,
    title: item.title,
    code: item.code,
    previewable: item.previewable,
  }];
  artifactState.activeIndex = 0;
  artifactState.mode = item.previewable ? 'preview' : 'code';
  const bar = $('#art-bar');
  if (bar) bar.hidden = true;
  if (!$('#browser-panel')?.hidden) setBrowserPanelOpen(false);
  const panel = $('#artifact-panel');
  panel.hidden = false;
  $('#artifacts-toggle')?.classList.toggle('on', true);
  $('#artifacts-toggle')?.setAttribute('aria-pressed', 'true');
  paintIcons(panel);
  renderActiveArtifact();
}

{
  const dlg = $('#artifacts-lib');
  const grid = $('#art-lib-grid');
  const searchIn = $('#art-lib-search');
  const btnAll = $('#art-lib-all');
  const btnPrev = $('#art-lib-prev');
  let libItems = [];
  let onlyPreview = false;

  const paintLib = () => {
    const q = (searchIn?.value || '').trim().toLowerCase();
    const filtered = libItems.filter(it => {
      if (onlyPreview && !it.previewable) return false;
      if (!q) return true;
      return `${it.title} ${it.lang} ${it.conversationTitle}`.toLowerCase().includes(q);
    });
    if (!filtered.length) {
      grid.replaceChildren(el('div', 'art-lib-empty', libItems.length ? 'Nenhum artefato corresponde ao filtro.' : 'Nenhum artefato ainda. Peça à IA um HTML, SVG, documento ou código e ele aparecerá aqui.'));
      return;
    }
    grid.replaceChildren(...filtered.map(it => {
      const card = el('div', 'art-card');
      card.tabIndex = 0;
      card.setAttribute('role', 'button');
      const top = el('div', 'art-card-top');
      top.append(el('span', 'art-lang', it.lang));
      if (it.previewable) top.append(el('span', 'art-count', 'Preview'));
      const title = el('div', 'art-card-title', it.title);
      title.title = it.title;
      const conv = el('div', 'art-card-conv', it.conversationTitle || 'Conversa');
      const foot = el('div', 'art-card-foot');
      const dateStr = it.createdAt ? new Date(String(it.createdAt).replace(' ', 'T') + 'Z').toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }) : '';
      foot.append(el('span', null, dateStr));
      const go = el('button', 'art-card-go', 'Abrir conversa');
      go.type = 'button';
      go.onclick = async e => {
        e.stopPropagation();
        dlg.close();
        await openConversation(it.conversationId);
        const match = artifactState.items.find(a => a.code === it.code);
        if (match?.pre) openArtifactByPre(match.pre);
      };
      foot.append(go);
      card.append(top, title, conv, foot);
      const openDirect = () => { dlg.close(); openStandaloneArtifact(it); };
      card.onclick = openDirect;
      card.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDirect(); } };
      return card;
    }));
  };

  const loadArtifactsLib = async () => {
    grid.replaceChildren(makeSkeleton('cards', 3, 'full-span'));
    try {
      libItems = await api('/api/artifacts');
      paintLib();
    } catch (err) {
      grid.replaceChildren(errorCard({
        fullSpan: true,
        title: 'Não foi possível carregar os artefatos',
        detail: err.message,
        actions: [{ label: 'Tentar novamente', onClick: loadArtifactsLib }],
      }));
    }
  };

  $('#open-artifacts')?.addEventListener('click', async () => {
    setMobileSideOpen(false);
    paintIcons(dlg);
    if (!dlg.open) dlg.showModal();
    searchIn.value = '';
    searchIn.focus();
    await loadArtifactsLib();
  });
  $('#art-lib-close')?.addEventListener('click', () => dlg.close());
  dlg?.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
  searchIn?.addEventListener('input', paintLib);
  btnAll?.addEventListener('click', () => { onlyPreview = false; btnAll.setAttribute('aria-selected', 'true'); btnPrev.setAttribute('aria-selected', 'false'); paintLib(); });
  btnPrev?.addEventListener('click', () => { onlyPreview = true; btnAll.setAttribute('aria-selected', 'false'); btnPrev.setAttribute('aria-selected', 'true'); paintLib(); });
}
$('#bp-power').onclick = async () => {
  const btn = $('#bp-power');
  btn.disabled = true;
  try {
    if (state.browser.running) await postJson('/api/browser/stop', {});
    else await postJson('/api/browser/start', {});
  } catch (err) { toast(err.message, 'error'); }
  btn.disabled = false;
};
$('#bp-start-empty').onclick = () => $('#bp-power').click();
$('#bp-back').onclick = () => postJson('/api/browser/action', { action: 'back' }).catch(e => toast(e.message, 'error'));
$('#bp-fwd').onclick = () => postJson('/api/browser/action', { action: 'forward' }).catch(e => toast(e.message, 'error'));
$('#bp-reload').onclick = () => postJson('/api/browser/action', { action: 'reload' }).catch(e => toast(e.message, 'error'));
$('#bp-url-form').onsubmit = async e => {
  e.preventDefault();
  const url = $('#bp-url').value.trim();
  if (!url) return;
  try { await postJson('/api/browser/navigate', { url }); } catch (err) { toast(err.message, 'error'); }
};
$('#bp-frame').onclick = e => {
  if (!state.browser.running) return;
  const rect = e.currentTarget.getBoundingClientRect();
  const vp = state.browser.viewport || { width: 1280, height: 800 };
  const x = Math.round(((e.clientX - rect.left) / rect.width) * vp.width);
  const y = Math.round(((e.clientY - rect.top) / rect.height) * vp.height);
  postJson('/api/browser/action', { action: 'click', x, y }).catch(() => {});
  $('#bp-stage').focus();
};
$('#bp-stage').addEventListener('wheel', e => {
  if (!state.browser.running) return;
  e.preventDefault();
  postJson('/api/browser/action', { action: 'scroll', direction: e.deltaY >= 0 ? 'down' : 'up', amount: Math.min(800, Math.abs(Math.round(e.deltaY)) || 240) }).catch(() => {});
}, { passive: false });
$('#bp-stage').addEventListener('keydown', e => {
  if (!state.browser.running || document.activeElement !== $('#bp-stage')) return;
  if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    postJson('/api/browser/action', { action: 'type', text: e.key }).catch(() => {});
  } else if (['Enter', 'Backspace', 'Tab', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
    e.preventDefault();
    postJson('/api/browser/action', { action: 'key', key: e.key }).catch(() => {});
  }
});

// ---------- extensões (conectores MCP, skills, plugins) ----------
let activeExtTab = 'connectors';
let editingSkillSlug = null;

function setExtTab(name) {
  activeExtTab = name;
  document.querySelectorAll('.ext-subtab').forEach(b => b.classList.toggle('active', b.dataset.ext === name));
  document.querySelectorAll('.ext-view').forEach(v => { v.hidden = v.dataset.extPanel !== name; });
  loadExtensions(name);
}
document.querySelectorAll('.ext-subtab').forEach(b => { b.onclick = () => setExtTab(b.dataset.ext); });

function activeProjectIdForExt() {
  return state.current?.project_id ?? state.newProjectId ?? null;
}

async function loadExtensions(tab = activeExtTab) {
  if (tab === 'connectors') await loadConnectorsUi();
  if (tab === 'skills') await loadSkillsUi();
  if (tab === 'plugins') await loadPluginsUi();
}

$('#conn-transport').onchange = () => {
  const isStdio = $('#conn-transport').value === 'stdio';
  $('#conn-stdio-row').hidden = !isStdio;
  $('#conn-url-row').hidden = isStdio;
};

async function loadConnectorsUi() {
  const listEl = $('#ext-conn-list'), presetsEl = $('#ext-presets');
  listEl.replaceChildren(makeSkeleton('sidebar', 2));
  try {
    const data = await api('/api/extensions/connectors');
    presetsEl.replaceChildren(...(data.presets || []).map(p => {
      const b = el('button', 'btn ghost ext-preset', `+ ${p.label}`);
      b.type = 'button';
      b.title = p.description;
      b.onclick = () => {
        $('#conn-name').value = p.name;
        $('#conn-transport').value = p.transport || 'stdio';
        $('#conn-transport').onchange();
        $('#conn-cmd').value = p.command || '';
        $('#conn-args').value = (p.args || []).join(' ');
        $('#conn-url').value = p.url || '';
        $('#conn-name').focus();
      };
      return b;
    }));
    const rows = [];
    for (const c of data.hub || []) {
      const row = el('div', 'ext-item');
      const info = el('div', 'ext-item-info');
      const head = el('div', 'ext-item-head');
      head.append(el('strong', null, c.name), el('span', 'fp-badge', c.transport));
      for (const t of c.targets || []) head.append(el('span', 'ext-tag', t === 'claude' ? 'Claude' : 'Antigravity'));
      const sub = el('div', 'ext-item-sub mono', c.transport === 'stdio' ? `${c.command} ${(c.args || []).join(' ')}`.trim() : c.url);
      info.append(head, sub);
      const sw = el('input', 'switch');
      sw.type = 'checkbox';
      sw.checked = c.enabled !== false;
      sw.title = 'Ativar ou desativar conector';
      sw.onchange = async () => {
        try { await postJson(`/api/extensions/connectors/${encodeURIComponent(c.name)}`, { enabled: sw.checked }, 'PATCH'); }
        catch (err) { sw.checked = !sw.checked; toast(err.message, 'error'); }
      };
      const del = el('button', 'icon-btn');
      del.type = 'button'; del.title = del.ariaLabel = 'Remover conector'; del.innerHTML = icon('x');
      del.onclick = async () => {
        await api(`/api/extensions/connectors/${encodeURIComponent(c.name)}`, { method: 'DELETE' });
        toast(`Conector "${c.name}" removido`);
        loadConnectorsUi();
      };
      row.append(info, sw, del);
      rows.push(row);
    }
    for (const c of data.external || []) {
      const row = el('div', 'ext-item ext-external');
      const info = el('div', 'ext-item-info');
      const head = el('div', 'ext-item-head');
      head.append(el('strong', null, c.name), el('span', 'ext-tag', c.source === 'claude-cli' ? 'Claude CLI' : 'Antigravity CLI'));
      const sub = el('div', 'ext-item-sub mono', c.url || `${c.command} ${(c.args || []).join(' ')}`.trim());
      info.append(head, sub);
      row.append(info);
      rows.push(row);
    }
    listEl.replaceChildren(...(rows.length ? rows : [el('p', 'usage-note', 'Nenhum conector MCP configurado ainda. Use um preset acima ou adicione manualmente.')]));
  } catch (err) {
    listEl.replaceChildren(errorCard({
      compact: true,
      title: 'Não foi possível carregar os conectores',
      detail: err.message,
      actions: [{ label: 'Tentar novamente', onClick: loadConnectorsUi }],
    }));
  }
}

$('#ext-conn-form').onsubmit = async e => {
  e.preventDefault();
  const targets = [$('#conn-claude').checked && 'claude', $('#conn-gemini').checked && 'gemini'].filter(Boolean);
  const transport = $('#conn-transport').value;
  try {
    await postJson('/api/extensions/connectors', {
      name: $('#conn-name').value.trim(),
      transport,
      command: $('#conn-cmd').value.trim(),
      args: $('#conn-args').value.trim(),
      url: $('#conn-url').value.trim(),
      targets,
    });
    $('#ext-conn-form').reset();
    $('#conn-claude').checked = $('#conn-gemini').checked = true;
    $('#conn-transport').onchange();
    toast('Conector salvo. Será aplicado na próxima mensagem.', 'ok');
    loadConnectorsUi();
  } catch (err) {
    toast(err.message, 'error');
  }
};

async function loadSkillsUi() {
  const listEl = $('#ext-skill-list');
  const pid = activeProjectIdForExt();
  $('#skill-project').disabled = !pid;
  listEl.replaceChildren(makeSkeleton('sidebar', 2));
  try {
    const qs = pid ? `?projectId=${pid}` : '';
    const { skills } = await api(`/api/extensions/skills${qs}`);
    const rows = skills.map(sk => {
      const row = el('div', 'ext-item');
      const info = el('div', 'ext-item-info');
      const head = el('div', 'ext-item-head');
      head.append(el('strong', null, sk.name));
      for (const sc of sk.scopes || []) head.append(el('span', 'ext-tag', sc === 'claude' ? 'Claude' : sc === 'gemini' ? 'Antigravity' : 'Projeto'));
      info.append(head, el('div', 'ext-item-sub', sk.description || sk.slug));
      const edit = el('button', 'btn ghost queue-now', 'Editar');
      edit.type = 'button';
      edit.onclick = async () => {
        try {
          const full = await api(`/api/extensions/skills/${encodeURIComponent(sk.slug)}${qs}`);
          editingSkillSlug = full.slug;
          $('#skill-name').value = full.name;
          $('#skill-desc').value = full.description || '';
          $('#skill-body').value = full.body || '';
          $('#skill-claude').checked = sk.scopes.includes('claude');
          $('#skill-gemini').checked = sk.scopes.includes('gemini');
          $('#skill-project').checked = sk.scopes.includes('project');
          $('#skill-reset').hidden = false;
          $('#skill-body').focus();
        } catch (err) { toast(err.message, 'error'); }
      };
      const del = el('button', 'icon-btn');
      del.type = 'button'; del.title = del.ariaLabel = 'Remover skill'; del.innerHTML = icon('x');
      del.onclick = async () => {
        if (!await ask({ title: `Remover skill "${sk.name}"?`, text: 'O arquivo SKILL.md será apagado dos escopos selecionados.', ok: 'Remover', danger: true })) return;
        await api(`/api/extensions/skills/${encodeURIComponent(sk.slug)}?scopes=${sk.scopes.join(',')}${pid ? `&projectId=${pid}` : ''}`, { method: 'DELETE' });
        toast(`Skill "${sk.name}" removida`);
        loadSkillsUi();
      };
      row.append(info, edit, del);
      return row;
    });
    listEl.replaceChildren(...(rows.length ? rows : [el('p', 'usage-note', 'Nenhuma skill encontrada.')]));
  } catch (err) {
    listEl.replaceChildren(errorCard({
      compact: true,
      title: 'Não foi possível carregar as skills',
      detail: err.message,
      actions: [{ label: 'Tentar novamente', onClick: loadSkillsUi }],
    }));
  }
}

$('#skill-reset').onclick = () => {
  editingSkillSlug = null;
  $('#ext-skill-form').reset();
  $('#skill-claude').checked = $('#skill-gemini').checked = true;
  $('#skill-reset').hidden = true;
};

$('#ext-skill-form').onsubmit = async e => {
  e.preventDefault();
  const targets = [$('#skill-claude').checked && 'claude', $('#skill-gemini').checked && 'gemini', $('#skill-project').checked && 'project'].filter(Boolean);
  try {
    await postJson('/api/extensions/skills', {
      slug: editingSkillSlug || undefined,
      name: $('#skill-name').value.trim(),
      description: $('#skill-desc').value.trim(),
      body: $('#skill-body').value,
      targets,
      projectId: activeProjectIdForExt(),
    });
    editingSkillSlug = null;
    $('#ext-skill-form').reset();
    $('#skill-claude').checked = $('#skill-gemini').checked = true;
    $('#skill-reset').hidden = true;
    toast('Skill salva', 'ok');
    loadSkillsUi();
  } catch (err) {
    toast(err.message, 'error');
  }
};

async function loadPluginsUi() {
  const listEl = $('#ext-plugin-list');
  listEl.replaceChildren(makeSkeleton('sidebar', 2));
  try {
    const data = await api('/api/extensions/plugins');
    const all = [...(data.claude || []), ...(data.gemini || [])];
    const rows = all.map(p => {
      const row = el('div', 'ext-item');
      const info = el('div', 'ext-item-info');
      const head = el('div', 'ext-item-head');
      head.append(el('strong', null, p.name), el('span', 'ext-tag', p.ai === 'claude' ? 'Claude' : 'Antigravity'));
      if (p.version) head.append(el('span', 'ext-tag mono', p.version));
      const sub = el('div', 'ext-item-sub', [p.section, p.scope, p.components].filter(Boolean).join(' · ') || p.source || '');
      info.append(head, sub);
      const sw = el('input', 'switch');
      sw.type = 'checkbox';
      sw.checked = !!p.enabled;
      sw.onchange = async () => {
        sw.disabled = true;
        try { await postJson('/api/extensions/plugins/toggle', { ai: p.ai, name: p.id, enabled: sw.checked }); toast(`Plugin "${p.name}" ${sw.checked ? 'ativado' : 'desativado'}`); }
        catch (err) { sw.checked = !sw.checked; toast(err.message, 'error'); }
        sw.disabled = false;
      };
      const del = el('button', 'icon-btn');
      del.type = 'button'; del.title = del.ariaLabel = 'Desinstalar plugin'; del.innerHTML = icon('x');
      del.onclick = async () => {
        if (!await ask({ title: `Desinstalar "${p.name}"?`, text: 'O plugin será removido do CLI correspondente.', ok: 'Desinstalar', danger: true })) return;
        try { await postJson('/api/extensions/plugins/uninstall', { ai: p.ai, name: p.id }); toast(`Plugin "${p.name}" removido`); loadPluginsUi(); }
        catch (err) { toast(err.message, 'error'); }
      };
      row.append(info, sw, del);
      return row;
    });
    const notes = [];
    if (data.errors?.claude) notes.push(el('p', 'usage-note warn', `Claude: ${data.errors.claude}`));
    if (data.errors?.gemini) notes.push(el('p', 'usage-note warn', `Antigravity: ${data.errors.gemini}`));
    listEl.replaceChildren(...notes, ...(rows.length ? rows : [el('p', 'usage-note', 'Nenhum plugin instalado.')]));
  } catch (err) {
    listEl.replaceChildren(errorCard({
      compact: true,
      title: 'Não foi possível consultar os plugins',
      detail: err.message,
      actions: [{ label: 'Tentar novamente', onClick: loadPluginsUi }],
    }));
  }
}

$('#ext-plugin-form').onsubmit = async e => {
  e.preventDefault();
  const btn = $('#plugin-install-btn');
  btn.disabled = true;
  try {
    await postJson('/api/extensions/plugins/install', { ai: $('#plugin-ai').value, spec: $('#plugin-spec').value.trim() });
    $('#plugin-spec').value = '';
    toast('Plugin instalado com sucesso!');
    loadPluginsUi();
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
};

function renderNotifySettings() {
  const banner = $('#notify-banner');
  if (!banner) return;
  const perm = notifier.permissionState();
  const prefs = getNotifyPrefs();
  const titleEl = $('#notify-perm-title'), descEl = $('#notify-perm-desc'), enableBtn = $('#notify-enable');
  banner.classList.remove('ok', 'warn');
  if (perm === 'granted') {
    banner.classList.add('ok');
    titleEl.textContent = 'Notificações do sistema ativadas';
    descEl.textContent = 'Você receberá avisos nativos do Windows quando a IA responder ou precisar de aprovação.';
    enableBtn.hidden = true;
  } else if (perm === 'denied') {
    banner.classList.add('warn');
    titleEl.textContent = 'Notificações bloqueadas no navegador';
    descEl.textContent = 'Libere a permissão para 127.0.0.1 nas configurações do site no navegador. O som discreto continua funcionando.';
    enableBtn.hidden = true;
  } else if (perm === 'unsupported') {
    banner.classList.add('warn');
    titleEl.textContent = 'Notificações nativas indisponíveis';
    descEl.textContent = 'Este navegador não suporta Notification API. O som discreto e o aviso no título continuam funcionando.';
    enableBtn.hidden = true;
  } else {
    titleEl.textContent = 'Ative as notificações do sistema';
    descEl.textContent = 'Permita avisos nativos para saber quando a IA terminar ou aguardar sua aprovação em segundo plano.';
    enableBtn.hidden = false;
  }
  for (const key of Object.keys(DEFAULT_PREFS)) {
    const input = $(`#pref-${key}`);
    if (input) input.checked = !!prefs[key];
  }
}

document.querySelectorAll('#settings .settings-tab').forEach(b => {
  b.onclick = () => setSettingsTab(b.dataset.tab);
});
for (const key of Object.keys(DEFAULT_PREFS)) {
  const input = $(`#pref-${key}`);
  if (input) input.onchange = () => setNotifyPrefs({ [key]: input.checked });
}
$('#notify-enable').onclick = async () => {
  const res = await notifier.requestPermission();
  store.set('notifyPrompted', true);
  renderNotifySettings();
  if (res === 'granted') toast('Notificações do sistema ativadas!');
  else if (res === 'denied') toast('Permissão negada no navegador.', 'error');
};
$('#notify-test').onclick = async () => {
  let perm = notifier.permissionState();
  if (perm === 'default') {
    perm = await notifier.requestPermission();
    store.set('notifyPrompted', true);
    renderNotifySettings();
  }
  const { notified, sounded } = notifier.notify({
    event: 'reply',
    title: 'Aquino Code',
    body: 'Tudo certo! Você será avisado quando a IA responder ou pedir aprovação.',
    force: true,
  });
  if (notified) toast('Notificação de teste enviada!');
  else if (perm === 'denied') toast(sounded ? 'Som reproduzido. Para ver o aviso do Windows, libere notificações no navegador.' : 'Notificações bloqueadas no navegador.', 'warn');
  else if (sounded) toast('Som de teste reproduzido!');
};

$('#open-settings').onclick = () => {
  paintIcons($('#settings'));
  setSettingsTab('general');
  $('#settings').showModal();
};
$('#settings-close').onclick = () => $('#settings').close();
$('#settings').onclick = e => { if (e.target === $('#settings') && !importing) $('#settings').close(); };

$('#imp-btn-claude-code').onclick = () => runImportStream(
  fetch('/api/import/local', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source: 'claude-code' }) }),
  'Claude Code',
);
$('#imp-btn-antigravity').onclick = () => runImportStream(
  fetch('/api/import/local', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ source: 'antigravity' }) }),
  'Antigravity',
);
$('#imp-file-claude').onchange = e => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  runImportStream(
    fetch('/api/import/file', {
      method: 'POST',
      headers: { 'X-Import-Source': 'claude-export', 'X-File-Name': encodeURIComponent(file.name) },
      body: file,
    }),
    file.name,
  );
};
$('#imp-file-gemini').onchange = e => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  runImportStream(
    fetch('/api/import/file', {
      method: 'POST',
      headers: { 'X-Import-Source': 'gemini-takeout', 'X-File-Name': encodeURIComponent(file.name) },
      body: file,
    }),
    file.name,
  );
};

function renderHeader() {
  const c = state.current;
  renderAllow();
  $('#title').textContent = c ? c.title : 'Nova conversa';
  $('#title').disabled = !c;
  const p = projectOf(c ? c.project_id : state.newProjectId);
  $('#where').innerHTML = p ? `<span data-icon="folder"></span><span></span>` : '';
  if (p) { $('#where').lastChild.textContent = p.name; $('#where').title = p.path; paintIcons($('#where')); }
  const expBtn = $('#export-md');
  for (const k of ['docx', 'pdf']) $(`#export-${k}`).hidden = !(c?.id && c.messages?.length);
  if (expBtn) expBtn.hidden = !(c?.id && c.messages?.length);
  const compBtn = $('#compact-conv');
  if (compBtn) compBtn.hidden = !(c?.id && (c.messages?.length || 0) >= 2 && !currentRun());
  const moreWrap = $('#topbar-more-wrap');
  if (moreWrap) moreWrap.hidden = Boolean(expBtn?.hidden && compBtn?.hidden);
  const checkBtn = $('#check-btn');
  if (checkBtn) {
    const hasCheck = Boolean(p?.check_cmd?.trim());
    checkBtn.hidden = !hasCheck;
    if (hasCheck) checkBtn.title = `Rodar checagem: ${p.check_cmd}`;
  }
  refreshGitChip();
  if (!c) renderHomeActions();
  updateDocumentTitle();
}

let runningCheck = false;
async function runProjectCheck() {
  const pid = activeProjectId();
  const p = projectOf(pid);
  if (!p?.check_cmd?.trim() || runningCheck) return;
  const btn = $('#check-btn');
  const lbl = $('#check-btn-label');
  const box = $('#check-result');
  runningCheck = true;
  if (btn) { btn.disabled = true; btn.classList.add('running'); }
  if (lbl) lbl.textContent = 'Checando…';
  try {
    const res = await postJson(`/api/projects/${pid}/check`, {});
    if (res.ok) sound.pass(); else sound.fail();
    if (!box) return;
    box.hidden = false;
    box.className = `check-result ${res.ok ? 'ok' : 'fail'}`;
    const head = el('div', 'check-head');
    head.append(
      el('span', 'check-badge', res.ok ? `Passou (${fmtElapsed(res.durationMs)})` : `Falhou · código ${res.code} (${fmtElapsed(res.durationMs)})`),
      el('span', 'check-cmd', res.command),
    );
    const closeBtn = el('button', 'icon-btn');
    closeBtn.type = 'button';
    closeBtn.title = closeBtn.ariaLabel = 'Fechar resultado';
    closeBtn.innerHTML = icon('x');
    closeBtn.onclick = () => { box.hidden = true; updateScrollBottomBtn(); };
    head.append(closeBtn);
    box.replaceChildren(head);
    if (res.output) box.append(el('pre', 'check-log', res.output));
    if (!res.ok) {
      const actions = el('div', 'check-actions');
      const sendErr = el('button', 'btn allow', 'Enviar falhas para a IA');
      sendErr.type = 'button';
      sendErr.onclick = () => {
        const prompt = `A checagem \`${res.command}\` falhou (código ${res.code}). Corrija a causa raiz:\n\n\`\`\`\n${(res.output || '').slice(-4000)}\n\`\`\``;
        const input = $('#input');
        if (input) {
          input.value = prompt;
          autosize();
          updateComposerActions();
          input.focus();
        }
        box.hidden = true;
        updateScrollBottomBtn();
        if (!currentRun()) send();
      };
      actions.append(sendErr);
      box.append(actions);
    }
    updateScrollBottomBtn();
  } catch (err) {
    toast(`Erro ao checar: ${err.message}`, 'error');
  } finally {
    runningCheck = false;
    if (btn) { btn.disabled = false; btn.classList.remove('running'); }
    if (lbl) lbl.textContent = 'Checar';
  }
}
$('#check-btn')?.addEventListener('click', () => runProjectCheck());

let compacting = false;
async function compactCurrentConversation() {
  if (compacting || currentRun() || !state.current?.id) return;
  if ((state.current.messages?.length || 0) < 2) {
    toast('A conversa precisa ter pelo menos uma troca para resumir.', 'warn');
    return;
  }
  const btn = $('#compact-conv');
  const labelSpan = btn?.querySelector('span:last-child');
  compacting = true;
  if (btn) btn.disabled = true;
  if (labelSpan) labelSpan.textContent = 'Resumindo…';
  try {
    const res = await postJson(`/api/conversations/${state.current.id}/compact`, {});
    await loadSidebar();
    await openConversation(res.id);
    toast(res.generatedBy === 'fallback'
      ? 'Nova conversa criada com resumo local. Continue daqui!'
      : 'Contexto resumido! Continue daqui economizando cota.');
  } catch (err) {
    toast(`Não consegui resumir: ${err.message}`, 'error');
  } finally {
    compacting = false;
    if (btn) btn.disabled = false;
    if (labelSpan) labelSpan.textContent = 'Resumir em nova conversa';
  }
}
$('#compact-conv').onclick = () => compactCurrentConversation();

// ---------- barra de status Git e diff local ----------
const gitState = { projectId: null, at: 0, seq: 0, data: null, selectedFile: '' };

function activeProjectId() {
  return state.current ? state.current.project_id : state.newProjectId;
}

function renderGitChip(data) {
  const chip = $('#git-chip');
  if (!chip) return;
  if (!data?.isRepo) { chip.hidden = true; return; }
  chip.hidden = false;
  $('#git-branch').textContent = data.branch;
  const dirty = $('#git-dirty');
  if (data.dirtyCount > 0) {
    dirty.hidden = false;
    dirty.textContent = String(data.dirtyCount);
    chip.title = `Branch ${data.branch} · ${data.dirtyCount} ${data.dirtyCount === 1 ? 'alteração' : 'alterações'} (clique para ver diff)`;
  } else {
    dirty.hidden = true;
    chip.title = `Branch ${data.branch} · limpo (clique para ver status)`;
  }
  paintIcons(chip);
}

async function refreshGitChip(force = false) {
  const pid = activeProjectId();
  if (!pid) {
    gitState.projectId = null;
    gitState.data = null;
    renderGitChip(null);
    return;
  }
  if (!force && gitState.projectId === pid && Date.now() - gitState.at < 4000) {
    renderGitChip(gitState.data);
    return;
  }
  const seq = ++gitState.seq;
  try {
    const data = await api(`/api/projects/${pid}/git`);
    if (seq !== gitState.seq) return;
    gitState.projectId = pid;
    gitState.at = Date.now();
    gitState.data = data;
    renderGitChip(data);
  } catch {
    if (seq === gitState.seq) renderGitChip(null);
  }
}

function renderUnifiedDiff(container, diffText) {
  container.replaceChildren();
  if (!diffText || !diffText.trim()) {
    container.append(el('span', 'git-empty', 'Nenhuma diferença para exibir.'));
    return;
  }
  const frag = document.createDocumentFragment();
  for (const line of diffText.split(/\r?\n/)) {
    const cls = line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff --git') || line.startsWith('index ')
      ? 'gd-meta'
      : line.startsWith('@@') ? 'gd-hunk'
      : line.startsWith('+') ? 'gd-add'
      : line.startsWith('-') ? 'gd-del'
      : 'gd-ctx';
    const row = el('div', `gd-line ${cls}`);
    row.textContent = line || ' ';
    frag.append(row);
  }
  container.append(frag);
}

async function loadGitDiff(pid, filePath = '') {
  gitState.selectedFile = filePath;
  const head = $('#git-diff-head');
  const view = $('#git-diff-view');
  head.textContent = filePath || 'Todas as alterações';
  view.textContent = 'Carregando diff…';
  document.querySelectorAll('#git-files .git-file').forEach(b => {
    b.classList.toggle('active', (b.dataset.file || '') === filePath);
  });
  try {
    const q = filePath ? `?file=${encodeURIComponent(filePath)}` : '';
    const { diff, truncated } = await api(`/api/projects/${pid}/git/diff${q}`);
    renderUnifiedDiff(view, diff);
    if (truncated) head.textContent += ' (truncado)';
  } catch (err) {
    view.textContent = `Não foi possível ler o diff: ${err.message}`;
  }
}

async function openGitDialog() {
  const pid = activeProjectId();
  const proj = projectOf(pid);
  if (!pid || !proj) return;
  const dlg = $('#git-dialog');
  $('#git-dialog-title').textContent = `Git · ${proj.name}`;
  $('#git-dialog-meta').textContent = 'Consultando…';
  $('#git-files').replaceChildren();
  $('#git-diff-head').textContent = '';
  $('#git-diff-view').textContent = '';
  $('#git-summary').textContent = '';
  $('#git-ask-review').hidden = true;
  $('#git-ask-commit').hidden = true;
  paintIcons(dlg);
  if (!dlg.open) dlg.showModal();

  await refreshGitChip(true);
  const st = gitState.data;
  if (!st?.isRepo) {
    $('#git-dialog-meta').textContent = 'Pasta sem repositório Git';
    $('#git-diff-view').textContent = 'Esta pasta não é um repositório Git.';
    return;
  }
  const syncBits = [st.ahead && `↑${st.ahead}`, st.behind && `↓${st.behind}`].filter(Boolean).join(' ');
  $('#git-dialog-meta').textContent = `${st.branch}${syncBits ? ` · ${syncBits}` : ''}`;

  const filesWrap = $('#git-files');
  const allBtn = el('button', 'git-file active');
  allBtn.type = 'button';
  allBtn.dataset.file = '';
  allBtn.append(el('span', 'git-badge', 'ALL'), el('span', 'git-path', `Todas (${st.dirtyCount})`));
  allBtn.onclick = () => loadGitDiff(pid, '');
  filesWrap.append(allBtn);

  for (const f of st.files) {
    const b = el('button', 'git-file');
    b.type = 'button';
    b.dataset.file = f.path;
    b.title = `${f.code.trim() || f.status} · ${f.path}`;
    const shortCode = f.code === '??' ? '?' : f.code.trim() || 'M';
    b.append(el('span', `git-badge st-${f.status}`, shortCode), el('span', 'git-path mono', f.path));
    b.onclick = () => loadGitDiff(pid, f.path);
    filesWrap.append(b);
  }
  if (!st.files.length) {
    filesWrap.append(el('p', 'git-empty', 'Working tree limpo.'));
  }

  const parts = [
    st.staged && `${st.staged} staged`,
    st.unstaged && `${st.unstaged} modificado${st.unstaged > 1 ? 's' : ''}`,
    st.untracked && `${st.untracked} novo${st.untracked > 1 ? 's' : ''}`,
  ].filter(Boolean);
  $('#git-summary').textContent = parts.length ? parts.join(' · ') : 'Nenhuma alteração pendente.';
  $('#git-ask-review').hidden = st.dirtyCount === 0;
  $('#git-ask-commit').hidden = st.dirtyCount === 0;
  await loadGitDiff(pid, '');
}

$('#git-chip').onclick = () => openGitDialog();
$('#git-refresh').onclick = () => openGitDialog();
$('#git-close').onclick = () => $('#git-dialog').close();
$('#git-dialog').onclick = e => { if (e.target === $('#git-dialog')) $('#git-dialog').close(); };
function fillPromptFromGit(text) {
  $('#git-dialog').close();
  const input = $('#input');
  input.value = text;
  autosize(); saveDraft(); updateComposerStats(); updateComposerActions();
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
}
$('#git-ask-review').onclick = () => fillPromptFromGit('Revise as alterações atuais do git (git diff) e aponte bugs, riscos ou melhorias antes de commitar.');
$('#git-ask-commit').onclick = () => fillPromptFromGit('Analise as alterações atuais do git e sugira uma mensagem de commit concisa em português (feat/fix/docs).');

function saveBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function docxBlob(markdown) {
  const res = await fetch('/api/export/docx', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ markdown }) });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Erro ${res.status}`);
  return res.blob();
}

// Um só caminho para os três formatos: monta o Markdown da conversa e converte.
async function exportConversation(kind) {
  if (!state.current?.id) return;
  try {
    const conv = await api(`/api/conversations/${state.current.id}`);
    const modelNames = Object.fromEntries(state.models.map(m => [m.id, m.name]));
    const md = formatConversationMarkdown(conv, { project: projectOf(conv.project_id), modelNames });
    const name = exportFilename(conv.title);
    if (kind === 'pdf') {
      const html = `<!doctype html><meta charset="utf-8"><title>${String(conv.title).replace(/</g, "&lt;")}</title><style>body{font:14px/1.5 system-ui,sans-serif;max-width:760px;margin:24px auto}pre{background:#f3f3f3;padding:8px;white-space:pre-wrap}code{font-family:Consolas,monospace}</style>${render(md)}`;
      const data = await postJson('/api/artifacts/pdf', { conversationId: conv.id, html, title: conv.title });
      toast(`PDF salvo: ${data.name}`, 'ok');
      showFileInPanel(data);
      return;
    }
    saveBlob(kind === 'docx' ? await docxBlob(md) : new Blob([md], { type: 'text/markdown;charset=utf-8' }), kind === 'docx' ? name.replace(/\.md$/, '.docx') : name);
    toast(`Conversa exportada em ${kind === 'docx' ? 'DOCX' : 'Markdown'}`);
  } catch (err) {
    toast(err.message, 'error');
  }
}
for (const k of ['md', 'docx', 'pdf']) $(`#export-${k}`).onclick = () => exportConversation(k);

async function renameConversation(c) {
  const title = (await ask({ title: 'Renomear conversa', value: c.title, ok: 'Salvar' }))?.trim();
  if (!title || title === c.title) return;
  await postJson(`/api/conversations/${c.id}`, { title }, 'PATCH');
  if (state.current?.id === c.id) { state.current.title = title.slice(0, 120); renderHeader(); }
  await loadSidebar();
}

$('#title').onclick = () => state.current && renameConversation(state.current);

function newConversation(projectId = null) {
  saveDraft();
  state.openSeq++;
  state.viewKey = null;
  state.current = null;
  artifactState.files = [];
  localStorage.removeItem('lastConvId');
  localStorage.removeItem('allow:new');
  state.newProjectId = projectId;
  store.set('newProjectId', projectId);
  clearActivity();
  renderQueue();
  renderTotals();
  $('#messages').classList.remove('history', 'history-fade');
  $('#messages').replaceChildren(emptyEl);
  cancelAnimationFrame(scrollFrame);
  $('#messages').scrollTop = 0;
  setBusy(false);
  renderHeader();
  renderSidebar();
  setMobileSideOpen(false);
  syncArtifactsUi();
  loadDraft();
  updateScrollBottomBtn();
  $('#input').focus();
}


async function openConversation(id) {
  if (state.current?.id === id) {
    setMobileSideOpen(false);
    return;
  }
  saveDraft();
  const seq = ++state.openSeq;
  const c = await api(`/api/conversations/${id}`);
  if (seq !== state.openSeq) return;
  const animate = document.startViewTransition && document.visibilityState === 'visible' &&
    !matchMedia('(prefers-reduced-motion: reduce)').matches;
  const swap = () => { if (seq === state.openSeq) showConversation(c, animate); };
  if (!animate) return swap();
  let vt;
  try { vt = document.startViewTransition(swap); } catch { return showConversation(c, false); }
  vt.finished.catch(() => {});
  await vt.updateCallbackDone;
}

function showConversation(c, animate) {
  state.scrollUnpinned = false;
  state.viewKey = null;
  state.current = c;
  artifactState.files = [];
  artifactState.activeIndex = -1;
  loadConversationFiles(c.id);
  store.set('lastConvId', c.id);
  touchTab(c.id);
  state.unread.delete(c.id);
  notifier.dismissConversation(c.id);
  // Cada conversa lembra a IA e o modelo dela; escolher em outra conversa não vaza para esta.
  const pick = store.get(`conv:${c.id}`, null) || { ai: c.model };
  if (state.models.some(m => m.id === pick.ai)) {
    store.set('ai', pick.ai);
    if (pick.variant) store.set(`model:${pick.ai}`, pick.variant);
    renderModelPick();
  }
  const box = $('#messages');
  box.replaceChildren();
  // histórico entra com um fade único; só mensagens novas animam uma a uma
  box.classList.add('history');
  box.classList.toggle('history-fade', !animate);
  for (const m of c.messages) {
    if (m.role === 'user') box.append(userMsg(m.content, m.id));
    else {
      const a = assistantMsg(m.model, m.id);
      for (const t of m.tools) a.addTool({ id: Math.random(), name: t.name, title: t.title, input: t.input, output: t.output }, t.status);
      a.setText(m.content || (m.tools.length ? '' : '(sem resposta)'));
      a.setMeta(m.meta);
    }
  }
  const run = state.runs.get(c.id);
  if (run) box.append(run.assistant.wrap);
  syncActivityFromCurrent();
  renderQueue();
  setBusy(!!run);
  refreshMessageActions();
  renderTotals(c.messages);
  renderHeader();
  renderSidebar();
  setMobileSideOpen(false);
  loadDraft();
  box.scrollTop = box.scrollHeight;
  requestAnimationFrame(() => { syncArtifactsUi(); updateScrollBottomBtn(); });
}

const ATTACH_BLOCK_RE = /\n\nArquivos anexados:\n((?:- .*\n?)+)$/;
const UPLOAD_IMG_RE = /[\\/]uploads[\\/]([0-9a-f-]{36})[\\/]([^\\/]+\.(?:png|jpe?g|webp|gif))$/i;
function uploadImageUrl(filePath) {
  const m = String(filePath || '').match(UPLOAD_IMG_RE);
  return m ? `/api/uploads/${m[1]}/${encodeURIComponent(m[2])}` : null;
}
function splitUserAttachments(raw) {
  const str = String(raw || '');
  const m = str.match(ATTACH_BLOCK_RE);
  if (!m) return { body: str, suffix: '', thumbs: [] };
  const paths = m[1].trim().split('\n').map(l => l.replace(/^- /, '').trim());
  const names = paths.map(l => l.split(/[\\/]/).pop()).join(', ');
  const thumbs = paths.map(p => ({ url: uploadImageUrl(p), name: p.split(/[\\/]/).pop() })).filter(t => t.url);
  return { body: str.slice(0, m.index), suffix: `\n\n📎 ${names}`, thumbs };
}

function openImageLightbox(url, alt = 'Imagem anexada') {
  const dlg = $('#img-lightbox');
  const img = $('#img-lightbox-src');
  if (!dlg || !img || !url) return;
  paintIcons(dlg);
  img.src = url;
  img.alt = alt;
  if (!dlg.open) dlg.showModal();
}
$('#img-lightbox-close')?.addEventListener('click', () => $('#img-lightbox')?.close());
$('#img-lightbox')?.addEventListener('click', e => { if (e.target === e.currentTarget) e.currentTarget.close(); });

function refreshMessageActions() {
  const busy = !!currentRun();
  const hasConv = Boolean(state.current?.id);
  document.querySelectorAll('#messages .msg.user .edit-msg').forEach(btn => {
    const wrap = btn.closest('.msg.user');
    btn.hidden = !hasConv || busy || !wrap?.dataset.msgId;
  });
  document.querySelectorAll('#messages .msg .fork-msg').forEach(btn => {
    const wrap = btn.closest('.msg');
    btn.hidden = !hasConv || busy || !wrap?.dataset.msgId;
  });
  document.querySelectorAll('#messages .msg.assistant .opinion-msg').forEach(btn => {
    const wrap = btn.closest('.msg.assistant');
    btn.hidden = !hasConv || busy || !wrap?.dataset.msgId;
  });
  const compBtn = $('#compact-conv');
  if (compBtn) compBtn.hidden = !(hasConv && !busy && (state.current?.messages?.length || 0) >= 2);
  document.querySelectorAll('#messages .msg.assistant .regen-msg').forEach(btn => {
    btn.hidden = true;
  });
  if (hasConv && !busy) {
    const last = $('#messages')?.lastElementChild;
    if (last?.classList.contains('assistant')) {
      const btn = last.querySelector('.regen-msg');
      if (btn) btn.hidden = false;
    }
  }
  syncChoicePanel(busy);
}

function restoreChoiceBody(msgEl) {
  if (!msgEl || msgEl.dataset.choiceStripped !== '1') return;
  const body = msgEl.querySelector('.body');
  if (body) {
    body.hidden = false;
    body.innerHTML = render(msgEl._rawText || '');
  }
  delete msgEl.dataset.choiceStripped;
}

function syncChoicePanel(busy = !!currentRun()) {
  const box = $('#messages');
  if (!box) return;
  const last = !busy && box.lastElementChild?.classList.contains('assistant') ? box.lastElementChild : null;

  box.querySelectorAll('.msg.assistant').forEach(m => {
    if (m !== last) {
      m.querySelector('.choice-panel')?.remove();
      delete m.dataset.choiceSig;
      restoreChoiceBody(m);
    }
  });
  if (!last) return;

  const rawText = last._rawText || '';
  const { groups, remainderText } = parseChoiceMessage(rawText);
  if (!groups.length) {
    last.querySelector('.choice-panel')?.remove();
    delete last.dataset.choiceSig;
    restoreChoiceBody(last);
    return;
  }

  const body = last.querySelector('.body');
  if (body) {
    if (remainderText) {
      body.hidden = false;
      body.innerHTML = render(remainderText);
    } else {
      body.innerHTML = '';
      body.hidden = true;
    }
    last.dataset.choiceStripped = '1';
  }

  const sig = JSON.stringify(groups.map(g => [g.question, g.options.map(o => [o.index, o.label, o.recommended])]));
  if (last.dataset.choiceSig === sig && last.querySelector('.choice-panel')) return;
  last.querySelector('.choice-panel')?.remove();
  last.dataset.choiceSig = sig;

  const selections = new Map();
  const panel = el('div', 'choice-panel');
  panel.setAttribute('role', 'region');
  panel.setAttribute('aria-label', 'Responder opções');

  const head = el('div', 'choice-head');
  head.append(
    el('span', 'choice-head-title', groups.length > 1 ? 'Selecione suas opções' : 'Selecione uma opção'),
    el('span', 'choice-head-hint', groups.length > 1 ? `${groups.length} perguntas` : 'Clique para escolher'),
  );
  panel.append(head);

  const noteInput = el('input', 'choice-note');
  noteInput.type = 'text';
  noteInput.placeholder = 'Observação ou outra resposta (opcional)...';
  noteInput.setAttribute('aria-label', 'Observação ou outra resposta');

  const fillBtn = el('button', 'choice-fill', 'Editar no campo');
  fillBtn.type = 'button';

  const sendBtn = el('button', 'choice-send', 'Enviar resposta');
  sendBtn.type = 'button';

  const updateActions = () => {
    const picked = selections.size;
    const hasNote = Boolean(noteInput.value.trim());
    const canSend = picked > 0 || hasNote;
    sendBtn.disabled = !canSend;
    fillBtn.disabled = !canSend;
    if (groups.length > 1) {
      sendBtn.textContent = picked > 0 ? `Enviar respostas (${picked}/${groups.length})` : 'Enviar resposta';
    } else {
      sendBtn.textContent = 'Enviar resposta';
    }
  };

  for (let gIdx = 0; gIdx < groups.length; gIdx++) {
    const g = groups[gIdx];
    const groupEl = el('div', 'choice-group');
    if (g.question) {
      const qTitle = el('div', 'choice-q');
      qTitle.innerHTML = inline(groups.length > 1 ? `${gIdx + 1}. ${g.question}` : g.question);
      groupEl.append(qTitle);
    }
    const optsWrap = el('div', 'choice-opts');
    for (const opt of g.options) {
      const btn = el('button', 'choice-opt');
      btn.type = 'button';
      btn.setAttribute('aria-pressed', 'false');
      const num = el('span', 'choice-num', String(opt.index));
      const textWrap = el('span', 'choice-text');
      if (opt.recommended) textWrap.append(el('span', 'choice-rec', 'Recomendado'));
      const labelEl = el('span', 'choice-label');
      labelEl.innerHTML = inline(opt.label);
      textWrap.append(labelEl);
      btn.append(num, textWrap);
      btn.onclick = () => {
        const already = selections.get(gIdx) === opt.index;
        if (already) selections.delete(gIdx);
        else selections.set(gIdx, opt.index);
        optsWrap.querySelectorAll('.choice-opt').forEach((b, idx) => {
          const active = selections.get(gIdx) === g.options[idx].index;
          b.classList.toggle('selected', active);
          b.setAttribute('aria-pressed', String(active));
        });
        updateActions();
      };
      optsWrap.append(btn);
    }
    groupEl.append(optsWrap);
    panel.append(groupEl);
  }

  const submitChoice = () => {
    const reply = formatChoiceReply(groups, selections, noteInput.value);
    if (!reply || currentRun()) return;
    panel.remove();
    delete last.dataset.choiceSig;
    restoreChoiceBody(last);
    send({
      message: reply,
      model: $('#ai').value,
      variant: $('#model').value,
      effort: $('#effort').value || undefined,
      mode: $('#mode').value,
      attachments: [],
      names: [],
    });
  };

  fillBtn.onclick = () => {
    const reply = formatChoiceReply(groups, selections, noteInput.value);
    if (!reply) return;
    const input = $('#input');
    input.value = reply;
    autosize();
    updateComposerActions();
    input.focus();
  };
  sendBtn.onclick = submitChoice;
  noteInput.addEventListener('input', updateActions);
  noteInput.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submitChoice(); }
  });

  const foot = el('div', 'choice-foot');
  const btns = el('div', 'choice-btns');
  btns.append(fillBtn, sendBtn);
  foot.append(noteInput, btns);
  panel.append(foot);
  updateActions();

  const footWrap = last.querySelector('.msg-foot');
  if (footWrap) last.insertBefore(panel, footWrap);
  else last.append(panel);
  scrollDown();
}

async function forkFromMessage(wrap) {
  if (currentRun() || !state.current?.id || !wrap?.dataset.msgId) return;
  try {
    const forked = await postJson(`/api/conversations/${state.current.id}/fork`, { messageId: Number(wrap.dataset.msgId) });
    await loadSidebar();
    await openConversation(forked.id);
    toast('Conversa ramificada a partir desta mensagem');
  } catch (err) {
    toast(err.message, 'error');
  }
}

function cancelOpenEdit() {
  const open = $('#messages .msg.user.editing');
  if (!open) return;
  open.querySelector('.edit-box')?.remove();
  open.classList.remove('editing');
}

function startEditMessage(wrap) {
  if (currentRun() || !state.current?.id || !wrap?.dataset.msgId) return;
  cancelOpenEdit();
  wrap.classList.add('editing');
  const box = el('div', 'edit-box');
  const ta = el('textarea', 'edit-input');
  ta.rows = 1;
  ta.value = wrap.dataset.rawText || '';
  ta.setAttribute('aria-label', 'Editar mensagem');
  const actions = el('div', 'edit-actions');
  const cancelBtn = el('button', 'btn ghost', 'Cancelar');
  const saveBtn = el('button', 'btn allow', 'Salvar e reenviar');
  cancelBtn.type = saveBtn.type = 'button';
    const msgIdNum = Number(wrap.dataset.msgId);
    const msgObj = state.current?.messages?.find(m => m.id === msgIdNum);
    let restoreChk = null;
    if (state.current?.project_id && msgObj?.meta?.checkpoint) {
      const row = el('label', 'rewind-restore-row');
      restoreChk = el('input');
      restoreChk.type = 'checkbox';
      row.append(restoreChk, el('span', null, 'Restaurar código do projeto para antes desta mensagem'));
      box.append(ta, row, actions);
    } else {
      box.append(ta, actions);
    }
  actions.append(cancelBtn, saveBtn);
  wrap.append(box);

  const resize = () => {
    ta.style.height = 'auto';
    ta.style.height = `${ta.scrollHeight}px`;
    saveBtn.disabled = !ta.value.trim();
  };
  const close = () => { box.remove(); wrap.classList.remove('editing'); };
  const submit = () => {
    const newText = ta.value.trim();
    if (!newText || currentRun() || !state.current?.id) return;
    const messageId = Number(wrap.dataset.msgId);
    const restoreCode = Boolean(restoreChk?.checked);
    close();
    wrap.dataset.rawText = newText;
    wrap.querySelector('.bubble').textContent = newText + (wrap.dataset.attachSuffix || '');
    while (wrap.nextElementSibling) wrap.nextElementSibling.remove();
    if (state.current?.messages) {
      const idx = state.current.messages.findIndex(m => m.id === messageId);
      if (idx >= 0) {
        state.current.messages = state.current.messages.slice(0, idx + 1);
        state.current.messages[idx] = { ...state.current.messages[idx], content: newText };
      }
      renderTotals(state.current.messages);
    }
    send({
      action: 'edit',
      messageId,
      message: newText,
      restoreCode,
      model: $('#ai').value,
      variant: $('#model').value,
      effort: $('#effort').value || undefined,
      mode: $('#mode').value,
    });
  };

  ta.addEventListener('input', resize);
  ta.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    const ctrlOnly = state.settings?.general?.sendKey === 'ctrl-enter';
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      if (ctrlOnly && !(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      submit();
    }
  });
  cancelBtn.onclick = close;
  saveBtn.onclick = submit;
  resize();
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
}

function regenerateLastResponse() {
  if (currentRun() || !state.current?.id) return;
  cancelOpenEdit();
  const last = $('#messages')?.lastElementChild;
  if (last?.classList.contains('assistant')) last.remove();
  if (state.current?.messages) {
    const lastUserIdx = state.current.messages.findLastIndex(m => m.role === 'user');
    if (lastUserIdx >= 0) {
      state.current.messages = state.current.messages.slice(0, lastUserIdx + 1);
      renderTotals(state.current.messages);
    }
  }
  send({
    action: 'regenerate',
    message: '',
    model: $('#ai').value,
    variant: $('#model').value,
    effort: $('#effort').value || undefined,
    mode: $('#mode').value,
  });
}

function userMsg(text, msgId = null, attachNames = null, attachPaths = null) {
  // O servidor guarda os caminhos dos anexos no fim da mensagem; na tela basta o nome + miniaturas de imagem.
  const parsed = attachNames?.length
    ? {
        body: String(text || ''),
        suffix: `\n\n📎 ${attachNames.join(', ')}`,
        thumbs: (attachPaths || []).map((p, i) => ({ url: uploadImageUrl(p), name: attachNames[i] || 'imagem' })).filter(t => t.url),
      }
    : splitUserAttachments(text);
  const { body, suffix, thumbs } = parsed;
  const wrap = el('div', 'msg user');
  if (msgId != null) wrap.dataset.msgId = String(msgId);
  wrap.dataset.rawText = body;
  wrap.dataset.attachSuffix = suffix;
  wrap.append(el('div', 'bubble', body + suffix));
  if (thumbs?.length) {
    const strip = el('div', 'msg-thumbs');
    for (const t of thumbs) {
      const img = el('img', 'msg-thumb');
      img.src = t.url;
      img.alt = t.name;
      img.title = `Ampliar ${t.name}`;
      img.loading = 'lazy';
      img.onclick = () => openImageLightbox(t.url, t.name);
      strip.append(img);
    }
    wrap.append(strip);
  }
  const actions = el('div', 'msg-actions');
  const copyBtn = el('button', 'msg-action copy-msg');
  copyBtn.type = 'button';
  copyBtn.title = 'Copiar mensagem';
  copyBtn.innerHTML = `${icon('copy')}<span>Copiar</span>`;
  copyBtn.onclick = async () => {
    await navigator.clipboard.writeText(wrap.dataset.rawText || '');
    toast('Mensagem copiada');
  };
  const editBtn = el('button', 'msg-action edit-msg');
  editBtn.type = 'button';
  editBtn.title = 'Editar mensagem';
  editBtn.innerHTML = `${icon('pencil')}<span>Editar</span>`;
  editBtn.hidden = !msgId || !state.current?.id || !!currentRun();
  editBtn.onclick = () => startEditMessage(wrap);
  const forkBtn = el('button', 'msg-action fork-msg');
  forkBtn.type = 'button';
  forkBtn.title = 'Ramificar conversa a partir daqui';
  forkBtn.innerHTML = `${icon('fork')}<span>Ramificar</span>`;
  forkBtn.hidden = !msgId || !state.current?.id || !!currentRun();
  forkBtn.onclick = () => forkFromMessage(wrap);
  actions.append(copyBtn, editBtn, forkBtn);
  wrap.append(actions);
  return wrap;
}

function toolCategory(name) {
  const n = String(name || '').toLowerCase();
  if (/read|view|list|ls|cat/.test(n)) return 'Ler';
  if (/edit|write|replace|patch|create|delete|rm/.test(n)) return 'Editar';
  if (/bash|command|shell|exec|terminal|run/.test(n)) return 'Rodar';
  if (/grep|glob|search|find/.test(n)) return 'Buscar';
  if (/browser|web|fetch|http/.test(n)) return 'Web';
  return 'Ação';
}

function assistantMsg(model, msgId = null) {
  const wrap = el('div', 'msg assistant');
  if (msgId != null) wrap.dataset.msgId = String(msgId);
  const who = el('div', 'who');
  who.innerHTML = `<img src="${aiIcon(model)}" alt=""><span></span>`;
  who.lastChild.textContent = state.models.find(m => m.id === model)?.name || model;
  const tools = el('div', 'tools');
  const toolsBox = el('div', 'tools-box');
  const toolsToggle = el('button', 'tools-toggle');
  toolsToggle.type = 'button';
  toolsToggle.setAttribute('aria-expanded', 'false');
  const toolsDot = el('span', 'tools-dot');
  const toolsSummary = el('span', 'tools-summary');
  const toolsMeta = el('span', 'tools-meta');
  const toolsChev = el('span', 'tools-chev');
  toolsChev.innerHTML = icon('chevron');
  toolsToggle.append(toolsDot, toolsSummary, toolsMeta, toolsChev);
  const toolsList = el('div', 'tools-list tools-timeline');
  toolsList.hidden = true;
  toolsBox.append(toolsToggle, toolsList);
  const body = el('div', 'body');
  const opinionBox = el('section', 'second-opinion');
  opinionBox.hidden = true;
  const footWrap = el('div', 'msg-foot');
  const foot = el('div', 'meta');
  const actions = el('div', 'msg-actions');
  const copyBtn = el('button', 'msg-action copy-msg');
  copyBtn.type = 'button';
  copyBtn.title = 'Copiar resposta';
  copyBtn.innerHTML = `${icon('copy')}<span>Copiar</span>`;
  copyBtn.onclick = async () => {
    await navigator.clipboard.writeText(text || body.textContent || '');
    toast('Resposta copiada');
  };
  const otherId = model === 'gemini' ? 'claude' : 'gemini';
  const otherName = otherId === 'claude' ? 'Claude' : 'Antigravity';
  const opinionBtn = el('button', 'msg-action opinion-msg');
  opinionBtn.type = 'button';
  opinionBtn.title = `Pedir segunda opinião ao ${otherName}`;
  opinionBtn.innerHTML = `${icon('chat')}<span>2ª opinião</span>`;
  opinionBtn.hidden = !msgId || !state.current?.id || !!currentRun();
  const forkBtn = el('button', 'msg-action fork-msg');
  forkBtn.type = 'button';
  forkBtn.title = 'Ramificar conversa a partir daqui';
  forkBtn.innerHTML = `${icon('fork')}<span>Ramificar</span>`;
  forkBtn.hidden = !msgId || !state.current?.id || !!currentRun();
  forkBtn.onclick = () => forkFromMessage(wrap);
  const regenBtn = el('button', 'msg-action regen-msg');
  regenBtn.type = 'button';
  regenBtn.title = 'Regenerar resposta';
  regenBtn.innerHTML = `${icon('refresh')}<span>Regenerar</span>`;
  regenBtn.hidden = true;
  regenBtn.onclick = () => regenerateLastResponse();
  actions.append(copyBtn, opinionBtn, forkBtn, regenBtn);
  footWrap.append(foot, actions);
  wrap.append(who, tools, body, opinionBox, footWrap);

  const setSecondOpinion = op => {
    if (!op?.content) { opinionBox.hidden = true; opinionBox.replaceChildren(); return; }
    const opModel = op.model || otherId;
    const opName = state.models.find(m => m.id === opModel)?.name || (opModel === 'claude' ? 'Claude' : 'Antigravity');
    const head = el('div', 'so-head');
    const title = el('div', 'so-title');
    title.innerHTML = `<img src="${aiIcon(opModel)}" alt=""><span></span>`;
    title.lastChild.textContent = `Segunda opinião · ${opName}`;
    const headActs = el('div', 'so-actions');
    const soCopy = el('button', 'btn ghost so-btn', 'Copiar');
    soCopy.type = 'button';
    soCopy.onclick = async () => { await navigator.clipboard.writeText(op.content); toast('Segunda opinião copiada'); };
    const soSwitch = el('button', 'btn ghost so-btn', `Seguir no ${opName}`);
    soSwitch.type = 'button';
    soSwitch.onclick = () => {
      const aiSel = $('#ai');
      if (state.models.some(m => m.id === opModel)) {
        aiSel.value = opModel;
        aiSel.dispatchEvent(new Event('change'));
        $('#input').focus();
        toast(`Agora respondendo com ${opName}`);
      }
    };
    const soClose = el('button', 'icon-btn', '');
    soClose.type = 'button';
    soClose.title = 'Ocultar segunda opinião';
    soClose.setAttribute('aria-label', 'Ocultar segunda opinião');
    soClose.innerHTML = icon('x');
    soClose.onclick = () => { opinionBox.hidden = true; };
    headActs.append(soCopy, soSwitch, soClose);
    head.append(title, headActs);
    const contentEl = el('div', 'so-body body');
    contentEl.innerHTML = render(op.content);
    opinionBox.replaceChildren(head, contentEl);
    opinionBox.hidden = false;
  };

  opinionBtn.onclick = async () => {
    const mid = Number(wrap.dataset.msgId);
    if (!state.current?.id || !mid || opinionBtn.disabled) return;
    if (!opinionBox.hidden && opinionBox.childElementCount) { opinionBox.scrollIntoView({ block: 'nearest' }); return; }
    const span = opinionBtn.querySelector('span');
    opinionBtn.disabled = true;
    if (span) span.textContent = `Consultando ${otherName}…`;
    try {
      const op = await postJson(`/api/conversations/${state.current.id}/second-opinion`, { messageId: mid });
      setSecondOpinion(op);
      opinionBox.scrollIntoView({ behavior: scrollBehavior(), block: 'nearest' });
    } catch (err) {
      toast(`Segunda opinião falhou: ${err.message}`, 'error');
    } finally {
      opinionBtn.disabled = false;
      if (span) span.textContent = '2ª opinião';
    }
  };
  $('#messages').append(wrap);
  const rows = new Map();
  let toolsOpen = false;
  const updateToolsBox = () => {
    const total = rows.size;
    if (!total) return;
    let runningEntry = null, lastEntry = null, errCount = 0, stopCount = 0;
    for (const entry of rows.values()) {
      lastEntry = entry;
      if (entry.status === 'running') runningEntry = entry;
      else if (entry.status === 'error' || entry.status === 'denied') errCount++;
      else if (entry.status === 'stopped') stopCount++;
    }
    toolsBox.classList.toggle('running', !!runningEntry);
    toolsBox.classList.toggle('has-error', !runningEntry && errCount > 0);
    toolsBox.classList.toggle('stopped', !runningEntry && !errCount && stopCount > 0);
    if (runningEntry) {
      toolsSummary.textContent = `${runningEntry.name}${runningEntry.title ? ` · ${runningEntry.title}` : ''}`;
      toolsMeta.textContent = `${total} ${total === 1 ? 'ação' : 'ações'}`;
    } else if (total === 1) {
      toolsSummary.textContent = `${lastEntry.name}${lastEntry.title ? ` · ${lastEntry.title}` : ''}`;
      toolsMeta.textContent = toolsOpen ? 'Recolher' : 'Expandir';
    } else {
      const extra = errCount ? ` · ${errCount} ${errCount === 1 ? 'falhou' : 'falharam'}`
        : stopCount ? ' · interrompido' : '';
      toolsSummary.textContent = `${total} ações${extra}`;
      toolsMeta.textContent = toolsOpen ? 'Recolher' : 'Expandir';
    }
  };
  const setToolsOpen = open => {
    toolsOpen = open;
    toolsBox.classList.toggle('open', open);
    toolsList.hidden = !open;
    toolsToggle.setAttribute('aria-expanded', String(open));
    updateToolsBox();
  };
  toolsToggle.onclick = () => setToolsOpen(!toolsOpen);
  let text = '', frame = 0, tail = '', stable = 0;
  const born = [];
  const paint = () => {
    frame = 0;
    const vis = hideMemory(tail);
    const next = renderTail(vis);
    // Preserva o foco, a seleção e o estado dos blocos de código já concluídos.
    while (body.childElementCount > stable) body.lastElementChild.remove();
    body.insertAdjacentHTML('beforeend', next.blocks.join(''));
    const now = performance.now();
    for (let i = stable; i < body.childElementCount; i++) {
      const b = body.children[i];
      born[i] ??= i ? now : 0;
      const age = now - born[i];
      if (i && age < 350) { b.classList.add('fresh'); b.style.animationDelay = `${-age}ms`; }
    }
    // Com marcador aberto o trecho não fica estável: o próximo quadro redesenha a partir do texto cru.
    if (vis === tail) { stable += next.stable; tail = next.tail; }
  };
  return {
    wrap,
    setText(t) {
      text = wrap._rawText = t;
      if (frame) cancelAnimationFrame(frame);
      frame = stable = 0;
      tail = t;
      body.innerHTML = render(hideMemory(t));
    },
    addText(t) {
      text += t;
      wrap._rawText = text;
      tail += t;
      if (!frame) frame = requestAnimationFrame(paint);
    },
    get text() { return text; },
    // Modelo que o CLI disse ter respondido, tempo e tokens gastos; avisa se não for o escolhido.
    setMeta(m) {
      if (!m) return;
      if (m.secondOpinion) setSecondOpinion(m.secondOpinion);
      if (m.compactedFrom && !m.modelId) {
        foot.textContent = 'Contexto resumido de conversa anterior';
        foot.classList.remove('warn');
        return;
      }
      const parts = [];
      if (m.elapsedMs != null) parts.push(fmtElapsed(m.elapsedMs));
      parts.push(m.modelId || 'modelo não informado');
      if (m.usage) parts.push(`${fmt(m.usage.input)} novos`, ...(m.usage.cached ? [`${fmt(m.usage.cached)} em cache`] : []), `${fmt(m.usage.output)} de saída`);
      foot.textContent = (m.mismatch ? `⚠ pediu ${m.requested}, respondeu ` : '') + parts.join(' · ');
      foot.classList.toggle('warn', !!m.mismatch);
    },
    addTool(t, status = 'running') {
      if (rows.has(t.id)) return rows.get(t.id);
      if (!toolsBox.isConnected) tools.prepend(toolsBox);
      const friendlyName = toolName(t.name);
      const kindLabel = toolCategory(t.name);
      const wrapRow = el('div', `tl-item ${status}`);
      const rail = el('div', 'tl-rail');
      rail.append(el('span', 'tl-node'));
      const contentCol = el('div', 'tl-content');
      const row = el('div', `tool ${status}${t.outside ? ' outside' : ''}`);
      row.append(
        el('span', 'tl-kind', kindLabel),
        el('span', 'name', friendlyName),
        el('span', 'what', t.title || ''),
        el('span', 'status', STATUS[status]),
      );
      row.querySelector('.what').title = t.outside ? `Fora da pasta do projeto: ${t.title}` : t.title || '';
      const detail = el('div', 'tool-detail');
      detail.hidden = true;
      const entry = { wrap: wrapRow, row, detail, name: friendlyName, title: t.title || '', status, input: t.input || null, output: t.output || '' };
      const paintDetail = () => {
        const blocks = buildToolDetailNodes(entry.input, entry.output, row.classList.contains('running'));
        detail.replaceChildren(...blocks);
        const hasDetails = blocks.length > 0;
        row.classList.toggle('expandable', hasDetails);
        row.tabIndex = hasDetails ? 0 : -1;
      };
      const toggleDetail = () => {
        if (!row.classList.contains('expandable')) return;
        detail.hidden = !detail.hidden;
        row.classList.toggle('expanded', !detail.hidden);
      };
      row.onclick = toggleDetail;
      row.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleDetail(); } };
      paintDetail();
      contentCol.append(row, detail);
      wrapRow.append(rail, contentCol);
      toolsList.append(wrapRow);
      entry.paintDetail = paintDetail;
      rows.set(t.id, entry);
      updateToolsBox();
      return row;
    },
    setTool(id, status, output = '') {
      const entry = rows.get(id);
      if (!entry) return;
      const { row, wrap: wrapRow } = entry;
      if (row.classList.contains('denied') && status !== 'denied') return;
      entry.status = status;
      wrapRow.className = `tl-item ${status}`;
      row.className = `tool ${status}${row.classList.contains('outside') ? ' outside' : ''}${row.classList.contains('expandable') ? ' expandable' : ''}${row.classList.contains('expanded') ? ' expanded' : ''}`;
      row.querySelector('.status').textContent = STATUS[status];
      if (output) entry.output = output;
      entry.paintDetail();
      updateToolsBox();
    },
    finishTools() { for (const [id, entry] of rows) if (entry.row.classList.contains('running')) this.setTool(id, 'stopped'); },
    askPermission(p, modelName, { projectId, getConvId = () => state.current?.id, isViewing = () => true, onAnswered } = {}) {
      const card = el('div', `permission${p.outside ? ' outside' : ''}`);
      card.dataset.permId = p.id;
      card.append(el('div', 'q', `${modelName} quer: ${toolName(p.name)}`));
      if (p.outside) card.append(el('div', 'warn', '⚠ Fora da pasta do projeto. "Permitir tudo" não vale aqui.'));
      if (p.alwaysAsk) card.append(el('div', 'warn', '⚠ Envio de arquivo para um site: sempre pede o seu ok.'));
      if (p.title) card.append(el('div', 'what', p.title));
      // Ação, local e risco pelo tipo da ferramenta; só leitura conhecida é "baixo", desconhecida fica "médio", fora da pasta sobe para alto.
      const pn = p.name || '';
      const [acao, risco] = /bash|shell|command|exec|powershell/i.test(pn) ? ['Executa comando', 'alto']
        : /edit|write|replace|patch|create|delete|move|notebook/i.test(pn) ? ['Altera arquivo', 'médio']
        : /^(read|grep|glob|ls|search|fetch|websearch|webfetch)$/i.test(pn) ? ['Lê ou consulta', 'baixo']
        : ['Usa ferramenta', 'médio'];
      const nivel = p.outside || p.alwaysAsk ? 'alto' : risco;
      const onde = p.input?.file_path || p.input?.path || p.input?.Path || p.input?.TargetFile || p.input?.notebook_path || p.input?.cwd || state.projects.find(pr => pr.id === projectId)?.path;
      const pm = el('div', 'perm-meta');
      pm.append(el('span', null, acao));
      if (onde && String(onde) !== p.title) pm.append(el('span', 'mono', String(onde)));
      pm.append(el('span', `perm-risk ${nivel === 'médio' ? 'medio' : nivel}`, `Risco ${nivel}`));
      card.append(pm);

      // Revisão de diff: se houver múltiplos blocos (Edit com >=2 hunks ou MultiEdit), permite aceitar/rejeitar cada bloco (j/k, y/n)
      const diffSpec = extractDiffSpec(p.input);
      let hunkState = null;
      if (diffSpec && !diffSpec.isWrite) {
        const isSingleEdit = typeof p.input?.old_string === 'string' && typeof p.input?.new_string === 'string';
        const isMultiEdit = Array.isArray(p.input?.edits) && p.input.edits.length > 1;
        const lineHunks = isSingleEdit ? buildLineHunks(p.input.old_string, p.input.new_string).hunks : null;
        if (isMultiEdit || (lineHunks && lineHunks.length > 1)) {
          const items = isMultiEdit
            ? p.input.edits.map((ed, i) => ({
                index: i,
                lines: computeLineDiff(ed.old_string || '', ed.new_string || '', 80).lines,
                added: computeLineDiff(ed.old_string || '', ed.new_string || '', 80).added,
                removed: computeLineDiff(ed.old_string || '', ed.new_string || '', 80).removed,
              }))
            : lineHunks;
          hunkState = {
            kind: isMultiEdit ? 'multi' : 'single',
            accepted: items.map(() => true),
            activeIdx: 0,
            cards: [],
            counterEl: null,
          };
          const reviewBox = el('div', 'hunk-review');
          const bar = el('div', 'hunk-bar');
          const counter = el('span', null, `${items.length}/${items.length} blocos aceitos`);
          hunkState.counterEl = counter;
          const kbdHint = el('span', 'hunk-kbd');
          kbdHint.innerHTML = '<kbd>j</kbd><kbd>k</kbd> navegar · <kbd>y</kbd><kbd>n</kbd> aceitar/rejeitar';
          bar.append(counter, kbdHint);
          reviewBox.append(bar);

          const syncHunkUi = () => {
            const okCount = hunkState.accepted.filter(Boolean).length;
            counter.textContent = `${okCount}/${items.length} blocos aceitos`;
            hunkState.cards.forEach((c, idx) => {
              c.classList.toggle('active', idx === hunkState.activeIdx);
              c.classList.toggle('rejected', !hunkState.accepted[idx]);
              const tBtn = c.querySelector('.hunk-toggle');
              if (tBtn) tBtn.textContent = hunkState.accepted[idx] ? 'Aceito' : 'Rejeitado';
            });
            if (okCount === 0) allow.textContent = 'Negar tudo';
            else if (okCount === items.length) allow.textContent = 'Permitir';
            else allow.textContent = `Aplicar ${okCount}/${items.length} blocos`;
          };
          hunkState.sync = syncHunkUi;

          items.forEach((hk, idx) => {
            const hCard = el('div', `hunk-card${idx === 0 ? ' active' : ''}`);
            const hHead = el('div', 'hunk-head');
            const label = el('span', null, `Bloco ${idx + 1} (+${hk.added} / -${hk.removed})`);
            const tog = el('button', 'hunk-toggle', 'Aceito');
            tog.type = 'button';
            tog.onclick = e => {
              e.stopPropagation();
              hunkState.activeIdx = idx;
              hunkState.accepted[idx] = !hunkState.accepted[idx];
              syncHunkUi();
            };
            hHead.onclick = () => { hunkState.activeIdx = idx; syncHunkUi(); };
            hHead.append(label, tog);
            const linesEl = el('div', 'diff-lines diff-body');
            for (const line of hk.lines.slice(0, 60)) {
              const r = el('div', `diff-line ${line.type}`);
              r.append(el('span', 'diff-sign', line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' '));
              r.append(el('span', null, line.text));
              linesEl.append(r);
            }
            hCard.append(hHead, linesEl);
            hunkState.cards.push(hCard);
            reviewBox.append(hCard);
          });
          card.append(reviewBox);
        } else {
          card.append(renderDiffElement(diffSpec));
        }
      } else if (diffSpec) {
        card.append(renderDiffElement(diffSpec));
      }

      const det = el('details');
      det.append(el('summary', null, 'Detalhes'), el('pre', null, JSON.stringify(p.input, null, 2)));
      const buttons = el('div', 'buttons actions');
      const allow = el('button', 'btn allow');
      allow.innerHTML = 'Permitir <kbd>Enter</kbd>';
      const always = el('button', 'btn', `Sempre permitir "${toolName(p.name)}"`);
      const all = el('button', 'btn', 'Permitir tudo nesta conversa');
      const deny = el('button', 'btn ghost');
      deny.innerHTML = 'Negar <kbd>Esc</kbd>';
      allow.type = always.type = all.type = deny.type = 'button';
      buttons.append(allow, ...(p.outside || p.alwaysAsk ? [] : [always, all]), deny);
      card.append(det, buttons);
      tools.append(card);
      if (isViewing()) {
        scrollDown(true);
        allow.focus();
      }

      const onHunkKey = e => {
        if (!hunkState || settled || !card.isConnected || anyDialogOpen() || isTypingTarget(e.target)) return;
        const k = e.key.toLowerCase();
        if (k === 'j') {
          e.preventDefault();
          hunkState.activeIdx = (hunkState.activeIdx + 1) % hunkState.accepted.length;
          hunkState.sync();
          hunkState.cards[hunkState.activeIdx]?.scrollIntoView({ block: 'nearest' });
        } else if (k === 'k') {
          e.preventDefault();
          hunkState.activeIdx = (hunkState.activeIdx - 1 + hunkState.accepted.length) % hunkState.accepted.length;
          hunkState.sync();
          hunkState.cards[hunkState.activeIdx]?.scrollIntoView({ block: 'nearest' });
        } else if (k === 'y') {
          e.preventDefault();
          hunkState.accepted[hunkState.activeIdx] = true;
          hunkState.sync();
        } else if (k === 'n') {
          e.preventDefault();
          hunkState.accepted[hunkState.activeIdx] = false;
          hunkState.sync();
        }
      };
      if (hunkState) document.addEventListener('keydown', onHunkKey);

      let settled = false;
      const cleanup = () => {
        if (hunkState) document.removeEventListener('keydown', onHunkKey);
      };
      const answer = async ok => {
        if (settled) return;
        settled = true;
        cleanup();
        buttons.querySelectorAll('button').forEach(b => { b.disabled = true; });
        let finalAllow = ok;
        let updatedInput = undefined;
        if (ok && hunkState) {
          const okCount = hunkState.accepted.filter(Boolean).length;
          if (okCount === 0) {
            finalAllow = false;
          } else if (okCount < hunkState.accepted.length) {
            if (hunkState.kind === 'multi') {
              updatedInput = { ...p.input, edits: p.input.edits.filter((_, idx) => hunkState.accepted[idx]) };
            } else {
              updatedInput = { ...p.input, new_string: applySelectedLineHunks(p.input.old_string, p.input.new_string, hunkState.accepted) };
            }
          }
        }
        try {
          await postJson('/api/permission', { id: p.id, allow: finalAllow, ...(updatedInput ? { updatedInput } : {}) });
          card.classList.add('collapsing');
          const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
          setTimeout(() => card.remove(), reduced ? 0 : 200);
        } catch (err) {
          buttons.replaceWith(el('div', 'answer', err.message));
        }
        card.classList.add('answered');
        onAnswered?.();
      };
      card._markResolvedExternally = () => {
        if (settled) return;
        settled = true;
        cleanup();
        card.remove();
        onAnswered?.();
      };
      allow.onclick = () => answer(true);
      always.onclick = () => { const cid = getConvId(); const a = getAllow(cid); setAllow({ ...a, tools: [...new Set([...a.tools, toolName(p.name)])] }, cid); toast(`"${toolName(p.name)}" será permitido sem perguntar nesta conversa`); answer(true); };
      all.onclick = () => { const cid = getConvId(); setAllow({ ...getAllow(cid), all: true }, cid); toast('Permitindo tudo nesta conversa. Desligue no topo quando quiser.'); answer(true); };
      deny.onclick = () => answer(false);
    },
  };
}

// ---------- painel expansível de execução (ferramentas em tempo real) ----------
function formatInputSummary(input) {
  if (!input || typeof input !== 'object') return '';
  if (typeof input.command === 'string') return `$ ${input.command}`;
  if (typeof input.old_string === 'string') {
    const lines = (s, sign) => String(s).split('\n').slice(0, 25).map(l => `${sign} ${l}`).join('\n');
    return `${lines(input.old_string, '-')}\n${lines(input.new_string ?? '', '+')}`;
  }
  if (typeof input.content === 'string') {
    return String(input.content).split('\n').slice(0, 25).map(l => `+ ${l}`).join('\n');
  }
  const clean = Object.fromEntries(Object.entries(input).filter(([, v]) => v != null && v !== ''));
  return Object.keys(clean).length ? JSON.stringify(clean, null, 2) : '';
}

function renderDiffElement(spec) {
  const box = el('div', 'diff-box');
  let totalAdd = 0, totalDel = 0;
  const computed = spec.hunks.map(h => {
    const d = computeLineDiff(h.before, h.after, 140);
    totalAdd += d.added;
    totalDel += d.removed;
    return d;
  });
  const head = el('div', 'diff-head');
  const fileLabel = spec.file ? String(spec.file).split(/[\\/]/).slice(-2).join('/') : (spec.isWrite ? 'Novo arquivo' : 'Alterações');
  head.append(el('span', 'diff-file', fileLabel));
  const stats = el('span', 'diff-stats');
  if (totalAdd > 0) stats.append(el('span', 'diff-stat-add', `+${totalAdd}`));
  if (totalDel > 0) stats.append(el('span', 'diff-stat-del', `-${totalDel}`));
  head.append(stats);
  box.append(head);

  const linesEl = el('div', 'diff-lines');
  computed.forEach((d, idx) => {
    if (idx > 0) linesEl.append(el('div', 'diff-hunk-sep'));
    for (const line of d.lines) {
      const row = el('div', `diff-line ${line.type}`);
      row.append(el('span', 'diff-sign', line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' '));
      row.append(el('span', null, line.text));
      linesEl.append(row);
    }
    if (d.truncated) linesEl.append(el('div', 'diff-trunc', '… trecho truncado'));
  });
  box.append(linesEl);
  return box;
}

function buildToolDetailNodes(input, output, running = false) {
  const nodes = [];
  const diffSpec = extractDiffSpec(input);
  if (diffSpec) {
    const sec = el('div', 'tool-sec');
    sec.append(el('div', 'tool-sec-label', diffSpec.isWrite ? 'Arquivo criado' : 'Diff'), renderDiffElement(diffSpec));
    nodes.push(sec);
  } else {
    const inText = formatInputSummary(input);
    if (inText) {
      const sec = el('div', 'tool-sec');
      sec.append(el('div', 'tool-sec-label', input?.command ? 'Comando' : 'Entrada'), el('pre', 'mono', inText));
      nodes.push(sec);
    }
  }
  if (output) {
    const sec = el('div', 'tool-sec');
    sec.append(el('div', 'tool-sec-label', 'Saída'), el('pre', 'mono', output));
    nodes.push(sec);
  } else if (running) {
    nodes.push(el('div', 'tool-sec-empty', 'Executando…'));
  }
  return nodes;
}

function fmtElapsed(ms) {
  if (ms == null || ms < 0) return '';
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
}

function clearActivity() {
  state.activityItems = [];
  state.activityDismissed = false;
  renderActivityDrawer();
}

function syncActivityFromCurrent() {
  const run = currentRun();
  state.activityDismissed = false;
  state.activityItems = run ? run.activity : [];
  renderActivityDrawer();
}

function renderActivityDrawer() {
  const drawer = $('#activity-drawer');
  if (!drawer) return;
  const items = state.activityItems;
  const runningCount = items.filter(i => i.status === 'running').length;
  if (!items.length || (state.activityDismissed && runningCount === 0)) {
    drawer.hidden = true;
    return;
  }
  drawer.hidden = false;
  drawer.classList.toggle('open', state.activityOpen);
  drawer.classList.toggle('running', runningCount > 0);
  $('#activity-toggle').setAttribute('aria-expanded', String(state.activityOpen));
  $('#activity-close').hidden = runningCount > 0;

  const active = [...items].reverse().find(i => i.status === 'running') || items[items.length - 1];
  const label = active ? `${toolName(active.name)}${active.title ? `: ${active.title}` : ''}` : 'Executando…';
  $('#activity-summary').textContent = label;
  $('#activity-ai').textContent = runningCount ? active?.ai || '' : '';
  renderActivityPlan(items);
  const doneCount = items.length - runningCount;
  $('#activity-count').textContent = runningCount > 0
    ? `${items.length} ${items.length === 1 ? 'ação' : 'ações'} · ${runningCount} em andamento`
    : `${doneCount} ${doneCount === 1 ? 'ação' : 'ações'}`;

  const body = $('#activity-body');
  body.hidden = !state.activityOpen;
  if (!state.activityOpen) return;

  const nodes = items.map((item, idx) => {
    const det = el('details', `act-item ${item.status}`);
    if (item.status === 'running' || idx === items.length - 1) det.open = true;
    const sum = el('summary');
    const st = el('span', 'act-status', STATUS[item.status] || item.status);
    const dur = item.endedAt && item.startedAt ? el('span', 'act-time', fmtElapsed(item.endedAt - item.startedAt)) : null;
    sum.append(el('span', 'act-name', toolName(item.name)), el('span', 'act-what mono', item.title || ''), ...(dur ? [dur] : []), st);
    const content = el('div', 'act-content');
    const blocks = buildToolDetailNodes(item.input, item.output, item.status === 'running');
    if (blocks.length) content.append(...blocks);
    else content.append(el('div', 'tool-sec-empty', 'Sem saída registrada.'));
    det.append(sum, content);
    return det;
  });
  body.replaceChildren(...nodes);
  body.scrollTop = body.scrollHeight;
}

// Plano = última lista do TodoWrite enviada pela IA; o progresso vem dos status dela, nada é estimado.
function renderActivityPlan(items) {
  const box = $('#activity-plan');
  const todos = items.findLast(i => i.name === 'TodoWrite' && Array.isArray(i.input?.todos))?.input.todos?.filter(t => t && typeof t.content === 'string');
  box.hidden = !todos?.length;
  if (box.hidden) return;
  const done = todos.filter(t => t.status === 'completed').length;
  const head = el('div', 'plan-head', `Plano · ${done}/${todos.length}`);
  const list = el('ol', 'plan-list');
  for (const t of todos) {
    const li = el('li', `plan-item ${t.status || 'pending'}`, (t.status === 'in_progress' && t.activeForm) || t.content || '');
    if (t.status === 'in_progress') li.setAttribute('aria-current', 'step');
    list.append(li);
  }
  box.replaceChildren(head, list);
}

$('#activity-toggle').onclick = () => {
  state.activityOpen = !state.activityOpen;
  renderActivityDrawer();
};
$('#activity-close').onclick = () => {
  state.activityDismissed = true;
  state.activityOpen = false;
  renderActivityDrawer();
};

// Só o scroll do usuário solta a âncora; conteúdo crescendo não dispara 'scroll', então o streaming segue sem saltos.
let scrollFrame;
function scrollDown(force) {
  const box = $('#messages');
  if (force) state.scrollUnpinned = false;
  cancelAnimationFrame(scrollFrame);
  if (!emptyEl.isConnected && !state.scrollUnpinned) scrollFrame = requestAnimationFrame(() => {
    if (!state.scrollUnpinned) {
      box.scrollTop = box.scrollHeight;
      $('#scroll-bottom').hidden = true;
    }
  });
}
function announceStatus(text) {
  const live = $('#run-status');
  if (!live) return;
  live.textContent = '';
  requestAnimationFrame(() => { live.textContent = text; });
}

const runEvents = createRunFeed();

// Lê o stream SSE (retorna id sequencial para reconexão via Last-Event-ID / ?after=N)
async function* sse(res) {
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buf += value;
    const parts = buf.split('\n\n');
    buf = parts.pop();
    for (const part of parts) {
      const idRaw = part.match(/^id: (.*)$/m)?.[1];
      const event = part.match(/^event: (.*)$/m)?.[1];
      const data = part.match(/^data: (.*)$/m)?.[1];
      if (event && data) yield { id: idRaw ? Number(idRaw) : null, event, data: JSON.parse(data) };
    }
  }
}

function stopRun(run) {
  if (!run) return;
  run.explicitStop = true;
  // Se o usuário parou antes do primeiro evento, espere o id para cancelar também no servidor.
  if (!run.runId) return;
  api(`/api/runs/${run.runId}/stop`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', keepalive: true,
  }).catch(err => toast(err.message, 'error'));
  run.abort?.abort();
}

function setBusy(busy) {
  const send = $('#send');
  send.classList.toggle('stop', busy);
  send.innerHTML = icon(busy ? 'stop' : 'up');
  send.setAttribute('aria-label', busy ? 'Parar' : 'Enviar');
  send.title = busy ? 'Parar execução' : 'Enviar';
  send.disabled = false;
  $('#composer')?.classList.toggle('streaming', busy);
  updateComposerActions();
  refreshMessageActions();
}

function updateComposerActions() {
  const running = !!currentRun();
  const hasText = Boolean($('#input')?.value.trim());
  const showMid = running && hasText;
  const qBtn = $('#queue-btn'), sBtn = $('#steer-btn');
  if (qBtn) qBtn.hidden = !showMid;
  if (sBtn) sBtn.hidden = !showMid;
}

function renderQueue() {
  const box = $('#queue-box');
  if (!box) return;
  const key = currentQueueKey();
  const q = getQueue(key);
  const items = q ? q.list() : [];
  if (!items.length) { box.hidden = true; return; }
  box.hidden = false;
  $('#queue-title').textContent = `Na fila (${items.length})`;
  const ul = $('#queue-list');
  ul.replaceChildren(...items.map(item => {
    const li = el('li', 'queue-item');
    const txt = el('span', 'queue-text', item.message);
    txt.title = item.message;
    const nowBtn = el('button', 'btn ghost queue-now', 'Enviar agora');
    nowBtn.type = 'button';
    nowBtn.onclick = () => {
      const removed = q.remove(item.id);
      renderQueue();
      if (removed) sendNowWhileRunning(removed);
    };
    const rmBtn = el('button', 'icon-btn');
    rmBtn.type = 'button';
    rmBtn.title = rmBtn.ariaLabel = 'Remover da fila';
    rmBtn.innerHTML = icon('x');
    rmBtn.onclick = () => { q.remove(item.id); renderQueue(); };
    li.append(txt, nowBtn, rmBtn);
    return li;
  }));
}

$('#queue-clear').onclick = () => {
  const q = getQueue(currentQueueKey());
  if (q) { q.clear(); renderQueue(); }
};

function takeDraftPayload() {
  const input = $('#input');
  // Só anexo, sem texto: manda um pedido padrão (o servidor exige mensagem).
  const message = input.value.trim() || (state.attachments.length ? 'Leia o(s) arquivo(s) anexado(s).' : '');
  if (!message) return null;
  if (state.attachments.some(a => a.loading)) { toast('Espere os anexos terminarem de subir.'); return null; }
  const payload = {
    message,
    model: $('#ai').value,
    variant: $('#model').value,
    effort: $('#effort').value || undefined,
    mode: $('#mode').value,
    attachments: state.attachments.map(a => a.path),
    names: state.attachments.map(a => a.name),
  };
  input.value = '';
  autosize();
  updateComposerStats();
  state.attachments = [];
  renderAttachments();
  updateComposerActions();
  return payload;
}

function enqueueCurrentDraft() {
  const key = currentQueueKey();
  if (key == null) return;
  const payload = takeDraftPayload();
  if (!payload) return;
  const q = getQueue(key, true);
  q.enqueue(payload);
  renderQueue();
  toast('Mensagem adicionada à fila');
}

async function sendNowWhileRunning(payload) {
  const run = currentRun();
  if (!run) { send(payload); return; }
  if (!payload) return;
  const key = run.convId ?? run.key;
  // Tenta injetar ao vivo via stdin (Claude stream-json) sem encerrar o turno.
  if (run.runId) {
    try {
      const r = await postJson('/api/chat/steer', { runId: run.runId, message: payload.message, attachments: payload.attachments || [] });
      if (r.injected) {
        // A resposta em andamento fica depois da mensagem injetada, igual à ordem gravada no banco.
        const wrap = userMsg(payload.message, r.messageId, payload.names, payload.attachments);
        if (run.assistant?.wrap?.isConnected) run.assistant.wrap.before(wrap); else $('#messages').append(wrap);
        if (state.current?.id === run.convId) (state.current.messages ||= []).push({ id: r.messageId, role: 'user', content: payload.message });
        scrollDown(true);
        toast('Mensagem enviada para a IA em execução');
        return;
      }
    } catch { /* fallback abaixo: interrompe e envia na sequência */ }
  }
  // Fallback (ex.: Antigravity ou antes do 'start'): coloca na frente da fila e reinicia turno com a nova mensagem.
  const q = getQueue(key, true);
  q.unshift(payload);
  run.steerDrain = true;
  renderQueue();
  stopRun(run);
}

$('#queue-btn').onclick = () => enqueueCurrentDraft();
$('#steer-btn').onclick = () => { const p = takeDraftPayload(); if (p) sendNowWhileRunning(p); };

async function send(queuedPayload = null, targetConv = null) {
  if (!queuedPayload && currentRun()) return;
  const payload = queuedPayload || takeDraftPayload();
  if (!payload) return;
  const { action = 'chat', messageId = null, restoreCode = false, message, model, variant, effort, mode, attachments = [], names = [] } = payload;
  const isNew = action === 'chat' && (targetConv ? false : !state.current);
  const startConvId = targetConv ? targetConv.id : (state.current?.id ?? null);
  const startProjectId = targetConv ? targetConv.projectId : (isNew ? state.newProjectId : state.current.project_id);
  const viewingAtStart = targetConv ? (state.current?.id === targetConv.id) : true;

  let userWrap = null;
  if (viewingAtStart && action === 'chat') {
    const composer = $('#composer');
    const fromTop = $('#empty') ? composer.getBoundingClientRect().top : null;
    $('#empty')?.remove();
    $('#messages').classList.remove('history', 'history-fade');
    userWrap = userMsg(message, null, names, attachments);
    $('#messages').append(userWrap);
    if (fromTop !== null) glideFrom(composer, fromTop);
  }
  const modelName = state.models.find(m => m.id === model)?.name || model;
  const a = assistantMsg(model);
  if (!viewingAtStart) a.wrap.remove();
  const startedAt = Date.now();
  const meta = { requested: variant || null };
  a.wrap.querySelector('.body').classList.add('cursor');
  if (viewingAtStart) scrollDown(true);

  const initialKey = isNew ? `pending:${++pendingSeq}` : startConvId;
  const abort = new AbortController();
  const run = {
    key: initialKey,
    convId: startConvId,
    projectId: startProjectId,
    title: targetConv ? targetConv.title : (isNew ? message.split('\n')[0].slice(0, 60) : state.current.title),
    runId: null,
    steerDrain: false,
    abort,
    assistant: a,
    meta,
    pendingPerms: 0,
    permIds: [],
    activity: [],
  };
  const isViewing = () => (run.convId != null ? state.current?.id === run.convId : state.viewKey === run.key);
  state.runs.set(initialKey, run);
  if (isNew) state.viewKey = initialKey;
  if (isViewing()) {
    state.activityDismissed = false;
    state.activityItems = run.activity;
    renderActivityDrawer();
    setBusy(true);
  }
  renderSidebar();
  maybePromptNotifications();
  let errored = false, assistantMessageId = null;
  try {
    const endpoint = action === 'edit' ? '/api/chat/edit' : action === 'regenerate' ? '/api/chat/regenerate' : '/api/chat';
    const body = action === 'edit'
      ? { conversationId: startConvId, messageId, message, restoreCode, model, variant, effort, mode }
      : action === 'regenerate'
        ? { conversationId: startConvId, model, variant, effort, mode }
        : { conversationId: startConvId, projectId: startProjectId, model, variant, effort, mode, message, attachments };
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Run-Events': '1' },
      body: JSON.stringify(body),
      signal: abort.signal,
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `erro ${res.status}`);
    // App atualizado com o servidor antigo ainda aberto: ele ignora o cabeçalho e responde com o stream.
    const legacy = res.headers.get('content-type')?.includes('event-stream');
    if (!legacy) run.runId = (await res.json()).runId;
    let stream = legacy ? sse(res) : runEvents(run.runId, 0, abort.signal);
    let lastEventId = 0;
    let finishedStream = false;
    let reconnectAttempts = 0;
    while (!finishedStream) {
      try {
        for await (const { id: evId, event, data } of stream) {
          if (evId && evId > lastEventId) lastEventId = evId;
          if (event === 'start' && data.runId) run.runId = data.runId;
          if (event === 'start' && data.title) run.title = data.title;
          if (event === 'start' && data.userMessageId && userWrap) userWrap.dataset.msgId = String(data.userMessageId);
          if (event === 'start' && run.convId == null) {
            const pendingQueue = state.queues.get(run.key);
            if (pendingQueue) { state.queues.delete(run.key); state.queues.set(data.conversationId, pendingQueue); }
            state.runs.delete(run.key);
            run.key = data.conversationId;
            run.convId = data.conversationId;
            run.projectId = data.projectId;
            state.runs.set(run.convId, run);
            const pending = store.get('allow:new', null);
            if (pending) { store.set(`allow:${data.conversationId}`, pending); localStorage.removeItem('allow:new'); }
            if (state.viewKey === initialKey) {
              state.viewKey = null;
              store.set('lastConvId', data.conversationId);
              state.current = { id: data.conversationId, title: run.title, project_id: data.projectId, messages: [] };
              renderHeader();
              renderQueue();
            }
            loadSidebar();
          }
          if (event === 'start' && action === 'chat' && data.userMessageId && state.current?.id === data.conversationId) {
            (state.current.messages ||= []).push({
              id: data.userMessageId,
              role: 'user',
              content: message,
              meta: data.hasCheckpoint ? { checkpoint: true } : null,
            });
          }
          if (event === 'start' && run.explicitStop) stopRun(run);
          if (event === 'start') store.set(`conv:${data.conversationId}`, { ai: model, variant });
          if (event === 'end') {
            finishedStream = true;
            if (isViewing()) announceStatus('Resposta concluída');
            if (data.assistantMessageId) {
              assistantMessageId = data.assistantMessageId;
              a.wrap.dataset.msgId = String(data.assistantMessageId);
            }
          }
          if (event === 'aborted') { finishedStream = true; if (isViewing()) announceStatus('Resposta interrompida'); }
          if (event === 'text') a.addText(data.text);
          if (event === 'memory') showMemorySaved(a, data);
          if (event === 'model') { Object.assign(meta, { modelId: data.id, mismatch: data.mismatch }); a.setMeta(meta); }
          if (event === 'usage') { meta.usage = { input: (meta.usage?.input || 0) + data.input, cached: (meta.usage?.cached || 0) + (data.cached || 0), output: (meta.usage?.output || 0) + data.output }; a.setMeta(meta); }
          if (event === 'title' && data.title) {
            run.title = data.title;
            if (state.current?.id === data.conversationId) {
              state.current.title = data.title;
              renderHeader();
            }
            loadSidebar();
          }
          if (event === 'tool') {
            a.addTool(data);
            const fp = data.input?.file_path || data.input?.path || data.input?.Path || data.input?.TargetFile;
            if (fp) {
              const isEditTool = /edit|write|replace|patch|create/i.test(data.name || '');
              studio.notifyFileActivity(fp, isEditTool ? 'edit' : 'read', model);
            }
            if (!run.activity.some(x => x.id === data.id)) {
              run.activity.push({ id: data.id, name: data.name, title: data.title || '', input: data.input || null, output: '', status: 'running', startedAt: Date.now(), endedAt: null, ai: modelName });
              if (isViewing()) { state.activityItems = run.activity; renderActivityDrawer(); }
            }
          }
          if (event === 'tool_done') {
            const st = data.denied ? 'denied' : data.error ? 'error' : 'done';
            a.setTool(data.id, st, data.output || '');
            const act = run.activity.find(x => x.id === data.id);
            if (act) {
              if (act.status === 'running' || st === 'denied') act.status = st;
              if (data.output) act.output = data.output;
              act.endedAt = Date.now();
              if (isViewing()) renderActivityDrawer();
            }
          }
          if (event === 'permission_resolved') {
            const card = a.wrap.querySelector(`.permission[data-perm-id="${CSS.escape(String(data.id))}"]`);
            card?._markResolvedExternally?.();
          }
          if (event === 'permission') {
            if (autoAllowed(data, run.convId)) postJson('/api/permission', { id: data.id, allow: true }).catch(err => toast(err.message, 'error'));
            else {
              run.pendingPerms++;
              run.permIds.push(data.id);
              renderSidebar();
              updateDocumentTitle();
              const viewing = isViewing();
              const permSound = notifier.notify({
                event: 'permission',
                title: `${modelName} aguarda aprovação`,
                body: [toolName(data.name), data.title].filter(Boolean).join(': '),
                icon: aiIcon(model),
                tag: `perm:${data.id}`,
                convId: run.convId,
                viewing,
              });
              if (!permSound.sounded) sound.attention();
              a.askPermission(data, modelName, { projectId: run.projectId,
                getConvId: () => run.convId,
                isViewing,
                onAnswered: () => {
                  run.pendingPerms = Math.max(0, run.pendingPerms - 1);
                  notifier.dismiss(`perm:${data.id}`);
                  renderSidebar();
                  updateDocumentTitle();
                },
              });
              if (!viewing) {
                toast(`"${run.title}" aguarda aprovação`, 'warn', run.convId != null ? {
                  duration: 7000,
                  action: { label: 'Abrir', onClick: () => openConversation(run.convId) },
                } : {});
              }
            }
          }
          if (event === 'error') { finishedStream = true; throw new Error(data.message); }
          if (isViewing()) scrollDown();
        }
        finishedStream = true;
      } catch (streamErr) {
        if (run.explicitStop || abort.signal.aborted || !run.runId || reconnectAttempts >= 5) throw streamErr;
        reconnectAttempts++;
        toast(`Conexão oscilou; reconectando (${reconnectAttempts}/5)…`, 'warn');
        await new Promise(r => setTimeout(r, Math.min(4000, reconnectAttempts * 1000)));
        if (run.explicitStop || abort.signal.aborted) throw streamErr;
        stream = runEvents(run.runId, lastEventId, abort.signal);
      }
    }
    if (!a.text && !a.wrap.querySelector('.tool')) a.setText('(sem resposta)');
    meta.elapsedMs = Date.now() - startedAt;
    a.setMeta(meta);
    const viewingEnd = isViewing();
    if (viewingEnd) {
      requestAnimationFrame(() => { syncArtifactsUi({ selectLatest: !$('#artifact-panel')?.hidden }); syncTurnRail(); });
      loadConversationFiles(run.convId, { selectLatest: !$('#artifact-panel')?.hidden });
    }
    if ((!viewingEnd || !notifier.isFocused()) && run.convId != null) state.unread.add(run.convId);
    const replySound = notifier.notify({
      event: 'reply',
      title: `${modelName} respondeu`,
      body: previewText(a.text) || run.title,
      icon: aiIcon(model),
      tag: `reply:${run.convId ?? run.key}`,
      convId: run.convId,
      viewing: viewingEnd,
    });
    if (viewingEnd && !replySound.sounded) sound.done(); // um som só: o do aviso, se tocou; senão o discreto
    if (run.projectId && run.projectId === activeProjectId()) refreshGitChip(true);
    if (!viewingEnd && notifier.isFocused()) {
      toast(`${modelName} respondeu em "${run.title}"`, '', run.convId != null ? {
        duration: 6000,
        action: { label: 'Abrir', onClick: () => openConversation(run.convId) },
      } : {});
    }
  } catch (err) {
    if (err.name !== 'AbortError') {
      errored = true;
      a.wrap.classList.add('error');
      a.setText(`${a.text}\n\n**Erro:** ${err.message}`);
      if ((model === 'claude' || model === 'gemini' || model === 'chatgpt') && /limit|usage|quota|rate.?limit/i.test(err.message)) syncLimitHint(err.message);
      const viewingErr = isViewing();
      if ((!viewingErr || !notifier.isFocused()) && run.convId != null) state.unread.add(run.convId);
      notifier.notify({
        event: 'error',
        title: `Erro em "${run.title}"`,
        body: err.message,
        icon: aiIcon(model),
        tag: `err:${run.convId ?? run.key}`,
        convId: run.convId,
        viewing: viewingErr,
      });
      if (!viewingErr) {
        toast(`Erro em "${run.title}": ${err.message}`, 'error', run.convId != null ? {
          action: { label: 'Abrir', onClick: () => openConversation(run.convId) },
        } : {});
      }
    }
  } finally {
    for (const pid of run.permIds) notifier.dismiss(`perm:${pid}`);
    a.wrap.querySelector('.body').classList.remove('cursor');
    a.finishTools();
    for (const act of run.activity) if (act.status === 'running') { act.status = 'stopped'; act.endedAt = Date.now(); }
    a.wrap.querySelectorAll('.permission:not(.answered) .buttons').forEach(b => b.replaceWith(el('div', 'answer', 'Cancelado')));
    const viewing = isViewing();
    state.runs.delete(run.key);
    if (state.viewKey === initialKey) state.viewKey = null;
    if (viewing) {
      renderActivityDrawer();
      setBusy(false);
      if (state.current && !errored && !abort.signal.aborted) {
        (state.current.messages ||= []).push({ id: assistantMessageId, role: 'assistant', model, content: a.text, meta });
      }
      if (state.current) { renderTotals(state.current.messages); renderHeader(); }
      $('#input').focus();
    }
    updateDocumentTitle();
    loadSidebar();
    const q = getQueue(run.convId ?? run.key);
    const shouldRunNext = q && (run.steerDrain ? q.length > 0 : q.shouldDrain({ aborted: abort.signal.aborted, errored }));
    if (shouldRunNext) {
      const next = q.shift();
      if (viewing) renderQueue();
      if (next && run.convId != null) {
        send(next, { id: run.convId, projectId: run.projectId, title: run.title });
      }
    } else if (viewing) {
      renderQueue();
    }
  }
}

$('#composer').onsubmit = e => {
  e.preventDefault();
  stopDictation();
  clearDraft();
  promptHistIdx = -1;
  const run = currentRun();
  if (run) {
    if (e.submitter === $('#send')) stopRun(run);
    else if ($('#input').value.trim()) enqueueCurrentDraft();
    else stopRun(run);
  } else {
    send();
  }
};

// ---------- ditado por voz (Web Speech API nativa + pós-processamento em voice.js) ----------
let speechRec = null;
let dictating = false;
let dictCleanup = null;

function setMicState(on) {
  const mic = $('#mic');
  if (!mic) return;
  mic.classList.toggle('recording', on);
  mic.setAttribute('aria-pressed', String(on));
  mic.title = mic.ariaLabel = on ? 'Parar ditado (Ctrl+Shift+D)' : 'Ditar por voz (Ctrl+Shift+D)';
  const bar = $('#voice-bar');
  if (bar) bar.hidden = !on;
}

function stopDictation() {
  if (!dictating && !speechRec) return;
  dictating = false;
  const rec = speechRec;
  speechRec = null;
  dictCleanup?.();
  dictCleanup = null;
  try { rec?.stop(); } catch {}
  setMicState(false);
}

const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
function toggleDictation() {
  if (!SpeechRec) return;
  if (dictating) { stopDictation(); return; }
  const input = $('#input');
  // O texto é montado como antes + ditado + depois, então o ditado entra no cursor, não só no fim.
  let before = input.value.slice(0, input.selectionStart ?? input.value.length);
  let after = input.value.slice(input.selectionEnd ?? input.value.length);
  let committed = '';
  let lastWritten = input.value;
  let quickEnds = 0;

  const voiceReps = () => state.settings?.voice?.replacements || [];
  const paint = interimText => {
    const live = interimText ? dictate(before + committed, interimText, voiceReps()) : '';
    const dictated = committed + live;
    lastWritten = before + dictated + after;
    input.value = lastWritten;
    const pos = (before + dictated).length;
    input.setSelectionRange(pos, pos);
    autosize();
    updateComposerActions();
  };
  // Se a pessoa digitar ou mover o cursor durante o ditado, o ponto de inserção é refeito dali.
  const onUserEdit = () => {
    if (input.value === lastWritten) return;
    before = input.value.slice(0, input.selectionStart);
    after = input.value.slice(input.selectionEnd);
    committed = '';
    lastWritten = input.value;
  };
  input.addEventListener('input', onUserEdit);
  dictCleanup = () => input.removeEventListener('input', onUserEdit);

  const begin = () => {
    const rec = new SpeechRec();
    rec.lang = 'pt-BR';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    speechRec = rec;
    let gotResult = false;
    const startedAt = Date.now();

    rec.onresult = e => {
      if (!dictating && input.value !== lastWritten) return;
      gotResult = true;
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const piece = e.results[i][0]?.transcript || '';
        if (e.results[i].isFinal) committed += dictate(before + committed, piece, voiceReps());
        else interim += piece;
      }
      paint(interim);
    };
    rec.onerror = e => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      const msg = {
        'not-allowed': 'Permissão do microfone bloqueada no navegador.',
        'service-not-allowed': 'Permissão do microfone bloqueada no navegador.',
        'audio-capture': 'Nenhum microfone encontrado.',
        network: 'O ditado usa o serviço de voz do navegador e precisa de internet.',
      }[e.error] || `Ditado por voz: ${e.error}`;
      toast(msg, 'error');
      finish();
    };
    // O navegador encerra a sessão sozinho (silêncio, limite de tempo). Enquanto o ditado estiver ligado, reabre.
    rec.onend = () => {
      if (speechRec !== rec) return;
      quickEnds = !gotResult && Date.now() - startedAt < 1500 ? quickEnds + 1 : 0;
      if (!dictating || quickEnds >= 3) { finish(); return; }
      try { begin(); } catch { finish(); }
    };
    rec.start();
  };
  const finish = () => {
    paint('');
    stopDictation();
  };

  dictating = true;
  setMicState(true);
  try { begin(); input.focus(); }
  catch (err) { finish(); toast(err.message || 'Não foi possível iniciar o microfone.', 'error'); }
}

{
  const mic = $('#mic');
  if (mic && !SpeechRec) mic.hidden = true;
  else if (mic) { setMicState(false); mic.onclick = toggleDictation; }
  const vStop = $('#voice-stop');
  if (vStop) vStop.onclick = () => stopDictation();

  // Menu de ações secundárias no topo (...)
  const moreBtn = $('#topbar-more');
  const moreMenu = $('#topbar-more-menu');
  if (moreBtn && moreMenu) {
    const closeMore = () => { moreMenu.hidden = true; moreBtn.setAttribute('aria-expanded', 'false'); };
    moreBtn.onclick = e => {
      e.stopPropagation();
      const willOpen = moreMenu.hidden;
      moreMenu.hidden = !willOpen;
      moreBtn.setAttribute('aria-expanded', String(willOpen));
      if (willOpen) focusPopoverFirst(moreMenu);
    };
    moreMenu.onclick = e => { if (e.target.closest('button')) closeMore(); };
    document.addEventListener('click', () => { if (!moreMenu.hidden) closeMore(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !moreMenu.hidden) closeMore(); });
  }
}

// ---------- atalhos de teclado globais ----------
{
  const shortcutsDialog = $('#shortcuts');
  $('#shortcuts-close').onclick = () => shortcutsDialog.close();
  shortcutsDialog.onclick = e => { if (e.target === shortcutsDialog) shortcutsDialog.close(); };


  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      toggleDictation();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'b') {
      e.preventDefault();
      toggleSidebar();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      $('#open-artifacts')?.click();
      return;
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === '1' || e.key === '2' || e.key === '3')) {
      const targetId = e.key === '1' ? 'claude' : e.key === '2' ? 'gemini' : 'chatgpt';
      const aiSel = $('#ai');
      if (aiSel && Array.from(aiSel.options).some(o => o.value === targetId)) {
        e.preventDefault();
        if (aiSel.value !== targetId) {
          aiSel.value = targetId;
          aiSel.dispatchEvent(new Event('change'));
        }
        const trig = $('#model-trigger');
        if (trig) {
          trig.classList.remove('flash');
          void trig.offsetWidth;
          trig.classList.add('flash');
        }
        const label = state.models.find(m => m.id === targetId)?.name || targetId;
        toast(`IA ativa: ${label}`);
      }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'm') {
      e.preventDefault();
      const aiSel = $('#ai');
      if (aiSel && aiSel.options.length > 1) {
        aiSel.selectedIndex = (aiSel.selectedIndex + 1) % aiSel.options.length;
        aiSel.dispatchEvent(new Event('change'));
        toast(`IA alternada para ${aiSel.options[aiSel.selectedIndex].textContent}`);
      }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'o') {
      e.preventDefault();
      if (anyDialogOpen()) document.querySelectorAll('dialog[open]').forEach(d => d.close());
      newConversation(state.current ? state.current.project_id : state.newProjectId);
      return;
    }
    if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !isTypingTarget(e.target) && !anyDialogOpen()) {
      e.preventDefault();
      $('#input')?.focus();
      return;
    }
    if (e.key === 'Escape' && !anyDialogOpen() && !$('#messages .msg.user.editing')) {
      if (closeComposerPopovers()) {
        e.preventDefault();
        return;
      }
      const run = currentRun();
      if (run) {
        e.preventDefault();
        stopRun(run);
        toast('Resposta interrompida');
        return;
      }
      if (!$('#artifact-panel')?.hidden) { e.preventDefault(); setArtifactPanelOpen(false); return; }
      if (!$('#browser-panel')?.hidden) { e.preventDefault(); setBrowserPanelOpen(false); return; }
      if (document.body.classList.contains('side-open')) { e.preventDefault(); setMobileSideOpen(false); return; }
    }
    if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey && !isTypingTarget(e.target)) {
      if (shortcutsDialog.open) { e.preventDefault(); shortcutsDialog.close(); return; }
      if (!anyDialogOpen()) { e.preventDefault(); paintIcons(shortcutsDialog); shortcutsDialog.showModal(); }
    }
  });
}

// ---------- input, rascunhos, histórico de prompts e sugestões ----------
const draftKey = () => `draft:${state.current?.id ?? 'new'}`;
let promptHistIdx = -1;
let promptHistSaved = '';

function updateComposerStats() {
  const stats = $('#composer-stats');
  const val = $('#input')?.value || '';
  if (!stats) return;
  stats.classList.toggle('is-hint', val.length < 500);
  if (val.length < 500) {
    stats.textContent = state.settings?.general?.sendKey === 'ctrl-enter'
      ? 'Ctrl+Enter envia · Enter quebra linha'
      : 'Enter envia · Shift+Enter quebra linha';
    stats.hidden = !val;
    return;
  }
  const approxTokens = Math.ceil(val.length / 4);
  stats.textContent = `${val.length.toLocaleString('pt-BR')} car. · ~${approxTokens.toLocaleString('pt-BR')} tok`;
  stats.hidden = false;
}
function saveDraft() {
  const val = $('#input')?.value || '';
  if (val.trim()) localStorage[draftKey()] = val;
  else localStorage.removeItem(draftKey());
}
function loadDraft() {
  const input = $('#input');
  if (!input) return;
  input.value = localStorage[draftKey()] || '';
  promptHistIdx = -1;
  autosize();
  updateComposerStats();
  updateComposerActions();
}
function clearDraft() {
  localStorage.removeItem(draftKey());
  updateComposerStats();
}
function userPromptHistory() {
  return [...document.querySelectorAll('#messages .msg.user')].map(n => n.dataset.rawText || '').filter(Boolean);
}

function autosize() {
  const input = $('#input');
  const before = input.offsetHeight;
  input.style.height = 'auto';
  input.style.height = input.scrollHeight + 'px';
  const delta = input.offsetHeight - before;
  if (before && delta && document.activeElement === input && scrollBehavior() === 'smooth') {
    const offset = Math.sign(delta) * Math.min(8, Math.abs(delta));
    $('#composer').animate([{ transform: 'translateY(' + offset + 'px)' }, { transform: 'none' }], { duration: 120, easing: 'ease-out' });
  }
  scrollDown(); // composer cresceu e encolheu a conversa: mantém o fim à vista se estava ancorado
}
$('#input').addEventListener('input', () => {
  promptHistIdx = -1;
  autosize();
  saveDraft();
  updateComposerStats();
  updateComposerActions();
  updateComposerPopup();
});
$('#input').addEventListener('keydown', e => {
  if (handleComposerPopupKey(e)) return;
  const input = $('#input');
  if (e.key === 'ArrowUp' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
    const hist = userPromptHistory();
    if (hist.length && ((input.value === '' && promptHistIdx === -1) || (promptHistIdx >= 0 && input.selectionStart === 0 && input.selectionEnd === 0))) {
      e.preventDefault();
      if (promptHistIdx === -1) { promptHistSaved = input.value; promptHistIdx = hist.length - 1; }
      else if (promptHistIdx > 0) promptHistIdx--;
      input.value = hist[promptHistIdx];
      autosize(); updateComposerStats(); updateComposerActions();
      input.setSelectionRange(0, 0);
      return;
    }
  }
  if (e.key === 'ArrowDown' && promptHistIdx >= 0 && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
    const hist = userPromptHistory();
    if (input.selectionStart === input.value.length || input.selectionStart === 0) {
      e.preventDefault();
      if (promptHistIdx < hist.length - 1) {
        promptHistIdx++;
        input.value = hist[promptHistIdx];
      } else {
        promptHistIdx = -1;
        input.value = promptHistSaved;
      }
      autosize(); updateComposerStats(); updateComposerActions();
      input.setSelectionRange(input.value.length, input.value.length);
      return;
    }
  }
  const ctrlOnly = state.settings?.general?.sendKey === 'ctrl-enter';
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    if (ctrlOnly && !(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    if (currentRun() && $('#input').value.trim() && (e.ctrlKey || e.metaKey)) {
      const p = takeDraftPayload();
      if (p) sendNowWhileRunning(p);
    } else {
      $('#composer').requestSubmit();
    }
  }
});

$('#quick-prompts')?.addEventListener('click', e => {
  const btn = e.target.closest('.quick-prompt');
  if (!btn) return;
  const input = $('#input');
  input.value = (btn.dataset.prompt || '').replace(/\\n/g, '\n');
  autosize();
  saveDraft();
  updateComposerStats();
  updateComposerActions();
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
});

// Popup flutuante do composer: /comandos rápidos e @arquivo do projeto
const SLASH_COMMANDS = [
  { cmd: '/revisar', desc: 'Revisar código buscando bugs e melhorias', template: 'Revise este código e aponte bugs, melhorias de clareza e performance:\n\n' },
  { cmd: '/plano', desc: 'Montar plano objetivo passo a passo', template: 'Monte um plano objetivo passo a passo para ' },
  { cmd: '/html', desc: 'Criar artefato HTML interativo com preview', template: 'Crie um artefato em um único bloco ```html title="..." completo e interativo de ' },
  { cmd: '/pesquisar', desc: 'Pesquisa profunda na web com relatório e fontes', template: 'Faça uma pesquisa profunda na web sobre o tema abaixo. Encadeie várias buscas (comece amplo, depois aprofunde nas lacunas e confira afirmações importantes em mais de uma fonte). Entregue um relatório em português com resumo, achados por tópico e uma lista final de fontes como links clicáveis [título](url). Cite a fonte de cada afirmação factual, diga o que não encontrou ou o que as fontes contradizem, e não invente dados nem links. Se você não tiver acesso à pesquisa na web, avise logo no início em vez de responder de memória.\n\nTema: ' },
  { cmd: '/explicar', desc: 'Explicar código ou conceito direto ao ponto', template: 'Explique de forma direta e prática como funciona ' },
  { cmd: '/commit', desc: 'Gerar mensagem de commit no padrão do repo', template: 'Analise as alterações atuais do git e sugira uma mensagem de commit concisa em português (feat/fix/docs).' },
  { cmd: '/compactar', desc: 'Resumir conversa e abrir nova com contexto limpo', run: () => compactCurrentConversation() },
  { cmd: '/git', desc: 'Ver status Git e diff local do projeto', run: () => openGitDialog() },
  { cmd: '/perfil', desc: 'Editar aprendizados do perfil e comandos /', run: () => { paintIcons($('#settings')); setSettingsTab('profile'); $('#settings').showModal(); } },
  { cmd: '/artefatos', desc: 'Abrir biblioteca de artefatos', run: () => $('#open-artifacts')?.click() },
  { cmd: '/navegador', desc: 'Alternar painel do navegador ao vivo', run: () => $('#browser-toggle')?.click() },
  { cmd: '/exportar', desc: 'Exportar conversa atual em Markdown (menu ⋯ tem DOCX e PDF)', run: () => $('#export-md')?.click() },
  { cmd: '/limpar', desc: 'Iniciar nova conversa', run: () => newConversation(state.current ? state.current.project_id : state.newProjectId) },
];

const cpState = { mode: null, items: [], idx: 0, start: 0, end: 0, timer: 0, reqSeq: 0 };
function closeComposerPopup() {
  cpState.mode = null;
  cpState.items = [];
  cpState.idx = 0;
  const pop = $('#composer-popup');
  if (pop) { pop.hidden = true; pop.replaceChildren(); }
}
function renderComposerPopup(headerText) {
  const pop = $('#composer-popup');
  if (!pop || !cpState.items.length) { closeComposerPopup(); return; }
  const head = el('div', 'cp-head');
  head.append(el('span', null, headerText), el('span', null, 'Enter / Tab'));
  const rows = cpState.items.map((item, i) => {
    const b = el('button', `cp-item${i === cpState.idx ? ' active' : ''}`);
    b.type = 'button';
    b.setAttribute('role', 'option');
    b.setAttribute('aria-selected', String(i === cpState.idx));
    b.append(el('span', `cp-main${cpState.mode === 'file' ? ' mono' : ''}`, item.label), el('span', 'cp-sub', item.sub || ''));
    b.onmousedown = e => { e.preventDefault(); applyComposerPopupItem(i); };
    return b;
  });
  pop.replaceChildren(head, ...rows);
  pop.hidden = false;
  pop.querySelector('.cp-item.active')?.scrollIntoView({ block: 'nearest' });
}
function applyComposerPopupItem(index = cpState.idx) {
  const item = cpState.items[index];
  const input = $('#input');
  if (!item || !input) { closeComposerPopup(); return; }
  if (cpState.mode === 'slash') {
    closeComposerPopup();
    if (item.run) {
      input.value = '';
      clearDraft();
      autosize(); updateComposerActions();
      item.run();
    } else {
      input.value = item.template || '';
      autosize(); saveDraft(); updateComposerStats(); updateComposerActions();
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
    return;
  }
  if (cpState.mode === 'file') {
    const before = input.value.slice(0, cpState.start);
    const after = input.value.slice(cpState.end);
    const insert = `${item.path} `;
    input.value = before + insert + after;
    const pos = before.length + insert.length;
    closeComposerPopup();
    autosize(); saveDraft(); updateComposerStats(); updateComposerActions();
    input.focus();
    input.setSelectionRange(pos, pos);
  }
}
function handleComposerPopupKey(e) {
  const pop = $('#composer-popup');
  if (!pop || pop.hidden || !cpState.items.length) return false;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const n = cpState.items.length;
    cpState.idx = (cpState.idx + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
    pop.querySelectorAll('.cp-item').forEach((elItem, i) => {
      elItem.classList.toggle('active', i === cpState.idx);
      elItem.setAttribute('aria-selected', String(i === cpState.idx));
    });
    pop.querySelector('.cp-item.active')?.scrollIntoView({ block: 'nearest' });
    return true;
  }
  if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) {
    e.preventDefault();
    applyComposerPopupItem(cpState.idx);
    return true;
  }
  if (e.key === 'Escape') {
    e.preventDefault();
    closeComposerPopup();
    return true;
  }
  return false;
}
function updateComposerPopup() {
  clearTimeout(cpState.timer);
  const input = $('#input');
  if (!input) return;
  const val = input.value;
  const caret = input.selectionStart ?? val.length;
  const before = val.slice(0, caret);

  // 1) Slash commands no início do campo (embutidos + personalizados)
  const slashMatch = before.match(/^\/([^\s]*)$/);
  if (slashMatch && caret === val.length) {
    const q = slashMatch[1].toLowerCase();
    const custom = state.settings?.slashCommands || [];
    const allCmds = [...custom, ...SLASH_COMMANDS.filter(b => !custom.some(c => c.cmd === b.cmd))];
    const matched = allCmds.filter(c => c.cmd.slice(1).includes(q) || c.desc.toLowerCase().includes(q));
    cpState.mode = 'slash';
    cpState.idx = 0;
    cpState.items = matched.map(c => ({ label: c.cmd, sub: c.desc, template: c.template, run: c.run }));
    renderComposerPopup('Comandos rápidos');
    return;
  }

  // 2) @arquivo dentro da pasta do projeto atual
  const atMatch = before.match(/(^|\s)@([^\s@]*)$/);
  const projId = state.current?.project_id ?? state.newProjectId;
  if (atMatch && projId) {
    const query = atMatch[2];
    cpState.start = caret - query.length - 1;
    cpState.end = caret;
    const seq = ++cpState.reqSeq;
    cpState.timer = setTimeout(async () => {
      try {
        const files = await api(`/api/projects/${projId}/files?q=${encodeURIComponent(query)}`);
        if (seq !== cpState.reqSeq) return;
        cpState.mode = 'file';
        cpState.idx = 0;
        cpState.items = files.map(f => ({ label: f.name, sub: f.path, path: f.path }));
        renderComposerPopup('Arquivos do projeto');
      } catch {
        closeComposerPopup();
      }
    }, 90);
    return;
  }

  closeComposerPopup();
}
$('#input').addEventListener('blur', () => setTimeout(closeComposerPopup, 120));

// ---------- anexos ----------
function renderAttachments() {
  const ul = $('#attachments');
  ul.replaceChildren(...state.attachments.map(a => {
    const thumbUrl = a.previewUrl || a.url || uploadImageUrl(a.path);
    const li = el('li', `${a.loading ? 'loading' : ''}${thumbUrl ? ' has-thumb' : ''}`.trim());
    if (thumbUrl) {
      const img = el('img', 'att-thumb');
      img.src = thumbUrl;
      img.alt = a.name;
      img.title = `Ampliar ${a.name}`;
      img.onclick = () => openImageLightbox(thumbUrl, a.name);
      li.append(img);
    }
    li.append(el('span', null, a.name));
    const rm = el('button', 'icon-btn');
    rm.type = 'button';
    rm.title = rm.ariaLabel = `Remover ${a.name}`;
    rm.innerHTML = icon('x');
    rm.onclick = () => {
      if (a.previewUrl) URL.revokeObjectURL(a.previewUrl);
      state.attachments = state.attachments.filter(x => x !== a);
      renderAttachments();
    };
    li.append(rm);
    return li;
  }));
}

async function attach(files) {
  for (const file of files) {
    const isImg = /^image\//i.test(file.type) || /\.(png|jpe?g|webp|gif)$/i.test(file.name);
    const a = { name: file.name, loading: true, previewUrl: isImg ? URL.createObjectURL(file) : null };
    state.attachments.push(a);
    renderAttachments();
    try {
      const r = await api('/api/upload', { method: 'POST', headers: { 'X-File-Name': encodeURIComponent(file.name) }, body: file });
      Object.assign(a, { path: r.path, url: r.url || null, loading: false });
    } catch (err) {
      if (a.previewUrl) URL.revokeObjectURL(a.previewUrl);
      state.attachments = state.attachments.filter(x => x !== a);
      toast(`${file.name}: ${err.message}`, 'error');
    }
    renderAttachments();
  }
}
$('#file').onchange = e => { attach([...e.target.files]); e.target.value = ''; };
$('#input').addEventListener('paste', e => { if (e.clipboardData.files.length) { e.preventDefault(); attach([...e.clipboardData.files]); } });
const composer = $('#composer');
composer.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); composer.classList.add('dragging'); } });
composer.addEventListener('dragleave', e => { if (!composer.contains(e.relatedTarget)) composer.classList.remove('dragging'); });
composer.addEventListener('drop', e => { e.preventDefault(); composer.classList.remove('dragging'); attach([...e.dataTransfer.files]); });

// Copiar blocos de código e abrir artefatos
// Link para arquivo local: só abre se estiver registrado na conversa; senão o usuário confirma.
async function openLocalFile(path) {
  const convId = state.current?.id;
  if (convId == null) { toast('Abra uma conversa salva para visualizar arquivos', 'warn'); return; }
  const register = (confirmed, p = path) => fetch('/api/files/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ conversationId: convId, path: p, confirmed }),
  });
  let res = await register(false);
  let data = await res.json().catch(() => ({}));
  if (res.status === 409 && data.needsConfirm) {
    if (!confirm(`O agente citou este arquivo, mas o Aquino Code não o viu ser criado.

${data.path || path}

Permitir visualizar "${data.name}" aqui?`)) return;
    // Confirma o arquivo exato que o usuário viu no diálogo, sem resolver o nome de novo.
    res = await register(true, data.path || path);
    data = await res.json().catch(() => ({}));
  }
  if (!res.ok) { toast(data.error || `Erro ${res.status}`, 'error'); return; }
  showFileInPanel(data);
}

// Igual aos apps nativos: avisa o que a IA guardou e deixa desfazer (apaga o fato novo ou volta o texto anterior).
function showMemorySaved(a, data) {
  a.setText(hideMemory(a.text));
  for (const f of data.facts || []) {
    toast(`Memória atualizada: ${f.text}`, 'ok', { duration: 9000, action: { label: 'Desfazer', onClick: async () => {
      try {
        // Se o fato mudou depois do aviso (outra IA ou o usuário), o Desfazer não mexe nele.
        const cur = (await api('/api/memory/facts')).find(x => x.id === f.id);
        if (!cur || cur.text !== f.text) { toast('Essa memória já mudou depois; nada desfeito', 'warn'); return; }
        if (f.previous != null) await postJson(`/api/memory/facts/${f.id}`, { text: f.previous }, 'PATCH');
        else await api(`/api/memory/facts/${f.id}`, { method: 'DELETE' });
        toast('Memória desfeita');
      } catch (err) { toast(err.message, 'error'); }
    } } });
  }
}

function showFileInPanel(data) {
  artifactState.files = [...artifactState.files.filter(f => f.id !== data.id), data];
  syncArtifactsUi();
  artifactState.activeIndex = artifactState.items.findIndex(a => a.file?.id === data.id);
  if (!data.exists) toast(`${data.error}: ${data.name}`, 'warn');
  setArtifactPanelOpen(true);
}

$('#art-pdf')?.addEventListener('click', async e => {
  const art = artifactState.items[artifactState.activeIndex];
  if (!art || art.file || state.current?.id == null) { toast('Abra uma conversa salva para exportar', 'warn'); return; }
  const btn = e.currentTarget;
  btn.disabled = true;
  try {
    const data = await postJson('/api/artifacts/pdf', { conversationId: state.current.id, html: art.code, title: art.title });
    toast(`PDF salvo: ${data.name}`, 'ok');
    showFileInPanel(data);
  } catch (err) { toast(`Não consegui gerar o PDF: ${err.message}`, 'error'); }
  btn.disabled = false;
});

$('#messages').addEventListener('click', async e => {
  const fileLink = e.target.closest('a.file-link');
  if (fileLink) {
    e.preventDefault();
    openLocalFile(fileLink.dataset.file);
    return;
  }
  const openBtn = e.target.closest('.open-artifact');
  if (openBtn) {
    openArtifactByPre(openBtn.closest('pre'));
    return;
  }
  const fold = e.target.closest('.fold-code');
  if (fold) {
    const pre = fold.closest('pre.code-editor');
    if (pre) {
      const folded = pre.classList.toggle('folded');
      fold.textContent = folded ? 'Expandir' : 'Recolher';
      fold.setAttribute('aria-expanded', String(!folded));
    }
    return;
  }
  const btn = e.target.closest('.copy');
  if (!btn) return;
  await navigator.clipboard.writeText(btn.closest('pre').querySelector('code').textContent);
  btn.textContent = 'Copiado';
  setTimeout(() => { btn.textContent = 'Copiar'; }, 1200);
});

// ---------- Studio Pro (Radar, Replay, Duelo, Alterações/Blame, Forks), Turn Rail, Zen, Split e Som ----------
const studio = createStudio({
  api,
  postJson,
  toast,
  openConversation,
  activeProjectId,
  currentConvId: () => state.current?.id ?? null,
  refreshGitChip,
});

$('#studio-toggle')?.addEventListener('click', () => studio.open('radar'));
$('#studio-close')?.addEventListener('click', () => $('#studio-dialog')?.close());
$('#studio-dialog')?.addEventListener('click', e => { if (e.target.id === 'studio-dialog') e.target.close(); });
$('#open-replay-menu')?.addEventListener('click', () => { closeComposerPopovers(); studio.open('replay'); });
$('#open-duel-menu')?.addEventListener('click', () => { closeComposerPopovers(); studio.open('duel'); });
$('#context-meter')?.addEventListener('click', () => compactCurrentConversation());

function syncSoundBtn() {
  const b = $('#sound-toggle');
  if (!b) return;
  const on = isSoundEnabled();
  b.classList.toggle('on', on);
  b.setAttribute('aria-pressed', String(on));
  b.title = on ? 'Som procedural do trabalho (ligado)' : 'Som procedural do trabalho (desligado)';
}
$('#sound-toggle')?.addEventListener('click', () => {
  const on = toggleSound();
  syncSoundBtn();
  if (on) sound.done();
  toast(on ? 'Som procedural ativado' : 'Som procedural desativado');
});
syncSoundBtn();

// Densidade da sidebar
if (store.get('sideCompact', false)) document.body.classList.add('side-compact');
$('#density-toggle')?.addEventListener('click', () => {
  const compact = document.body.classList.toggle('side-compact');
  store.set('sideCompact', compact);
  toast(compact ? 'Barra lateral compacta (28px)' : 'Barra lateral confortável (34px)');
});

// Modo Zen (Ctrl+Shift+Z)
function toggleZenMode(force = null) {
  const on = force == null ? !document.body.classList.contains('zen-mode') : Boolean(force);
  document.body.classList.toggle('zen-mode', on);
  if (on) toast('Modo Zen ativo (Ctrl+Shift+Z para sair)');
}
$('#zen-toggle')?.addEventListener('click', () => { closeComposerPopovers(); toggleZenMode(); });

// Mesa de Operações (Split View Ctrl+\)
let splitConvId = null;
async function renderSplitConv(convId) {
  const box = $('#split-messages');
  if (!box) return;
  if (!convId) { box.replaceChildren(el('p', 'studio-empty', 'Escolha uma conversa acima.')); return; }
  splitConvId = Number(convId);
  box.replaceChildren(el('p', 'studio-empty', 'Carregando…'));
  try {
    const c = await api(`/api/conversations/${splitConvId}`);
    box.replaceChildren();
    for (const m of (c.messages || [])) {
      if (m.role === 'user') box.append(el('div', 'split-msg-user', m.content));
      else {
        const d = el('div', 'split-msg-ai body');
        d.innerHTML = render(m.content || '');
        box.append(d);
      }
    }
    box.scrollTop = box.scrollHeight;
  } catch (err) {
    box.replaceChildren(el('p', 'studio-empty', err.message));
  }
}
function toggleSplitPane(force = null) {
  const pane = $('#split-pane');
  const btn = $('#split-toggle');
  const sel = $('#split-select');
  if (!pane || !sel) return;
  const willOpen = force == null ? pane.hidden : Boolean(force);
  pane.hidden = !willOpen;
  btn?.setAttribute('aria-pressed', String(willOpen));
  if (willOpen) {
    const list = state.conversations.filter(c => !c.archived && c.id !== state.current?.id);
    sel.replaceChildren(...list.map(c => {
      const o = el('option', null, c.title || 'Sem título');
      o.value = String(c.id);
      return o;
    }));
    const target = (splitConvId && list.some(c => c.id === splitConvId)) ? splitConvId : list[0]?.id;
    if (target) { sel.value = String(target); renderSplitConv(target); }
    else $('#split-messages').replaceChildren(el('p', 'studio-empty', 'Nenhuma outra conversa para comparar.'));
  }
}
$('#split-toggle')?.addEventListener('click', () => toggleSplitPane());
$('#split-close')?.addEventListener('click', () => toggleSplitPane(false));
$('#split-select')?.addEventListener('change', e => renderSplitConv(e.target.value));
$('#split-swap')?.addEventListener('click', () => { if (splitConvId) openConversation(splitConvId); });

// Trilho de turnos à direita + faixa sticky + J/K
let turnMessages = [], stickyMessage = null;
function syncTurnRail() {
  const rail = $('#turn-rail');
  const sticky = $('#sticky-turn');
  const box = $('#messages');
  if (!rail || !box) return;
  const userMsgs = [...box.querySelectorAll('.msg.user')];
  turnMessages = userMsgs;
  stickyMessage = null;
  if (sticky) sticky.onclick = null;
  if (userMsgs.length < 2) {
    rail.hidden = true;
    if (sticky) sticky.hidden = true;
    return;
  }
  rail.hidden = false;
  rail.replaceChildren(...userMsgs.map((m, idx) => {
    const t = el('button', 'turn-tick');
    t.type = 'button';
    const preview = (m.dataset.rawText || m.querySelector('.bubble')?.textContent || '').replace(/\s+/g, ' ').trim();
    t.title = `Turno ${idx + 1}: ${preview.slice(0, 70)}`;
    t.onclick = () => m.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
    return t;
  }));
  updateStickyTurn();
}

function updateStickyTurn() {
  const box = $('#messages');
  const sticky = $('#sticky-turn');
  const rail = $('#turn-rail');
  if (!box || !sticky) return;
  if (turnMessages.length < 2) { sticky.hidden = true; return; }
  const top = box.scrollTop + 24;
  let lo = 0, hi = turnMessages.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (turnMessages[mid].offsetTop <= top) lo = mid + 1;
    else hi = mid;
  }
  const m = turnMessages[lo - 1];
  const show = !!m && box.scrollTop > m.offsetTop + 48;
  if (stickyMessage !== m) {
    stickyMessage = m;
    rail?.querySelector('.turn-tick.active')?.classList.remove('active');
    if (m) rail?.children[lo - 1]?.classList.add('active');
  } else if (sticky.hidden === !show) return;
  if (show) {
    const txt = (m.dataset.rawText || m.querySelector('.bubble')?.textContent || '').replace(/\s+/g, ' ').trim();
    sticky.textContent = txt.slice(0, 120);
    sticky.hidden = false;
    sticky.onclick = () => m.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
  } else {
    sticky.hidden = true;
  }
}

$('#messages')?.addEventListener('scroll', updateStickyTurn, { passive: true });
new MutationObserver(() => syncTurnRail()).observe($('#messages'), { childList: true });

// Atalhos novos: Ctrl+Shift+Z (Zen), Ctrl+\ (Split), Ctrl+1..9 (conversas), J/K (turnos)
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'z') {
    e.preventDefault(); toggleZenMode(); return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key === '\\') {
    e.preventDefault(); toggleSplitPane(); return;
  }
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && /^[1-9]$/.test(e.key)) {
    const idx = Number(e.key) - 1;
    const convs = state.conversations.filter(c => !c.archived);
    if (convs[idx]) { e.preventDefault(); openConversation(convs[idx].id); }
    return;
  }
  if (!e.ctrlKey && !e.metaKey && !e.altKey && !isTypingTarget(e.target) && !anyDialogOpen() && !document.querySelector('.permission:not(.answered)')) {
    if (e.key === 'j' || e.key === 'k') {
      const box = $('#messages');
      const userMsgs = [...(box?.querySelectorAll('.msg.user') || [])];
      if (userMsgs.length < 2) return;
      e.preventDefault();
      const top = box.scrollTop + 30;
      let cur = 0;
      for (let i = 0; i < userMsgs.length; i++) if (userMsgs[i].offsetTop <= top) cur = i;
      const next = e.key === 'j' ? Math.min(userMsgs.length - 1, cur + 1) : Math.max(0, cur - 1);
      userMsgs[next]?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
    }
  }
});

// Botão flutuante "ir para o final"
function scrollBehavior() {
  return matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
}
function updateScrollBottomBtn() {
  const box = $('#messages');
  const btn = $('#scroll-bottom');
  if (!box || !btn) return;
  const dist = box.scrollHeight - box.scrollTop - box.clientHeight;
  btn.hidden = emptyEl.isConnected || dist < 80;
  if (!btn.hidden && btn.offsetParent) {
    const bottom = btn.offsetParent.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom;
    btn.style.setProperty('--scroll-btn-bottom', (bottom + 12) + 'px');
  }
}
let lastScrollDist = 0;
$('#messages')?.addEventListener('scroll', () => {
  const box = $('#messages');
  const dist = box.scrollHeight - box.scrollTop - box.clientHeight;
  // Afastar do fim solta a âncora (até passo pequeno de trackpad); voltar perto do fim prende de novo.
  if (dist > lastScrollDist + 2) state.scrollUnpinned = true;
  else if (dist < 80) state.scrollUnpinned = false;
  lastScrollDist = dist;
  updateScrollBottomBtn();
}, { passive: true });
window.addEventListener('resize', updateScrollBottomBtn, { passive: true });
$('#scroll-bottom')?.addEventListener('click', () => {
  const box = $('#messages');
  state.scrollUnpinned = false;
  box.scrollTo({ top: box.scrollHeight, behavior: scrollBehavior() });
});

// ---------- início ----------
// No início o composer fica no centro; ao enviar ele desliza até o rodapé em vez de pular (FLIP).
function glideFrom(node, fromTop) {
  const dy = fromTop - node.getBoundingClientRect().top;
  if (!dy || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  node.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 520, easing: 'cubic-bezier(.16, 1, .3, 1)' });
}
const emptyEl = $('#empty');
function greet() {
  const greetingEl = emptyEl?.querySelector('#greeting') || $('#greeting');
  if (!greetingEl) return;
  const h = new Date().getHours();
  const who = state.settings?.general?.userName || 'João';
  greetingEl.textContent = `${h < 5 || h >= 18 ? 'Boa noite' : h < 12 ? 'Bom dia' : 'Boa tarde'}, ${who}`;
}

async function attachToActiveServerRuns() {
  try {
    const running = await api('/api/runs');
    if (!Array.isArray(running) || !running.length) return;
    for (const info of running) {
      if (state.runs.has(info.conversationId)) continue;
      const modelName = state.models.find(m => m.id === info.model)?.name || info.model;
      const viewing = state.current?.id === info.conversationId;
      const a = assistantMsg(info.model);
      if (!viewing) a.wrap.remove();
      a.wrap.querySelector('.body').classList.add('cursor');
      const abort = new AbortController();
      const meta = {};
      const run = {
        key: info.conversationId,
        convId: info.conversationId,
        projectId: info.projectId,
        title: info.title || 'Conversa em andamento',
        runId: info.runId,
        steerDrain: false,
        abort,
        assistant: a,
        meta,
        pendingPerms: 0,
        permIds: [],
        activity: [],
      };
      const isViewing = () => state.current?.id === run.convId;
      state.runs.set(run.convId, run);
      if (viewing) {
        state.activityDismissed = false;
        state.activityItems = run.activity;
        renderActivityDrawer();
        setBusy(true);
      }
      renderSidebar();
      (async () => {
        try {
          for await (const { event, data } of runEvents(info.runId, 0, abort.signal)) {
            if (event === 'text') a.addText(data.text);
          if (event === 'memory') showMemorySaved(a, data);
            if (event === 'model') { Object.assign(meta, { modelId: data.id, mismatch: data.mismatch }); a.setMeta(meta); }
            if (event === 'usage') { meta.usage = { input: (meta.usage?.input || 0) + data.input, cached: (meta.usage?.cached || 0) + (data.cached || 0), output: (meta.usage?.output || 0) + data.output }; a.setMeta(meta); }
            if (event === 'tool') {
              a.addTool(data);
              if (!run.activity.some(x => x.id === data.id)) {
                run.activity.push({ id: data.id, name: data.name, title: data.title || '', input: data.input || null, output: '', status: 'running', startedAt: Date.now(), endedAt: null, ai: modelName });
                if (isViewing()) { state.activityItems = run.activity; renderActivityDrawer(); }
              }
            }
            if (event === 'tool_done') {
              const st = data.denied ? 'denied' : data.error ? 'error' : 'done';
              a.setTool(data.id, st, data.output || '');
              const act = run.activity.find(x => x.id === data.id);
              if (act) { act.status = st; if (data.output) act.output = data.output; act.endedAt = Date.now(); if (isViewing()) renderActivityDrawer(); }
            }
            if (event === 'permission_resolved') {
              const card = a.wrap.querySelector(`.permission[data-perm-id="${CSS.escape(String(data.id))}"]`);
              card?._markResolvedExternally?.();
            }
            if (event === 'permission') {
              if (info.pendingPermissions?.some(pp => pp.id === data.id) || !run.permIds.includes(data.id)) {
                run.pendingPerms++;
                run.permIds.push(data.id);
                renderSidebar();
                a.askPermission(data, modelName, { projectId: run.projectId,
                  getConvId: () => run.convId,
                  isViewing,
                  onAnswered: () => {
                    run.pendingPerms = Math.max(0, run.pendingPerms - 1);
                    renderSidebar();
                    updateDocumentTitle();
                  },
                });
              }
            }
            if (event === 'end' || event === 'aborted' || event === 'error') {
              if (isViewing() && event !== 'error') announceStatus(event === 'end' ? 'Resposta concluída' : 'Resposta interrompida');
              break;
            }
            if (isViewing()) scrollDown();
          }
        } catch {} finally {
          a.wrap.querySelector('.body').classList.remove('cursor');
          a.finishTools();
          state.runs.delete(run.convId);
          if (isViewing()) {
            setBusy(false);
            await openConversation(run.convId);
          }
          renderSidebar();
          updateDocumentTitle();
        }
      })();
    }
  } catch {}
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

paintIcons();
setTheme(document.documentElement.dataset.theme);
greet();
renderHomeActions();
$('#projects')?.replaceChildren(makeSkeleton('sidebar', 3));
$('#chats')?.replaceChildren(makeSkeleton('sidebar', 3));
setBusy(false);
try {
  const { models, modes, efforts } = await api('/api/models');
  Object.assign(state, { models, modes, efforts });
  renderModelPick();
  api('/api/settings').then(({ settings }) => applySettings(settings)).catch(() => {});
  ensureBrowserStream();
  await loadSidebar();
  const lastId = store.get('lastConvId', null);
  if (lastId && state.conversations.some(c => c.id === lastId)) {
    await openConversation(lastId);
  } else {
    loadDraft();
    renderHeader();
  }
  await attachToActiveServerRuns();
} catch (err) {
  $('#projects')?.replaceChildren();
  $('#chats')?.replaceChildren();
  $('#messages').replaceChildren(errorCard({
    title: 'Não foi possível iniciar o Aquino Code',
    detail: err.message,
    actions: [{ label: 'Tentar novamente', onClick: () => location.reload() }],
  }));
}
$('#input').focus();
