// SEO Lab: the refresh button next to a keyword's volume box (admin). Fetches the latest SE Ranking search volume
// (US, India), keyword difficulty and US cost per click for that one keyword, even when an answer is kept
// (lib/seolab/volume.ts). 200 credits a press (SE Ranking charges per request); the monthly cap holds.
import { NextRequest, NextResponse } from 'next/server';
import { getMe } from '@/lib/auth';
import { refreshKeywordVolume } from '@/lib/seolab/volume';
import { methodNotAllowed } from '../../_lib/http';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const me = await getMe();
  if (me?.role !== 'admin') return NextResponse.json({ error: 'Only the admin can fetch the latest volume.' }, { status: 403 });
  const body: any = await req.json().catch(() => ({}));
  const keyword = String(body?.keyword || '').trim();
  if (!keyword || keyword.length > 200) return NextResponse.json({ error: 'Give one keyword.' }, { status: 400 });
  try {
    const { run, metric } = await refreshKeywordVolume(keyword);
    if (run.stopped) return NextResponse.json({ error: `Not fetched: ${run.stopped}. The cap is the settings key lab_volume_monthly_cap.` }, { status: 409 });
    return NextResponse.json({ ok: true, keyword, metric, credits: run.credits, spentThisMonth: run.spentThisMonth, cap: run.cap });
  } catch (e: any) {
    return NextResponse.json({ error: `SE Ranking did not answer: ${String(e?.message || e).slice(0, 300)}` }, { status: 502 });
  }
}

export { methodNotAllowed as GET, methodNotAllowed as PUT, methodNotAllowed as PATCH, methodNotAllowed as DELETE };
