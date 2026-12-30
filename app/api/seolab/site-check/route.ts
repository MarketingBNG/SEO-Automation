// SEO Lab: does each keyword of the month already have a post or page on usaindiacfo.com (refresh), or does
// it need a new post with a distinct angle, or a new post (lib/seolab/siteMatch.ts, Claude Opus 5.5).
// GET: the check for the current keyword list, as it stands. POST: starts it in the background; once per
// keyword list on its own, a failed one again on its own (a few times, half an hour apart: autoRetryDue), and
// again at any time when the admin presses Recheck site ({ force: true }). The daily run starts it too.
import { NextRequest, NextResponse } from 'next/server';
import { getMe } from '@/lib/auth';
import { getSiteCheck, siteCheckKey, startSiteCheck } from '@/lib/seolab/siteMatch';
import { methodNotAllowed } from '../../_lib/http';

export const runtime = 'nodejs';

// The same keyword list, notes and strategy period the Prompts list shows (app/api/seolab/keywords).
async function currentList(): Promise<{ keywords: string[]; notes: Record<string, string>; period: string } | { error: string; status: number }> {
  const { GET } = await import('../keywords/route');
  const res = await GET();
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok || !Array.isArray(body.keywords)) return { error: body.error || 'The keyword list could not be read', status: res.status || 500 };
  return { keywords: body.keywords, notes: body.notes && typeof body.notes === 'object' ? body.notes : {}, period: String(body.period || '') };
}

export async function GET() {
  const list = await currentList();
  if ('error' in list) return NextResponse.json({ error: list.error }, { status: list.status });
  const check = await getSiteCheck(siteCheckKey(list.keywords, list.notes, list.period));
  return NextResponse.json({ check: check || { status: 'none', keywords: list.keywords } });
}

export async function POST(req: NextRequest) {
  const me = await getMe();
  if (!me) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  const body: any = await req.json().catch(() => ({}));
  const force = body?.force === true;
  if (force && me.role !== 'admin') return NextResponse.json({ error: 'Only the admin can run the site check again.' }, { status: 403 });
  const list = await currentList();
  if ('error' in list) return NextResponse.json({ error: list.error }, { status: list.status });
  if (!list.keywords.length) return NextResponse.json({ error: 'No keywords this month.' }, { status: 404 });
  const check = await startSiteCheck(list.keywords, list.notes, list.period, { force, by: me.email });
  return NextResponse.json({ check });
}

export { methodNotAllowed as PUT, methodNotAllowed as PATCH, methodNotAllowed as DELETE };
