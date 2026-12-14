import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseGitStatus, safeRelativePath, getGitStatus, createCheckpoint, restoreCheckpoint } from '../src/git.js';

test('parseGitStatus lê branch, ahead/behind e arquivos modificados', () => {
  const out = [
    '## feat/teste...origin/feat/teste [ahead 2, behind 1]',
    'M  server.js',
    ' M public/app.js',
    '?? src/git.js',
    'R  antigo.js -> novo.js',
  ].join('\n');
  const st = parseGitStatus(out);
  assert.equal(st.isRepo, true);
  assert.equal(st.branch, 'feat/teste');
  assert.equal(st.upstream, 'origin/feat/teste');
  assert.equal(st.ahead, 2);
  assert.equal(st.behind, 1);
  assert.equal(st.dirtyCount, 4);
  assert.equal(st.staged, 2);
  assert.equal(st.unstaged, 1);
  assert.equal(st.untracked, 1);
  assert.deepEqual(st.files.map(f => [f.status, f.path]), [
    ['modified', 'server.js'],
    ['modified', 'public/app.js'],
    ['untracked', 'src/git.js'],
    ['renamed', 'novo.js'],
  ]);
});

test('parseGitStatus trata repositório sem commits e detached HEAD', () => {
  const fresh = parseGitStatus('## No commits yet on main\n?? README.md\n');
  assert.equal(fresh.branch, 'main');
  assert.equal(fresh.dirtyCount, 1);

  const detached = parseGitStatus('## HEAD (no branch)\n');
  assert.equal(detached.branch, 'HEAD (no branch)');
  assert.equal(detached.dirtyCount, 0);
});

test('safeRelativePath bloqueia saída da pasta do projeto', () => {
  const cwd = join(process.cwd());
  assert.equal(safeRelativePath(cwd, 'src/git.js'), 'src/git.js');
  assert.equal(safeRelativePath(cwd, '../fora.txt'), null);
  assert.equal(safeRelativePath(cwd, '../../Windows/win.ini'), null);
});

test('getGitStatus reconhece o próprio repositório do projeto', async () => {
  const st = await getGitStatus(process.cwd());
  assert.equal(st.isRepo, true);
  assert.ok(st.branch.length > 0);
});

test('createCheckpoint e restoreCheckpoint preservam e restauram alterações', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-git-cp-'));
  try {
    const git = args => execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
    git(['init']);
    git(['config', 'user.email', 'test@local']);
    git(['config', 'user.name', 'Test']);
    writeFileSync(join(dir, 'a.txt'), 'v1\n');
    git(['add', 'a.txt']);
    git(['commit', '-m', 'init']);

    // Altera para v2 (unstaged), cria checkpoint, depois altera para v3 e restaura para v2
    writeFileSync(join(dir, 'a.txt'), 'v2\n');
    const cp = await createCheckpoint(dir);
    assert.ok(cp?.ref);
    assert.equal(cp.isStash, true);

    writeFileSync(join(dir, 'a.txt'), 'v3\n');
    const restored = await restoreCheckpoint(dir, cp);
    assert.equal(restored.ok, true);
    assert.equal(readFileSync(join(dir, 'a.txt'), 'utf8').replace(/\r\n/g, '\n'), 'v2\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
