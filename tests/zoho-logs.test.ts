import test from 'node:test';
import assert from 'node:assert/strict';
/* eslint-disable @typescript-eslint/no-require-imports */
const { tasklogsOf, logHours, logDay, pickWatcherLog } = require('../lib/zohoLogs') as typeof import('../lib/zohoLogs');

const at = (day: string) => Date.parse(`${day}T23:59:59+05:30`);
const log = (id: string, owner: string, day: string, mins: number, notes = 'Recorded by the activity watcher') => ({ id_string: id, owner_id: owner, log_date_long: at(day), hours: Math.floor(mins / 60), minutes: mins % 60, total_minutes: mins, notes });

test('time logs are read from both Zoho shapes', () => {
  assert.equal(tasklogsOf({ timelogs: { tasklogs: [{ id: 1 }, { id: 2 }] } }).length, 2);
  assert.equal(tasklogsOf({ timelogs: { date: [{ tasklogs: [{ id: 1 }] }, { tasklogs: [{ id: 2 }] }] } }).length, 2);
  assert.deepEqual(tasklogsOf({}), []);
  assert.deepEqual(tasklogsOf(undefined), []);
});

test('hours come from hours and minutes, the day is the IST day', () => {
  assert.equal(logHours({ hours: 1, minutes: 15, total_minutes: 75 }), 1.25);
  assert.equal(logHours({ hours: 22, minutes: 24 }), 22.4);
  assert.equal(logHours({ hours: '8:30' }), 8.5);
  assert.equal(logDay({ log_date_long: at('2026-12-05') }), '2026-12-05');
  assert.equal(logDay({}), null);
});

test('the General task is shared: only the person\'s own entry for that day is picked', () => {
  const logs = [log('a', '11', '2026-12-05', 1344), log('b', '22', '2026-12-05', 480), log('c', '11', '2026-12-06', 480), log('d', '11', '2026-12-05', 60, 'my own entry')];
  assert.deepEqual(pickWatcherLog(logs, '2026-12-05', '11'), { logId: 'a', hours: 22.4 });
  assert.deepEqual(pickWatcherLog(logs, '2026-12-05', '22'), { logId: 'b', hours: 8 });
  // Another person's entry is never offered.
  assert.ok('none' in pickWatcherLog(logs, '2026-12-06', '22'));
  assert.ok('none' in pickWatcherLog(logs, '2026-12-05', ''));
  const twice = pickWatcherLog([...logs, log('e', '11', '2026-12-05', 480)], '2026-12-05', '11');
  assert.match('none' in twice ? twice.none : '', /2 entries by this app/);
});
