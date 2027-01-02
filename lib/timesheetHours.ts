// How many hours a person's day gets on the Zoho Projects timesheet.
//
// Normal flow (unchanged): the activity watcher's day, first to last report, PLUS Google Calendar meeting
// time outside it (busy blocks only, no details; a meeting inside the laptop time is not counted twice).
// If that total is between NORMAL_MIN and NORMAL_MAX hours, it is logged as it is.
//
// Abnormal day (under NORMAL_MIN or over NORMAL_MAX, e.g. 22-23h from a laptop left on overnight): it is
// balanced from Zoho People instead:
//   1. Zoho People check-in to check-out sets the length of the day.
//   2. Activity watcher active time counts inside that.
//   3. Google Calendar busy time inside check-in to check-out counts as online meetings.
//   4. Whatever is left is physical meetings.
//   5. Work after check-out counts by the normal rule: the day then ends at the last watcher activity.
//   6. Google Calendar meetings before check-in or after the day's end are added, as on a normal day. A
//      block over MAX_OUTSIDE_BLOCK_HOURS (leave, an all-day event) is not taken for a meeting.
//   The hours are the real times, never rounded to a fixed figure.
// A day the watcher missed completely (not running) is balanced the same way.
// With no complete Zoho People record for an abnormal day (not connected, not checked out) it waits.
import type { Interval } from './googleCalendar';

// A Zoho People day longer than this is treated as a wrong record (forgotten check-out) and waits.
export const MAX_DAY_HOURS = 16;

// The normal range for a day (watcher span plus outside meetings), inclusive.
export const NORMAL_MIN = 5;
export const NORMAL_MAX = 9;

// On a balanced day, a busy block outside check-in to check-out longer than this is not a meeting.
export const MAX_OUTSIDE_BLOCK_HOURS = 4;

export type DayInputs = {
  attendance: { start: number; end: number } | null; // Zoho People check-in / check-out (epoch ms)
  activeMs: number; // activity watcher active time for the day
  busy: Interval[] | null; // Google Calendar busy blocks; null = calendar not connected
  lastActive?: number | null; // last watcher activity of the day (epoch ms)
};
export type DayHours = { hours: number; watcherH: number; meetingH: number | null; physicalH: number; note: string; mode?: 'normal' | 'balanced' } | { wait: string };

const r2 = (ms: number) => Math.round((ms / 3600000) * 100) / 100;
const hhmm = (ms: number) => new Date(ms + 5.5 * 3600000).toISOString().slice(11, 16);

// Total busy time inside [start, end], overlapping blocks counted once.
export function busyWithin(busy: Interval[], start: number, end: number): number {
  const clipped = busy
    .map((b) => ({ start: Math.max(b.start, start), end: Math.min(b.end, end) }))
    .filter((b) => b.end > b.start)
    .sort((a, b) => a.start - b.start);
  let total = 0;
  let curS = -1;
  let curE = -1;
  for (const b of clipped) {
    if (b.start > curE) {
      if (curE > curS) total += curE - curS;
      curS = b.start;
      curE = b.end;
    } else curE = Math.max(curE, b.end);
  }
  if (curE > curS) total += curE - curS;
  return total;
}

// Pure: the day's hours and split from its inputs. Tested without Zoho, Google or a database.
export function splitDay(i: DayInputs): DayHours {
  if (!i.attendance) return { wait: 'waiting for Zoho People check-in and check-out' };
  const attMs = i.attendance.end - i.attendance.start;
  if (attMs <= 0) return { wait: 'Zoho People check-out is not after check-in' };
  if (attMs > MAX_DAY_HOURS * 3600000) return { wait: `Zoho People shows over ${MAX_DAY_HOURS}h (check-out missing?)` };
  const active = Math.max(0, i.activeMs || 0);
  const late = i.lastActive ? Math.max(0, i.lastActive - i.attendance.end) : 0;
  // Meetings outside the attendance and the laptop time after it, each minute counted once.
  const from = i.attendance.start;
  const to = i.attendance.end + late;
  const blocks = (i.busy || []).filter((b) => b.end - b.start <= MAX_OUTSIDE_BLOCK_HOURS * 3600000);
  const outside = busyWithin(blocks, -Infinity, Infinity) - busyWithin(blocks, from, to);
  const dayMs = attMs + late + outside;
  // The split explains check-in to check-out only; time after check-out is never called a physical meeting.
  const watcher = Math.min(active, attMs);
  const meetings = i.busy ? Math.min(busyWithin(i.busy, i.attendance.start, i.attendance.end), attMs - watcher) : 0;
  const hours = r2(dayMs);
  const watcherH = r2(watcher);
  const insideH = r2(meetings);
  const meetingH = i.busy ? r2(meetings + outside) : null;
  const physicalH = Math.max(0, Math.round((r2(attMs) - watcherH - insideH) * 100) / 100);
  const extra =
    (r2(late) > 0 ? ` + ${r2(late)}h after check-out (last activity ${hhmm(i.lastActive as number)})` : '') +
    (r2(outside) > 0 ? ` + ${r2(outside)}h online meetings outside it` : '');
  const note =
    `Attendance ${hhmm(i.attendance.start)}-${hhmm(i.attendance.end)} IST (${r2(attMs)}h)${extra ? `${extra} = ${hours}h` : ''}: ` +
    `activity watcher ${watcherH}h, ` +
    (meetingH === null ? 'online meetings n/a (calendar not connected), ' : `online meetings ${insideH}h, `) +
    `physical meetings ${physicalH}h`;
  return { hours, watcherH, meetingH, physicalH, note };
}

// Pure: the normal-flow total for a day: the watcher span plus calendar busy time outside it.
export function normalDay(span: { start: number; end: number } | null, busy: Interval[] | null, dayStart: number, dayEnd: number) {
  const spanMs = span && span.end > span.start ? span.end - span.start : 0;
  const meetingsAll = busy ? busyWithin(busy, dayStart, dayEnd) : 0;
  const meetingsInside = busy && span ? busyWithin(busy, span.start, span.end) : 0;
  const outside = Math.max(0, meetingsAll - meetingsInside);
  return { spanH: r2(spanMs), outsideH: r2(outside), meetingsH: r2(meetingsAll), hours: r2(spanMs + outside) };
}

// Pure: the whole decision for a day. `attendance` is only needed when the day is abnormal.
export function decideDay(i: {
  span: { start: number; end: number } | null;
  busyDay: Interval[] | null; // calendar busy blocks for the IST day; null = calendar not connected
  dayStart: number;
  dayEnd: number;
  activeMs: number;
  attendance?: { start: number; end: number } | null;
}): DayHours | { needsAttendance: true; normalH: number } {
  const n = normalDay(i.span, i.busyDay, i.dayStart, i.dayEnd);
  // With no watcher time at all the day is never "normal": calendar blocks alone do not prove a working day.
  if (n.spanH > 0 && n.hours >= NORMAL_MIN && n.hours <= NORMAL_MAX) {
    const laptop = i.span ? `${hhmm(i.span.start)}-${hhmm(i.span.end)} IST` : '';
    const note =
      `Recorded by the activity watcher: laptop ${laptop} (${n.spanH}h)` +
      (i.busyDay === null ? '' : `, online meetings ${n.meetingsH}h (${n.outsideH}h of it outside laptop time, added)`);
    return { hours: n.hours, watcherH: n.spanH, meetingH: i.busyDay === null ? null : n.outsideH, physicalH: 0, note, mode: 'normal' };
  }
  if (i.attendance === undefined) return { needsAttendance: true, normalH: n.hours };
  const d = splitDay({ attendance: i.attendance, activeMs: i.activeMs, busy: i.busyDay, lastActive: i.span?.end });
  if ('wait' in d) return { wait: `${n.hours}h is outside ${NORMAL_MIN}-${NORMAL_MAX}h; ${d.wait}` };
  return { ...d, note: `Balanced (watcher day was ${n.hours}h): ${d.note}`, mode: 'balanced' };
}

const parseUtc = (s: any): number | null => {
  const t = Date.parse(String(s || '').replace(' ', 'T') + 'Z');
  return Number.isFinite(t) ? t : null;
};

// Live: the day's hours for a person. att = the work_attendance row (first_at / last_at, UTC text).
export async function dayHoursFor(email: string, day: string, att: { first_at: any; last_at: any }): Promise<DayHours> {
  const who = email.toLowerCase();
  const a = parseUtc(att.first_at);
  const b = parseUtc(att.last_at);
  const span = a !== null && b !== null && b > a ? { start: a, end: b } : null;
  const dayStart = Date.parse(`${day}T00:00:00+05:30`);
  const dayEnd = dayStart + 86400000;
  const { busyIntervals } = await import('./googleCalendar');
  // A calendar that cannot be read counts as not connected (meetings unknown), not as a failed day.
  const busyDay = await busyIntervals(who, dayStart, dayEnd).catch(() => null);
  const prisma: any = (await import('./prisma')).default;
  const acts = await prisma.work_activity.findMany({ where: { email: who, day }, select: { active_ms: true } });
  const activeMs = acts.reduce((s: number, x: any) => s + (x.active_ms || 0), 0);
  const first = decideDay({ span, busyDay, dayStart, dayEnd, activeMs });
  if (!('needsAttendance' in first)) return first;
  const { attendanceWindow } = await import('./zohoPeople');
  const attendance = await attendanceWindow(who, day);
  return decideDay({ span, busyDay, dayStart, dayEnd, activeMs, attendance }) as DayHours;
}
