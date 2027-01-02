// Correct timesheet entries already posted. For each posted day it works out the hours with the current
// rule (lib/timesheetHours: watcher day plus outside meetings when 5-9h, otherwise balanced from Zoho People
// check-in/out, watcher, calendar and physical meetings) and, when asked to apply, changes that same Zoho
// entry in place: hours and note. Nothing is deleted or added.
//
// Admin only (the route checks). A dry run reads Zoho People, Google Calendar (busy times only) and the
// Zoho Projects entry, and writes nothing. Output is hours only: no meeting or calendar detail.
import prismaClient from './prisma';
import { projectForTeam } from './zohoProjects';
import type { DayHours } from './timesheetHours';
import type { FoundLog } from './zohoLogs';

const prisma: any = prismaClient;

export type BackfillDeps = {
  dayHours: (email: string, day: string, att: { first_at: any; last_at: any }) => Promise<DayHours>;
  findLog: (email: string, projectId: string, day: string) => Promise<FoundLog>;
  updateLog: (email: string, projectId: string, logId: string, day: string, hours: number, notes: string) => Promise<unknown>;
};

export type BackfillRow = {
  email: string;
  day: string;
  status: 'change' | 'same' | 'wait' | 'no-entry' | 'error' | 'updated';
  oldHours: number | null;
  newHours: number | null;
  watcherH?: number;
  meetingH?: number | null; // null = calendar not connected
  physicalH?: number;
  reason?: string;
};

export async function backfill(opts: { from: string; to: string; email?: string; apply?: boolean }, deps: BackfillDeps): Promise<{ rows: BackfillRow[]; summary: Record<string, number> }> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(opts.from) || !/^\d{4}-\d{2}-\d{2}$/.test(opts.to) || opts.from > opts.to) throw Object.assign(new Error('from and to must be YYYY-MM-DD, from on or before to.'), { status: 400 });
  const where: any = { day: { gte: opts.from, lte: opts.to }, logged_at: { not: null } };
  if (opts.email) where.email = opts.email.toLowerCase();
  const posted = await prisma.work_attendance.findMany({ where });
  // Days the watcher missed have no work_attendance row: they are known from the queue alone.
  const qWhere: any = { day: { gte: opts.from, lte: opts.to }, status: 'done' };
  if (opts.email) qWhere.email = opts.email.toLowerCase();
  const done = await prisma.timesheet_sync_queue.findMany({ where: qWhere, select: { email: true, day: true } });
  const have = new Set(posted.map((a: any) => `${a.email}|${a.day}`));
  const missed = done.filter((q: any) => !have.has(`${q.email}|${q.day}`)).map((q: any) => ({ email: q.email, day: q.day, first_at: null, last_at: null, zoho_log_id: null }));
  const days = [...posted, ...missed].sort((a: any, b: any) => (a.day + a.email < b.day + b.email ? -1 : 1));
  const rows: BackfillRow[] = [];
  for (const att of days) {
    const row: BackfillRow = { email: att.email, day: att.day, status: 'error', oldHours: null, newHours: null };
    try {
      const q = await prisma.timesheet_sync_queue.findUnique({ where: { email_day: { email: att.email, day: att.day } } });
      const member = await prisma.team_members.findUnique({ where: { email: att.email }, select: { team: true } });
      const projectId = q?.project_id || projectForTeam(member?.team);
      if (!projectId) { row.reason = 'no Zoho project for this person'; rows.push(row); continue; }
      const d = await deps.dayHours(att.email, att.day, att);
      if ('wait' in d) { row.status = 'wait'; row.reason = d.wait; rows.push(row); continue; }
      Object.assign(row, { newHours: d.hours, watcherH: d.watcherH, meetingH: d.meetingH, physicalH: d.physicalH });
      let logId: string | null = att.zoho_log_id || q?.zoho_log_id || null;
      // The hours really on the Zoho entry now: a balanced day was not posted with the watcher's span.
      const found = await deps.findLog(att.email, projectId, att.day);
      if ('logId' in found && (!logId || logId === found.logId)) { logId = found.logId; row.oldHours = found.hours; }
      if (!logId) { row.status = 'no-entry'; row.reason = 'none' in found ? found.none : 'the posted Zoho entry was not found'; rows.push(row); continue; }
      if (row.oldHours !== null && Math.abs(row.oldHours - d.hours) < 0.02) { row.status = 'same'; rows.push(row); continue; }
      row.status = 'change';
      if (opts.apply) {
        await deps.updateLog(att.email, projectId, logId, att.day, d.hours, `${d.note} (corrected)`);
        await prisma.work_attendance.updateMany({ where: { email: att.email, day: att.day }, data: { zoho_log_id: logId } });
        if (q) await prisma.timesheet_sync_queue.update({ where: { email_day: { email: att.email, day: att.day } }, data: { zoho_log_id: logId, note: `corrected to ${d.hours}h` } });
        row.status = 'updated';
      }
    } catch (e: any) {
      row.status = 'error';
      row.reason = String(e?.message || e).slice(0, 200);
    }
    rows.push(row);
  }
  const summary: Record<string, number> = {};
  for (const r of rows) summary[r.status] = (summary[r.status] || 0) + 1;
  return { rows, summary };
}
