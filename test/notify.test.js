import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PREFS,
  normalizePrefs,
  shouldNotify,
  previewText,
  formatTabTitle,
  createNotifier,
} from '../public/notify.js';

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
  assert.equal(formatTabTitle({ baseTitle: "Aquino's Hub", pendingPerms: 0, unreadCount: 0 }), "Aquino's Hub");
  assert.equal(formatTabTitle({ baseTitle: "Aquino's Hub", pendingPerms: 0, unreadCount: 2 }), "(2) Aquino's Hub");
  assert.equal(formatTabTitle({ baseTitle: "Aquino's Hub", pendingPerms: 1, unreadCount: 3 }), "⚠ (1) Aquino's Hub");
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
