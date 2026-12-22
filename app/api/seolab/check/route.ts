// SEO Lab: checks a blog written in Claude.ai from a lab prompt and pasted back (lib/seolab/blogCheck.ts):
// content score on the clone's terms, production's writing rules and keyword panel, and the plagiarism check with
// lab Google results. POST { keyword, text, keywordPlan? }. No AI call and nothing written to the database.
import { NextResponse } from 'next/server';
import { checkLabBlog } from '@/lib/seolab/blogCheck';
import { methodNotAllowed } from '../../_lib/http';

export const runtime = 'nodejs';
export const maxDuration = 180;

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const keyword = String(body?.keyword || '').trim();
  const text = String(body?.text || '');
  if (!keyword) return NextResponse.json({ error: 'keyword is required' }, { status: 400 });
  if (!text.trim()) return NextResponse.json({ error: 'Paste the blog first.' }, { status: 400 });
  if (text.length > 400_000) return NextResponse.json({ error: 'The pasted text is too long (over 400,000 characters).' }, { status: 400 });
  try {
    return NextResponse.json(await checkLabBlog({ keyword, text, keywordPlan: body?.keywordPlan || null }));
  } catch (e: any) {
    return NextResponse.json({ error: String(e?.message || e) }, { status: 400 });
  }
}

export { methodNotAllowed as GET, methodNotAllowed as PUT, methodNotAllowed as PATCH, methodNotAllowed as DELETE };
