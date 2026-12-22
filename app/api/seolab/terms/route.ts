// SEO Lab: one keyword through the Surfer clone (OpenSerp terms from the top-ranking pages).
// Calls the clone read-only; engine choice, retries and caps are the clone's own business.
import { NextRequest, NextResponse } from 'next/server';
import { getTermsForKeyword } from '@/lib/openserp/terms';
import { usage } from '@/lib/openserp/guard';
import { finishWithin, PENDING } from '@/lib/seolab/longRequest';
import { methodNotAllowed } from '../../_lib/http';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const keyword = (req.nextUrl.searchParams.get('keyword') || '').trim();
  if (!keyword) return NextResponse.json({ error: 'keyword is required' }, { status: 400 });
  // Reading the top pages can take longer than Cloudflare's 100 s: after 80 s the page gets { pending: true } and asks
  // again, and the same work carries on (lib/seolab/longRequest.ts). The daily run passes wait=1.
  const run = async (): Promise<{ body: any; status: number }> => {
    try {
      const result = await getTermsForKeyword(keyword, { region: 'IN' });
      return { body: { ...result, usage: await usage().catch(() => null) }, status: 200 };
    } catch (err: any) {
      return { body: { error: err.message, usage: await usage().catch(() => null) }, status: 500 };
    }
  };
  const r = req.nextUrl.searchParams.get('wait') === '1' ? { done: true as const, value: await run() } : await finishWithin(`terms:${keyword}`, run);
  if (!r.done) return NextResponse.json(PENDING, { status: 202 });
  return NextResponse.json(r.value.body, { status: r.value.status });
}
export { methodNotAllowed as POST, methodNotAllowed as PUT, methodNotAllowed as PATCH, methodNotAllowed as DELETE };
