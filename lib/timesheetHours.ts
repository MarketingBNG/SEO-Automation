// How many hours a person's day gets on the Zoho Projects timesheet, and what they were spent on.
//
//   1. Zoho People check-in to check-out sets the length of the day. Nothing is logged above it.
//   2. Activity watcher active time counts inside that, up to the day's length.
//   3. Google Calendar busy time inside check-in to check-out counts as online meetings (busy blocks only,
//      no meeting details), up to what the watcher did not already cover.
//   4. Whatever is left is physical meetings.
// The total logged is the check-in to check-out time; the split goes in the entry's note as hours only.
// With no complete Zoho People record for the day (not connected, not checked out) the day waits.
import type { Interval } from './googleCalendar';

// A Zoho People day longer than this is treated as a wrong record (forgotten check-out) and waits.
export const MAX_DAY_HOURS = 16;

export type DayInputs = {
  attendance: { start: number; end: number } | null; // Zoho People check-in / check-out (epoch ms)
  activeMs: number; // activity watcher active time for the day
  busy: Interval[] | null; // Google Calendar busy blocks; null = calendar not connected
};
export type DayHours = { hours: number; watcherH: number; meetingH: number | null; physicalH: number; note: string } | { wait: string };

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
  const dayMs = i.attendance.end - i.attendance.start;
  if (dayMs <= 0) return { wait: 'Zoho People check-out is not after check-in' };
  if (dayMs > MAX_DAY_HOURS * 3600000) return { wait: `Zoho People shows over ${MAX_DAY_HOURS}h (check-out missing?)` };
  const watcher = Math.min(Math.max(0, i.activeMs || 0), dayMs);
  const meetings = i.busy ? Math.min(busyWithin(i.busy, i.attendance.start, i.attendance.end), dayMs - watcher) : 0;
  const hours = r2(dayMs);
  const watcherH = r2(watcher);
  const meetingH = i.busy ? r2(meetings) : null;
  const physicalH = Math.max(0, Math.round((hours - watcherH - (meetingH || 0)) * 100) / 100);
  const note =
    `Attendance ${hhmm(i.attendance.start)}-${hhmm(i.attendance.end)} IST (${hours}h): ` +
    `activity watcher ${watcherH}h, ` +
    (meetingH === null ? 'online meetings n/a (calendar not connected), ' : `online meetings ${meetingH}h, `) +
    `physical meetings ${physicalH}h`;
  return { hours, watcherH, meetingH, physicalH, note };
}

// Live inputs for a person's IST day: Zoho People attendance, watcher active time, calendar busy blocks.
export async function loadDayInputs(email: string, day: string): Promise<DayInputs> {
  const who = email.toLowerCase();
  const { attendanceWindow } = await import('./zohoPeople');
  const attendance = await attendanceWindow(who, day);
  const prisma: any = (await import('./prisma')).default;
  const acts = await prisma.work_activity.findMany({ where: { email: who, day }, select: { active_ms: true } });
  const activeMs = acts.reduce((s: number, a: any) => s + (a.active_ms || 0), 0);
  let busy: Interval[] | null = null;
  if (attendance) {
    const { busyIntervals } = await import('./googleCalendar');
    busy = await busyIntervals(who, attendance.start, attendance.end);
  }
  return { attendance, activeMs, busy };
}

export async function dayHoursFor(email: string, day: string): Promise<DayHours> {
  return splitDay(await loadDayInputs(email, day));
}
