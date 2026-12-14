// Som procedural do trabalho via Web Audio API (zero arquivos de áudio).
// Desligado por padrão; volume discreto; respeita prefers-reduced-motion.

let ctx = null;

function reducedMotion() {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function isSoundEnabled() {
  try { return localStorage.getItem('soundEnabled') === '1'; } catch { return false; }
}

export function setSoundEnabled(on) {
  try { localStorage.setItem('soundEnabled', on ? '1' : '0'); } catch {}
  return isSoundEnabled();
}

export function toggleSound() {
  return setSoundEnabled(!isSoundEnabled());
}

function getCtx() {
  if (!isSoundEnabled() || reducedMotion()) return null;
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;
  if (!ctx) ctx = new AudioCtx();
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

function tone({ freq = 220, freqEnd = null, duration = 0.06, type = 'sine', gain = 0.045, delay = 0 }) {
  const c = getCtx();
  if (!c) return;
  const now = c.currentTime + delay;
  const osc = c.createOscillator();
  const amp = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  if (freqEnd) osc.frequency.exponentialRampToValueAtTime(freqEnd, now + duration);
  amp.gain.setValueAtTime(0.0001, now);
  amp.gain.exponentialRampToValueAtTime(gain, now + Math.min(0.012, duration * 0.3));
  amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(amp);
  amp.connect(c.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

export const sound = {
  // Tique curto e grave a cada ação/tool call
  tick() {
    tone({ freq: 180, freqEnd: 110, duration: 0.045, type: 'triangle', gain: 0.04 });
  },
  // Nota baixa sustentada quando aguarda aprovação
  attention() {
    tone({ freq: 260, duration: 0.22, type: 'sine', gain: 0.05 });
    tone({ freq: 329.6, duration: 0.24, type: 'sine', gain: 0.035, delay: 0.08 });
  },
  // Acorde curto e limpo quando teste passa
  pass() {
    tone({ freq: 392, duration: 0.14, type: 'sine', gain: 0.04 });
    tone({ freq: 493.9, duration: 0.16, type: 'sine', gain: 0.04, delay: 0.07 });
    tone({ freq: 587.3, duration: 0.22, type: 'sine', gain: 0.045, delay: 0.14 });
  },
  // Dissonância seca quando teste falha
  fail() {
    tone({ freq: 196, duration: 0.16, type: 'sawtooth', gain: 0.03 });
    tone({ freq: 185, duration: 0.22, type: 'sawtooth', gain: 0.03, delay: 0.06 });
  },
  // Pulso discreto ao finalizar turno
  done() {
    tone({ freq: 330, freqEnd: 440, duration: 0.11, type: 'sine', gain: 0.035 });
  },
};
