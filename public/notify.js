// Notificações nativas do sistema (Web Notifications), som sutil (Web Audio API) e título dinâmico.
// Módulo puro (sem dependências), testável em Node e usado em public/app.js.

export const DEFAULT_PREFS = Object.freeze({
  enabled: true,        // notificações nativas do sistema (Windows/navegador)
  onReply: true,        // avisar quando uma resposta terminar
  onPermission: true,   // avisar quando uma ação pedir aprovação
  onError: true,        // avisar quando ocorrer erro
  onLimit: true,        // avisar quando o plano chegar perto do limite
  sound: true,          // som discreto
  onlyBackground: true, // só notificar quando a janela estiver em segundo plano ou em outra conversa
});

export function normalizePrefs(raw) {
  const out = { ...DEFAULT_PREFS };
  if (!raw || typeof raw !== 'object') return out;
  for (const k of Object.keys(DEFAULT_PREFS)) {
    if (typeof raw[k] === 'boolean') out[k] = raw[k];
  }
  return out;
}

const EVENT_FLAG = { reply: 'onReply', permission: 'onPermission', error: 'onError', limit: 'onLimit' };

// Janelas de uso que acabaram de passar de um limiar. sent[chave] = { resetsAt } do aviso já dado:
// o mesmo ciclo não avisa de novo, mas um reset 1h+ diferente é ciclo novo (o CLI oscila o horário em ~1min).
export const LIMIT_THRESHOLDS = [80, 95];
export function limitAlerts(windows, sent = {}) {
  const out = [];
  for (const w of windows) {
    const threshold = LIMIT_THRESHOLDS.filter(t => w.used * 100 >= t).pop();
    if (!threshold) continue;
    const key = `${w.label}|${threshold}`, prev = sent[key];
    const same = prev && (prev.resetsAt == null || w.resetsAt == null || Math.abs(prev.resetsAt - w.resetsAt) < 3600e3);
    if (!same) out.push({ key, threshold, window: w });
  }
  return out;
}

export function shouldNotify({ event, prefs, focused, viewing }) {
  const p = normalizePrefs(prefs);
  const flag = EVENT_FLAG[event];
  if (flag && !p[flag]) return false;
  if (p.onlyBackground && focused && viewing) return false;
  return true;
}

export function previewText(text, max = 140) {
  const clean = String(text || '')
    .replace(/```[\s\S]*?```/g, ' [código] ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/[*_~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return '';
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

export function formatTabTitle({ baseTitle = 'Aquino Code', pendingPerms = 0, unreadCount = 0 }) {
  if (pendingPerms > 0) return `⚠ (${pendingPerms}) ${baseTitle}`;
  if (unreadCount > 0) return `(${unreadCount}) ${baseTitle}`;
  return baseTitle;
}

export function projectAttention({ projectId, convIds = [], runs = new Map(), unread = new Set() }) {
  const ids = convIds instanceof Set ? convIds : new Set(convIds);
  let pendingPerms = 0;
  let runningCount = 0;
  let unreadCount = 0;
  const runningIds = new Set();

  for (const run of runs.values()) {
    const belongs = run.convId != null ? ids.has(run.convId) : run.projectId === projectId;
    if (!belongs) continue;
    runningCount++;
    if (run.convId != null) runningIds.add(run.convId);
    pendingPerms += run.pendingPerms || 0;
  }

  for (const id of ids) {
    if (!runningIds.has(id) && unread.has(id)) unreadCount++;
  }

  if (pendingPerms > 0) {
    return {
      kind: 'needs-perm',
      pendingPerms,
      runningCount,
      unreadCount,
      title: pendingPerms > 1 ? `${pendingPerms} aprovações pendentes` : 'Aguardando aprovação',
    };
  }
  if (runningCount > 0) {
    return {
      kind: 'running',
      pendingPerms: 0,
      runningCount,
      unreadCount,
      title: runningCount > 1 ? `${runningCount} conversas respondendo…` : 'Respondendo…',
    };
  }
  if (unreadCount > 0) {
    return {
      kind: 'unread',
      pendingPerms: 0,
      runningCount: 0,
      unreadCount,
      title: unreadCount > 1 ? `${unreadCount} novas respostas` : 'Nova resposta',
    };
  }
  return null;
}

let audioCtx = null;
function getAudioContext(win) {
  const Ctor = win?.AudioContext || win?.webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) audioCtx = new Ctor();
  if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  return audioCtx;
}

// Tons sutis estilo apps desktop de IA (sem arquivos de áudio externos).
const TONES = {
  reply: [
    { freq: 587.33, start: 0, dur: 0.11, gain: 0.06 },    // D5
    { freq: 880.0, start: 0.09, dur: 0.18, gain: 0.055 }, // A5
  ],
  permission: [
    { freq: 523.25, start: 0, dur: 0.09, gain: 0.075 },    // C5
    { freq: 659.25, start: 0.11, dur: 0.09, gain: 0.075 }, // E5
    { freq: 783.99, start: 0.22, dur: 0.14, gain: 0.07 },  // G5
  ],
  error: [
    { freq: 440.0, start: 0, dur: 0.12, gain: 0.065 },    // A4
    { freq: 329.63, start: 0.11, dur: 0.18, gain: 0.06 }, // E4
  ],
};

export function playTone(kind = 'reply', win = typeof window !== 'undefined' ? window : null) {
  try {
    const ctx = getAudioContext(win);
    if (!ctx) return false;
    const notes = TONES[kind] || TONES.reply;
    const t0 = ctx.currentTime + 0.01;
    for (const n of notes) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.freq, t0 + n.start);
      g.gain.setValueAtTime(0.0001, t0 + n.start);
      g.gain.exponentialRampToValueAtTime(n.gain, t0 + n.start + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + n.start + n.dur);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t0 + n.start);
      osc.stop(t0 + n.start + n.dur + 0.02);
    }
    return true;
  } catch {
    return false;
  }
}

export function createNotifier({
  getPrefs = () => DEFAULT_PREFS,
  onOpenConversation = () => {},
  onFocusWindow = null,
  nativeNotify = null,
  nativeDismiss = null,
  isNativeAvailable = () => false,
  win = typeof window !== 'undefined' ? window : null,
  doc = typeof document !== 'undefined' ? document : null,
  NotificationCtor = typeof Notification !== 'undefined' ? Notification : null,
  playSound = playTone,
} = {}) {
  const active = new Map(); // tag → { n, native, convId }

  const isFocused = () => {
    if (!doc) return true;
    const visible = doc.visibilityState !== 'hidden';
    const focused = typeof doc.hasFocus === 'function' ? doc.hasFocus() : true;
    return visible && focused;
  };

  const permissionState = () => {
    if (isNativeAvailable()) return 'granted';
    if (!NotificationCtor) return 'unsupported';
    return NotificationCtor.permission || 'default';
  };

  async function requestPermission() {
    if (isNativeAvailable()) return 'granted';
    if (!NotificationCtor) return 'unsupported';
    if (NotificationCtor.permission === 'granted') return 'granted';
    try {
      return await NotificationCtor.requestPermission();
    } catch {
      return permissionState();
    }
  }

  function dismiss(tag) {
    const entry = active.get(tag);
    if (!entry) return;
    active.delete(tag);
    if (entry.n) {
      try { entry.n.close(); } catch {}
    } else if (entry.native && nativeDismiss) {
      try { nativeDismiss(tag); } catch {}
    }
  }

  function dismissConversation(convId) {
    if (convId == null) return;
    for (const [tag, entry] of active) {
      if (entry.convId === convId) dismiss(tag);
    }
  }

  function showWebNotification({ event, title, body, icon, nTag, convId, prefs }) {
    if (!NotificationCtor || NotificationCtor.permission !== 'granted') return false;
    try {
      const n = new NotificationCtor(title, {
        body,
        icon,
        tag: nTag,
        silent: prefs.sound, // evita som duplo do Windows quando o Hub já toca o tom próprio
        requireInteraction: event === 'permission',
      });
      active.set(nTag, { n, native: false, convId });
      n.onclose = () => { if (active.get(nTag)?.n === n) active.delete(nTag); };
      n.onclick = () => {
        try { onFocusWindow?.(); } catch {}
        try { win?.focus(); } catch {}
        if (convId != null) onOpenConversation(convId);
        dismiss(nTag);
      };
      return true;
    } catch {
      return false;
    }
  }

  function notify({ event = 'reply', title, body = '', icon = '/icon.svg', tag, convId = null, viewing = true, force = false }) {
    const prefs = normalizePrefs(getPrefs());
    if (!force && !shouldNotify({ event, prefs, focused: isFocused(), viewing })) {
      return { notified: false, sounded: false };
    }

    let sounded = false;
    if (prefs.sound || force) {
      if (prefs.sound) sounded = !!playSound(event, win);
    }

    let notified = false;
    if (prefs.enabled || force) {
      const nTag = tag || `${event}:${convId ?? Date.now()}`;
      dismiss(nTag);
      if (nativeNotify && isNativeAvailable()) {
        try {
          const res = nativeNotify({ id: nTag, event, title, body, convId });
          if (res && typeof res.then === 'function') {
            active.set(nTag, { n: null, native: true, convId });
            res.then(ok => {
              if (!ok) {
                if (active.get(nTag)?.native) active.delete(nTag);
                showWebNotification({ event, title, body, icon, nTag, convId, prefs });
              }
            }).catch(() => {
              if (active.get(nTag)?.native) active.delete(nTag);
              showWebNotification({ event, title, body, icon, nTag, convId, prefs });
            });
            notified = true;
          } else if (res) {
            active.set(nTag, { n: null, native: true, convId });
            notified = true;
          }
        } catch {}
      }
      if (!notified) {
        notified = showWebNotification({ event, title, body, icon, nTag, convId, prefs });
      }
    }

    return { notified, sounded };
  }

  return { isFocused, permissionState, requestPermission, notify, dismiss, dismissConversation };
}
