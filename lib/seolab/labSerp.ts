// @ts-nocheck -- returns the untyped SerpHouse JSON shape the copied strategy code reads.
// SEO Lab: the SERPHouse stand-in for the lab's copy of the monthly strategy (lib/seolab/strategy/*).
// Same call and answer shape as lib/serphouse.ts liveSearch, so the copied code reads it unchanged:
//  1. the rank check's saved Google SERP (seolab_serp_snapshots) when it is recent enough
//     (LAB_STRATEGY_SERP_DAYS, default 7: a monthly strategy does not need today's page), so no proxy data is spent;
//  2. otherwise the OpenSerp SERPHouse clone, which searches only through Webshare IPs and stops when the
//     day's Webshare data share is used up (lib/openserp/client.ts). Nothing here changes that rule.
// A search that cannot run throws, and the copied strategy code turns it into "DATA MISSING", as production does.
// Nothing is written anywhere.
import { liveSearch as cloneSearch, isGoogleHost, cleanAiOverview } from '@/lib/openserp/adapters';
import { isEngineLink } from '@/lib/openserp/terms';
import { getSerpSnapshot } from './serpStore';

const REGION = { India: 'IN', 'United States': 'US' };

// Counts for the build summary: how many SERPs came from saved snapshots, how many were searched, how many failed.
export const serpStats = { saved: 0, live: 0, missing: 0, errors: [] as string[] };
export function resetSerpStats() {
  serpStats.saved = 0;
  serpStats.live = 0;
  serpStats.missing = 0;
  serpStats.errors = [];
}

const maxAgeMs = () => Math.max(1, Number(process.env.LAB_STRATEGY_SERP_DAYS) || 7) * 86400000;

// A saved snapshot in the SerpHouse liveSearch shape (the same conversion as lib/seolab/brief.ts savedIndiaSerp).
export async function savedSerp(keyword: string, region = 'IN', maxAge = maxAgeMs()) {
  const k = String(keyword || '').trim();
  const snap = (await getSerpSnapshot(k, 'google', region).catch(() => null)) || (await getSerpSnapshot(k.toLowerCase(), 'google', region).catch(() => null));
  const d = snap?.serp;
  if (!snap || snap.degraded || !d?.organic?.length || Date.now() - new Date(snap.fetchedAt).getTime() > maxAge) return null;
  return {
    savedAt: snap.fetchedAt,
    results: {
      results: {
        organic: d.organic.map((o) => {
          const link = isEngineLink(o.url) && o.domain ? o.domain : o.url;
          return { position: o.position, title: o.title, link, url: link, snippet: o.snippet, domain: o.domain };
        }),
        people_also_ask: (d.peopleAlsoAsk || []).map((q) => ({ question: q.question, answer: q.answer || '' })),
        related_search: (d.relatedSearches || []).map((t) => ({ title: t })),
        // Cleaned as a live search is: no page chrome in the text, no Google footer links as sources.
        ai_overview: d.aiOverview?.text && cleanAiOverview(d.aiOverview.text).text
          ? { contents: [{ snippet: cleanAiOverview(d.aiOverview.text).text }], references: (d.aiOverview.sources || []).filter((x) => x.url && !isGoogleHost(x.url)).map((x) => ({ link: x.url, title: x.title })) }
          : undefined,
      },
    },
  };
}

function withTimeout(promise, ms) {
  let t;
  const timer = new Promise((_, reject) => {
    t = setTimeout(() => reject(Object.assign(new Error(`search did not answer within ${Math.round(ms / 1000)}s`), { name: 'TimeoutError' })), ms);
  });
  return Promise.race([promise, timer]).finally(() => clearTimeout(t));
}

// Drop-in for lib/serphouse.ts liveSearch({ q, loc, timeoutMs }).
export async function labSerp({ q, loc = 'United States', timeoutMs = 120000 }: any) {
  const region = REGION[loc] || 'US';
  const saved = await savedSerp(q, region);
  if (saved) {
    serpStats.saved++;
    return saved;
  }
  try {
    const json = await withTimeout(cloneSearch({ q, loc }), timeoutMs);
    serpStats.live++;
    return json;
  } catch (e: any) {
    serpStats.missing++;
    const msg = String(e?.message || e);
    if (serpStats.errors.length < 5 && !serpStats.errors.includes(msg)) serpStats.errors.push(msg);
    throw e;
  }
}
