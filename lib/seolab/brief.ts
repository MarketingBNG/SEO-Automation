// @ts-nocheck -- mirrors lib/researchBrief.ts (untyped port), same shapes, different suppliers.
// SEO Lab: the pre-writing brief, built in parallel to production's gatherBrief but with the
// in-house clones where the paid tool is being replaced:
//   - SERP (US + India):  OpenSerp SERPHouse clone  (production: paid SERPHouse)
//   - Coverage terms:     OpenSerp Surfer clone     (production: paid Surfer)
//   - Keyword research + tracked keywords: SE Ranking, the real API (SE Ranking stays)
//   - Search Console + internal links: same free sources as production
// Production lib/researchBrief.ts is imported for formatting only and is never modified.
import { researchKeywords, listSites, getSiteRankings } from '@/lib/seranking';
import { liveSearch, getTermsForKeyword } from '@/lib/openserp/adapters';
import { cleanAiOverview } from '@/lib/openserp/aiOverview';
import { isEngineLink } from '@/lib/openserp/terms';
import { querySearchAnalytics, comparisonRanges } from '@/lib/searchConsole';
import { searchPosts } from '@/lib/site';
import { formatBrief, peopleAlsoAsk } from '@/lib/researchBrief';
import { narrowCloneTerms } from './termSelect';
import { pickLinkCandidates } from './linkPick';
import { getSerpSnapshot } from './serpStore';

// The rank check's saved Google India SERP (seolab_serp_snapshots), in the clone's liveSearch shape (the
// same shape SerpHouse gives production). Used when a live search cannot run (data budget, captchas), so
// the brief still has the top pages, titles, People Also Ask and AI Overview without spending proxy data.
async function savedIndiaSerp(keyword) {
  const snap = await getSerpSnapshot(keyword, 'google', 'IN').catch(() => null);
  const d = snap?.serp;
  if (!snap || snap.degraded || !d?.organic?.length || Date.now() - new Date(snap.fetchedAt).getTime() > 24 * 3600000) return null;
  return {
    savedAt: snap.fetchedAt,
    results: {
      results: {
        organic: d.organic.map((o) => { const link = isEngineLink(o.url) && o.domain ? o.domain : o.url; return { position: o.position, title: o.title, link, url: link, snippet: o.snippet, domain: o.domain }; }),
        people_also_ask: (d.peopleAlsoAsk || []).map((q) => ({ question: q.question, answer: q.answer || '' })),
        related_search: (d.relatedSearches || []).map((t) => ({ title: t })),
        // Cleaned the same way as a live search (the copy was saved raw: source chips, feedback row, doubled names).
        ai_overview: (() => {
          const c = d.aiOverview?.text ? cleanAiOverview(d.aiOverview.text) : null;
          if (!c?.text) return undefined;
          const refs = (d.aiOverview.sources || []).map((x) => ({ link: x.url, title: x.title }));
          return { contents: [{ snippet: c.text }], references: [...refs, ...c.sources.filter((s) => !refs.some((r) => String(r.title || '').toLowerCase() === s.toLowerCase())).map((title) => ({ link: '', title }))] };
        })(),
      },
    },
  };
}

const SAVED_HOURS = 7 * 24;

function withTimeout(promise, ms, label) {
  let timer: any;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function decode(str) {
  return String(str || '')
    .replace(/&#8212;|&#8211;/g, '-')
    .replace(/&#038;|&amp;/g, '&')
    .replace(/&#8217;/g, "'")
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&middot;/g, '·')
    .replace(/&quot;/g, '"');
}

const STOPWORDS = new Set(['a', 'an', 'the', 'and', 'or', 'for', 'to', 'of', 'in', 'on', 'with', 'from', 'your', 'how', 'what', 'is', 'are', 'vs', 'best']);

function distinctiveTerms(keyword) {
  return keyword
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w));
}

// Same task list and timeouts as production gatherBrief; `only` limits the run to some sources.
// Differences: serp/serpIndia and surfer come from the clones, and nothing is written anywhere
// (production records PAA questions into the question bank; the lab run is read-only).
export async function gatherLabBrief(keyword, { includeSurfer = true, only }: any = {}) {
  const brief: any = {
    keyword,
    notes: [],
    suppliers: { serp: 'openserp-clone', serpIndia: 'openserp-clone', surfer: 'openserp-clone', keywordData: 'seranking', tracked: 'seranking', ownRankings: 'search-console', internalLinks: 'site' },
  };
  const terms = distinctiveTerms(keyword);

  const tasks = {
    // One after the other: SE Ranking tends to stall when two research calls run at once.
    keywordData: async () => {
      const related = await researchKeywords('related', keyword, { limit: 15 });
      const questions = await researchKeywords('questions', keyword, { limit: 12 }).catch(() => []);
      const similar = await researchKeywords('similar', keyword, { limit: 15 }).catch(() => []);
      const longtail = await researchKeywords('longtail', keyword, { limit: 15 }).catch(() => []);
      return { related, questions, similar, longtail };
    },
    // The live search has its own limit inside the task's, so a saved copy is still used when the search runs out of
    // time (the outer timer used to fire first, and the fallback never ran). Saved copies, newest kind first: the rank
    // check's India snapshot (under 24 h), then the lab's last good answer for the same search (up to 7 days), labelled
    // with its date in the prompt. No search is made for them.
    serp: async () => {
      try {
        return await withTimeout(liveSearch({ q: keyword, loc: 'United States' }), 150000, 'serp live search');
      } catch (e) {
        const saved = await liveSearch({ q: keyword, loc: 'United States', savedHours: SAVED_HOURS }).catch(() => null);
        if (saved) return saved;
        throw e;
      }
    },
    serpIndia: async () => {
      try {
        return await withTimeout(liveSearch({ q: keyword, loc: 'India', device: 'mobile' }), 150000, 'serpIndia live search');
      } catch (e) {
        const saved = (await savedIndiaSerp(keyword)) || (await liveSearch({ q: keyword, loc: 'India', savedHours: SAVED_HOURS }).catch(() => null));
        if (saved) return saved;
        throw e;
      }
    },
    tracked: async () => {
      const sites = await listSites();
      if (!sites?.length) return [];
      const rows = await getSiteRankings(sites[0].id);
      const seen = new Set();
      return rows
        .filter((r) => {
          const k = String(r.keyword || '').toLowerCase();
          if (!k || seen.has(k) || k === String(keyword).toLowerCase()) return false;
          seen.add(k);
          return terms.some((t) => k.includes(t));
        })
        .map((r) => ({ keyword: r.keyword, position: r.position > 0 ? r.position : null, volume: r.volume ?? null }))
        .slice(0, 15);
    },
    ownRankings: async () => {
      const { current } = comparisonRanges(90);
      return querySearchAnalytics({
        ...current,
        dimensions: ['query', 'page'],
        rowLimit: 15,
        filters: terms.slice(0, 3).map((t) => ({ dimension: 'query', operator: 'contains', expression: t })),
      });
    },
    internalLinks: async () => {
      const searches = [keyword, ...terms.slice(0, 3)];
      const found = new Map();
      for (const search of searches) {
        for (const p of await searchPosts(search, 10, { full: false })) {
          const title = decode(p.title);
          if (!found.has(p.link)) found.set(p.link, { title, url: p.link, score: terms.filter((t) => title.toLowerCase().includes(t)).length });
        }
      }
      // On topic only: a common word such as "irs" no longer qualifies a post by itself (lib/seolab/linkPick.ts).
      return pickLinkCandidates(keyword, [...found.values()], 12);
    },
    ...(includeSurfer
      ? {
          surfer: async () => {
            // The clone returns a wide pool (80 by default). narrowCloneTerms keeps the number
            // the code downstream actually consumes, cleaned and re-ranked. The clone itself is
            // not touched; this only reads its result.
            return narrowCloneTerms(await getTermsForKeyword(keyword), { keyword });
          },
        }
      : {}),
  };

  // Google searches go through rotating proxy addresses, and Google often shows a captcha to several in a row (one
  // US test: 4 captchas, the 5th address worked at 110 s). Each try takes 7-19 s plus a gap, so the 6 tries need
  // about 2.5 minutes; 65 s left the US results "unavailable". All tasks run at once, inside the route's 300 s.
  const timeouts = { tracked: 70000, surfer: 170000, serp: 170000, serpIndia: 170000, keywordData: 80000, internalLinks: 45000 };
  const entries = Object.entries(tasks).filter(([name]) => !only || only.includes(name));
  const settled = await Promise.allSettled(entries.map(([name, fn]) => withTimeout(fn(), timeouts[name] || 30000, name)));
  settled.forEach((r, i) => {
    const name = entries[i][0];
    if (r.status === 'fulfilled') brief[name] = r.value;
    else brief.notes.push(`${name} unavailable: ${r.reason?.message || r.reason}`);
  });
  brief.peopleAlsoAsk = peopleAlsoAsk(brief);
  return brief;
}

// The same prompt text production puts in front of the writer, built from the lab brief.
export const formatLabBrief = (brief) => formatBrief(brief);
