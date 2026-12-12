import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseClaudeUsage, parseAgyUsage, parseResetTime } from '../src/usage.js';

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
