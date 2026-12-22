import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { nextRun } from '../src/schedules.js';

const dataDir = mkdtempSync(join(tmpdir(), 'hub-sched-test-'));
process.env.HUB_DATA = dataDir;
const db = await import('../src/db.js');
test.after(() => { try { rmSync(dataDir, { recursive: true, force: true }); } catch {} });

const DAY = 86_400_000;
test('sem repetição a tarefa acaba; com repetição pula as execuções perdidas', () => {
  assert.equal(nextRun(1000, '', 5000), null);
  assert.equal(nextRun(0, 'daily', DAY / 2), DAY);
  assert.equal(nextRun(0, 'daily', 3 * DAY + 5), 4 * DAY);
  assert.equal(nextRun(0, 'weekly', 8 * DAY), 14 * DAY);
});

test('agenda, dispara só o que venceu, reagenda a repetida e encerra a única', () => {
  const once = db.addSchedule({ title: 'a', prompt: 'p', model: 'claude', runAt: 1000 });
  const daily = db.addSchedule({ title: 'b', prompt: 'p', model: 'claude', runAt: 2000, repeat: 'daily' });
  const future = db.addSchedule({ title: 'c', prompt: 'p', model: 'claude', runAt: 9e12 });
  assert.deepEqual(db.dueSchedules(3000).map(s => s.id), [once, daily]);
  db.markScheduleRan(once, { conversationId: 7, now: 3000 });
  db.markScheduleRan(daily, { nextAt: nextRun(2000, 'daily', 3000), now: 3000 });
  assert.deepEqual(db.dueSchedules(3000).map(s => s.id), []);
  const rows = Object.fromEntries(db.listSchedules().map(s => [s.id, s]));
  assert.equal(rows[once].done, 1);
  assert.equal(rows[once].last_conversation_id, 7);
  assert.equal(rows[daily].run_at, 2000 + DAY);
  assert.equal(rows[future].done, 0);
  assert.equal(db.removeSchedule(future), true);
  assert.equal(db.removeSchedule(future), false);
});
