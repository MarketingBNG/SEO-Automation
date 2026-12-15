import { NextResponse } from 'next/server';
import { getMe } from '@/lib/auth';
import { isConnected } from '@/lib/googleCalendar';
import { methodNotAllowed } from '../../_lib/http';

export const runtime = 'nodejs';

// Whether the signed-in person has connected their Google Calendar. Only connected / not connected:
// no meeting, time or calendar detail is returned to anyone.
export async function GET() {
  const me = await getMe();
  if (!me) return NextResponse.json({ error: 'Sign in first' }, { status: 401 });
  return NextResponse.json({ connected: await isConnected(me.email) });
}
export { methodNotAllowed as POST, methodNotAllowed as PUT, methodNotAllowed as PATCH, methodNotAllowed as DELETE };
