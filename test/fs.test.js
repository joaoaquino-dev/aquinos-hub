import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sanitizePath, buildBreadcrumbs, listFolders } from '../src/fs.js';
import { createServer } from '../server.js';

let tempRoot;
let server;
let port;

function req(path, { host } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({
      host: '127.0.0.1',
      port,
      path,
      method: 'GET',
      headers: { Host: host ?? `127.0.0.1:${port}` },
    }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(body) }));
    });
    r.on('error', reject);
    r.end();
  });
}

before(async () => {
  tempRoot = await mkdtemp(join(tmpdir(), 'hub-fs-test-'));
  await mkdir(join(tempRoot, 'Projeto Beta'));
  await mkdir(join(tempRoot, 'alpha'));
  await mkdir(join(tempRoot, '.oculto'));
  await writeFile(join(tempRoot, 'segredo.txt'), 'conteudo sensivel');
  await writeFile(join(tempRoot, '.env'), 'SECRET=123');

  server = createServer();
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  port = server.address().port;
});

after(async () => {
  await new Promise(ok => server.close(ok));
  await rm(tempRoot, { recursive: true, force: true });
});

test('sanitizePath normaliza aspas/unidade e rejeita caminhos relativos ou inválidos', () => {
  assert.equal(sanitizePath(''), null);
  assert.equal(sanitizePath('relativo/pasta'), null);
  assert.equal(sanitizePath('..\\fora'), null);
  assert.equal(sanitizePath('C:\\dev\\a\0b'), null);
  assert.equal(sanitizePath('\\\\.\\PhysicalDrive0'), null);
  assert.equal(sanitizePath('\\\\?\\C:\\Windows'), null);
  assert.equal(sanitizePath(`"${tempRoot}"`), tempRoot);
  if (process.platform === 'win32') {
    assert.equal(sanitizePath('C:'), 'C:\\');
  }
});

test('buildBreadcrumbs divide o caminho em segmentos clicáveis', () => {
  const crumbs = buildBreadcrumbs(tempRoot);
  assert.ok(crumbs.length >= 2);
  assert.equal(crumbs.at(-1).path, tempRoot);
});

test('listFolders retorna SOMENTE pastas, ordenadas, sem arquivos nem conteúdo', async () => {
  const res = await listFolders(tempRoot);
  assert.equal(res.ok, true);
  assert.deepEqual(res.data.folders.map(f => f.name), ['alpha', 'Projeto Beta', '.oculto']);
  assert.equal(res.data.folders.some(f => f.name.includes('segredo') || f.name === '.env'), false);
  assert.equal(res.data.folders.at(-1).hidden, true);
  assert.equal(res.data.path, tempRoot);
  assert.ok(res.data.parent);
});

test('GET /api/fs/list lista pastas e inclui atalhos/unidades com roots=1', async () => {
  const r = await req(`/api/fs/list?path=${encodeURIComponent(tempRoot)}&roots=1`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.folders.map(f => f.name), ['alpha', 'Projeto Beta', '.oculto']);
  assert.ok(Array.isArray(r.body.breadcrumbs) && r.body.breadcrumbs.length >= 2);
  assert.ok(Array.isArray(r.body.shortcuts));
  assert.ok(Array.isArray(r.body.drives) && r.body.drives.length >= 1);
});

test('GET /api/fs/list rejeita caminho relativo, arquivo e pasta inexistente', async () => {
  const rel = await req('/api/fs/list?path=pasta/relativa');
  assert.equal(rel.status, 400);

  const file = await req(`/api/fs/list?path=${encodeURIComponent(join(tempRoot, 'segredo.txt'))}`);
  assert.equal(file.status, 400);
  assert.equal(JSON.stringify(file.body).includes('conteudo sensivel'), false);

  const missing = await req(`/api/fs/list?path=${encodeURIComponent(join(tempRoot, 'nao-existe'))}`);
  assert.equal(missing.status, 404);
});

test('GET /api/fs/list bloqueia Host fora de 127.0.0.1 / localhost', async () => {
  const evil = await req(`/api/fs/list?path=${encodeURIComponent(tempRoot)}`, { host: 'evil.com:3777' });
  assert.equal(evil.status, 403);
});
