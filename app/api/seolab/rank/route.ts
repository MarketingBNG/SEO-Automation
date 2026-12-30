// SEO Lab: one keyword through the SERPHouse clone (OpenSerp rank check, Google, top 30, India).
// Calls the clone read-only; all pacing/caps live in lib/openserp/guard.ts and are never overridden here.
// Besides the rank row it returns the SERP detail SerpHouse gives the blog pipeline (top pages,
// People Also Ask, AI Overview, related searches) from the same cached search - no extra budget.
// Results are also saved as DB snapshots (seolab_serp_snapshots): a snapshot from the same day (India time)
// answers without any search, so the daily run checks every keyword once a day and later clicks cost nothing.
// When a live check fails (data budget, captcha on every address, outage) the last good snapshot is kept and
// returned marked degraded; a failed check never overwrites good data.
import { NextRequest, NextResponse } from 'next/server';
import { checkRank } from '@/lib/openserp/rank';
import { usage } from '@/lib/openserp/guard';
import { searchAll, type Feature } from '@/lib/openserp/client';
import { isGoogleHost, cleanAiOverview } from '@/lib/openserp/adapters';
import { publicHost } from '@/lib/siteConnector';
import { getSerpSnapshot, saveSerpSnapshot } from '@/lib/seolab/serpStore';
import { finishWithin, PENDING } from '@/lib/seolab/longRequest';
import { methodNotAllowed } from '../../_lib/http';

export const runtime = 'nodejs';

// Google only, as production (SERPHouse is Google).
const ALLOWED_ENGINES = new Set(['google']);
const TTL_MS = 24 * 60 * 60 * 1000;
// Calendar day in India time: a snapshot from yesterday evening is not "today's" even if under 24 h old.
const istDay = (d: Date | string | number) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

// The SERP features of the (already cached) search, shaped like SerpHouse's live search result.
function serpDetail(r: { results: { rank: number; title: string; url: string; domain: string; snippet?: string; displayUrl?: string }[]; features?: Feature[] } | undefined) {
  if (!r) return null;
  const f = r.features || [];
  const of = (...types: string[]) => f.filter((x) => types.includes(x.type));
  const ai = of('ai_summary')[0];
  return {
    // displayUrl: Google's breadcrumb, kept so the terms clone can find the page behind an opaque /goto link.
    organic: r.results.slice(0, 10).map((x) => ({ position: x.rank, title: x.title, url: x.url, domain: x.domain, snippet: x.snippet || '', ...(x.displayUrl ? { displayUrl: x.displayUrl } : {}) })),
    peopleAlsoAsk: of('people_also_ask', 'related_questions')
      .flatMap((x) => (x.items || []).map((i) => ({ question: (i.title || '').trim(), answer: i.text || '' })))
      .filter((p) => p.question),
    relatedSearches: of('related_searches')
      .flatMap((x) => (x.items || []).map((i) => (i.title || i.text || '').trim()))
      .filter(Boolean),
    aiOverview: ai ? { text: ai.text || '', sources: (ai.links || []).map((l) => ({ title: l.title || '', url: l.url || '' })) } : null,
  };
}

// The AI answer without the page around it: the clone can take AI Mode's whole column, so Google's footer links
// (support, privacy, terms, legal) and button labels came in as "Cited sources" and text (29 Dec 2026). Applied when a
// result is saved and when an older save is served, so both look the same.
function tidyAi<T extends { aiOverview?: { text: string; sources: { title: string; url: string }[] } | null } | null | undefined>(d: T): T {
  if (!d?.aiOverview) return d;
  const text = cleanAiOverview(d.aiOverview.text || '').text;
  const sources = (d.aiOverview.sources || []).filter((x) => x.url && !isGoogleHost(x.url));
  return { ...d, aiOverview: text || sources.length ? { text, sources } : null };
}

export async function GET(req: NextRequest) {
  const keyword = (req.nextUrl.searchParams.get('keyword') || '').trim();
  const domain = (req.nextUrl.searchParams.get('domain') || '').trim() || publicHost();
  const rawEngines = (req.nextUrl.searchParams.get('engines') || '').trim();
  const retryMissing = req.nextUrl.searchParams.get('retry') === '1';
  const forceFresh = req.nextUrl.searchParams.get('refresh') === '1';

  const parsedEngines = rawEngines
    ? rawEngines
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter((s): s is 'google' => ALLOWED_ENGINES.has(s))
    : [];

  if (!keyword) return NextResponse.json({ error: 'keyword is required' }, { status: 400 });

  // DB-first: a fresh, non-degraded snapshot answers without touching the clone or the budget.
  const existing = await getSerpSnapshot(keyword, 'google', 'IN').catch(() => null);
  const isFresh = existing
    ? Date.now() - new Date(existing.fetchedAt).getTime() < TTL_MS && istDay(existing.fetchedAt) === istDay(Date.now())
    : false;
  if (!forceFresh && existing && isFresh && !existing.degraded) {
    return NextResponse.json({ row: existing.row, serp: tidyAi(existing.serp), usage: await usage().catch(() => null), cached: true, fetchedAt: existing.fetchedAt });
  }

  // The live check, as before. It can take minutes (a captcha, then a new home IP), longer than Cloudflare's 100 s,
  // so the page gets { pending: true } after 80 s and asks again; the same check carries on (lib/seolab/longRequest.ts).
  // The daily run (scripts/seolab-daily.ts) passes wait=1 and gets the result when it is done.
  const out = (body: any, init?: { status?: number }) => ({ body, status: init?.status ?? 200 });
  const run = async (): Promise<{ body: any; status: number }> => {
    try {
      const engines = parsedEngines.length ? parsedEngines : (['google'] as const);
      const rows = await checkRank(keyword, domain, {
        depth: 30,
        engines: [...engines],
        region: 'IN',
        retryMissing,
      });
      // Same query and depth as checkRank just used, so this is served from the cache (disk, or the client's
      // 5-minute memory): no second search, it only unlocks the SERP features for the UI.
      const serpRaw = await searchAll(keyword, { limit: rows[0]?.depth ?? 30, region: 'IN' }, [...engines]).catch(() => []);
      const best = serpRaw.find((x) => x.engine === 'google' && !x.error) || serpRaw.find((x) => !x.error);
      const row = rows[0] ?? null;
      const detail = tidyAi(serpDetail(best));

      // The live check failed but an earlier good result exists: keep it (not overwritten) and say why.
      if ((!row || row.error) && existing && !existing.degraded) {
        return out({
          row: existing.row,
          serp: existing.serp,
          usage: await usage().catch(() => null),
          cached: true,
          degraded: true,
          fetchedAt: existing.fetchedAt,
          warning: row?.error || 'live check failed; showing the last good result',
        });
      }

      if (row || detail) {
        await saveSerpSnapshot({
          keyword,
          engine: 'google',
          region: 'IN',
          row,
          serp: detail,
          degraded: !detail || !row || !!row.error,
          sourceEngine: best?.engine || engines[0],
          fetchedAt: new Date().toISOString(),
        }).catch(() => {});
      }

      return out({ row, serp: detail, usage: await usage().catch(() => null) });
    } catch (err: any) {
      // Live fetch failed: serve the last snapshot, clearly marked, instead of an error-only reply.
      if (existing) {
        return out({
          row: existing.row,
          serp: existing.serp,
          usage: await usage().catch(() => null),
          cached: true,
          degraded: true,
          fetchedAt: existing.fetchedAt,
          warning: err?.message || 'live fetch failed; served the last stored snapshot',
        });
      }
      return out({ error: err.message, usage: await usage().catch(() => null) }, { status: 500 });
    }
  };
  const r = req.nextUrl.searchParams.get('wait') === '1' ? { done: true as const, value: await run() } : await finishWithin(`rank:${req.nextUrl.searchParams.toString()}`, run);
  if (!r.done) return NextResponse.json(PENDING, { status: 202 });
  return NextResponse.json(r.value.body, { status: r.value.status });
}
export { methodNotAllowed as POST, methodNotAllowed as PUT, methodNotAllowed as PATCH, methodNotAllowed as DELETE };
