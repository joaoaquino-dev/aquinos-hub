import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  REMOTE_COOKIE,
  isLoopbackIp,
  isTailscaleIp,
  isAllowedClientIp,
  generateRemoteToken,
  isAuthorizedRemote,
  buildRemoteUrl,
  getTailscaleInfo,
} from '../src/remote.js';

test('isLoopbackIp e isTailscaleIp distinguem loopback, faixa CGNAT Tailscale e IPs externos', () => {
  assert.equal(isLoopbackIp('127.0.0.1'), true);
  assert.equal(isLoopbackIp('::1'), true);
  assert.equal(isLoopbackIp('::ffff:127.0.0.1'), true);
  assert.equal(isLoopbackIp('100.80.1.2'), false);

  assert.equal(isTailscaleIp('100.64.0.1'), true);
  assert.equal(isTailscaleIp('100.127.255.254'), true);
  assert.equal(isTailscaleIp('::ffff:100.101.20.30'), true);
  assert.equal(isTailscaleIp('fd7a:115c:a1e0::1'), true);

  assert.equal(isTailscaleIp('100.63.255.255'), false);
  assert.equal(isTailscaleIp('100.128.0.1'), false);
  assert.equal(isTailscaleIp('192.168.1.50'), false);
  assert.equal(isTailscaleIp('10.0.0.5'), false);
  assert.equal(isTailscaleIp('8.8.8.8'), false);
});

test('isAllowedClientIp bloqueia Tailscale quando desligado e sempre bloqueia LAN/internet', () => {
  assert.equal(isAllowedClientIp('127.0.0.1', false), true);
  assert.equal(isAllowedClientIp('100.80.1.2', false), false);
  assert.equal(isAllowedClientIp('100.80.1.2', true), true);
  assert.equal(isAllowedClientIp('192.168.0.10', true), false);
  assert.equal(isAllowedClientIp('8.8.8.8', true), false);
});

test('isAuthorizedRemote aceita Bearer, cookie ou query com comparação segura', () => {
  const token = generateRemoteToken();
  assert.ok(token.length >= 24);
  assert.equal(isAuthorizedRemote({ headers: { authorization: `Bearer ${token}` } }, token), true);
  assert.equal(isAuthorizedRemote({ headers: { cookie: `foo=1; ${REMOTE_COOKIE}=${encodeURIComponent(token)}` } }, token), true);
  assert.equal(isAuthorizedRemote({ headers: {} }, token, new URLSearchParams(`token=${token}`)), true);
  assert.equal(isAuthorizedRemote({ headers: { authorization: 'Bearer errado' } }, token), false);
  assert.equal(isAuthorizedRemote({ headers: {} }, ''), false);
});

test('buildRemoteUrl e getTailscaleInfo montam link pronto para o celular', async () => {
  const info = await getTailscaleInfo({
    execFn: async () => ({
      stdout: JSON.stringify({
        BackendState: 'Running',
        TailscaleIPs: ['100.99.10.20', 'fd7a:115c:a1e0::ab'],
        Self: { DNSName: 'pc-joao.tailnet.ts.net.' },
      }),
    }),
  });
  assert.equal(info.installed, true);
  assert.equal(info.running, true);
  assert.equal(info.ip, '100.99.10.20');
  assert.equal(info.dnsName, 'pc-joao.tailnet.ts.net');
  assert.equal(
    buildRemoteUrl({ ip: info.ip, dnsName: info.dnsName, port: 3777, token: 'abc123' }),
    'http://100.99.10.20:3777/?token=abc123',
  );

  const missing = await getTailscaleInfo({
    execFn: async () => { const e = new Error('not found'); e.code = 'ENOENT'; throw e; },
  });
  assert.equal(missing.installed, false);
  assert.equal(missing.running, false);
});
