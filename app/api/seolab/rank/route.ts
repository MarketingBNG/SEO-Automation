// SEO Lab: one keyword through the SERPHouse clone (OpenSerp rank check, Google, top 30, India).
// Calls the clone read-only; all pacing/caps live in lib/openserp/guard.ts and are never overridden here.
// Besides the rank row it returns the SERP detail SerpHouse gives the blog pipeline (top pages,
// People Also Ask, AI Overview, related searches) from the same cached search - no extra budget.
import { NextRequest, NextResponse } from 'next/server';
import { checkRank } from '@/lib/openserp/rank';
import { usage } from '@/lib/openserp/guard';
import { searchAll, type Feature } from '@/lib/openserp/client';
import { publicHost } from '@/lib/siteConnector';
import { methodNotAllowed } from '../../_lib/http';

export const runtime = 'nodejs';

const ALLOWED_ENGINES = new Set(['google', 'bing']);

// The SERP features of the (already cached) search, shaped like SerpHouse's live search result.
function serpDetail(r: { results: { rank: number; title: string; url: string; domain: string; snippet?: string }[]; features?: Feature[] } | undefined) {
  if (!r) return null;
  const f = r.features || [];
  const of = (...types: string[]) => f.filter((x) => types.includes(x.type));
  const ai = of('ai_summary')[0];
  return {
    organic: r.results.slice(0, 10).map((x) => ({ position: x.rank, title: x.title, url: x.url, domain: x.domain, snippet: x.snippet || '' })),
    peopleAlsoAsk: of('people_also_ask', 'related_questions')
      .flatMap((x) => (x.items || []).map((i) => ({ question: (i.title || '').trim(), answer: i.text || '' })))
      .filter((p) => p.question),
    relatedSearches: of('related_searches')
      .flatMap((x) => (x.items || []).map((i) => (i.title || i.text || '').trim()))
      .filter(Boolean),
    aiOverview: ai ? { text: ai.text || '', sources: (ai.links || []).map((l) => ({ title: l.title || '', url: l.url || '' })) } : null,
  };
}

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
    const engines = parsedEngines.length ? parsedEngines : (['google'] as const);
    const rows = await checkRank(keyword, domain, {
      depth: 30,
      engines: [...engines],
      region: 'IN',
      retryMissing,
    });
    // Same query and options as checkRank just used, so this is served from the 24h disk cache
    // (no second paid-equivalent search); it only unlocks the SERP features for the UI.
    const serpRaw = await searchAll(keyword, { limit: 30, region: 'IN' }, [...engines]).catch(() => []);
    const google = serpRaw.find((x) => x.engine === 'google' && !x.error) || serpRaw.find((x) => !x.error);
    return NextResponse.json({ row: rows[0] ?? null, serp: serpDetail(google), usage: usage() });
  } catch (err: any) {
    return NextResponse.json({ error: err.message, usage: usage() }, { status: 500 });
  }
}
export { methodNotAllowed as POST, methodNotAllowed as PUT, methodNotAllowed as PATCH, methodNotAllowed as DELETE };
