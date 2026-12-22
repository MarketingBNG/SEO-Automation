// SEO Lab: one keyword through the Surfer clone (OpenSerp terms from the top-ranking pages).
// Calls the clone read-only; engine choice, retries and caps are the clone's own business.
import { NextRequest, NextResponse } from 'next/server';
import { getTermsForKeyword } from '@/lib/openserp/terms';
import { usage } from '@/lib/openserp/guard';
import { methodNotAllowed } from '../../_lib/http';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const keyword = (req.nextUrl.searchParams.get('keyword') || '').trim();
  if (!keyword) return NextResponse.json({ error: 'keyword is required' }, { status: 400 });
  try {
    const result = await getTermsForKeyword(keyword, { region: 'IN' });
    return NextResponse.json({ ...result, usage: await usage().catch(() => null) });
  } catch (err: any) {
    return NextResponse.json({ error: err.message, usage: await usage().catch(() => null) }, { status: 500 });
  }
}
export { methodNotAllowed as POST, methodNotAllowed as PUT, methodNotAllowed as PATCH, methodNotAllowed as DELETE };
