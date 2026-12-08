// Time on dashboard (lib/timeTracking.ts, lib/timeTrackingStore.ts): what the browser counts as
// active, idle and background time, clicks, scrolls and switches (the keyboard is not recorded);
// that only the people the admin chose are tracked; how the server credits heartbeats without
// counting two tabs twice; and the admin's report by day, week and month. The database is a small
// in-memory stand-in, so no live database is used.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ActivityMeter, creditFor, describeEvent, deviceOf, fmtDuration, IDLE_MS, istDayOf, MAX_BEAT_MS, MAX_GAP_MS, parseBeat, periods, rangeOf,
  rollUp, scaleActive, serverTime, summarize, weekStartOf, type Take,
} from '../lib/timeTracking';
import { addTracked, isTracked, personTime, personTimeline, recordBeat, removeTracked, timeReport, trackingList } from '../lib/timeTrackingStore';
import { actionFor, isPassiveWrite, OWNER_EMAIL } from '../lib/permissions';

const T0 = Date.parse('2026-12-08T04:30:00Z'); // 10:00 IST, a Tuesday
const S = 1000;
const M = 60 * S;

// ---- The browser's meter ----

test('meter: active while on screen and used, idle after the cutoff, background while away', () => {
  const m = new ActivityMeter(T0, 'home');
  m.input(T0 + 30 * S, 'click');
  const t = m.take(T0 + 30 * S + IDLE_MS + 2 * M)!; // last input at 30 s, then nothing
  assert.equal(t.pages.home.a, 30 * S + IDLE_MS);
  assert.equal(t.pages.home.i, 2 * M);
  assert.equal(t.pages.home.b, 0);
  assert.equal(t.pages.home.c, 1);
  // The idle stretch becomes a timeline note once input comes back.
  m.input(T0 + 10 * M, 'move');
  const t2 = m.take(T0 + 10 * M + S)!;
  const idle = t2.events.find((e) => e.t === 'idle')!;
  assert.equal(idle.at, T0 + 30 * S + IDLE_MS);
  assert.equal(idle.ms, T0 + 10 * M - idle.at);
});

test('meter: switching to another tab counts as background, with a note of how long and a switch', () => {
  const m = new ActivityMeter(T0, 'drafts');
  m.setVisible(false, T0 + M); // went to another browser tab
  m.setFocused(false, T0 + M); // the window also loses focus: still one switch
  m.setVisible(true, T0 + 6 * M);
  m.setFocused(true, T0 + 6 * M);
  const t = m.take(T0 + 7 * M)!;
  assert.equal(t.pages.drafts.a, 2 * M); // 1 min before, 1 min after (coming back is an action)
  assert.equal(t.pages.drafts.b, 5 * M);
  assert.equal(t.switches, 1);
  const away = t.events.find((e) => e.t === 'away')!;
  assert.deepEqual([away.at, away.ms, away.via], [T0 + M, 5 * M, 'tab']);
});

test('meter: another app in front (window not focused) is background; input on the window brings it back', () => {
  const m = new ActivityMeter(T0, 'home');
  m.setFocused(false, T0 + M);
  m.input(T0 + 3 * M, 'scroll'); // scrolled the dashboard on a second screen
  const t = m.take(T0 + 4 * M)!;
  assert.equal(t.pages.home.b, 2 * M);
  assert.equal(t.pages.home.a, 2 * M);
  assert.equal(t.events.find((e) => e.t === 'away')!.via, 'app');
});

test('meter: counts clicks, scroll gestures and pages, with page notes; no key count exists', () => {
  const m = new ActivityMeter(T0, 'home');
  m.input(T0 + S, 'click');
  m.input(T0 + 4 * S, 'scroll');
  m.input(T0 + 4.5 * S, 'scroll'); // the same scroll
  m.input(T0 + 7 * S, 'scroll'); // a new one
  m.setPage('strategy', T0 + 10 * S);
  m.input(T0 + 11 * S, 'click');
  const t = m.take(T0 + 20 * S)!;
  assert.deepEqual(t.pages.home, { a: 10 * S, i: 0, b: 0, c: 1, s: 2, v: 1 }); // no key count at all
  assert.deepEqual([t.pages.strategy.c, t.pages.strategy.v], [1, 1]);
  assert.equal(t.pages.home.a, 10 * S);
  assert.equal(t.pages.strategy.a, 10 * S);
  assert.deepEqual(t.events.map((e) => [e.t, e.page]), [['open', 'home'], ['page', 'strategy']]);
});

test('meter: a sleeping computer or frozen tab is not counted; a tab opened in the background is not a switch', () => {
  const m = new ActivityMeter(T0, 'home');
  m.take(T0 + M);
  assert.equal(m.take(T0 + M + MAX_GAP_MS + S), null);
  const bg = new ActivityMeter(T0, 'home', false);
  const t = bg.take(T0 + 2 * M)!;
  assert.equal(t.pages.home.b, 2 * M);
  assert.equal(t.switches, 0);
});

test('meter: closing notes the away stretch still open, then the close; a failed send is kept', () => {
  const m = new ActivityMeter(T0, 'home');
  m.setVisible(false, T0 + M);
  m.close(T0 + 3 * M);
  const t = m.take(T0 + 3 * M)!;
  assert.deepEqual(t.events.map((e) => e.t), ['open', 'away', 'close']);
  assert.equal(t.events[1].ms, 2 * M);
  m.putBack(t);
  const again = m.take(T0 + 3 * M, 1)!;
  assert.equal(again.events.length, 3);
  assert.equal(again.pages.home.b, 2 * M);
});

// ---- The heartbeat ----

const KEY = 'tab-aaaaaaaa';
const beat = (pages: Record<string, Partial<Take['pages'][string]>>, extra: any = {}) =>
  parseBeat({ key: KEY, pages: Object.fromEntries(Object.entries(pages).map(([p, s]) => [p, { a: 0, i: 0, b: 0, c: 0, s: 0, v: 0, ...s }])), ...extra })!;

test('heartbeat body is checked: tab key, page names, caps, event kinds', () => {
  assert.equal(parseBeat({ key: 'x', pages: { home: { a: 1000 } } }), null);
  assert.equal(parseBeat({ key: KEY, pages: {} }), null);
  const b = parseBeat({ key: KEY, now: T0, switches: 9999, pages: { 'Ho<me>': { a: 10 * M, i: 99 * M, c: 1e9 } }, events: [{ t: 'away', at: T0, ms: -5, via: 'x' }, { t: 'hack', at: T0 }, { t: 'open', at: 'no' }] })!;
  assert.equal(b.pages.home.a, MAX_BEAT_MS);
  assert.equal(b.pages.home.a + b.pages.home.i, 15 * M);
  assert.equal(b.pages.home.c, 5000);
  // A key count sent by an old or tampered page is dropped.
  assert.equal('k' in parseBeat({ key: KEY, pages: { home: { a: 1000, k: 50 } } })!.pages.home, false);
  assert.equal(b.switches, 500);
  assert.deepEqual(b.events, [{ t: 'away', at: T0, page: 'other', ms: 0, via: 'tab' }]);
});

test('credit: never more than the wall-clock time since the last credited heartbeat', () => {
  assert.equal(creditFor(30 * S, 0, T0), 30 * S);
  assert.equal(creditFor(30 * S, T0 - 30 * S, T0), 30 * S);
  assert.equal(creditFor(30 * S, T0 - 5 * S, T0), 7 * S); // another tab just reported
  assert.equal(creditFor(30 * S, T0 + 5 * S, T0), 0);
  const scaled = scaleActive({ a: { a: 20, i: 0, b: 0, c: 0, s: 0, v: 0 }, b: { a: 10, i: 0, b: 0, c: 0, s: 0, v: 0 } }, 7);
  assert.equal(scaled.a + scaled.b, 7);
  assert.equal(serverTime(T0 - 60 * S, T0 + 3600 * S, T0), T0 - 60 * S - 3600 * S); // browser clock an hour fast
  assert.equal(deviceOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0'), 'Edge on Windows');
});

// A small in-memory stand-in for the Prisma models the store uses.
function memDb() {
  const tables: Record<string, any[]> = { user_time_days: [], user_time_sessions: [], user_time_pages: [], user_time_events: [], user_time_tracked: [], team_members: [] };
  let id = 1;
  const match = (row: any, where: any = {}) =>
    Object.entries(where).every(([k, v]: any) =>
      v && typeof v === 'object' && ('gte' in v || 'lte' in v) ? (v.gte === undefined || row[k] >= v.gte) && (v.lte === undefined || row[k] <= v.lte) : row[k] === v,
    );
  const apply = (row: any, data: any) => {
    for (const [k, v] of Object.entries<any>(data)) row[k] = v && typeof v === 'object' && 'increment' in v ? (row[k] || 0) + v.increment : v;
  };
  const model = (name: string, pk?: (w: any) => any) => ({
    findUnique: async ({ where }: any) => tables[name].find((r) => match(r, pk ? pk(where) : where)) || null,
    findFirst: async ({ where, orderBy }: any) => {
      const rows = tables[name].filter((r) => match(r, where));
      if (orderBy?.id === 'desc') rows.reverse();
      return rows[0] || null;
    },
    findMany: async ({ where, orderBy }: any = {}) => {
      const rows = tables[name].filter((r) => match(r, where)).map((r) => ({ ...r }));
      if (orderBy?.day === 'desc') rows.sort((a, b) => b.day.localeCompare(a.day));
      if (orderBy?.id === 'desc') rows.reverse();
      return rows;
    },
    create: async ({ data }: any) => {
      if (pk && tables[name].some((r) => match(r, pk({ k: data })))) throw new Error('unique');
      const row = { id: id++, ...data };
      tables[name].push(row);
      return row;
    },
    createMany: async ({ data }: any) => {
      for (const d of data) tables[name].push({ id: id++, ...d });
      return { count: data.length };
    },
    update: async ({ where, data }: any) => {
      const row = tables[name].find((r) => match(r, where));
      apply(row, data);
      return row;
    },
    updateMany: async ({ where, data }: any) => {
      const rows = tables[name].filter((r) => match(r, where));
      rows.forEach((r) => apply(r, data));
      return { count: rows.length };
    },
    upsert: async ({ where, create, update }: any) => {
      const row = tables[name].find((r) => match(r, pk!(where)));
      if (row) apply(row, update);
      else tables[name].push({ ...create });
    },
    deleteMany: async ({ where }: any) => {
      const before = tables[name].length;
      tables[name] = tables[name].filter((r) => !match(r, where));
      return { count: before - tables[name].length };
    },
  });
  const pick = (...keys: string[]) => (w: any) => {
    const inner: any = Object.values(w)[0];
    return Object.fromEntries(keys.map((k) => [k, inner[k]]));
  };
  return {
    tables,
    user_time_days: model('user_time_days', pick('email', 'day')),
    user_time_sessions: model('user_time_sessions'),
    user_time_pages: model('user_time_pages', pick('email', 'day', 'page')),
    user_time_events: model('user_time_events'),
    user_time_tracked: model('user_time_tracked', (w) => w),
    team_members: model('team_members'),
  };
}
// The admin chose to track these people.
const tracking = (db: ReturnType<typeof memDb>, ...emails: string[]) => {
  for (const e of emails) db.tables.user_time_tracked.push({ email: e.toLowerCase(), added_by: 'owner@usaindiacfo.com' });
  return db;
};

test('only the people the admin chose are tracked: nothing is stored for anyone else', async () => {
  const db = memDb();
  const r = await recordBeat(db, 'neel@usaindiacfo.com', beat({ home: { a: 30 * S, c: 2 } }, { events: [{ t: 'open', at: T0, page: 'home' }] }), { now: T0 });
  assert.deepEqual(r, { tracked: false, credited: 0, open: 0 });
  for (const t of ['user_time_days', 'user_time_sessions', 'user_time_pages', 'user_time_events']) assert.equal(db.tables[t].length, 0, t);

  db.tables.team_members.push(
    { email: 'neel@usaindiacfo.com', name: 'Neel', role: 'user' },
    { email: 'krati@usaindiacfo.com', name: 'Krati Sharma', role: 'user' },
    { email: 'owner@usaindiacfo.com', name: 'Owner', role: 'admin' },
  );
  await addTracked(db, 'Neel@usaindiacfo.com', 'owner@usaindiacfo.com');
  assert.equal(await isTracked(db, 'neel@usaindiacfo.com'), true);
  assert.equal((await recordBeat(db, 'neel@usaindiacfo.com', beat({ home: { a: 30 * S } }), { now: T0 })).tracked, true);
  assert.equal(db.tables.user_time_days.length, 1);
  await assert.rejects(addTracked(db, 'stranger@usaindiacfo.com', 'owner@usaindiacfo.com'), /not enrolled on the dashboard/);
  await assert.rejects(addTracked(db, 'owner@usaindiacfo.com', 'owner@usaindiacfo.com'), /admin is not tracked/);
  const list = await trackingList(db);
  assert.deepEqual(list.people.map((p: any) => [p.email, p.name]), [['neel@usaindiacfo.com', 'Neel']]);
  assert.deepEqual(list.others.map((p: any) => p.email), ['krati@usaindiacfo.com']); // the admin is never offered
  await removeTracked(db, 'neel@usaindiacfo.com');
  assert.equal((await recordBeat(db, 'neel@usaindiacfo.com', beat({ home: { a: 30 * S } }), { now: T0 + M })).tracked, false);
  assert.equal(db.tables.user_time_days[0].active_ms, 30 * S); // what was recorded stays
});

test('employee email field: only an enrolled, unblocked employee can be added; typed emails are tidied', async () => {
  const db = memDb();
  db.tables.team_members.push(
    { email: 'neel@usaindiacfo.com', name: 'Neel', role: 'user', blocked: false },
    { email: 'gone@usaindiacfo.com', name: 'Gone', role: 'user', blocked: true },
    { email: 'boss@usaindiacfo.com', name: 'Boss', role: 'admin', blocked: false },
  );
  await assert.rejects(addTracked(db, '   ', 'boss@usaindiacfo.com'), /Enter the employee's email/);
  await assert.rejects(addTracked(db, 'neel', 'boss@usaindiacfo.com'), /is not an email address/);
  await assert.rejects(addTracked(db, 'new.joiner@usaindiacfo.com', 'boss@usaindiacfo.com'), /new\.joiner@usaindiacfo\.com is not enrolled on the dashboard/);
  await assert.rejects(addTracked(db, 'gone@usaindiacfo.com', 'boss@usaindiacfo.com'), /Gone is blocked/);
  await assert.rejects(addTracked(db, 'boss@usaindiacfo.com', 'boss@usaindiacfo.com'), /admin is not tracked/);
  await assert.rejects(addTracked(db, OWNER_EMAIL, 'boss@usaindiacfo.com'), /admin is not tracked/); // even without a team row
  assert.equal(db.tables.user_time_tracked.length, 0);

  assert.deepEqual(await addTracked(db, '  NEEL@UsaIndiaCFO.com ', 'Boss@usaindiacfo.com'), { ok: true, already: false });
  assert.deepEqual(db.tables.user_time_tracked.map((r: any) => [r.email, r.added_by]), [['neel@usaindiacfo.com', 'boss@usaindiacfo.com']]);
  assert.deepEqual(await addTracked(db, 'neel@usaindiacfo.com', 'boss@usaindiacfo.com'), { ok: true, already: true });
  assert.equal(db.tables.user_time_tracked.length, 1);
  assert.deepEqual((await trackingList(db)).others, []); // blocked people and admins are not suggested
});

test('store: two tabs reporting the same 30 seconds count once; idle and background still show as open time', async () => {
  const who = 'Asha@usaindiacfo.com';
  const db = tracking(memDb(), who);
  await recordBeat(db, who, beat({ home: { a: 30 * S, c: 3 } }, { key: 'tab-one-aaaa', now: T0 }), { now: T0 });
  const r2 = await recordBeat(db, who, beat({ drafts: { a: 30 * S } }, { key: 'tab-two-bbbb', now: T0 + S }), { now: T0 + S });
  assert.equal(r2.credited, 3 * S); // one second later plus the slack
  // A hidden tab's heartbeat must not use up the time another tab is about to report as active.
  await recordBeat(db, who, beat({ home: { b: 30 * S } }, { key: 'tab-one-aaaa', switches: 1 }), { now: T0 + 30 * S });
  const r4 = await recordBeat(db, who, beat({ drafts: { a: 30 * S } }, { key: 'tab-two-bbbb' }), { now: T0 + 31 * S });
  assert.equal(r4.credited, 30 * S);
  const day = db.tables.user_time_days[0];
  assert.equal(day.email, 'asha@usaindiacfo.com');
  assert.equal(day.active_ms, 30 * S + 3 * S + 30 * S);
  assert.ok(day.open_ms >= day.active_ms);
  assert.deepEqual([day.clicks, day.switches], [3, 1]);
  assert.equal(db.tables.user_time_sessions.length, 2);
  assert.equal(db.tables.user_time_sessions.find((s) => s.client_key === 'tab-one-aaaa').background_ms, 30 * S);
});

test('store: a visit continues within 30 minutes and starts again after; notes land on the server clock', async () => {
  const who = 'ravi@usaindiacfo.com';
  const db = tracking(memDb(), who);
  await recordBeat(db, who, beat({ home: { a: 30 * S, v: 1 } }, { now: T0 + 3600 * S, events: [{ t: 'open', at: T0 + 3600 * S - 30 * S, page: 'home' }] }), { now: T0, device: 'Chrome on Windows' });
  await recordBeat(db, who, beat({ home: { a: 30 * S } }), { now: T0 + 10 * M });
  await recordBeat(db, who, beat({ home: { a: 30 * S } }), { now: T0 + 50 * M });
  assert.equal(db.tables.user_time_sessions.length, 2);
  assert.equal(db.tables.user_time_sessions[0].active_ms, 60 * S);
  assert.equal(db.tables.user_time_sessions[0].device, 'Chrome on Windows');
  const ev = db.tables.user_time_events[0];
  assert.equal(ev.at, '2026-12-08 04:29:30'); // the browser clock was an hour fast
  assert.equal(ev.day, '2026-12-08');
});

test('report: today, week, month and range per tracked person, drill-down by day, week and month, and timeline', async () => {
  const db = tracking(memDb(), 'asha@usaindiacfo.com', 'neel@usaindiacfo.com');
  db.tables.team_members.push(
    { email: 'asha@usaindiacfo.com', name: 'Asha', role: 'analyst' },
    { email: 'neel@usaindiacfo.com', name: 'Neel', role: 'user' },
    { email: 'ravi@usaindiacfo.com', name: 'Ravi', role: 'user' }, // not tracked: not listed
  );
  const yesterday = T0 - 86400 * S;
  await recordBeat(db, 'asha@usaindiacfo.com', beat({ drafts: { a: 4 * M, i: M, c: 5, s: 3, v: 1 } }, { events: [{ t: 'open', at: yesterday, page: 'drafts' }] }), { now: yesterday });
  await recordBeat(db, 'asha@usaindiacfo.com', beat({ home: { a: 2 * M, b: 3 * M, v: 1 } }, { switches: 2, events: [{ t: 'away', at: T0 - M, ms: M, via: 'app', page: 'home' }] }), { now: T0 });
  const rep = await timeReport(db, { from: '2026-12-07', to: '2026-12-08' }, T0);
  const asha = rep.people.find((p) => p.email === 'asha@usaindiacfo.com')!;
  assert.deepEqual([asha.today_ms, asha.week_ms, asha.range_ms, asha.days_active], [2 * M, 6 * M, 6 * M, 2]);
  assert.equal(asha.open_ms, 10 * M);
  assert.equal(asha.away_ms, 4 * M);
  assert.deepEqual([asha.clicks, asha.scrolls, asha.switches, asha.views], [5, 3, 2, 2]);
  assert.equal('keys' in asha, false);
  assert.equal(rep.people.find((p) => p.email === 'neel@usaindiacfo.com')!.range_ms, 0);
  assert.equal(rep.people.some((p) => p.email === 'ravi@usaindiacfo.com'), false);
  assert.equal(rep.people[0].email, 'asha@usaindiacfo.com');
  assert.equal(rep.people[0].tracked, true);

  const one = await personTime(db, 'asha@usaindiacfo.com', { from: '2026-12-07', to: '2026-12-08' }, T0);
  assert.deepEqual(one.days.map((d: any) => [d.day, d.active_ms, d.away_ms]), [['2026-12-08', 2 * M, 3 * M], ['2026-12-07', 4 * M, M]]);
  assert.deepEqual(one.pages.map((p: any) => p.page), ['drafts', 'home']);
  assert.deepEqual(one.weeks.map((w) => [w.key, w.label, w.active_ms, w.days_active, w.sessions]), [['2026-12-07', '7 Dec - 13 Dec 2026', 6 * M, 2, 2]]);
  assert.deepEqual(one.months.map((w) => [w.key, w.label, w.active_ms, w.open_ms, w.away_ms]), [['2026-12', 'Dec 2026', 6 * M, 10 * M, 4 * M]]);
  const tl = await personTimeline(db, 'asha@usaindiacfo.com', '2026-12-08', T0);
  assert.equal(tl.events.length, 1);
  assert.equal(describeEvent(tl.events[0], (p) => (p === 'home' ? 'Home' : p)), 'Switched to another app for 1 m 00 s (dashboard left open on Home)');
});

test('weeks (Monday to Sunday) and months add up the days, newest first', () => {
  const day = (d: string, a: number, extra: any = {}) => ({ day: d, active_ms: a, open_ms: a + M, first_at: `${d} 04:00:00`, last_at: `${d} 12:00:00`, clicks: 1, scrolls: 2, views: 3, switches: 1, sessions: 2, ...extra });
  const days = [day('2026-11-29', 10 * M), day('2026-11-30', 20 * M), day('2026-12-01', 30 * M), day('2026-12-06', 0, { first_at: null, last_at: null })];
  assert.equal(weekStartOf('2026-11-29'), '2026-11-23'); // a Sunday belongs to the week before
  assert.equal(weekStartOf('2026-12-06'), '2026-11-30');
  const weeks = rollUp(days, 'week');
  assert.deepEqual(weeks.map((w) => [w.key, w.active_ms, w.days_active]), [['2026-11-30', 50 * M, 2], ['2026-11-23', 10 * M, 1]]);
  assert.equal(weeks[0].label, '30 Nov - 6 Dec 2026');
  assert.deepEqual([weeks[0].open_ms, weeks[0].away_ms, weeks[0].clicks, weeks[0].sessions], [50 * M + 3 * M, 3 * M, 3, 6]);
  assert.deepEqual([weeks[0].first_at, weeks[0].last_at], ['2026-11-30 04:00:00', '2026-12-01 12:00:00']);
  const months = rollUp(days, 'month');
  assert.deepEqual(months.map((x) => [x.label, x.active_ms]), [['Dec 2026', 30 * M], ['Nov 2026', 30 * M]]);
});

test('periods and ranges are India time; weeks start on Monday; a range is at most a year', () => {
  assert.deepEqual(periods(T0), { today: '2026-12-08', weekStart: '2026-12-07', monthStart: '2026-12-01' });
  assert.equal(istDayOf(Date.parse('2026-12-07T19:00:00Z')), '2026-12-08'); // 00:30 IST
  assert.deepEqual(rangeOf('2026-12-08', '2026-12-01', T0), { from: '2026-12-01', to: '2026-12-08' });
  assert.deepEqual(rangeOf('junk', null, T0), { from: '2026-12-01', to: '2026-12-08' });
  assert.equal(rangeOf('2020-01-01', '2026-12-08', T0).from, '2025-12-08');
  assert.equal(summarize([], [], { from: '2026-12-01', to: '2026-12-08' }, T0).length, 0);
  assert.deepEqual([fmtDuration(0), fmtDuration(45 * S), fmtDuration(12 * M + 30 * S), fmtDuration(125 * M)], ['0 m', '45 s', '12 m 30 s', '2 h 05 m']);
});

test('access: the heartbeat is open to every signed-in person (blocked or mid-training too); the report is not an action', async () => {
  const { poolRoute } = await import('../scripts/pool-route.mjs');
  assert.equal(isPassiveWrite('POST', '/api/time-tracking/beat'), true);
  assert.equal(isPassiveWrite('POST', '/api/time-tracking'), false);
  assert.equal(isPassiveWrite('GET', '/api/time-tracking/beat'), false);
  assert.equal(actionFor('POST', '/api/time-tracking/beat'), null);
  assert.equal(actionFor('GET', '/api/time-tracking'), null); // the route itself allows the admin only
  assert.equal(actionFor('GET', '/api/time-tracking/beat'), null); // "am I tracked?": anyone signed in
  assert.equal(actionFor('POST', '/api/time-tracking/people'), 'team.roles'); // choosing who is tracked
  assert.equal(actionFor('DELETE', '/api/time-tracking/people'), 'team.roles');
  assert.equal(poolRoute('POST', '/api/time-tracking/beat'), true);
  assert.equal(poolRoute('GET', '/api/time-tracking'), false);
});
