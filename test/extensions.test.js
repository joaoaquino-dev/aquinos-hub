import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  listConnectors, upsertConnector, toggleConnector, deleteConnector, getMcpForModel,
  parseSkillFrontmatter, buildSkillMarkdown, saveSkill, listSkills, readSkill, deleteSkill,
  parseClaudePlugins, parseAgyPlugins,
} from '../src/extensions.js';

test('conectores MCP: CRUD e geração de config para Claude e Antigravity', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-ext-test-'));
  const opts = { home: dir, dataDir: join(dir, 'data') };
  try {
    upsertConnector({ name: 'playwright', transport: 'stdio', command: 'npx', args: ['-y', '@playwright/mcp@latest'], targets: ['claude', 'gemini'] }, opts);
    upsertConnector({ name: 'remote-docs', transport: 'http', url: 'https://docs.example.com/mcp', targets: ['claude'] }, opts);

    const listed = listConnectors(opts);
    assert.equal(listed.hub.length, 2);

    const claudeMcp = getMcpForModel('claude', opts);
    assert.equal(claudeMcp.count, 2);
    const parsed = JSON.parse(readFileSync(claudeMcp.configPath, 'utf8'));
    assert.equal(parsed.mcpServers.playwright.command, 'npx');
    assert.equal(parsed.mcpServers['remote-docs'].url, 'https://docs.example.com/mcp');

    const agyMcp = getMcpForModel('gemini', opts);
    assert.equal(agyMcp.count, 1);
    assert.equal(agyMcp.servers[0].name, 'playwright');

    toggleConnector('playwright', false, opts);
    assert.equal(getMcpForModel('gemini', opts).count, 0);

    assert.equal(deleteConnector('playwright', opts), true);
    assert.equal(deleteConnector('inexistente', opts), false);

    // Conector sob demanda: só acopla quando mencionado (@nome) ou por intenção (hub-browser)
    upsertConnector({ name: 'docs-lazy', transport: 'http', url: 'https://docs.example.com/mcp', targets: ['claude', 'gemini'], onDemand: true }, opts);
    const hubBrowser = [{ name: 'hub-browser', transport: 'stdio', onDemand: true, command: 'node', args: ['b.js'] }];
    assert.equal(getMcpForModel('gemini', { ...opts, extraServers: hubBrowser, message: 'explique esse erro de JS' }).count, 0);
    assert.equal(getMcpForModel('gemini', { ...opts, extraServers: hubBrowser, message: 'use @docs-lazy para ver a API' }).count, 1);
    assert.equal(getMcpForModel('gemini', { ...opts, extraServers: hubBrowser, message: 'abra http://localhost:3000 e teste' }).count, 1);
    // Uma vez ativado no histórico do usuário, permanece ativo nos turnos seguintes
    assert.equal(getMcpForModel('gemini', { ...opts, extraServers: hubBrowser, history: [{ role: 'user', content: 'abra o navegador' }], message: 'agora clique em entrar' }).count, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('skills: frontmatter, salvar, listar, ler e apagar', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-skill-test-'));
  const opts = { home: dir, dataDir: join(dir, 'data') };
  try {
    const md = buildSkillMarkdown({ name: 'revisao-pr', description: 'Revisa PRs com foco em bugs', body: '# Instruções\nVerifique testes.' });
    const parsed = parseSkillFrontmatter(md);
    assert.equal(parsed.name, 'revisao-pr');
    assert.equal(parsed.description, 'Revisa PRs com foco em bugs');

    const saved = saveSkill({ name: 'Revisão PR', description: 'Checklist de PR', body: 'Leia o diff.', targets: ['claude', 'gemini'], ...opts });
    assert.equal(saved.slug, 'revisao-pr');
    assert.equal(saved.written.length, 2);

    const list = listSkills(opts);
    assert.equal(list.length, 1);
    assert.deepEqual(list[0].scopes.sort(), ['claude', 'gemini']);

    const full = readSkill({ slug: 'revisao-pr', ...opts });
    assert.equal(full.body, 'Leia o diff.');

    assert.equal(deleteSkill({ slug: 'revisao-pr', scopes: ['claude', 'gemini'], ...opts }), true);
    assert.equal(listSkills(opts).length, 0);

    const projDir = join(dir, 'proj');
    mkdirSync(projDir, { recursive: true });
    const projSaved = saveSkill({ name: 'front-end', description: 'Regras de UI do projeto', body: 'Use Tailwind.', targets: ['project'], projectPath: projDir, ...opts });
    assert.equal(projSaved.written.length, 2);
    assert.equal(listSkills({ projectPath: projDir, ...opts }).length, 1);
    assert.equal(readSkill({ slug: 'front-end', scope: 'project', projectPath: projDir, ...opts }).body, 'Use Tailwind.');
    assert.equal(deleteSkill({ slug: 'front-end', scopes: ['project'], projectPath: projDir, ...opts }), true);
    assert.equal(listSkills({ projectPath: projDir, ...opts }).length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('parsers de plugins do Claude e Antigravity', () => {
  const claudeOut = `Installed plugins:\n> frontend-design@claude\n  Version: 1.0.0\n  Scope: user\n  Status: enabled\n`;
  const agyOut = `Installed plugins:\n- ponytail (enabled, 2.1.0)\n  Source: local\n  Components: skills\n`;
  const cp = parseClaudePlugins(claudeOut);
  assert.equal(cp.length, 1);
  assert.equal(cp[0].name, 'frontend-design@claude');
  assert.equal(cp[0].enabled, true);

  const ap = parseAgyPlugins(agyOut);
  assert.equal(ap.length, 1);
  assert.equal(ap[0].name, 'ponytail');
  assert.equal(ap[0].version, '2.1.0');
  assert.equal(ap[0].enabled, true);
});

test('getMcpForModel isola mcp-claude por runId e limpa no cleanup', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-ext-run-'));
  try {
    const extra = [{ name: 'teste', transport: 'stdio', command: 'node', args: ['-v'] }];
    const r1 = getMcpForModel('claude', { dataDir: dir, home: dir, extraServers: extra, runId: 'run-aaa' });
    const r2 = getMcpForModel('claude', { dataDir: dir, home: dir, extraServers: extra, runId: 'run-bbb' });
    assert.notEqual(r1.configPath, r2.configPath);
    assert.ok(existsSync(r1.configPath));
    assert.ok(existsSync(r2.configPath));
    r1.cleanup();
    assert.equal(existsSync(r1.configPath), false);
    assert.equal(existsSync(r2.configPath), true);
    r2.cleanup();
    assert.equal(existsSync(r2.configPath), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
