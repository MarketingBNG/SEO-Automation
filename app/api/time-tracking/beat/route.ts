import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getMe } from '@/lib/auth';
import { deviceOf, parseBeat } from '@/lib/timeTracking';
import { isTracked, recordBeat } from '@/lib/timeTrackingStore';
import { methodNotAllowed } from '../../_lib/http';

export const runtime = 'nodejs';

// Is the signed-in person tracked? The dashboard asks once when it opens and measures nothing unless
// the admin added them on the Time on dashboard page.
export async function GET() {
  const me = await getMe();
  if (!me) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  return NextResponse.json({ tracked: await isTracked(prisma, me.email) });
}

// The dashboard's time heartbeat (hooks/use-time-tracker.ts): { key, now, switches, pages: { <page>:
// { a, i, b, c, s, v } }, events: [...] }: what the open tab counted since its last heartbeat
// (active, idle and background ms; clicks, scrolls, pages opened; timeline notes). Sent with fetch
// or, when the tab is hidden or closed, navigator.sendBeacon (a text/plain body), so the body is read
// as text. Stored only for a tracked person; otherwise the answer is { tracked: false } and the tab
// stops measuring. A blocked person is counted too (proxy.ts, isPassiveWrite).
export async function POST(req: NextRequest) {
  const me = await getMe();
  if (!me) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  let body: any = null;
  try {
    body = JSON.parse(await req.text());
  } catch {}
  const beat = parseBeat(body);
  if (!beat) return NextResponse.json({ ok: true, tracked: await isTracked(prisma, me.email), credited: 0 });
  const r = await recordBeat(prisma, me.email, beat, { device: deviceOf(req.headers.get('user-agent')) });
  return NextResponse.json({ ok: true, ...r });
}
export { methodNotAllowed as PUT, methodNotAllowed as PATCH, methodNotAllowed as DELETE };
