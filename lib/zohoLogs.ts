// Pure reading of Zoho Projects time logs (no network, no database), used by lib/zohoProjects.

// The task logs in a Zoho response. Task calls answer { timelogs: { tasklogs: [...] } }; project-wide ones
// group them by day, { timelogs: { date: [{ tasklogs: [...] }] } }.
export function tasklogsOf(j: any): any[] {
  const t = j?.timelogs ?? j ?? {};
  const list = (v: any) => (Array.isArray(v) ? v : []);
  return [...list(t.tasklogs), ...list(t.date).flatMap((d: any) => list(d?.tasklogs))];
}

export const logId = (l: any): string => String(l?.id_string || l?.id || '');

// Hours on a log: Zoho gives whole `hours` with `minutes` beside them, and `total_minutes`.
export function logHours(l: any): number {
  const total = Number(l?.total_minutes);
  if (Number.isFinite(total) && total > 0) return Math.round((total / 60) * 100) / 100;
  const [h, m] = String(l?.hours ?? '0').split(':').map(Number);
  return Math.round(((h || 0) + (m || Number(l?.minutes) || 0) / 60) * 100) / 100;
}

// The IST day a log is for (the portal is on Asia/Kolkata).
export function logDay(l: any): string | null {
  const ms = Number(l?.log_date_long);
  return Number.isFinite(ms) && ms > 0 ? new Date(ms + 5.5 * 3600000).toISOString().slice(0, 10) : null;
}

export type FoundLog = { logId: string; hours: number } | { none: string };

// This app's entry for one person and day. The General task is shared by the whole team, so the owner must
// match: another person's entry is never picked. Entries without this app's note are the person's own.
export function pickWatcherLog(logs: any[], day: string, ownerId: string): FoundLog {
  const mine = logs.filter((l) => String(l?.owner_id || '') === ownerId);
  const onDay = mine.filter((l) => logDay(l) === day);
  const ours = onDay.filter((l) => /activity watcher/i.test(String(l?.notes || '')) && logId(l));
  if (ours.length === 1) return { logId: logId(ours[0]), hours: logHours(ours[0]) };
  if (ours.length > 1) return { none: `${ours.length} entries by this app on this day: check in Zoho` };
  return { none: `no entry by this app (task has ${logs.length} entries, ${mine.length} by this person, ${onDay.length} on this day)` };
}
