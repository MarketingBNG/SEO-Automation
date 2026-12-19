// SEO Lab: the tracked keyword list from SE Ranking (Project API, quota-free, no credits spent).
// Lets the tab load the same keywords the file upload would carry, without a file.
import { NextResponse } from 'next/server';
import { listSites, listProjectKeywords } from '@/lib/seranking';
import { methodNotAllowed } from '../../_lib/http';

export const runtime = 'nodejs';

export async function GET() {
  try {
    const sites: any = await listSites();
    if (!sites?.length) return NextResponse.json({ error: 'No SE Ranking project found' }, { status: 404 });
    const keywords = await listProjectKeywords(sites[0].id);
    return NextResponse.json({ keywords: [...new Set(keywords.map((k) => k.toLowerCase().trim()).filter(Boolean))] });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
export { methodNotAllowed as POST, methodNotAllowed as PUT, methodNotAllowed as PATCH, methodNotAllowed as DELETE };
