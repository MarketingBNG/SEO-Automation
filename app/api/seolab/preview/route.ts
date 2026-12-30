// SEO Lab: the SEO / AEO / GEO / SXO boxes for one keyword from data already saved (Google results, SE Ranking
// answers, kept coverage terms), shown when the keyword is opened before its prompt is built. No Google search, no
// SE Ranking research call, no page read and no AI call: it never starts a prompt job (lib/seolab/writerPrompt.ts).
import { NextResponse } from 'next/server';
import { labSectionsFromSaved } from '@/lib/seolab/writerPrompt';
import { methodNotAllowed } from '../../_lib/http';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function GET(req: Request) {
  const url = new URL(req.url);
  const keyword = (url.searchParams.get('keyword') || '').trim();
  if (!keyword) return NextResponse.json({ error: 'keyword is required' }, { status: 400 });
  const notes = (url.searchParams.get('notes') || '').trim();
  try {
    return NextResponse.json(await labSectionsFromSaved(keyword, notes));
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
export { methodNotAllowed as POST, methodNotAllowed as PUT, methodNotAllowed as PATCH, methodNotAllowed as DELETE };
