// Stores the dashboard time heartbeats and reads the admin's report (lib/timeTracking.ts has the
// rules). The database is passed in (db), so tests can use a small in-memory stand-in; routes pass
// the shared Prisma client.
import {
  continuesSession, creditFor, daysNeeded, isDay, istDayOf, MAX_BEAT_MS, MAX_OPEN_BEAT_MS, msOf, periods, rangeOf, scaleActive,
  rollUp, serverTime, sqlOf, sumOf, summarize, type Beat, type DayRow,
} from './timeTracking';
import { OWNER_EMAIL } from './permissions';

type Db = any;

// ---------------------------------------------------------------------------------------------
// Who is tracked: only the people the admin added (user_time_tracked). Nobody else's time is stored.

export async function isTracked(db: Db, email: string): Promise<boolean> {
  if (!email) return false;
  return !!(await db.user_time_tracked.findUnique({ where: { email: email.toLowerCase() } }));
}

// The tracked people (with their name and role from the team), and the others on the team the admin
// can add (everyone but admins).
export async function trackingList(db: Db) {
  const [rows, team] = await Promise.all([
    db.user_time_tracked.findMany({ orderBy: { added_at: 'asc' } }),
    db.team_members.findMany({ select: { email: true, name: true, role: true, blocked: true } }),
  ]);
  const byEmail = new Map<string, any>(team.map((t: any) => [String(t.email).toLowerCase(), t]));
  const people = rows.map((r: any) => {
    const t = byEmail.get(r.email);
    return { email: r.email, name: t?.name || r.email, role: t?.role || null, added_by: r.added_by, added_at: r.added_at };
  });
  const on = new Set(people.map((p: any) => p.email));
  const others = team
    .filter((t: any) => !t.blocked)
    .map((t: any) => ({ email: String(t.email).toLowerCase(), name: t.name || String(t.email).toLowerCase(), role: t.role || null }))
    .filter((t: any) => t.role !== 'admin' && t.email !== OWNER_EMAIL && !on.has(t.email))
    .sort((a: any, b: any) => a.name.localeCompare(b.name));
  return { people, others };
}

// Starts tracking an employee by their email. Only someone enrolled on the dashboard (added on the
// Team page, so able to sign in) and not blocked can be tracked; the admin (who runs the tracking)
// never is. Returns already: true when they were tracked before (nothing changes).
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const refuse = (msg: string) => Object.assign(new Error(msg), { status: 400 });

export async function addTracked(db: Db, email: string, by: string) {
  const e = String(email || '').trim().toLowerCase();
  if (!e) throw refuse("Enter the employee's email.");
  if (!EMAIL.test(e)) throw refuse(`"${e}" is not an email address.`);
  if (e === OWNER_EMAIL) throw refuse('The admin is not tracked.');
  const member = await db.team_members.findUnique({ where: { email: e } });
  if (!member) throw refuse(`${e} is not enrolled on the dashboard. Add them on the Team page first, then track them here.`);
  if (member.role === 'admin') throw refuse('The admin is not tracked.');
  if (member.blocked) throw refuse(`${member.name || e} is blocked from the dashboard, so there is nothing to track.`);
  if (await isTracked(db, e)) return { ok: true, already: true };
  await db.user_time_tracked.upsert({ where: { email: e }, create: { email: e, added_by: by.toLowerCase() }, update: {} });
  return { ok: true, already: false };
}

// Stops tracking someone. The time already recorded stays in the report.
export async function removeTracked(db: Db, email: string) {
  const e = String(email || '').trim().toLowerCase();
  await db.user_time_tracked.deleteMany({ where: { email: e } });
  return { ok: true };
}

// ---------------------------------------------------------------------------------------------

// Credits one heartbeat to the person's day, visit, pages and timeline, if the admin chose to track
// them (otherwise nothing is stored). Returns how much active and open time was counted (ms). The
// day row is updated only if no other heartbeat changed it in between (both last_*_ms unchanged), so
// two tabs sending at the same moment are not both counted in full; the loser reads it again.
export async function recordBeat(db: Db, email: string, beat: Beat, opts: { now?: number; device?: string | null } = {}) {
  const now = opts.now ?? Date.now();
  const who = email.toLowerCase();
  if (!(await isTracked(db, who))) return { tracked: false, credited: 0, open: 0 };
  const day = istDayOf(now);
  const nowSql = sqlOf(now);
  const t = sumOf(beat.pages);
  const activeRaw = t.a;
  const openRaw = t.a + t.i + t.b;
  const counts = { clicks: t.c, scrolls: t.s, views: t.v, switches: beat.switches };
  let active = 0;
  let open = 0;
  for (let attempt = 0; attempt < 4; attempt++) {
    const row = await db.user_time_days.findUnique({ where: { email_day: { email: who, day } } });
    const lastBeat = Number(row?.last_beat_ms) || 0;
    const lastOpen = Number(row?.last_open_ms) || 0;
    active = creditFor(activeRaw, lastBeat, now, MAX_BEAT_MS);
    open = Math.max(active, creditFor(openRaw, lastOpen, now, MAX_OPEN_BEAT_MS));
    const firstAt = active > 0 ? sqlOf(now - active) : null;
    if (!row) {
      const made = await db.user_time_days
        .create({
          data: {
            email: who, day, active_ms: active, open_ms: open, first_at: firstAt, last_at: active > 0 ? nowSql : null, ...counts,
            last_beat_ms: activeRaw > 0 ? now : 0, last_open_ms: openRaw > 0 ? now : 0,
          },
        })
        .then(() => true)
        .catch(() => false); // created by another heartbeat at the same moment: read it again
      if (made) break;
      continue;
    }
    const done = await db.user_time_days.updateMany({
      where: { email: who, day, last_beat_ms: row.last_beat_ms, last_open_ms: row.last_open_ms },
      data: {
        active_ms: { increment: active },
        open_ms: { increment: open },
        clicks: { increment: counts.clicks },
        scrolls: { increment: counts.scrolls },
        views: { increment: counts.views },
        switches: { increment: counts.switches },
        ...(active > 0 ? { last_at: nowSql, ...(row.first_at ? {} : { first_at: firstAt }) } : {}),
        // Only time that was sent moves its pointer: a background tab's heartbeat must not use up
        // the active time another tab is about to report.
        last_beat_ms: activeRaw > 0 ? Math.max(now, lastBeat) : row.last_beat_ms,
        last_open_ms: openRaw > 0 ? Math.max(now, lastOpen) : row.last_open_ms,
      },
    });
    if (done.count) break;
    active = 0;
    open = 0;
  }

  // The visit: this tab's latest one, if it is today and sent something in the last 30 minutes.
  // Idle and background time are this tab's own (not shared with other tabs), so they are kept as sent.
  const visit = { active_ms: active, idle_ms: Math.min(t.i, MAX_OPEN_BEAT_MS), background_ms: Math.min(t.b, MAX_OPEN_BEAT_MS), ...counts };
  const last = await db.user_time_sessions.findFirst({ where: { email: who, client_key: beat.key }, orderBy: { id: 'desc' } });
  let sessionId: number;
  if (continuesSession(last, day, now)) {
    sessionId = last.id;
    const inc: any = { last_at: nowSql };
    for (const [k, v] of Object.entries(visit)) if (v) inc[k] = { increment: v };
    await db.user_time_sessions.update({ where: { id: last.id }, data: inc });
  } else {
    const made = await db.user_time_sessions.create({
      data: { email: who, day, client_key: beat.key, device: opts.device ?? null, started_at: sqlOf(now - Math.min(openRaw, MAX_OPEN_BEAT_MS)), last_at: nowSql, ...visit },
    });
    sessionId = made.id;
  }

  const activeByPage = scaleActive(beat.pages, active);
  for (const [page, s] of Object.entries(beat.pages)) {
    const a = activeByPage[page] || 0;
    if (!(a || s.v || s.c || s.s)) continue;
    await db.user_time_pages.upsert({
      where: { email_day_page: { email: who, day, page } },
      create: { email: who, day, page, active_ms: a, views: s.v, clicks: s.c, scrolls: s.s },
      update: { active_ms: { increment: a }, views: { increment: s.v }, clicks: { increment: s.c }, scrolls: { increment: s.s } },
    });
  }

  if (beat.events.length) {
    await db.user_time_events.createMany({
      data: beat.events.map((e) => {
        const at = serverTime(e.at, beat.clientNow, now);
        return { email: who, day: istDayOf(at), session_id: sessionId, kind: e.t, page: e.page, via: e.via ?? null, at: sqlOf(at), ms: e.ms ?? 0 };
      }),
    });
  }
  return { tracked: true, credited: active, open };
}

// The tracked people's time (and anyone tracked before who has time in these dates): today, this
// week, this month and the chosen range (IST days).
export async function timeReport(db: Db, q: { from?: unknown; to?: unknown }, now = Date.now()) {
  const range = rangeOf(q.from, q.to, now);
  const { lo, hi } = daysNeeded(range, now);
  const [rows, team, tracked] = await Promise.all([
    db.user_time_days.findMany({
      where: { day: { gte: lo, lte: hi } },
      select: { email: true, day: true, active_ms: true, open_ms: true, first_at: true, last_at: true, clicks: true, scrolls: true, views: true, switches: true },
    }),
    db.team_members.findMany({ select: { email: true, name: true, role: true } }),
    db.user_time_tracked.findMany({ select: { email: true } }),
  ]);
  const on = new Set<string>(tracked.map((t: any) => String(t.email).toLowerCase()));
  const listed = team.filter((t: any) => on.has(String(t.email).toLowerCase()));
  const people = summarize(rows as DayRow[], listed, range, now).map((p) => ({ ...p, tracked: on.has(p.email) }));
  // Someone tracked before has rows but is not in `listed`: give them their team name.
  const names = new Map<string, any>(team.map((t: any) => [String(t.email).toLowerCase(), t]));
  for (const p of people) {
    const t = names.get(p.email);
    if (t && p.name === p.email) Object.assign(p, { name: t.name || p.email, role: t.role || null });
  }
  return { ...periods(now), ...range, people };
}

const DAY_FIELDS = ['active_ms', 'open_ms', 'clicks', 'scrolls', 'views', 'switches'] as const;

// One person in the range: each day, each week and each month (time spent, first and last activity,
// visits and actions), each page, and the latest visits.
export async function personTime(db: Db, email: string, q: { from?: unknown; to?: unknown }, now = Date.now()) {
  const who = email.toLowerCase();
  const range = rangeOf(q.from, q.to, now);
  const where = { email: who, day: { gte: range.from, lte: range.to } };
  const [days, pages, sessions, visitDays] = await Promise.all([
    db.user_time_days.findMany({ where, orderBy: { day: 'desc' } }),
    db.user_time_pages.findMany({ where }),
    db.user_time_sessions.findMany({ where, orderBy: { id: 'desc' }, take: 500 }),
    db.user_time_sessions.findMany({ where, select: { day: true } }), // every visit, to count them per day
  ]);
  const visits = new Map<string, number>();
  for (const s of visitDays) visits.set(s.day, (visits.get(s.day) || 0) + 1);
  const byPage = new Map<string, { page: string; active_ms: number; views: number; clicks: number; scrolls: number }>();
  for (const p of pages) {
    const x = byPage.get(p.page) || { page: p.page, active_ms: 0, views: 0, clicks: 0, scrolls: 0 };
    x.active_ms += p.active_ms || 0;
    x.views += p.views || 0;
    x.clicks += p.clicks || 0;
    x.scrolls += p.scrolls || 0;
    byPage.set(p.page, x);
  }
  const dayRows = days.map((d: any) => {
    const out: any = { day: d.day, first_at: d.first_at, last_at: d.last_at, sessions: visits.get(d.day) || 0 };
    for (const f of DAY_FIELDS) out[f] = d[f] || 0;
    out.open_ms = Math.max(out.open_ms, out.active_ms);
    out.away_ms = out.open_ms - out.active_ms;
    return out;
  });
  return {
    email: who,
    ...range,
    days: dayRows,
    weeks: rollUp(dayRows, 'week'),
    months: rollUp(dayRows, 'month'),
    pages: [...byPage.values()].sort((a, b) => b.active_ms - a.active_ms || b.views - a.views),
    sessions: sessions.map((s: any) => ({
      id: s.id, day: s.day, device: s.device, started_at: s.started_at, last_at: s.last_at, span_ms: Math.max(0, msOf(s.last_at) - msOf(s.started_at)),
      active_ms: s.active_ms, idle_ms: s.idle_ms, background_ms: s.background_ms, clicks: s.clicks, scrolls: s.scrolls, views: s.views, switches: s.switches,
    })),
  };
}

// One person's timeline for one IST day, oldest first.
export async function personTimeline(db: Db, email: string, day: unknown, now = Date.now()) {
  const d = isDay(day) ? day : istDayOf(now);
  const events = await db.user_time_events.findMany({ where: { email: email.toLowerCase(), day: d }, orderBy: [{ at: 'asc' }, { id: 'asc' }], take: 3000 });
  return { email: email.toLowerCase(), day: d, events: events.map((e: any) => ({ kind: e.kind, page: e.page, via: e.via, at: e.at, ms: e.ms, session_id: e.session_id })) };
}
