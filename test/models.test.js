import test from 'node:test';
import assert from 'node:assert/strict';
import { MODELS, MODES, isModel, isVariant, isMode, isEffort, buildPrompt, toolTitle, claudeEvents, agyEvents, codexEvents, codexAppEvents, codexModeConfig, parseCodexModelsCache, readCodexConfigCliPath, getCodexBin, isCliAvailable, getModelsWithStatus, missedTurns, isMismatch, applyAgyEffort } from '../src/models.js';

test('modelos, versões e modos válidos', () => {
  assert.deepEqual(MODELS.map(m => m.id), ['claude', 'gemini', 'chatgpt']);
  assert.ok(isModel('gemini'));
  assert.ok(isModel('chatgpt'));
  assert.ok(!isModel('gpt'));
  assert.ok(isVariant('claude', 'opus'));
  assert.ok(!isVariant('claude', 'gemini-4-neon'));
  assert.ok(isVariant('gemini', 'gemini-4-neon'));
  assert.ok(isVariant('chatgpt', 'gpt-6.3-astra'));
  assert.ok(!isVariant('gpt', 'x'));
  assert.ok(isMode('acceptEdits'));
  assert.ok(isMode('turbo'));
  assert.deepEqual(MODES.find(m => m.id === 'turbo'), { id: 'turbo', name: 'Turbo (permitir tudo)', claude: 'bypassPermissions', gemini: 'auto', chatgpt: 'danger-full-access' });
  assert.ok(!isMode('bypassPermissions'));
  assert.ok(isEffort('xhigh'));
  assert.ok(!isEffort('turbo'));
});

test('prompt: sem histórico é só a mensagem', () => {
  assert.equal(buildPrompt([], 'oi'), 'oi');
});

test('prompt: histórico em ordem + nova mensagem no fim', () => {
  const history = [
    { role: 'user', content: 'quanto é 2+2?' },
    { role: 'assistant', model: 'claude', content: '4' },
  ];
  assert.equal(buildPrompt(history, 'e 3+3?'), '[usuário]\nquanto é 2+2?\n\n[claude]\n4\n\n[usuário]\ne 3+3?');
});

test('título da ferramenta: comando, caminho ou url, só a primeira linha', () => {
  assert.equal(toolTitle({ command: 'dir\nls', description: 'lista' }), 'dir');
  assert.equal(toolTitle({ file_path: 'C:\\a.txt' }), 'C:\\a.txt');
  assert.equal(toolTitle({}), '');
});

test('claude: texto, ferramenta, resultado, permissão e erro', () => {
  assert.deepEqual(claudeEvents({ type: 'stream_event', session_id: 's1', event: { delta: { type: 'text_delta', text: 'oi' } } }),
    [{ type: 'session', id: 's1' }, { type: 'text', text: 'oi' }]);
  assert.deepEqual(claudeEvents({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'dir' } }] } }),
    [{ type: 'tool', id: 't1', name: 'Bash', title: 'dir', input: { command: 'dir' } }]);
  assert.deepEqual(claudeEvents({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true }] } }),
    [{ type: 'tool_done', id: 't1', error: true }]);
  assert.deepEqual(claudeEvents({ type: 'control_request', request_id: 'r1', request: { subtype: 'can_use_tool', tool_name: 'Write', tool_use_id: 't2', input: { file_path: 'a.txt' } } }),
    [{ type: 'permission', requestId: 'r1', id: 't2', name: 'Write', title: 'a.txt', input: { file_path: 'a.txt' } }]);
  assert.deepEqual(claudeEvents({ type: 'result', is_error: true, result: 'Not logged in' }), [{ type: 'error', message: 'Not logged in' }]);
  assert.deepEqual(claudeEvents({ type: 'user', message: { content: 'texto puro' } }), []);
});

test('agy (ACP): texto, ferramenta, fim e pedido de permissão', () => {
  const update = u => ({ method: 'session/update', params: { update: u } });
  assert.deepEqual(agyEvents(update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'oi' } })), [{ type: 'text', text: 'oi' }]);
  assert.deepEqual(agyEvents(update({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'pensando' } })), []);
  assert.deepEqual(agyEvents(update({ sessionUpdate: 'tool_call', toolCallId: 'c1', name: 'run_command', title: 'dir', rawInput: { CommandLine: 'dir' } })),
    [{ type: 'tool', id: 'c1', name: 'run_command', title: 'dir', input: { CommandLine: 'dir' } }]);
  assert.deepEqual(agyEvents(update({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'in_progress' })), []);
  assert.deepEqual(agyEvents(update({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'failed' })), [{ type: 'tool_done', id: 'c1', error: true }]);
  const options = [{ optionId: 'allow', kind: 'allow_once' }, { optionId: 'deny', kind: 'reject_once' }];
  assert.deepEqual(agyEvents({ id: '1', method: 'session/request_permission', params: { toolCall: { toolCallId: 'c2', name: 'run_command', title: 'dir', rawInput: {} }, options } }),
    [{ type: 'permission', requestId: '1', id: 'c2', name: 'run_command', title: 'dir', input: {}, options }]);
});

test('sessão retomada recebe as falas da outra IA que ela não viu', () => {
  const h = [{ role: 'user', content: 'a' }, { role: 'assistant', model: 'claude', content: 'b' },
    { role: 'user', content: 'c' }, { role: 'assistant', model: 'gemini', content: 'd' }];
  assert.deepEqual(missedTurns(h, 'claude'), h.slice(2));
  assert.deepEqual(missedTurns(h, 'gemini'), []);
  assert.equal(buildPrompt(missedTurns(h, 'gemini'), 'e'), 'e');
  assert.deepEqual(claudeEvents({ type: 'result', result: 'uso: 10%' }), [{ type: 'result', text: 'uso: 10%' }]);
});

test('modelo real, tokens e uso do plano', () => {
  assert.deepEqual(claudeEvents({ type: 'system', subtype: 'init', model: 'claude-haiku-5-5' }), [{ type: 'model', id: 'claude-haiku-5-5' }]);
  assert.deepEqual(claudeEvents({ type: 'assistant', message: { model: 'claude-opus-5-5', content: [] } }), [{ type: 'model', id: 'claude-opus-5-5' }]);
  assert.deepEqual(claudeEvents({ type: 'result', usage: { input_tokens: 2, cache_read_input_tokens: 10, cache_creation_input_tokens: 5, output_tokens: 7 } }),
    [{ type: 'usage', input: 7, cached: 10, output: 7 }]);
  assert.deepEqual(claudeEvents({ type: 'rate_limit_event', rate_limit_info: { unifiedWindows: { five_hour: { utilization: 0.62, resetsAt: 1, status: 'allowed' } } } }),
    [{ type: 'limits', windows: { five_hour: { used: 0.62, resetsAt: 1 } } }]);
  assert.deepEqual(agyEvents({ method: 'session/update', params: { update: { sessionUpdate: 'config_option_update', configOptions: [{ id: 'model', currentValue: 'gemini-4-neon' }] } } }),
    [{ type: 'model', id: 'gemini-4-neon' }]);
  assert.equal(isMismatch('sonnet', 'claude-sonnet-5-5'), false);
  assert.equal(isMismatch('opus', 'claude-sonnet-5-5'), true);
  assert.equal(isMismatch(null, 'claude-sonnet-5-5'), false);
});

test('caminhos: relativos ao projeto, e os de fora marcados', async () => {
  const { scopeTitle } = await import('../src/models.js');
  const { join } = await import('node:path');
  const cwd = join('C:', 'dev', 'proj');
  assert.deepEqual(scopeTitle(join(cwd, 'src', 'a.js'), cwd), { title: 'src/a.js', outside: false });
  assert.deepEqual(scopeTitle('./README.md', cwd), { title: 'README.md', outside: false });
  const r = scopeTitle('../../README.md', cwd);
  assert.equal(r.outside, true);
  assert.equal(r.title, join('C:', 'README.md'));
  assert.deepEqual(scopeTitle('rm -rf ../x', cwd, { command: 'rm -rf ../x' }), { title: 'rm -rf ../x', outside: false });
  assert.deepEqual(scopeTitle('https://x.com/a', cwd), { title: 'https://x.com/a', outside: false });
});

test('caminhos: o absoluto do input vence o título relativo do agy', async () => {
  const { scopeTitle } = await import('../src/models.js');
  const { join } = await import('node:path');
  const cwd = join('C:', 'dev', 'proj');
  assert.deepEqual(scopeTitle('File ../../server.js', cwd, { path: join(cwd, 'server.js') }), { title: 'server.js', outside: false });
});

test('saída de ferramenta: extrai texto de tool_result (Claude) e tool_call_update (agy)', async () => {
  const { toolOutput } = await import('../src/models.js');
  assert.equal(toolOutput('linha 1\nlinha 2'), 'linha 1\nlinha 2');
  assert.equal(toolOutput([{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }]), 'a\nb');
  assert.ok(toolOutput('x'.repeat(50), 20).includes('truncada'));
  assert.deepEqual(
    claudeEvents({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok!', is_error: false }] } }),
    [{ type: 'tool_done', id: 't1', error: false, output: 'ok!' }],
  );
  assert.deepEqual(
    agyEvents({ method: 'session/update', params: { update: { sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'completed', rawOutput: { stdout: 'dir ok' } } } }),
    [{ type: 'tool_done', id: 'c1', error: false, output: 'dir ok' }],
  );
});

test('applyAgyEffort: cai de low para medium quando o modelo ignora low', async () => {
  const sent = [];
  const call = async (_method, params) => {
    sent.push(params.value);
    const accepted = params.value === 'low' ? 'high' : params.value;
    return { configOptions: [{ id: 'thought_level', currentValue: accepted }] };
  };
  const actual = await applyAgyEffort(call, 's1', 'low');
  assert.equal(actual, 'medium');
  assert.deepEqual(sent, ['low', 'medium']);
});

test('codex (ChatGPT): sessão, texto, ferramentas, uso e erro', () => {
  assert.deepEqual(codexEvents({ type: 'thread.started', thread_id: 't-123' }), [{ type: 'session', id: 't-123' }]);
  assert.deepEqual(codexEvents({ type: 'item.completed', item: { type: 'agent_message', text: 'oi do codex' } }), [{ type: 'text', text: 'oi do codex' }]);
  assert.deepEqual(codexEvents({ type: 'item.started', item: { id: 'c1', type: 'command_execution', command: 'npm test' } }),
    [{ type: 'tool', id: 'c1', name: 'Bash', title: 'npm test', input: { command: 'npm test' } }]);
  assert.deepEqual(codexEvents({ type: 'item.completed', item: { id: 'c1', type: 'command_execution', exit_code: 0, aggregated_output: 'ok' } }),
    [{ type: 'tool_done', id: 'c1', error: false, output: 'ok' }]);
  assert.deepEqual(codexEvents({ type: 'item.completed', item: { id: 'c2', type: 'command_execution', exit_code: 1, aggregated_output: 'falhou' } }),
    [{ type: 'tool_done', id: 'c2', error: true, output: 'falhou' }]);
  assert.deepEqual(codexEvents({ type: 'turn.completed', usage: { input_tokens: 100, cached_input_tokens: 40, output_tokens: 25 } }),
    [{ type: 'usage', input: 60, cached: 40, output: 25 }]);
  assert.deepEqual(codexEvents({ type: 'turn.failed', error: { message: 'sem login' } }), [{ type: 'error', message: 'sem login' }]);
  assert.equal(isCliAvailable('C:\\caminho\\inexistente\\codex-nao-existe.exe'), false);
  const withStatus = getModelsWithStatus();
  assert.equal(withStatus.length, 3);
  assert.equal(typeof withStatus.find(m => m.id === 'chatgpt').available, 'boolean');
});

test('codex app-server: streaming, ferramentas, uso, cota e aprovações', () => {
  assert.deepEqual(codexAppEvents({ method: 'thread/started', params: { thread: { id: 'th-1' } } }), [{ type: 'session', id: 'th-1' }]);
  assert.deepEqual(codexAppEvents({ method: 'item/agentMessage/delta', params: { itemId: 'm1', delta: 'olá' } }), [{ type: 'text', text: 'olá', itemId: 'm1' }]);
  assert.deepEqual(codexAppEvents({ method: 'item/completed', params: { item: { id: 'm1', type: 'agentMessage', text: 'olá' } } }), [{ type: 'agent_message_done', id: 'm1', text: 'olá' }]);
  assert.deepEqual(codexAppEvents({ method: 'item/started', params: { item: { id: 'c1', type: 'commandExecution', command: 'echo ok', cwd: 'C:\\proj' } } }),
    [{ type: 'tool', id: 'c1', name: 'Bash', title: 'echo ok', input: { command: 'echo ok', cwd: 'C:\\proj' } }]);
  assert.deepEqual(codexAppEvents({ method: 'item/completed', params: { item: { id: 'c1', type: 'commandExecution', status: 'completed', exitCode: 0, aggregatedOutput: 'ok' } } }),
    [{ type: 'tool_done', id: 'c1', error: false, output: 'ok' }]);
  assert.deepEqual(codexAppEvents({ method: 'item/completed', params: { item: { id: 'c2', type: 'commandExecution', status: 'declined' } } }),
    [{ type: 'tool_done', id: 'c2', denied: true }]);
  assert.deepEqual(codexAppEvents({ method: 'thread/tokenUsage/updated', params: { tokenUsage: { last: { inputTokens: 100, cachedInputTokens: 40, outputTokens: 15 } } } }),
    [{ type: 'usage', input: 60, cached: 40, output: 15 }]);
  assert.deepEqual(codexAppEvents({ id: 7, method: 'item/commandExecution/requestApproval', params: { itemId: 'c3', command: 'rm a', cwd: 'C:\\proj' } }),
    [{ type: 'permission', requestId: 7, kind: 'command', id: 'c3', name: 'Bash', title: 'rm a', input: { command: 'rm a', cwd: 'C:\\proj' } }]);
  assert.deepEqual(codexAppEvents({ id: 8, method: 'item/fileChange/requestApproval', params: { itemId: 'f1', grantRoot: 'C:\\proj\\a.js', reason: 'editar' } }),
    [{ type: 'permission', requestId: 8, kind: 'file', id: 'f1', name: 'Edit', title: 'C:\\proj\\a.js', input: { file_path: 'C:\\proj\\a.js', reason: 'editar' } }]);
  assert.equal(codexModeConfig('untrusted', 'C:\\proj').approvalPolicy, 'untrusted');
  assert.equal(codexModeConfig('workspace-write', 'C:\\proj').approvalPolicy, 'never');
  assert.equal(codexModeConfig('danger-full-access', 'C:\\proj').sandboxPolicy.type, 'dangerFullAccess');
  assert.equal(codexModeConfig('read-only', 'C:\\proj').sandboxPolicy.type, 'readOnly');
});

test('codex: descoberta do binário do app Windows e lista dinâmica de modelos', () => {
  const cfg = `CODEX_CLI_PATH = 'C:\\Program Files\\WindowsApps\\OpenAI.Codex\\app\\resources\\codex.exe'\n`;
  const cliPath = readCodexConfigCliPath({ codexHome: 'C:\\home\\.codex', readFile: () => cfg });
  assert.equal(cliPath, 'C:\\Program Files\\WindowsApps\\OpenAI.Codex\\app\\resources\\codex.exe');
  const bin = getCodexBin({
    env: {},
    codexHome: 'C:\\home\\.codex',
    readFile: () => cfg,
    exists: p => p === cliPath,
  });
  assert.equal(bin, cliPath);
  const variants = parseCodexModelsCache({
    models: [
      { slug: 'gpt-6-luna', display_name: 'GPT-6-Luna', visibility: 'list', priority: 9 },
      { slug: 'gpt-hidden', display_name: 'Hidden', visibility: 'hide', priority: 0 },
      { slug: 'gpt-6.3-astra', display_name: 'GPT-6.3-Astra', visibility: 'list', priority: 1 },
    ],
  });
  assert.deepEqual(variants, [
    { id: '', name: 'Padrão (Codex)' },
    { id: 'gpt-6.3-astra', name: 'GPT-6.3-Astra' },
    { id: 'gpt-6-luna', name: 'GPT-6-Luna' },
  ]);
});
