// SEO Lab: one keyword through the SERPHouse clone (OpenSerp rank check, Google, top 30, India).
// Calls the clone read-only; all pacing/caps live in lib/openserp/guard.ts and are never overridden here.
import { NextRequest, NextResponse } from 'next/server';
import { checkRank } from '@/lib/openserp/rank';
import { usage } from '@/lib/openserp/guard';
import { publicHost } from '@/lib/siteConnector';
import { methodNotAllowed } from '../../_lib/http';

export const runtime = 'nodejs';

const ALLOWED_ENGINES = new Set(['google', 'bing']);

export async function GET(req: NextRequest) {
  const keyword = (req.nextUrl.searchParams.get('keyword') || '').trim();
  const domain = (req.nextUrl.searchParams.get('domain') || '').trim() || publicHost();
  const rawEngines = (req.nextUrl.searchParams.get('engines') || '').trim();
  const retryMissing = req.nextUrl.searchParams.get('retry') === '1';

  const parsedEngines = rawEngines
    ? rawEngines
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter((s): s is 'google' | 'bing' => ALLOWED_ENGINES.has(s))
    : [];

  if (!keyword) return NextResponse.json({ error: 'keyword is required' }, { status: 400 });
  try {
    const rows = await checkRank(keyword, domain, {
      depth: 30,
      engines: parsedEngines.length ? parsedEngines : ['google'],
      region: 'IN',
      retryMissing,
    });
    return NextResponse.json({ row: rows[0] ?? null, usage: usage() });
  } catch (err: any) {
    return NextResponse.json({ error: err.message, usage: usage() }, { status: 500 });
  }
}
export { methodNotAllowed as POST, methodNotAllowed as PUT, methodNotAllowed as PATCH, methodNotAllowed as DELETE };