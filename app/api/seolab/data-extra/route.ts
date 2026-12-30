// SEO Lab: the admin's "Add 100 MB for today" button. Once a day (UTC day, which starts at 5:30 am IST) the admin can
// give today EXTRA_BUTTON_MB (100) more: on top of today's share while it is not used up yet, or on top of what was
// already used once it is (user, 30 Dec 2026: before, it was refused until the share ran out).
// The month cap and its 100 MB reserve still hold: the extra never goes past what is left of the month.
import { NextResponse } from 'next/server';
import { getMe } from '@/lib/auth';
import { addExtraToday, webshareBudget, EXTRA_BUTTON_MB } from '@/lib/openserp/webshareProxy';
import { methodNotAllowed } from '../../_lib/http';

export const runtime = 'nodejs';

export async function POST() {
  const me = await getMe();
  if (me?.role !== 'admin') return NextResponse.json({ error: 'Only the admin can add data for today.' }, { status: 403 });
  const before = await webshareBudget({ fresh: true }); // today's use right now, so the full 100 MB comes on top of it
  if (/monthly data cap/i.test(before.reason || '')) return NextResponse.json({ error: `This month's Webshare data is used up, so no extra can be added: ${before.reason}` }, { status: 400 });
  if (!before.ok && !/daily data cap/i.test(before.reason || '')) return NextResponse.json({ error: before.reason || 'Webshare data usage could not be read.' }, { status: 400 });
  // The 100 MB starts from the larger of today's share and what is used, so it is always 100 MB more than today had.
  const extra = await addExtraToday(me.email, Math.max(before.usedTodayBytes, before.todayAllowanceBytes));
  if (!extra.added) return NextResponse.json({ error: `${extra.mb} MB was already added today (the most for one day is ${EXTRA_BUTTON_MB} MB); the next share starts at 5:30 am IST.` }, { status: 409 });
  const after = await webshareBudget();
  if (!after.ok) return NextResponse.json({ error: `The extra was set to ${EXTRA_BUTTON_MB} MB for today, but today's use has already passed it: ${after.reason || 'still over the daily share'}.` }, { status: 409 });
  return NextResponse.json({ ok: true, addedMb: extra.addedMb, budget: { ok: after.ok, reason: after.reason, usedTodayMb: Math.round(after.usedTodayBytes / 1e5) / 10, todayMb: Math.round(after.todayAllowanceBytes / 1e5) / 10 } });
}
export { methodNotAllowed as GET, methodNotAllowed as PUT, methodNotAllowed as PATCH, methodNotAllowed as DELETE };
