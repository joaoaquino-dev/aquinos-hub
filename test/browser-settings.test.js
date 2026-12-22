import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dataDir = mkdtempSync(join(tmpdir(), 'hub-browser-settings-test-'));
process.env.HUB_DATA = dataDir;

const { normalizeSettings, getSettings, updateSettings, getSystemInfo, clearUploads } = await import('../src/settings.js');
const { normalizeUrl, detectBrowsers, buildLaunchArgs } = await import('../src/browser.js');
const { BROWSER_TOOLS } = await import('../src/browser-mcp.js');
const { createServer } = await import('../server.js');

const server = createServer();
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const { port } = server.address();
const base = `http://127.0.0.1:${port}`;

test.after(() => {
  server.close();
  try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
});

test('normalizeSettings aplica padrões e rejeita valores inválidos', () => {
  const s = normalizeSettings({ general: { theme: 'invalido', fontSize: 'large', defaultMode: 'turbo', defaultAi: 'chatgpt' }, browser: { mode: 'window', quality: 'high' } });
  assert.equal(s.general.theme, 'dark');
  assert.equal(s.general.fontSize, 'large');
  assert.equal(s.general.defaultMode, 'turbo');
  assert.equal(s.general.defaultAi, 'chatgpt');
  assert.equal(s.browser.mode, 'window');
  assert.equal(s.browser.quality, 'high');
});

test('getSettings, updateSettings, getSystemInfo e clearUploads funcionam com persistência', async () => {
  const initial = await getSettings();
  assert.equal(initial.general.userName, 'João');

  const updated = await updateSettings({ general: { userName: 'Aquino', density: 'compact' }, agent: { showTokens: false } });
  assert.equal(updated.general.userName, 'Aquino');
  assert.equal(updated.general.density, 'compact');
  assert.equal(updated.agent.showTokens, false);
  assert.equal(updated.agent.claudeAiConnectors, false);

  mkdirSync(join(dataDir, 'uploads'), { recursive: true });
  writeFileSync(join(dataDir, 'uploads', 'tmp.txt'), 'teste');
  const cleared = await clearUploads();
  assert.equal(cleared.removed, 1);

  const info = await getSystemInfo({ detected: detectBrowsers() });
  assert.equal(info.dataDir, dataDir);
  assert.ok(info.node.startsWith('v'));
});

test('normalizeUrl e BROWSER_TOOLS', () => {
  assert.equal(normalizeUrl(''), 'about:blank');
  assert.equal(normalizeUrl('localhost:3000'), 'http://localhost:3000');
  assert.equal(normalizeUrl('example.com'), 'https://example.com');
  assert.equal(normalizeUrl('https://usepellum.netlify.app'), 'https://usepellum.netlify.app');
  assert.ok(BROWSER_TOOLS.some(t => t.name === 'browser_navigate'));
  assert.ok(BROWSER_TOOLS.some(t => t.name === 'browser_screenshot'));

  const winArgs = buildLaunchArgs({ port: 9222, profileDir: 'C:\\tmp\\prof', viewport: { width: 1280, height: 800 }, mode: 'embedded', url: 'example.com', platform: 'win32' });
  assert.ok(winArgs.includes('--do-not-de-elevate'));
  assert.ok(winArgs.includes('--headless=new'));
  assert.equal(winArgs.at(-1), 'https://example.com');

  const linuxArgs = buildLaunchArgs({ port: 9222, profileDir: '/tmp/prof', viewport: { width: 1280, height: 800 }, mode: 'window', url: '', platform: 'linux' });
  assert.ok(!linuxArgs.includes('--do-not-de-elevate'));
  assert.ok(!linuxArgs.includes('--headless=new'));
  assert.equal(linuxArgs.at(-1), 'about:blank');
});

test('endpoints HTTP de settings, sistema e proteção por token em /api/browser/mcp', async () => {
  const getRes = await fetch(`${base}/api/settings`);
  assert.equal(getRes.status, 200);
  const { settings } = await getRes.json();
  assert.equal(settings.general.userName, 'Aquino');

  const patchRes = await fetch(`${base}/api/settings`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ browser: { viewport: 'mobile' } }),
  });
  assert.equal(patchRes.status, 200);
  assert.equal((await patchRes.json()).browser.viewport, 'mobile');

  const statusRes = await fetch(`${base}/api/browser/status`);
  assert.equal(statusRes.status, 200);
  assert.equal((await statusRes.json()).running, false);

  const unauthMcp = await fetch(`${base}/api/browser/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'browser_snapshot' }),
  });
  assert.equal(unauthMcp.status, 401);
});

test('normalizeSettings normaliza comandos / personalizados e ignora inválidos', () => {
  const s = normalizeSettings({
    slashCommands: [
      { cmd: 'Java-Review!!', desc: 'Revisar Java', template: 'Revise este código Java:' },
      { cmd: '/java-review', desc: 'Duplicado', template: 'Ignorado' },
      { cmd: '/vazio', desc: 'Sem texto', template: '   ' },
    ],
  });
  assert.deepEqual(s.slashCommands, [
    { cmd: '/java-review', desc: 'Revisar Java', template: 'Revise este código Java:' },
  ]);
});

test('pesquisa na web: padrão ligado nos 3 CLIs e só o valor desligado explícito vale', async () => {
  const { normalizeSettings } = await import('../src/settings.js');
  assert.deepEqual(normalizeSettings({}).agent.webSearch, { claude: true, gemini: true, chatgpt: true });
  assert.deepEqual(normalizeSettings({ agent: { webSearch: { gemini: false, claude: 'x' } } }).agent.webSearch, { claude: true, gemini: false, chatgpt: true });
});
