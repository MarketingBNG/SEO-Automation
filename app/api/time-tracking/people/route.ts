import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getMe } from '@/lib/auth';
import { addTracked, removeTracked, trackingList } from '@/lib/timeTrackingStore';
import { methodNotAllowed } from '../../_lib/http';

export const runtime = 'nodejs';

// Who is tracked on the Time on dashboard page, for the admin only.
//   GET                       { people: tracked, others: the rest of the team (not admins) }
//   POST { email }            start tracking an enrolled employee by email (from their next dashboard visit)
//   DELETE ?email=<person>    stop tracking them (their recorded time stays in the report)
async function admin() {
  const me = await getMe();
  return me && me.role === 'admin' ? me : null;
}
const refused = () => NextResponse.json({ error: 'Only the admin can choose who is tracked.' }, { status: 403 });
const failed = (e: any) => NextResponse.json({ error: e?.message || 'Could not save' }, { status: e?.status || 500 });

export async function GET() {
  if (!(await admin())) return refused();
  return NextResponse.json(await trackingList(prisma));
}

export async function POST(req: NextRequest) {
  const me = await admin();
  if (!me) return refused();
  const body = await req.json().catch(() => ({}));
  try {
    const r = await addTracked(prisma, String(body?.email || ''), me.email);
    return NextResponse.json({ ...r, ...(await trackingList(prisma)) });
  } catch (e) {
    return failed(e);
  }
}

export async function DELETE(req: NextRequest) {
  if (!(await admin())) return refused();
  try {
    await removeTracked(prisma, req.nextUrl.searchParams.get('email') || '');
    return NextResponse.json({ ok: true, ...(await trackingList(prisma)) });
  } catch (e) {
    return failed(e);
  }
}
export { methodNotAllowed as PUT, methodNotAllowed as PATCH };
