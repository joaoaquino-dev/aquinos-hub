import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PREFS,
  normalizePrefs,
  shouldNotify,
  previewText,
  formatTabTitle,
  projectAttention,
  createNotifier,
  limitAlerts,
} from '../public/notify.js';
import { createWinNotifier } from '../src/win-notify.js';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

test('normalizePrefs aplica padrões e ignora valores inválidos', () => {
  assert.deepEqual(normalizePrefs(null), DEFAULT_PREFS);
  assert.deepEqual(normalizePrefs({ sound: false, onReply: 'nao', extra: 123 }), {
    ...DEFAULT_PREFS,
    sound: false,
  });
});

test('shouldNotify respeita eventos individuais e regra de segundo plano', () => {
  const prefs = { ...DEFAULT_PREFS, onlyBackground: true };
  assert.equal(shouldNotify({ event: 'reply', prefs, focused: true, viewing: true }), false);
  assert.equal(shouldNotify({ event: 'reply', prefs, focused: false, viewing: true }), true);
  assert.equal(shouldNotify({ event: 'permission', prefs, focused: true, viewing: false }), true);
  assert.equal(shouldNotify({ event: 'permission', prefs: { ...prefs, onPermission: false }, focused: false, viewing: false }), false);
  assert.equal(shouldNotify({ event: 'error', prefs: { ...prefs, onlyBackground: false }, focused: true, viewing: true }), true);
});

test('previewText limpa markdown e trunca respostas longas', () => {
  const md = '# Título\n\nVeja o [arquivo](https://example.com) com `npm test`:\n```js\nconsole.log(1)\n```\n**Pronto!**';
  assert.equal(previewText(md), 'Título Veja o arquivo com npm test: [código] Pronto!');
  const longo = 'a'.repeat(200);
  const trunc = previewText(longo, 50);
  assert.equal(trunc.length, 50);
  assert.ok(trunc.endsWith('…'));
});

test('formatTabTitle prioriza aprovação pendente, depois não lidas', () => {
  assert.equal(formatTabTitle({ baseTitle: 'Aquino Code', pendingPerms: 0, unreadCount: 0 }), 'Aquino Code');
  assert.equal(formatTabTitle({ baseTitle: 'Aquino Code', pendingPerms: 0, unreadCount: 2 }), '(2) Aquino Code');
  assert.equal(formatTabTitle({ baseTitle: 'Aquino Code', pendingPerms: 1, unreadCount: 3 }), '⚠ (1) Aquino Code');
});

test('projectAttention agrega status das conversas com prioridade needs-perm > running > unread', () => {
  assert.equal(projectAttention({ projectId: 1, convIds: [10, 11] }), null);

  assert.deepEqual(
    projectAttention({ projectId: 1, convIds: [10, 11], unread: new Set([10]) }),
    { kind: 'unread', pendingPerms: 0, runningCount: 0, unreadCount: 1, title: 'Nova resposta' },
  );

  assert.deepEqual(
    projectAttention({ projectId: 1, convIds: [10, 11], unread: new Set([10, 11]) }),
    { kind: 'unread', pendingPerms: 0, runningCount: 0, unreadCount: 2, title: '2 novas respostas' },
  );

  const runs = new Map([
    [10, { convId: 10, projectId: 1, pendingPerms: 0 }],
  ]);
  assert.deepEqual(
    projectAttention({ projectId: 1, convIds: [10, 11], runs, unread: new Set([10, 11]) }),
    { kind: 'running', pendingPerms: 0, runningCount: 1, unreadCount: 1, title: 'Respondendo…' },
  );

  runs.set(11, { convId: 11, projectId: 1, pendingPerms: 1 });
  assert.deepEqual(
    projectAttention({ projectId: 1, convIds: [10, 11], runs, unread: new Set([11]) }),
    { kind: 'needs-perm', pendingPerms: 1, runningCount: 2, unreadCount: 0, title: 'Aguardando aprovação' },
  );

  // Execução pendente (ainda sem convId) conta pela pasta de destino
  const pendingRuns = new Map([
    ['pending:1', { convId: null, projectId: 2, pendingPerms: 2 }],
  ]);
  assert.deepEqual(
    projectAttention({ projectId: 2, convIds: [], runs: pendingRuns }),
    { kind: 'needs-perm', pendingPerms: 2, runningCount: 1, unreadCount: 0, title: '2 aprovações pendentes' },
  );
});

test('createNotifier dispara notificação nativa, abre conversa no clique e fecha no dismiss', () => {
  const created = [];
  class FakeNotification {
    static permission = 'granted';
    static async requestPermission() { return 'granted'; }
    constructor(title, opts) {
      this.title = title;
      this.opts = opts;
      this.closed = false;
      created.push(this);
    }
    close() { this.closed = true; this.onclose?.(); }
  }

  let focusedWindow = false;
  let openedConv = null;
  let playedKind = null;
  const notifier = createNotifier({
    getPrefs: () => ({ ...DEFAULT_PREFS, onlyBackground: true }),
    onOpenConversation: id => { openedConv = id; },
    win: { focus() { focusedWindow = true; } },
    doc: { visibilityState: 'hidden', hasFocus: () => false },
    NotificationCtor: FakeNotification,
    playSound: kind => { playedKind = kind; return true; },
  });

  const res = notifier.notify({
    event: 'permission',
    title: 'Claude aguarda aprovação',
    body: 'Rodar comando: npm test',
    tag: 'perm:42',
    convId: 7,
    viewing: true,
  });

  assert.deepEqual(res, { notified: true, sounded: true });
  assert.equal(playedKind, 'permission');
  assert.equal(created.length, 1);
  assert.equal(created[0].opts.requireInteraction, true);
  assert.equal(created[0].opts.silent, true);

  // Clicar foca a janela, abre a conversa e fecha a notificação
  created[0].onclick();
  assert.equal(focusedWindow, true);
  assert.equal(openedConv, 7);
  assert.equal(created[0].closed, true);

  // dismissConversation fecha notificações abertas da conversa
  notifier.notify({ event: 'reply', title: 'Claude respondeu', body: 'Feito', tag: 'reply:7', convId: 7, viewing: true });
  assert.equal(created[1].closed, false);
  notifier.dismissConversation(7);
  assert.equal(created[1].closed, true);
});

test('createNotifier prioriza notificação nativa do Windows quando disponível e evita duplicação no navegador', async () => {
  const webCreated = [];
  class FakeNotification {
    static permission = 'granted';
    constructor(title, opts) { webCreated.push({ title, opts }); }
    close() {}
  }

  const nativeCalls = [];
  const dismissed = [];
  const notifier = createNotifier({
    getPrefs: () => ({ ...DEFAULT_PREFS, onlyBackground: true }),
    isNativeAvailable: () => true,
    nativeNotify: payload => { nativeCalls.push(payload); return Promise.resolve(true); },
    nativeDismiss: id => { dismissed.push(id); },
    doc: { visibilityState: 'hidden', hasFocus: () => false },
    NotificationCtor: FakeNotification,
    playSound: () => true,
  });

  assert.equal(notifier.permissionState(), 'granted');
  const res = notifier.notify({ event: 'reply', title: 'Claude respondeu', body: 'Tudo pronto', tag: 'reply:9', convId: 9 });
  assert.deepEqual(res, { notified: true, sounded: true });
  assert.equal(nativeCalls.length, 1);
  assert.equal(nativeCalls[0].convId, 9);
  await new Promise(r => setTimeout(r, 0));
  assert.equal(webCreated.length, 0);

  notifier.dismissConversation(9);
  assert.deepEqual(dismissed, ['reply:9']);
});

test('createNotifier faz fallback para Web Notification e chama onFocusWindow no clique', async () => {
  const created = [];
  class FakeNotification {
    static permission = 'granted';
    constructor(title, opts) { this.title = title; this.opts = opts; created.push(this); }
    close() {}
  }

  let focusedViaBackend = false;
  let openedConv = null;
  const notifier = createNotifier({
    getPrefs: () => ({ ...DEFAULT_PREFS, onlyBackground: true }),
    isNativeAvailable: () => true,
    nativeNotify: () => Promise.resolve(false),
    onFocusWindow: () => { focusedViaBackend = true; },
    onOpenConversation: id => { openedConv = id; },
    win: { focus() {} },
    doc: { visibilityState: 'hidden', hasFocus: () => false },
    NotificationCtor: FakeNotification,
    playSound: () => true,
  });

  notifier.notify({ event: 'reply', title: 'Teste', body: 'Corpo', tag: 'reply:5', convId: 5 });
  await new Promise(r => setTimeout(r, 0));
  assert.equal(created.length, 1);
  created[0].onclick();
  assert.equal(focusedViaBackend, true);
  assert.equal(openedConv, 5);
});

test('createWinNotifier envia JSON ao helper e dispara onClick quando o usuário clica na notificação', () => {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const written = [];
  stdin.on('data', chunk => written.push(chunk.toString('utf8')));

  const fakeProc = Object.assign(new EventEmitter(), {
    stdin,
    stdout,
    killed: false,
    exitCode: null,
    kill() { this.killed = true; this.exitCode = 0; },
  });

  const clicks = [];
  const winNotifier = createWinNotifier({
    platform: 'win32',
    dataDir: 'C:\\dev\\aquinos-hub\\data',
    publicDir: 'C:\\dev\\aquinos-hub\\public',
    onClick: ev => clicks.push(ev),
    spawnFn: () => fakeProc,
  });

  assert.equal(winNotifier.isSupported(), true);
  assert.equal(winNotifier.notify({ id: 'reply:3', title: 'Aquino Code', body: 'Resposta pronta', convId: 3 }), true);
  assert.equal(winNotifier.focus(), true);

  const lines = written.join('').trim().split('\n').map(l => JSON.parse(l));
  assert.equal(lines[0].type, 'notify');
  assert.equal(lines[0].convId, 3);
  assert.equal(lines[1].type, 'focus');

  stdout.write('{"type":"click","id":"reply:3","convId":3}\n');
  assert.deepEqual(clicks, [{ id: 'reply:3', convId: 3 }]);

  winNotifier.close();
});

test('limitAlerts avisa uma vez por limiar e por ciclo da janela', () => {
  const h = 3600e3, w = { label: 'Current session', used: 0.85, resetsAt: 10 * h };
  const first = limitAlerts([w], {});
  assert.deepEqual(first.map(a => a.key), ['Current session|80']);
  const sent = { 'Current session|80': { resetsAt: w.resetsAt, at: 0 } };
  assert.deepEqual(limitAlerts([w], sent), []);
  // o CLI arredonda o horário do reset de jeitos diferentes: um minuto a mais ou a menos é o mesmo ciclo
  assert.deepEqual(limitAlerts([{ ...w, resetsAt: w.resetsAt - 60_000 }], sent), []);
  assert.deepEqual(limitAlerts([{ ...w, used: 0.97 }], sent).map(a => a.threshold), [95]);
  assert.deepEqual(limitAlerts([{ ...w, resetsAt: w.resetsAt + 5 * h }], sent).map(a => a.threshold), [80]);
  assert.deepEqual(limitAlerts([{ ...w, used: 0.5 }], {}), []);
});

test('shouldNotify respeita a preferência de aviso de limite', () => {
  assert.equal(DEFAULT_PREFS.onLimit, true);
  assert.equal(shouldNotify({ event: 'limit', prefs: { ...DEFAULT_PREFS, onLimit: false }, focused: false, viewing: false }), false);
  assert.equal(shouldNotify({ event: 'limit', prefs: DEFAULT_PREFS, focused: false, viewing: false }), true);
});
