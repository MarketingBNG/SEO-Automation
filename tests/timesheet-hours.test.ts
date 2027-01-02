import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ||= 'postgresql://unused@localhost/unused';
/* eslint-disable @typescript-eslint/no-require-imports */
const { splitDay, busyWithin, decideDay } = require('../lib/timesheetHours') as typeof import('../lib/timesheetHours');
const { windowFromReport, parseZohoTime } = require('../lib/attendanceParse') as typeof import('../lib/attendanceParse');

// IST wall-clock time on 2026-12-14 as epoch ms.
const ist = (hhmm: string) => Date.parse(`2026-12-14T${hhmm}:00+05:30`);
const H = 3600000;

test('the 23h bug: a laptop left on all night logs only check-in to check-out', () => {
  // Watcher saw 23h of pings but only 6h of real activity; Zoho People says 09:30-18:30.
  const d = splitDay({ attendance: { start: ist('09:30'), end: ist('18:30') }, activeMs: 6 * H, busy: [] });
  assert.ok(!('wait' in d));
  if ('wait' in d) return;
  assert.equal(d.hours, 9);
  assert.deepEqual([d.watcherH, d.meetingH, d.physicalH], [6, 0, 3]);
});

test('watcher active time is capped at the attendance window', () => {
  const d: any = splitDay({ attendance: { start: ist('10:00'), end: ist('14:00') }, activeMs: 20 * H, busy: null });
  assert.deepEqual([d.hours, d.watcherH, d.meetingH, d.physicalH], [4, 4, null, 0]);
});

test('calendar meetings fill the gap, then physical meetings take the rest', () => {
  const busy = [
    { start: ist('11:00'), end: ist('12:00') },
    { start: ist('11:30'), end: ist('12:30') }, // overlaps: counted once
    { start: ist('08:00'), end: ist('09:30') }, // before check-in: 09:00-09:30 is inside, 08:00-09:00 is added
    { start: ist('20:00'), end: ist('21:00') }, // after check-out: added
  ];
  const d: any = splitDay({ attendance: { start: ist('09:00'), end: ist('18:00') }, activeMs: 5 * H, busy });
  assert.deepEqual([d.hours, d.watcherH, d.meetingH, d.physicalH], [11, 5, 4, 2]);
  assert.match(d.note, /09:00-18:00 IST/);
  assert.doesNotMatch(d.note, /title|summary/i);
});

test('meetings never push the total over the attendance window', () => {
  const d: any = splitDay({ attendance: { start: ist('09:00'), end: ist('17:00') }, activeMs: 7 * H, busy: [{ start: ist('09:00'), end: ist('17:00') }] });
  assert.deepEqual([d.hours, d.watcherH, d.meetingH, d.physicalH], [8, 7, 1, 0]);
});

test('no Zoho People record, or an impossible one, waits instead of guessing', () => {
  assert.ok('wait' in splitDay({ attendance: null, activeMs: 8 * H, busy: [] }));
  assert.ok('wait' in splitDay({ attendance: { start: ist('09:00'), end: ist('09:00') }, activeMs: 0, busy: [] }));
  assert.ok('wait' in splitDay({ attendance: { start: Date.parse('2026-12-14T00:30:00+05:30'), end: Date.parse('2026-12-14T23:30:00+05:30') }, activeMs: 0, busy: [] }));
});

test('busyWithin merges overlaps and clips to the window', () => {
  assert.equal(busyWithin([{ start: 0, end: 10 }, { start: 5, end: 15 }, { start: 20, end: 30 }], 2, 25), 13 + 5);
  assert.equal(busyWithin([], 0, 100), 0);
});

test('Zoho People report: check-in/out read from the common shapes', () => {
  const day = '2026-12-14';
  assert.deepEqual(windowFromReport({ result: { '2026-12-14': { firstIn: '14-12-2026 09:30:00', lastOut: '14-12-2026 18:45:00' } } }, day), { start: ist('09:30'), end: ist('18:45') });
  assert.deepEqual(windowFromReport({ result: [{ FirstIn: '09:30 AM', LastOut: '06:45 PM' }] }, day), { start: ist('09:30'), end: ist('18:45') });
  assert.deepEqual(windowFromReport({ response: { result: [{ first_in: '14-12-2026 10:00', TotalHours: '07:30' }] } }, day), { start: ist('10:00'), end: ist('17:30') });
  assert.equal(windowFromReport({ result: { '2026-12-14': { firstIn: '14-12-2026 09:30:00', lastOut: '-' } } }, day), null, 'not checked out yet');
  assert.equal(windowFromReport({ result: {} }, day), null);
  assert.equal(parseZohoTime('12:15 AM', day), ist('00:15'));
});

// ---- Database-backed: the live sync path (mock Zoho; no live write) ----
const db = Boolean(process.env.DATABASE_URL) && !process.env.DATABASE_URL!.includes('unused');

async function dbSetup() {
  const prisma = require('../lib/prisma').default;
  for (const t of ['timesheet_sync_queue', 'work_attendance', 'work_activity', 'attendance_punches', 'user_time_days', 'team_members']) await prisma.$executeRawUnsafe(`DELETE FROM ${t}`).catch(() => {});
  return prisma;
}

test('sync posts Zoho People hours with the split note; a day without check-out waits and is retried', { skip: !db }, async () => {
  const prisma = await dbSetup();
  const { enqueuePriorDays, processQueue } = require('../lib/timesheetSync') as typeof import('../lib/timesheetSync');
  await prisma.team_members.create({ data: { email: 'w@x.com', name: 'W', role: 'user', team: 'marketing', blocked: false } });
  // The watcher span is 23h (laptop left on), Zoho People says 9h.
  await prisma.work_attendance.create({ data: { email: 'w@x.com', day: '2026-12-14', first_at: '2026-12-13 19:00:00', last_at: '2026-12-14 18:00:00' } });
  const calls: any[] = [];
  let checkedOut = false;
  const deps = {
    logTime: async (email: string, projectId: string, day: string, hours: number, notes?: string) => { calls.push({ day, hours, notes }); return { zohoLogId: 'z1' }; },
    dayHours: async () => (checkedOut ? splitDay({ attendance: { start: ist('09:30'), end: ist('18:30') }, activeMs: 6 * H, busy: [{ start: ist('15:00'), end: ist('16:00') }] }) : splitDay({ attendance: null, activeMs: 6 * H, busy: null })),
  };
  await enqueuePriorDays('w@x.com', '2026-12-15');
  const first = await processQueue(deps);
  assert.equal(first[0].status, 'skipped');
  assert.equal(calls.length, 0, 'nothing posted before check-out');
  checkedOut = true;
  await enqueuePriorDays('w@x.com', '2026-12-15'); // next hour
  const second = await processQueue(deps);
  assert.equal(second[0].status, 'done');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].hours, 9, 'Zoho People hours, not the 23h span');
  assert.match(calls[0].notes, /activity watcher 6h, online meetings 1h, physical meetings 2h/);
  await enqueuePriorDays('w@x.com', '2026-12-15');
  await processQueue(deps);
  assert.equal(calls.length, 1, 'never posted twice');
});

test('backfill: dry run shows old vs new hours and writes nothing; apply updates the same Zoho entry once', { skip: !db }, async () => {
  const prisma = await dbSetup();
  const { backfill } = require('../lib/timesheetBackfill') as typeof import('../lib/timesheetBackfill');
  await prisma.team_members.create({ data: { email: 'b@x.com', name: 'B', role: 'user', team: 'marketing', blocked: false } });
  // Posted with the old rule: 23h span, log id saved.
  await prisma.work_attendance.create({ data: { email: 'b@x.com', day: '2026-12-10', first_at: '2026-12-09 19:00:00', last_at: '2026-12-10 18:00:00', logged_at: '2026-12-11 01:00:00', zoho_log_id: 'L1' } });
  // Posted, but no Zoho People record for the day: waits.
  await prisma.work_attendance.create({ data: { email: 'b@x.com', day: '2026-12-11', first_at: '2026-12-10 19:00:00', last_at: '2026-12-11 18:00:00', logged_at: '2026-12-12 01:00:00', zoho_log_id: 'L2' } });
  // Posted, log id not saved: found by lookup.
  await prisma.work_attendance.create({ data: { email: 'b@x.com', day: '2026-12-12', first_at: '2026-12-11 19:00:00', last_at: '2026-12-12 18:00:00', logged_at: '2026-12-13 01:00:00' } });
  await prisma.timesheet_sync_queue.create({ data: { email: 'b@x.com', day: '2026-12-09', project_id: 'P', status: 'done' } });
  const updates: any[] = [];
  const deps = {
    dayHours: async (_e: string, day: string) => (day === '2026-12-11' ? splitDay({ attendance: null, activeMs: 0, busy: null }) : splitDay({ attendance: { start: ist('09:30'), end: ist('18:30') }, activeMs: 6 * H, busy: [{ start: ist('15:00'), end: ist('16:00') }] })),
    // 9 Dec: posted from the queue alone (the watcher missed the day), at a flat 8h.
    findLog: async (_e: string, _p: string, day: string) => (({ '2026-12-09': { logId: 'L0', hours: 8 }, '2026-12-10': { logId: 'L1', hours: 23 }, '2026-12-12': { logId: 'L3', hours: 23 } }) as any)[day] || { none: 'none' },
    updateLog: async (...a: any[]) => { updates.push(a); return {}; },
  };
  const dry = await backfill({ from: '2026-12-01', to: '2026-12-15' }, deps);
  assert.deepEqual(dry.summary, { change: 3, wait: 1 });
  assert.equal(updates.length, 0, 'dry run writes nothing');
  const r10 = dry.rows.find((r) => r.day === '2026-12-10')!;
  assert.deepEqual([r10.oldHours, r10.newHours, r10.watcherH, r10.meetingH, r10.physicalH], [23, 9, 6, 1, 2]);
  const applied = await backfill({ from: '2026-12-01', to: '2026-12-15', apply: true }, deps);
  assert.deepEqual(applied.summary, { updated: 3, wait: 1 });
  assert.deepEqual(updates.map((u) => [u[2], u[3], u[4]]).sort(), [['L0', '2026-12-09', 9], ['L1', '2026-12-10', 9], ['L3', '2026-12-12', 9]]);
  assert.match(updates[0][5], /\(corrected\)$/);
  const att = await prisma.work_attendance.findUnique({ where: { email_day: { email: 'b@x.com', day: '2026-12-12' } } });
  assert.equal(att.zoho_log_id, 'L3', 'found log id saved');
});

// ---- The decision: normal flow kept for 5-9h days (meetings included), anomalies balanced ----
const DAY0 = Date.parse('2026-12-14T00:00:00+05:30');
const DAY1 = DAY0 + 24 * H;

test('normal day: watcher span kept, meetings outside laptop time added, not counted twice', () => {
  const d: any = decideDay({
    span: { start: ist('10:00'), end: ist('17:00') }, // 7h on the laptop
    busyDay: [{ start: ist('09:00'), end: ist('10:00') }, { start: ist('11:00'), end: ist('12:00') }], // 1h before, 1h inside
    dayStart: DAY0, dayEnd: DAY1, activeMs: 5 * H,
  });
  assert.equal(d.mode, 'normal');
  assert.equal(d.hours, 8, '7h span + 1h meeting before the laptop; the inside meeting is not added');
  assert.match(d.note, /online meetings 2h \(1h of it outside laptop time, added\)/);
});

test('normal day without a calendar: the original watcher span as before', () => {
  const d: any = decideDay({ span: { start: ist('09:30'), end: ist('17:30') }, busyDay: null, dayStart: DAY0, dayEnd: DAY1, activeMs: 6 * H });
  assert.deepEqual([d.mode, d.hours, d.meetingH], ['normal', 8, null]);
});

test('anomaly over 9h (first activity just after midnight): asks for Zoho People, then balances watcher, meetings, physical', () => {
  const base = { span: { start: ist('00:34'), end: ist('22:58') }, busyDay: [{ start: ist('15:00'), end: ist('16:00') }], dayStart: DAY0, dayEnd: DAY1, activeMs: 0.43 * H };
  const first: any = decideDay(base);
  assert.equal(first.needsAttendance, true);
  const d: any = decideDay({ ...base, attendance: { start: ist('10:51'), end: ist('18:51') } });
  assert.deepEqual([d.mode, d.hours, d.watcherH, d.meetingH, d.physicalH], ['balanced', 12.12, 0.43, 1, 6.57]);
  assert.match(d.note, /^Balanced \(watcher day was 22\.4h\)/);
});

test('anomaly under 5h is balanced too; with no Zoho People check-out it waits', () => {
  const base = { span: { start: ist('10:00'), end: ist('12:00') }, busyDay: null, dayStart: DAY0, dayEnd: DAY1, activeMs: 2 * H };
  const d: any = decideDay({ ...base, attendance: { start: ist('09:30'), end: ist('18:00') } });
  assert.deepEqual([d.mode, d.hours, d.watcherH, d.physicalH], ['balanced', 8.5, 2, 6.5]);
  assert.ok('wait' in (decideDay({ ...base, attendance: null }) as any));
});

test('boundaries: exactly 5h and 9h are normal; 9.02h is an anomaly', () => {
  const at = (h: number) => decideDay({ span: { start: ist('09:00'), end: ist('09:00') + h * H }, busyDay: null, dayStart: DAY0, dayEnd: DAY1, activeMs: 0 }) as any;
  assert.equal(at(5).mode, 'normal');
  assert.equal(at(9).mode, 'normal');
  assert.equal(at(9.02).needsAttendance, true);
});

test('Zoho People report: the documented format (month as a word, date key at the top level)', () => {
  const day = '2026-12-14';
  const rep = (FirstIn: string, LastOut: string, TotalHours = '00:00') => ({ [day]: { FirstIn, LastOut, TotalHours, Status: 'Present' } });
  assert.deepEqual(windowFromReport(rep('14-Dec-2026 10:10 AM', '14-Dec-2026 07:30 PM', '09:20'), day), { start: ist('10:10'), end: ist('19:30') });
  assert.equal(windowFromReport(rep('14-Dec-2026 10:10 AM', '-'), day), null, 'not checked out yet');
  // Check-out after midnight belongs to the next date.
  const late = windowFromReport(rep('14-Dec-2026 04:00 PM', '15-Dec-2026 01:00 AM'), day)!;
  assert.equal((late.end - late.start) / H, 9);
  assert.throws(() => windowFromReport(rep('Dec 14 10.10', 'Dec 14 19.30'), day), /not understood/);
});

test('balanced days: real check-in to check-out, plus real work after check-out', () => {
  const day = (from: string, to: string, inAt: string, outAt: string, activeH: number) => decideDay({ span: { start: ist(from), end: ist(to) }, busyDay: [{ start: ist('13:00'), end: ist('14:00') }], dayStart: DAY0, dayEnd: DAY1, activeMs: activeH * H, attendance: { start: ist(inAt), end: ist(outAt) } }) as any;
  // Worked on the laptop until 21:59 after checking out at 19:30: counted, the same as the watcher's own day.
  const late = day('10:10', '21:59', '10:10', '19:30', 10.32);
  assert.equal(late.hours, 11.82);
  assert.match(late.note, /10:10-19:30 IST \(9\.33h\) \+ 2\.48h after check-out \(last activity 21:59\) = 11\.82h/);
  // Laptop used just after midnight and again at 22:58: the day starts at check-in, not at 00:34 (was 22.4h).
  assert.equal(day('00:34', '22:58', '10:51', '18:51', 0.43).hours, 12.12);
  // The watcher stopped (2h seen): Zoho People corrects it. A half day stays a half day.
  assert.equal(day('10:00', '12:00', '10:05', '18:22', 2).hours, 8.28);
  assert.equal(day('10:00', '12:00', '10:00', '14:00', 2).hours, 4);
});

test('balanced days: calendar meetings outside check-in to check-out are added once; a day-long block is not', () => {
  const day = (to: string, outAt: string, busy: string[][]) => decideDay({ span: { start: ist('10:00'), end: ist(to) }, busyDay: busy.map(([a, b]) => ({ start: ist(a), end: ist(b) })), dayStart: DAY0, dayEnd: DAY1, activeMs: 2 * H, attendance: { start: ist('10:00'), end: ist(outAt) } }) as any;
  // 8.5h of work and a 1h meeting after check-out.
  const a = day('18:30', '18:30', [['19:00', '20:00']]);
  assert.deepEqual([a.mode, a.hours, a.watcherH, a.meetingH, a.physicalH], ['balanced', 9.5, 2, 1, 6.5]);
  assert.match(a.note, /\+ 1h online meetings outside it = 9\.5h/);
  // The watcher stopped at 12:00; one meeting inside, one after, one before check-in.
  assert.equal(day('12:00', '18:00', [['15:00', '16:00'], ['18:30', '19:30'], ['08:30', '09:00']]).hours, 9.5);
  // Partly before check-out: only the part after it is added.
  assert.equal(day('12:00', '18:00', [['17:30', '18:30']]).hours, 8.5);
  // Still on the laptop during the late meeting: counted once.
  assert.equal(day('20:00', '18:00', [['19:00', '20:00']]).hours, 10);
  // Leave or an all-day event is not a meeting.
  assert.equal(day('12:00', '18:00', [['00:00', '23:59']]).hours, 8);
});

test('a day with no watcher time is never normal, even with 8h of calendar blocks', () => {
  const d: any = decideDay({ span: null, busyDay: [{ start: ist('09:00'), end: ist('17:00') }], dayStart: DAY0, dayEnd: DAY1, activeMs: 0 });
  assert.equal(d.needsAttendance, true);
});

test('sync: a day the watcher missed is queued from the check-in or dashboard use and posted once', { skip: !db }, async () => {
  const prisma = await dbSetup();
  const { enqueuePriorDays, processQueue } = require('../lib/timesheetSync') as typeof import('../lib/timesheetSync');
  const email = 'm@x.com';
  await prisma.team_members.create({ data: { email, name: 'M', role: 'user', team: 'marketing', blocked: false } });
  await prisma.attendance_punches.create({ data: { email, day: '2026-12-10', status: 'confirmed' } });
  await prisma.user_time_days.create({ data: { email, day: '2026-12-11', active_ms: 60000 } });
  await prisma.attendance_punches.create({ data: { email, day: '2026-12-12', status: 'failed' } });
  await prisma.attendance_punches.create({ data: { email, day: '2026-12-15', status: 'confirmed' } }); // today: never
  // Already posted: must not be queued again because of its check-in.
  await prisma.work_attendance.create({ data: { email, day: '2026-12-09', first_at: '2026-12-09 04:00:00', last_at: '2026-12-09 12:00:00', logged_at: '2026-12-10 01:00:00' } });
  await prisma.attendance_punches.create({ data: { email, day: '2026-12-09', status: 'confirmed' } });
  const posts: any[] = [];
  const deps = {
    logTime: async (_e: string, _p: string, day: string, hours: number) => { posts.push([day, hours]); return { zohoLogId: 'z' }; },
    // Only 10 Dec has a Zoho People record.
    dayHours: async (_e: string, day: string, att: any) => decideDay({ span: att.first_at ? { start: 0, end: 1 } : null, busyDay: null, dayStart: DAY0, dayEnd: DAY1, activeMs: 0, attendance: day === '2026-12-10' ? { start: ist('10:00'), end: ist('19:00') } : null }) as any,
  };
  assert.equal((await enqueuePriorDays(email, '2026-12-15')).queued, 2);
  await processQueue(deps);
  await enqueuePriorDays(email, '2026-12-15');
  await processQueue(deps);
  assert.deepEqual(posts, [['2026-12-10', 9]], 'posted once; the day without attendance waits');
});
