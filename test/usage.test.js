import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CLAUDE_USAGE_ARGS, parseClaudeUsage, parseAgyUsage, parseCodexAppRateLimits, parseCodexRateLimits, parseResetTime, withPace, detectFormatChange } from '../src/usage.js';

const now = new Date(2026, 11, 2, 21, 0);

test('parseResetTime: data com hora, só hora e virada de ano', () => {
  assert.equal(parseResetTime('Dec 3, 12:09am (America/Sao_Paulo)', now), new Date(2026, 11, 3, 0, 9).getTime());
  assert.equal(parseResetTime('11pm', now), new Date(2026, 11, 2, 23, 0).getTime());
  assert.equal(parseResetTime('Jan 2, 4pm', now), new Date(2027, 0, 2, 16, 0).getTime());
  assert.equal(parseResetTime('Dec 9', now), new Date(2026, 11, 9).getTime());
  assert.equal(parseResetTime('em breve', now), null);
});

test('parseClaudeUsage lê as janelas e ignora o resto', () => {
  const text = `You are currently using your subscription\n\nCurrent session: 83% used · resets Dec 3, 12:09am (America/Sao_Paulo)\nCurrent week (all models): 46% used · resets Dec 3, 3:59am (America/Sao_Paulo)\nCurrent week (Sonnet only): 0% used\n\n  51%  Start fresh when you switch tasks · run /clear`;
  const [g] = parseClaudeUsage(text, now);
  assert.deepEqual(g.windows.map(w => [w.label, w.used]), [['Current session', 0.83], ['Current week (all models)', 0.46], ['Current week (Sonnet only)', 0]]);
  assert.equal(g.windows[0].resetsAt, new Date(2026, 11, 3, 0, 9).getTime());
  assert.equal(g.windows[2].resetsAt, null);
});

test('parseClaudeUsage aceita o progresso da janela antes do reset (CLI 2.1.3xx)', () => {
  const text = `Current session: 9% used · 12m of 5h · resets Dec 3, 11:10pm (America/Sao_Paulo)\nCurrent week (all models): 40% used · day 3 of 7 · resets Dec 7, 4am (America/Sao_Paulo)\n\nLast 24h · 27 requests · 2 sessions\n  32%  Check which model subagents use`;
  const [g] = parseClaudeUsage(text, now);
  assert.deepEqual(g.windows.map(w => [w.label, w.used, w.resetText]), [['Current session', 0.09, 'Dec 3, 11:10pm'], ['Current week (all models)', 0.4, 'Dec 7, 4am']]);
  assert.equal(g.windows[0].resetsAt, new Date(2026, 11, 3, 23, 10).getTime());
});

test('parseAgyUsage converte o que resta em usado', () => {
  const json = { command: { data: { groups: [{ name: 'Gemini Models', description: 'd', buckets: [
    { window: 'weekly', name: 'Weekly Limit Remaining', remaining_fraction: 0.75, reset_time: '2026-12-08T10:18:19Z' },
    { window: '5h', name: 'Five Hour Limit Remaining', remaining_fraction: 1, reset_time: '1970-01-01T00:00:00Z' },
  ] }] } } };
  const [g] = parseAgyUsage(json);
  assert.equal(g.group, 'Gemini Models');
  assert.deepEqual(g.windows.map(w => [w.label, w.used, w.resetsAt]), [['Semana', 0.25, Date.parse('2026-12-08T10:18:19Z')], ['Janela de 5h', 0, null]]);
  assert.deepEqual(parseAgyUsage({}), []);
});

test('parseClaudeUsage guarda a duração da janela', () => {
  const text = `Current session: 9% used · 12m of 5h · resets 11pm\nCurrent week (all models): 40% used · day 3 of 7 · resets Dec 7, 4am\nCurrent week (Sonnet only): 0% used`;
  const [g] = parseClaudeUsage(text, now);
  assert.deepEqual(g.windows.map(w => w.windowMs), [5 * 3600e3, 7 * 864e5, 7 * 864e5]);
});

test('parseClaudeUsage separa as dicas de consumo sem virar janela', () => {
  const text = `Current session: 9% used · resets 11pm\n\nWhat's contributing to your usage?\nApproximate · sessions on this machine only\n\nLast 24h · 27 requests · 2 sessions\n  32%  Check which model "web-fetch" subagents use\n  17%  Ask WebFetch for less · up to 19k tokens, 14 times\n  Top subagents: web-fetch 32%\n\nLast 7d · 3181 requests · 40 sessions\n  41%  Start fresh when you switch tasks · run /clear\n  Top skills: /code-review 1%`;
  const [g] = parseClaudeUsage(text, now);
  assert.equal(g.windows.length, 1);
  assert.deepEqual(g.tips, [
    { period: 'Last 24h', summary: '27 requests · 2 sessions', items: [{ used: 0.32, text: 'Check which model "web-fetch" subagents use' }, { used: 0.17, text: 'Ask WebFetch for less · up to 19k tokens, 14 times' }], tops: ['Top subagents: web-fetch 32%'] },
    { period: 'Last 7d', summary: '3181 requests · 40 sessions', items: [{ used: 0.41, text: 'Start fresh when you switch tasks · run /clear' }], tops: ['Top skills: /code-review 1%'] },
  ]);
});

test('parseAgyUsage guarda a duração da janela', () => {
  const json = { command: { data: { groups: [{ name: 'G', buckets: [{ window: 'weekly', remaining_fraction: 1 }, { window: '5h', remaining_fraction: 1 }] }] } } };
  assert.deepEqual(parseAgyUsage(json)[0].windows.map(w => w.windowMs), [7 * 864e5, 5 * 3600e3]);
});

test('withPace projeta quando a cota acaba antes de renovar', () => {
  const t = now.getTime(), h = 3600e3;
  // metade da janela de 5h passou e já usou 80%: acaba antes do reset
  const fast = withPace({ used: 0.8, windowMs: 5 * h, resetsAt: t + 2.5 * h }, t);
  assert.equal(fast.elapsed, 0.5);
  assert.equal(fast.runsOutAt, t + 0.625 * h);
  // ritmo tranquilo: não projeta
  assert.equal(withPace({ used: 0.2, windowMs: 5 * h, resetsAt: t + 2.5 * h }, t).runsOutAt, null);
  // começo da janela: pouco dado, não projeta
  assert.equal(withPace({ used: 0.05, windowMs: 5 * h, resetsAt: t + 4.9 * h }, t).runsOutAt, null);
  // sem reset ou sem duração: devolve igual
  assert.equal(withPace({ used: 0.5, windowMs: null, resetsAt: null }, t).runsOutAt, null);
});

test('detectFormatChange avisa quando o CLI responde texto sem janelas reconhecidas', () => {
  assert.equal(detectFormatChange([{ windows: [{ used: 0.1 }] }], 'qualquer coisa'), null);
  assert.equal(detectFormatChange([{ windows: [] }], '   \n  '), null);
  const res = detectFormatChange([{ windows: [] }], '\nQuota usage v3\nSession 10 / 100\nWeek 40 / 100\nExtra 1\nExtra 2\n');
  assert.equal(res.formatChanged, true);
  assert.equal(res.sample, 'Quota usage v3\nSession 10 / 100\nWeek 40 / 100\nExtra 1');
});

test('parseCodexAppRateLimits lê cota ao vivo do plano Plus e zera janelas expiradas', () => {
  const t = 1_800_000_000_000;
  const groups = parseCodexAppRateLimits({
    rateLimits: {
      limitId: 'codex',
      planType: 'plus',
      primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: (t + 3600e3) / 1000 },
      secondary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: (t - 1000) / 1000 },
    },
  }, t);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].group, 'Plano Plus');
  assert.deepEqual(groups[0].windows.map(w => [w.label, w.used, w.windowMs]), [
    ['Janela de 5h', 0.12, 300 * 60e3],
    ['Semana', 0, 10080 * 60e3],
  ]);
});

test('parseCodexRateLimits lê fallback do rollout jsonl e ignora rate_limits nulos', () => {
  const t = 1_800_000_000_000;
  const text = [
    JSON.stringify({ payload: { rate_limits: { plan_type: 'plus', primary: { used_percent: 5, window_minutes: 300, resets_at: (t + 600e3) / 1000 } } } }),
    JSON.stringify({ payload: { rate_limits: null } }),
  ].join('\n');
  const groups = parseCodexRateLimits(text, t);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].group, 'Plano Plus');
  assert.deepEqual(groups[0].windows.map(w => [w.label, w.used]), [['Janela de 5h', 0.05]]);
});

test('consulta de cota do Claude não grava sessão nem sobe plugins', () => {
  for (const flag of ['--no-session-persistence', '--restricted', '--strict-mcp-config']) assert.ok(CLAUDE_USAGE_ARGS.includes(flag), flag);
});
