import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getMe } from '@/lib/auth';
import { personTime, personTimeline, timeReport } from '@/lib/timeTrackingStore';
import { methodNotAllowed } from '../_lib/http';

export const runtime = 'nodejs';

// Time on the dashboard, for the admin only (Time on dashboard page).
//   ?from=YYYY-MM-DD&to=YYYY-MM-DD              everyone: today, this week, this month and the range
//   ?email=<person>&from=...&to=...             one person: by day, week, month and page, and each visit
//   ?email=<person>&day=YYYY-MM-DD&timeline=1    one person's timeline that day (pages, switches, idle)
// Days are India time. The range defaults to this month.
export async function GET(req: NextRequest) {
  const me = await getMe();
  if (!me || me.role !== 'admin') return NextResponse.json({ error: 'Only the admin can see time on the dashboard.' }, { status: 403 });
  const sp = req.nextUrl.searchParams;
  const q = { from: sp.get('from'), to: sp.get('to') };
  const email = (sp.get('email') || '').trim();
  if (email && sp.get('timeline')) return NextResponse.json(await personTimeline(prisma, email, sp.get('day')));
  return NextResponse.json(email ? await personTime(prisma, email, q) : await timeReport(prisma, q));
}
export { methodNotAllowed as POST, methodNotAllowed as PUT, methodNotAllowed as PATCH, methodNotAllowed as DELETE };
