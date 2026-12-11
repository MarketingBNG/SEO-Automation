// Time each person spends on the dashboard, and what they do there. Pure logic, no database: the
// browser's meter (hooks/use-time-tracker.ts), the heartbeat's checks and credit rules, and the
// report's sums all live here, so they can be tested and reused as they are by another dashboard
// (docs/time-tracking.md).
//
// Each moment a dashboard tab is open is one of:
//   active      the tab is on screen and in front, and the person clicked, scrolled or moved the
//               mouse in the last IDLE_MS
//   idle        on screen and in front, but no click, scroll or mouse move for IDLE_MS
//   background  the person is in another browser tab or another app (the dashboard tab is hidden,
//               or the browser window lost focus)
// Also counted: clicks, scrolls, pages opened, and each switch away to another tab or app, with when
// and for how long (the timeline). The keyboard is not listened to at all.
// Two tabs open at once are not counted twice: the server credits active and open time only for
// wall-clock time not already credited (creditFor). Only the people the admin chose are tracked
// (lib/timeTrackingStore.ts isTracked).

export const IDLE_MS = 3 * 60_000; // no input for this long: the person is not using the dashboard
export const BEAT_MS = 30_000; // the browser sends what it counted this often
export const MAX_GAP_MS = 5 * 60_000; // no tick for longer: the computer slept or the tab was frozen, not counted
export const MAX_BEAT_MS = 5 * 60_000; // most active time one heartbeat can carry
export const MAX_OPEN_BEAT_MS = 15 * 60_000; // most open time (active + idle + background) one heartbeat can carry
export const SESSION_GAP_MS = 30 * 60_000; // a visit ends after this long without a heartbeat from its tab
export const SLACK_MS = 2_000; // network jitter allowed between two heartbeats
export const SCROLL_GAP_MS = 1_000; // scroll events closer than this are one scroll
const MAX_EVENTS = 200;

export type PageStats = { a: number; i: number; b: number; c: number; s: number; v: number };
export type EventKind = 'open' | 'page' | 'away' | 'idle' | 'close';
export type TrackEvent = { t: EventKind; at: number; page: string; ms?: number; via?: 'tab' | 'app' };
export type Take = { pages: Record<string, PageStats>; events: TrackEvent[]; switches: number; now: number };
export type InputKind = 'click' | 'scroll' | 'move';

const IST_MS = 5.5 * 3600_000;
// 'YYYY-MM-DD' in India time (as lib/topics.ts istDay, without loading that module).
export const istDayOf = (ms: number) => new Date(ms + IST_MS).toISOString().slice(0, 10);
export const sqlOf = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
export const msOf = (sql: string) => Date.parse(String(sql).replace(' ', 'T') + 'Z');
const zero = (): PageStats => ({ a: 0, i: 0, b: 0, c: 0, s: 0, v: 0 });

// ---------------------------------------------------------------------------------------------
// The browser's meter. Every input, state change and tick first closes the interval since the
// previous tick and adds it to the open page: active up to IDLE_MS after the last input, idle after
// that, background while away. A gap longer than MAX_GAP_MS (the computer slept, the browser froze
// the tab) is not counted at all.
export class ActivityMeter {
  private last: number;
  private lastInput: number;
  private lastScroll = 0;
  private hidden: boolean;
  private blurred = false;
  private page: string;
  private pending = new Map<string, PageStats>();
  private events: TrackEvent[] = [];
  private switches = 0;
  private awaySince: number | null = null;
  private awayVia: 'tab' | 'app' = 'tab';
  private idleSince: number | null = null;

  constructor(now: number, page: string, visible = true, private idleMs = IDLE_MS, private maxGapMs = MAX_GAP_MS) {
    this.last = now;
    this.lastInput = now; // opening the dashboard is an action
    this.hidden = !visible;
    this.page = page;
    if (this.hidden) this.awaySince = now; // opened in a background tab: not a switch
    this.stat(page).v += 1;
    this.push({ t: 'open', at: now, page });
  }

  private stat(page: string) {
    let s = this.pending.get(page);
    if (!s) this.pending.set(page, (s = zero()));
    return s;
  }
  private push(e: TrackEvent) {
    this.events.push(e);
    if (this.events.length > MAX_EVENTS) this.events.splice(0, this.events.length - MAX_EVENTS);
  }
  private get away() {
    return this.hidden || this.blurred;
  }

  tick(now: number) {
    if (now <= this.last) return;
    const gap = now - this.last;
    const from = this.last;
    this.last = now;
    if (gap > this.maxGapMs) return;
    const s = this.stat(this.page);
    if (this.away) {
      s.b += gap;
      return;
    }
    const cutoff = this.lastInput + this.idleMs;
    const a = Math.max(0, Math.min(now, cutoff) - from);
    s.a += a;
    s.i += gap - a;
    if (now > cutoff && this.idleSince === null) this.idleSince = Math.max(cutoff, from);
  }

  // A note for the idle stretch that just ended (input came back, or the person switched away).
  private endIdle(now: number) {
    if (this.idleSince !== null && now > this.idleSince) this.push({ t: 'idle', at: this.idleSince, page: this.page, ms: now - this.idleSince });
    this.idleSince = null;
  }

  // Moves between on screen and away, with the switch count and the away note.
  private setAway(hidden: boolean, blurred: boolean, now: number) {
    this.tick(now);
    const before = this.away;
    if (hidden) this.awayVia = 'tab'; // a hidden tab is a tab switch (or a minimised window), whatever came first
    this.hidden = hidden;
    this.blurred = blurred;
    const after = this.away;
    if (!before && after) {
      this.endIdle(now);
      this.awaySince = now;
      this.awayVia = hidden ? 'tab' : 'app';
      this.switches += 1;
    } else if (before && !after) {
      if (this.awaySince !== null) this.push({ t: 'away', at: this.awaySince, page: this.page, ms: now - this.awaySince, via: this.awayVia });
      this.awaySince = null;
      this.lastInput = Math.max(this.lastInput, now); // coming back is an action
    }
  }

  input(now: number, kind: InputKind = 'move') {
    // Input on a window that lost focus (scrolling it on a second screen) means it is in use again.
    if (this.blurred && !this.hidden) this.setAway(false, false, now);
    this.tick(now);
    if (!this.away) this.endIdle(now);
    this.lastInput = Math.max(this.lastInput, now);
    const s = this.stat(this.page);
    if (kind === 'click') s.c += 1;
    else if (kind === 'scroll') {
      if (now - this.lastScroll > SCROLL_GAP_MS) s.s += 1;
      this.lastScroll = now;
    }
  }

  setVisible(visible: boolean, now: number) {
    this.setAway(!visible, this.blurred, now);
  }

  setFocused(focused: boolean, now: number) {
    this.setAway(this.hidden, !focused, now);
  }

  setPage(page: string, now: number) {
    if (page === this.page) return;
    this.tick(now);
    this.endIdle(now);
    this.page = page;
    this.lastInput = Math.max(this.lastInput, now); // opening a page is an action
    this.stat(page).v += 1;
    this.push({ t: 'page', at: now, page });
  }

  // The tab is closing: the away stretch still open is noted, then the close.
  close(now: number) {
    this.tick(now);
    if (this.awaySince !== null) this.push({ t: 'away', at: this.awaySince, page: this.page, ms: now - this.awaySince, via: this.awayVia });
    else this.endIdle(now);
    this.awaySince = null;
    this.push({ t: 'close', at: now, page: this.page });
  }

  // What was counted since the last take, and clears it. Null when there is little to send (less
  // than min ms of time, and no notes).
  take(now: number, min = 1000): Take | null {
    this.tick(now);
    const pages: Record<string, PageStats> = {};
    let time = 0;
    for (const [p, s] of this.pending) {
      const r = { a: Math.round(s.a), i: Math.round(s.i), b: Math.round(s.b), c: s.c, s: s.s, v: s.v };
      if (r.a || r.i || r.b || r.c || r.s || r.v) pages[p] = r;
      time += r.a + r.i + r.b;
    }
    if (time < min && !this.events.length) return null;
    const out: Take = { pages, events: this.events, switches: this.switches, now };
    this.pending.clear();
    this.events = [];
    this.switches = 0;
    return out;
  }

  // A heartbeat that could not be sent is kept for the next one.
  putBack(t: Take) {
    for (const [p, s] of Object.entries(t.pages)) {
      const x = this.stat(p);
      for (const k of Object.keys(s) as (keyof PageStats)[]) x[k] += s[k];
    }
    this.events = [...t.events, ...this.events].slice(-MAX_EVENTS);
    this.switches += t.switches;
  }
}

// ---------------------------------------------------------------------------------------------
// The server's side of a heartbeat.

export type Beat = { key: string; pages: Record<string, PageStats>; events: TrackEvent[]; switches: number; clientNow: number | null };
const KINDS: EventKind[] = ['open', 'page', 'away', 'idle', 'close'];
const pageKey = (p: unknown) => String(p ?? '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40) || 'other';
const int = (v: unknown, max: number) => Math.max(0, Math.min(Math.round(Number(v) || 0), max));

// A heartbeat body, checked: a tab key of letters, digits, - and _; up to 20 pages (sidebar keys)
// with active time capped at MAX_BEAT_MS and open time at MAX_OPEN_BEAT_MS in all; counts capped;
// up to MAX_EVENTS notes of known kinds. Null when there is nothing valid.
export function parseBeat(body: any): Beat | null {
  const key = String(body?.key || '');
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(key)) return null;
  const pages: Record<string, PageStats> = {};
  let active = 0;
  let open = 0;
  for (const [p, v] of Object.entries(body?.pages && typeof body.pages === 'object' ? body.pages : {}).slice(0, 20)) {
    const x: any = v || {};
    const a = int(x.a, MAX_BEAT_MS - active);
    active += a;
    open += a;
    const i = int(x.i, MAX_OPEN_BEAT_MS - open);
    open += i;
    const b = int(x.b, MAX_OPEN_BEAT_MS - open);
    open += b;
    const s: PageStats = { a, i, b, c: int(x.c, 5000), s: int(x.s, 5000), v: int(x.v, 500) };
    if (!(s.a || s.i || s.b || s.c || s.s || s.v)) continue;
    const page = pageKey(p);
    const cur = pages[page] || zero();
    for (const f of Object.keys(s) as (keyof PageStats)[]) cur[f] += s[f];
    pages[page] = cur;
  }
  const events: TrackEvent[] = [];
  for (const e of (Array.isArray(body?.events) ? body.events : []).slice(-MAX_EVENTS)) {
    if (!KINDS.includes(e?.t) || !Number.isFinite(Number(e?.at))) continue;
    const ev: TrackEvent = { t: e.t, at: Number(e.at), page: pageKey(e.page) };
    if (e.t === 'away' || e.t === 'idle') ev.ms = int(e.ms, 86400_000);
    if (e.t === 'away') ev.via = e.via === 'app' ? 'app' : 'tab';
    events.push(ev);
  }
  const switches = int(body?.switches, 500);
  const clientNow = Number.isFinite(Number(body?.now)) ? Number(body.now) : null;
  if (!open && !events.length && !switches && !Object.keys(pages).length) return null;
  return { key, pages, events, switches, clientNow };
}

export function sumOf(pages: Record<string, PageStats>) {
  const t = zero();
  for (const s of Object.values(pages)) for (const f of Object.keys(t) as (keyof PageStats)[]) t[f] += s[f];
  return t;
}

// How much of a heartbeat to credit: never more than the wall-clock time since the person's last
// credited heartbeat (from any tab), plus a little slack. lastMs 0 = the first one today.
export function creditFor(ms: number, lastMs: number, now: number, cap = MAX_BEAT_MS): number {
  if (!lastMs) return Math.max(0, Math.min(ms, cap));
  return Math.max(0, Math.min(ms, cap, now - lastMs + SLACK_MS));
}

// Splits a credit across the pages in proportion to their active time (when it was cut), in whole
// ms adding up exactly.
export function scaleActive(pages: Record<string, PageStats>, credit: number): Record<string, number> {
  const entries = Object.entries(pages).filter(([, s]) => s.a > 0);
  const total = entries.reduce((n, [, s]) => n + s.a, 0);
  const out: Record<string, number> = {};
  let given = 0;
  entries.forEach(([p, s], i) => {
    const v = credit >= total ? s.a : i === entries.length - 1 ? credit - given : Math.floor((s.a * credit) / total);
    given += v;
    if (v > 0) out[p] = v;
  });
  return out;
}

// Browser notes carry the browser's clock; they are moved onto the server's clock (the browser sent
// clientNow with them) and kept within the last two days.
export function serverTime(at: number, clientNow: number | null, now: number): number {
  const shifted = clientNow === null ? at : at + (now - clientNow);
  return Math.max(now - 2 * 86400_000, Math.min(now, shifted));
}

// Does this heartbeat continue the tab's last visit, or start a new one?
export function continuesSession(last: { day: string; last_at: string } | null, day: string, now: number): boolean {
  return !!last && last.day === day && now - msOf(last.last_at) <= SESSION_GAP_MS;
}

// 'Chrome on Windows' from the browser's user agent (no version, nothing that identifies the device).
export function deviceOf(ua: string | null | undefined): string {
  const u = String(ua || '');
  const browser = /Edg\//.test(u) ? 'Edge' : /OPR\//.test(u) ? 'Opera' : /Firefox\//.test(u) ? 'Firefox' : /Chrome\//.test(u) ? 'Chrome' : /Safari\//.test(u) ? 'Safari' : 'Browser';
  const os = /Windows/.test(u) ? 'Windows' : /Android/.test(u) ? 'Android' : /iPhone|iPad/.test(u) ? 'iPhone/iPad' : /Mac OS X/.test(u) ? 'Mac' : /Linux/.test(u) ? 'Linux' : 'unknown';
  return `${browser} on ${os}`;
}

// ---------------------------------------------------------------------------------------------
// The report.

const addDays = (day: string, n: number) => new Date(Date.parse(day + 'T00:00:00Z') + n * 86400_000).toISOString().slice(0, 10);
const isDay = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z'));
export { isDay };

// Today, this week (from Monday) and this month, in India time.
export function periods(now: number) {
  const today = istDayOf(now);
  const dow = new Date(today + 'T00:00:00Z').getUTCDay(); // 0 = Sunday
  const weekStart = addDays(today, -((dow + 6) % 7));
  const monthStart = today.slice(0, 8) + '01';
  return { today, weekStart, monthStart };
}

// The chosen range, checked: both ends YYYY-MM-DD, from <= to, at most 366 days. Defaults to this month.
export function rangeOf(from: unknown, to: unknown, now: number): { from: string; to: string } {
  const p = periods(now);
  let f = isDay(from) ? from : p.monthStart;
  let t = isDay(to) ? to : p.today;
  if (f > t) [f, t] = [t, f];
  if (Date.parse(t) - Date.parse(f) > 365 * 86400_000) f = addDays(t, -365);
  return { from: f, to: t };
}

export type DayRow = {
  email: string; day: string; active_ms: number; open_ms?: number; first_at: string | null; last_at: string | null;
  clicks?: number; scrolls?: number; views?: number; switches?: number;
};
export type PersonTime = {
  email: string;
  name: string;
  role: string | null;
  today_ms: number;
  week_ms: number;
  month_ms: number;
  range_ms: number; // active time in the range
  open_ms: number; // time a dashboard tab was open in the range (active + idle + background, not counted twice)
  away_ms: number; // open but not in use: idle on screen, or the person in another tab or app
  switches: number; // times they switched to another tab or app
  clicks: number;
  scrolls: number;
  views: number; // pages opened
  days_active: number; // days in the range with any active time
  first_at: string | null; // first activity in the range (UTC)
  last_at: string | null; // last activity in the range (UTC)
};

// Each person's time today, this week, this month and in the range, from the day rows. Everyone in
// `team` is listed (with 0), and anyone else with time in these days. Most time in range first.
export function summarize(rows: DayRow[], team: { email: string; name?: string | null; role?: string | null }[], range: { from: string; to: string }, now: number): PersonTime[] {
  const p = periods(now);
  const by = new Map<string, PersonTime>();
  const person = (email: string) => {
    const e = email.toLowerCase();
    let x = by.get(e);
    if (!x) {
      x = { email: e, name: e, role: null, today_ms: 0, week_ms: 0, month_ms: 0, range_ms: 0, open_ms: 0, away_ms: 0, switches: 0, clicks: 0, scrolls: 0, views: 0, days_active: 0, first_at: null, last_at: null };
      by.set(e, x);
    }
    return x;
  };
  for (const t of team) {
    const x = person(t.email);
    x.name = t.name || x.email;
    x.role = t.role || null;
  }
  for (const r of rows) {
    const x = person(r.email);
    const ms = r.active_ms || 0;
    if (r.day === p.today) x.today_ms += ms;
    if (r.day >= p.weekStart && r.day <= p.today) x.week_ms += ms;
    if (r.day >= p.monthStart && r.day <= p.today) x.month_ms += ms;
    if (r.day >= range.from && r.day <= range.to) {
      x.range_ms += ms;
      const open = Math.max(ms, r.open_ms || 0);
      x.open_ms += open;
      x.away_ms += open - ms;
      x.switches += r.switches || 0;
      x.clicks += r.clicks || 0;
      x.scrolls += r.scrolls || 0;
      x.views += r.views || 0;
      if (ms > 0) x.days_active += 1;
      if (r.first_at && (!x.first_at || r.first_at < x.first_at)) x.first_at = r.first_at;
      if (r.last_at && (!x.last_at || r.last_at > x.last_at)) x.last_at = r.last_at;
    }
  }
  return [...by.values()].sort((a, b) => b.range_ms - a.range_ms || b.month_ms - a.month_ms || a.name.localeCompare(b.name));
}

// The oldest and newest day the report needs: the range plus this month and this week.
export function daysNeeded(range: { from: string; to: string }, now: number) {
  const p = periods(now);
  return { lo: [range.from, p.monthStart, p.weekStart].sort()[0], hi: [range.to, p.today].sort()[1] };
}

// The Monday that starts the week of an IST day.
export function weekStartOf(day: string): string {
  const dow = new Date(day + 'T00:00:00Z').getUTCDay(); // 0 = Sunday
  return addDays(day, -((dow + 6) % 7));
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayLabel = (d: string) => `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;

export type PeriodDay = {
  day: string; active_ms: number; open_ms: number; first_at: string | null; last_at: string | null;
  clicks?: number; scrolls?: number; views?: number; switches?: number; sessions?: number;
};
export type PeriodRow = {
  key: string; // the week's Monday, or the month 'YYYY-MM'
  label: string; // '1 Dec - 7 Dec 2026', 'Dec 2026'
  active_ms: number; // time spent: active on the dashboard
  open_ms: number; // a dashboard tab was open
  away_ms: number; // open but not in use
  days_active: number;
  sessions: number; // visits
  clicks: number; scrolls: number; views: number; switches: number;
  first_at: string | null; last_at: string | null;
};

// One person's days added up by week (Monday to Sunday) or by calendar month, newest first.
export function rollUp(days: PeriodDay[], by: 'week' | 'month'): PeriodRow[] {
  const out = new Map<string, PeriodRow>();
  for (const d of days) {
    const key = by === 'week' ? weekStartOf(d.day) : d.day.slice(0, 7);
    let x = out.get(key);
    if (!x) {
      const label = by === 'week'
        ? `${dayLabel(key)} - ${dayLabel(addDays(key, 6))} ${addDays(key, 6).slice(0, 4)}`
        : `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
      x = { key, label, active_ms: 0, open_ms: 0, away_ms: 0, days_active: 0, sessions: 0, clicks: 0, scrolls: 0, views: 0, switches: 0, first_at: null, last_at: null };
      out.set(key, x);
    }
    const a = d.active_ms || 0;
    const open = Math.max(a, d.open_ms || 0);
    x.active_ms += a;
    x.open_ms += open;
    x.away_ms += open - a;
    if (a > 0) x.days_active += 1;
    x.sessions += d.sessions || 0;
    x.clicks += d.clicks || 0;
    x.scrolls += d.scrolls || 0;
    x.views += d.views || 0;
    x.switches += d.switches || 0;
    if (d.first_at && (!x.first_at || d.first_at < x.first_at)) x.first_at = d.first_at;
    if (d.last_at && (!x.last_at || d.last_at > x.last_at)) x.last_at = d.last_at;
  }
  return [...out.values()].sort((a, b) => (a.key < b.key ? 1 : -1));
}

// '2 h 05 m', '12 m 30 s', '45 s', '0 m'.
export function fmtDuration(ms: number): string {
  const s = Math.max(0, Math.round((ms || 0) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h) return `${h} h ${String(m).padStart(2, '0')} m`;
  if (m) return `${m} m ${String(s % 60).padStart(2, '0')} s`;
  return s ? `${s} s` : '0 m';
}

// One timeline note in words, for the admin page.
export function describeEvent(e: { kind: string; page?: string | null; ms?: number | null; via?: string | null }, label: (page: string) => string): string {
  const pg = label(e.page || 'other');
  switch (e.kind) {
    case 'open': return `Opened the dashboard (${pg})`;
    case 'page': return `Went to ${pg}`;
    case 'away': return `${e.via === 'app' ? 'Switched to another app' : 'Switched to another browser tab'} for ${fmtDuration(e.ms || 0)} (dashboard left open on ${pg})`;
    case 'idle': return `No activity for ${fmtDuration(e.ms || 0)} with the dashboard on screen (${pg})`;
    case 'close': return `Closed the dashboard tab (${pg})`;
    default: return e.kind;
  }
}
