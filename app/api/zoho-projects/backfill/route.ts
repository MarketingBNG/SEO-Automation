import { NextRequest, NextResponse } from 'next/server';
import { getMe } from '@/lib/auth';
import { backfill } from '@/lib/timesheetBackfill';
import { dayHoursFor } from '@/lib/timesheetHours';
import { findWatcherLog, updateLog } from '@/lib/zohoProjects';
import { methodNotAllowed } from '../../_lib/http';

export const runtime = 'nodejs';
export const maxDuration = 300;

// Admin only. Corrects timesheet entries already posted with the old rule (22-23h days).
//   { from: 'YYYY-MM-DD', to: 'YYYY-MM-DD', email?: '...', apply?: false }
// Without apply it is a dry run: old vs new hours per person and day, nothing written. With apply: true
// each changed day's Zoho entry is updated in place. Hours only; no calendar detail is returned.
export async function POST(req: NextRequest) {
  const me = await getMe();
  if (!me) return NextResponse.json({ error: 'Sign in first' }, { status: 401 });
  if (me.role !== 'admin') return NextResponse.json({ error: 'Only the admin can run the timesheet backfill.' }, { status: 403 });
  const body: any = (await req.json().catch(() => ({}))) || {};
  const from = String(body.from || '').trim();
  const to = String(body.to || '').trim();
  if (from && to && (Date.parse(to) - Date.parse(from)) / 86400000 > 62) return NextResponse.json({ error: 'At most 62 days per run.' }, { status: 400 });
  try {
    const out = await backfill({ from, to, email: body.email ? String(body.email) : undefined, apply: body.apply === true }, { dayHours: dayHoursFor, findLog: findWatcherLog, updateLog });
    return NextResponse.json({ apply: body.apply === true, ...out });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: e.status || 500 });
  }
}
export { methodNotAllowed as GET, methodNotAllowed as PUT, methodNotAllowed as PATCH, methodNotAllowed as DELETE };
