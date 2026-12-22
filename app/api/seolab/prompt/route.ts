// SEO Lab: production-style writer prompt for one keyword, built from the lab brief
// (SE Ranking real + SERPHouse/Surfer clones). Manual, one keyword per call; costs about
// 3 clone Google searches (guarded + 24h cached) and SE Ranking research quota. No AI call,
// nothing written: the prompt is returned as text for the person to paste into the writer.
import { NextResponse } from 'next/server';
import { buildLabWriterPrompt } from '@/lib/seolab/writerPrompt';
import { methodNotAllowed } from '../../_lib/http';

export const runtime = 'nodejs';
export const maxDuration = 300;

export async function GET(req: Request) {
  const url = new URL(req.url);
  const keyword = (url.searchParams.get('keyword') || '').trim();
  if (!keyword) return NextResponse.json({ error: 'keyword is required' }, { status: 400 });
  const notes = (url.searchParams.get('notes') || '').trim();
  // ?from=lab: the writer instructions name the lab strategy's month (pillars, planned topics) instead of the approved one.
  const from = url.searchParams.get('from') === 'lab' ? 'lab' : 'approved';
  try {
    const out = await buildLabWriterPrompt(keyword, notes, { from });
    return NextResponse.json(out);
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
export { methodNotAllowed as POST, methodNotAllowed as PUT, methodNotAllowed as PATCH, methodNotAllowed as DELETE };
