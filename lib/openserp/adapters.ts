// Adapter layer: the same function names and return shapes as lib/serphouse.ts, lib/surfer.ts and lib/seranking.ts in
// SEO-Automation, so the app can switch over one function at a time with no change in its callers.
import { searchFirst, searchAll, hostOf, type Feature } from './client';
import { getTermsForKeyword as terms, unwrapRedirect, isEngineLink } from './terms';
import { difficulty } from './difficulty';
import { history, readKeywords } from './tracker';

// ---- SerpHouse: liveSearch({ q, loc, device }) -> { results: { results: { organic, people_also_ask, ai_overview, related_searches } } }
// OpenSerp has no phone mode (only a proxy class), so device 'mobile' is searched like desktop.
const MARKET: Record<string, { region: string; lang: string }> = { 'United States': { region: 'US', lang: 'EN' }, India: { region: 'IN', lang: 'EN' } };
const of = (f: Feature[] = [], ...types: string[]) => f.filter((x) => types.includes(x.type));


export async function liveSearch({ q, loc = 'India' }: { q: string; domain?: string; lang?: string; device?: string; loc?: string; timeoutMs?: number }) {
  const m = MARKET[loc] || { region: 'US', lang: 'EN' };
  const opts = { limit: 10, ...m };
  // Google only, as production (SERPHouse is Google): one fresh retry (past the cache) when its answer is missing
  // or for the wrong query. When Google cannot answer (blocked, cap, breaker) this fails: the callers then use the
  // saved snapshot or mark the keyword's data incomplete (Retry), never another engine's results.
  let r = await searchFirst(q, opts, ['google']);
  if (r.error || r.unrelated || !r.results.length) r = await searchFirst(q, { ...opts, fresh: true }, ['google']);
  if (r.error || r.unrelated || !r.results.length) throw new Error(r.error || (r.unrelated ? 'Google answered for a different query' : 'Google gave no results'));
  const f = r.features || [];
  // A page saved before the client split them off still carries People-also-ask answers as rows with a negative rank.
  const rowPaa = r.results.filter((x) => x.rank < 0 && x.title);
  const pages = r.results.filter((x) => !(x.rank < 0));
  const ai = of(f, 'ai_summary')[0];
  const aiClean = ai ? cleanAiOverview(ai.text || '') : null;
  // Google's own links in the overview ("Learn more" to support.google.com, AI Mode) are not sources it cites.
  const aiLinks = (ai?.links || []).filter((l) => l.url && !isGoogleHost(l.url));
  // Google's answer box ("Featured snippet from the web"), in SerpHouse's featured_snippet shape (the
  // strategy's serpFeatureCounts reads .link); its link is unwrapped from Google's /url?q= redirect.
  const fsf = of(f, 'featured_snippet')[0];
  const fsRaw = String(fsf?.links?.[0]?.url || '');
  const fsOpen = fsRaw ? unwrapRedirect(fsRaw.startsWith('/') ? `https://www.google.com${fsRaw}` : fsRaw) : '';
  const fsLink = fsOpen && !isEngineLink(fsOpen) ? fsOpen : ''; // an unresolved Google redirect tells us nothing
  const featured_snippet = fsf ? { title: fsf.links?.[0]?.title || '', snippet: fsf.text || (fsf.items || []).map((i) => i.title || i.text || '').join('; '), link: fsLink, url: fsLink, list: (fsf.items || []).map((i) => i.title || i.text || '') } : null;
  // Google's own People Also Ask and related searches only, as SERPHouse gives them: no stand-ins.
  const featurePaa = of(f, 'people_also_ask', 'related_questions').flatMap((x) => (x.items || []).map((i) => ({ question: (i.title || '').trim(), answer: i.text || '', link: i.link as string | undefined }))).filter((p) => p.question);
  const paa = featurePaa.length ? featurePaa : rowPaa.map((x) => ({ question: x.title.trim(), answer: x.snippet || '', link: x.url || undefined }));
  const related = of(f, 'related_searches').flatMap((x) => (x.items || []).map((i) => (i.title || i.text || '').trim())).filter(Boolean);
  return {
    results: {
      results: {
        // An unresolved engine redirect (google.co.in/goto?url=...) is no use to the writer and must not be opened from
        // this network: the bare domain stands in (no https://, so lib/topLength.ts does not fetch it as a page).
        organic: pages.map((x) => { const link = isEngineLink(x.url) && x.domain ? x.domain : x.url; return { position: x.rank, title: x.title, link, url: link, snippet: x.snippet, domain: x.domain }; }),
        people_also_ask: paa,
        ...(featured_snippet ? { featured_snippet } : {}),
        related_searches: related.map((query) => ({ query })),
        // SerpHouse's own name and shape, which lib/researchBrief.ts formatBrief and lib/blogKeywords.ts read.
        related_search: related.map((title) => ({ title })),
        // The overview text without the page chrome the clone picks up (feedback buttons, "AI responses may include
        // mistakes", the sources panel) and without the source chips ("IRS (.gov)+2"); the chips' site names are kept as
        // references with no link (sources), next to the real links it cites.
        ai_overview: ai && aiClean?.text ? { contents: [{ snippet: aiClean.text }, ...(ai.items || []).length ? [{ snippet: '', list: (ai.items || []).map((i) => ({ title: i.title || '', snippet: cleanAiOverview(i.text || '').text })) }] : []], references: [...aiLinks.map((l) => ({ link: l.url, title: l.title })), ...aiClean.sources.map((title) => ({ link: '', title }))] } : undefined,
      },
    },
  };
}

const isGoogleHost = (u: string) => /(^|\.)(google\.[a-z.]{2,6}|googleusercontent\.com|gstatic\.com|youtube\.com)$/i.test(hostOf(unwrapRedirect(u)) || '');

// Where the readable overview ends: the feedback row, the disclaimer and the sources panel that follow it.
const OVERVIEW_END = /AI responses may include mistakes|Learn more\s*Copied|Copied to clipboard|Failed to copy|Good response\s*Bad response|About this response|Show all\s*Show less|Dive deeper in AI Mode|A copy of this chat|Thanks for letting us know|Share a few details|For (legal|financial|medical) advice, consult/i;
// A source chip: a site name, maybe with a short label in brackets, then "+N" (more sources), often printed twice.
const CHIP = /([A-Z][\w&'.-]*(?:\s+(?:of|for|and|the|[A-Z][\w&'.-]*)){0,6}(?:\s*\([^()]{1,24}\))?)\+\d+/g;

/** Google's AI Overview text as the clone reads it, cleaned: cut where the overview ends, source chips removed
 *  (their site names returned as sources), doubled words ("EntityCheckEntityCheck") and stray spacing fixed. */
export function cleanAiOverview(raw: string): { text: string; sources: string[] } {
  let t = String(raw || '').replace(/^\s*AI (Overview|Mode replied:?)\s*/i, '').replace(/\[Highlight (start|end)\]\s*/gi, '');
  const end = t.search(OVERVIEW_END);
  if (end >= 0) t = t.slice(0, end);
  const sources: string[] = [];
  t = t.replace(CHIP, (_m, name: string) => {
    const n = name.replace(/\s+/g, ' ').trim();
    if (n.length >= 2 && !sources.includes(n)) sources.push(n);
    return ' ';
  });
  t = t.replace(/\b([A-Z][A-Za-z]{2,})\1\b/g, '$1') // EntityCheckEntityCheck
    .replace(/([a-z0-9)])\.([A-Z])/g, '$1. $2') // "returns.Operations" -> "returns. Operations"
    .replace(/([a-z]{3,})([A-Z][a-z]{2,})/g, '$1 $2') // "employeesOperate" -> "employees Operate" (not YouTube, McKenzie)
    .replace(/\s+([.,;:])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return { text: t, sources: sources.slice(0, 10) };
}

// The bare host of a URL or domain string, with redirect wrappers resolved and www./m./amp./mobile. stripped,
// so www.example.com, m.example.com and a google.com/url?q=https://example.com/... all compare as example.com.
export function hostKey(u: string): string {
  const w = unwrapRedirect(String(u || '').trim());
  const h = hostOf(w) || w.replace(/^https?:\/\//i, '').split(/[/?#]/)[0];
  return h.toLowerCase().replace(/^(www|m|amp|mobile)\./, '');
}

// ---- SerpHouse: checkRanking(keyword, siteDomain) -> { keyword, position, url, title, totalResults }
// Same shape and semantics as lib/serphouse.ts: Google India by default (via liveSearch's Google-first order).
export async function checkRanking(keyword: string, siteDomain: string) {
  const json = await liveSearch({ q: keyword, loc: 'India' });
  const organic: any[] = json.results?.results?.organic || [];
  // Host-to-host comparison, not substring: "example.com" must not match "notexample.com" or a URL that only
  // carries the domain in its path or query. A subdomain of the site (blog.example.com) still counts.
  const host = hostKey(siteDomain);
  const match = host ? organic.find((r) => { const h = hostKey(r.url || r.link || ''); return h === host || h.endsWith('.' + host); }) : undefined;
  return {
    keyword,
    position: match ? match.position || organic.indexOf(match) + 1 : null,
    url: match ? match.url || match.link : null,
    title: match ? match.title : null,
    totalResults: organic.length,
  };
}

// ---- Surfer: getTermsForKeyword(keyword) -> { editorId, terms: [{ term, target_range: { min, max } }] }
export const getTermsForKeyword = (keyword: string) => terms(keyword);

// ---- SE Ranking rank tracking: getSiteRankings() -> [{ keyword, engineId, position, change, volume, date, previousPosition }]
// engineId is the engine name here. Positions come from the tracker's own history (src/tracker.ts); volume is null (see below).
export async function getSiteRankings() {
  const by = new Map<string, any[]>();
  for (const r of history().filter((r) => !r.error)) by.set(`${r.keyword}|${r.engine}`, [...(by.get(`${r.keyword}|${r.engine}`) || []), r]);
  return [...by.values()].map((rs) => {
    const cur = rs[rs.length - 1], prev = rs[rs.length - 2];
    return { keyword: cur.keyword, engineId: cur.engine, position: cur.position ?? 0, change: cur.position && prev?.position ? prev.position - cur.position : null, volume: null, date: cur.date, previousPosition: prev?.position ?? null };
  }).sort((a, b) => (a.position || 1e9) - (b.position || 1e9));
}
export const listProjectKeywords = async () => readKeywords().keywords;

// ---- SE Ranking keyword research: researchKeywords(type, seed, { limit }) -> [{ keyword, volume, difficulty }]
// questions: Google's People Also Ask. related: Google's related searches. similar / longtail: none (they came from Bing /
// DuckDuckGo autocomplete; only Google is searched now, and the SEO Lab reads SE Ranking itself for these). volume stays null:
// nothing free gives it (use Search Console for our own keywords). difficulty is computed from the SERP, one search per keyword, so it is only added to the first few.

export async function researchKeywords(type: 'similar' | 'related' | 'questions' | 'longtail', seed: string, { limit = 30, scoreTop = 3 }: { limit?: number; scoreTop?: number } = {}) {
  let list: string[] = [];
  if (type === 'questions' || type === 'related') {
    const r = await searchFirst(seed, { limit: 10, region: 'US', lang: 'EN' });
    const f = r.features || [];
    list = type === 'questions'
      ? of(f, 'people_also_ask', 'related_questions').flatMap((x) => (x.items || []).map((i) => i.title || ''))
      : of(f, 'related_searches').flatMap((x) => (x.items || []).map((i) => i.title || i.text || ''));
  }
  const seen = new Set<string>();
  const rows = list.map((k) => k.trim()).filter((k) => k && k.toLowerCase() !== seed.toLowerCase() && !seen.has(k.toLowerCase()) && seen.add(k.toLowerCase())).slice(0, limit).map((keyword) => ({ keyword, volume: null as number | null, difficulty: null as number | null, source: type }));
  for (const row of rows.slice(0, scoreTop)) {
    const r = await searchFirst(row.keyword, { limit: 10, region: 'US', lang: 'EN' });
    if (!r.error) row.difficulty = difficulty(r.results.map((x) => x.domain));
  }
  return rows;
}

// ---- Referring domains / backlink gap: not covered. See README, "What cannot be matched".
export { searchAll };
