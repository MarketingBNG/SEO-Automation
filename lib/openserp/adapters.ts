// Adapter layer: the same function names and return shapes as lib/serphouse.ts, lib/surfer.ts and lib/seranking.ts in
// SEO-Automation, so the app can switch over one function at a time with no change in its callers.
import { searchFirst, searchAll, hostOf, proxyFor, type Feature } from './client';
import { isWebshareProxy, webshareBudget } from './webshareProxy';
import { fetch as proxiedFetch, ProxyAgent } from 'undici';
import { getTermsForKeyword as terms, unwrapRedirect, isEngineLink } from './terms';
import { difficulty } from './difficulty';
import { cacheGet, cachePut, guarded } from './guard';
import { history, readKeywords } from './tracker';

// ---- SerpHouse: liveSearch({ q, loc, device }) -> { results: { results: { organic, people_also_ask, ai_overview, related_searches } } }
// OpenSerp has no phone mode (only a proxy class), so device 'mobile' is searched like desktop.
const MARKET: Record<string, { region: string; lang: string }> = { 'United States': { region: 'US', lang: 'EN' }, India: { region: 'IN', lang: 'EN' } };
const of = (f: Feature[] = [], ...types: string[]) => f.filter((x) => types.includes(x.type));

// Question-style autocomplete: the People Also Ask stand-in when no engine returned a PAA box.
// Real typed questions from the suggestion endpoints (guarded, cap 600/day), never invented text.
const Q_PREFIXES = ['how', 'what', 'why', 'can', 'is', 'does'];
const Q_WORD = /^(how|what|why|can|is|does|do|did|are|was|were|will|would|should|could|who|whose|when|where|which)\b/i;
// Keeps only question-shaped suggestions: starts on a question word, at least 3 words, no dupes
// (case, spacing and a trailing "?" do not make a different question).
export function filterQuestions(raw: string[], limit = 10): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const s of raw) {
    const t = String(s).replace(/\s+/g, ' ').trim().replace(/[?!.\s]+$/, '');
    const k = t.toLowerCase();
    if (!t || seen.has(k) || !Q_WORD.test(t) || t.split(' ').length < 3) continue;
    seen.add(k);
    out.push(t);
    if (out.length >= limit) break;
  }
  return out;
}
export async function suggestQuestions(q: string, limit = 10): Promise<string[]> {
  const raw: string[] = [];
  for (const p of Q_PREFIXES) {
    raw.push(...await autocomplete(`${p} ${q}`));
    if (filterQuestions(raw, limit).length >= limit) break;
  }
  return filterQuestions(raw, limit);
}

export async function liveSearch({ q, loc = 'India' }: { q: string; domain?: string; lang?: string; device?: string; loc?: string; timeoutMs?: number }) {
  const m = MARKET[loc] || { region: 'US', lang: 'EN' };
  const opts = { limit: 10, ...m };
  // Google first: only Google carries People Also Ask and the AI overview. One fresh retry (past the cache)
  // when its answer is missing or for the wrong query. Bing/DuckDuckGo give the organic list when Google
  // cannot (or gave a short page), and Google's features are kept when it answered but incompletely.
  // When the Google cap or breaker refuses, search() returns an error and this falls through to Bing/DDG.
  let g = await searchFirst(q, opts, ['google']);
  if (g.error || g.unrelated || !g.results.length) g = await searchFirst(q, { ...opts, fresh: true }, ['google']);
  const gOk = !g.error && !g.unrelated && g.results.length > 0;
  let r = g;
  if (!gOk || g.incomplete) {
    const fb = await searchFirst(q, opts, ['bing', 'duckduckgo']);
    if (!fb.error && fb.results.length) r = { ...fb, features: gOk && (g.features || []).length ? g.features : fb.features };
    else if (!gOk) throw new Error(g.error || fb.error || 'no results');
  }
  const f = r.features || [];
  const ai = of(f, 'ai_summary')[0];
  // Google's answer box ("Featured snippet from the web"), in SerpHouse's featured_snippet shape (the
  // strategy's serpFeatureCounts reads .link); its link is unwrapped from Google's /url?q= redirect.
  const fsf = of(f, 'featured_snippet')[0];
  const fsRaw = String(fsf?.links?.[0]?.url || '');
  const fsOpen = fsRaw ? unwrapRedirect(fsRaw.startsWith('/') ? `https://www.google.com${fsRaw}` : fsRaw) : '';
  const fsLink = fsOpen && !isEngineLink(fsOpen) ? fsOpen : ''; // an unresolved Google redirect tells us nothing
  const featured_snippet = fsf ? { title: fsf.links?.[0]?.title || '', snippet: fsf.text || (fsf.items || []).map((i) => i.title || i.text || '').join('; '), link: fsLink, url: fsLink, list: (fsf.items || []).map((i) => i.title || i.text || '') } : null;
  let paa = of(f, 'people_also_ask', 'related_questions').flatMap((x) => (x.items || []).map((i) => ({ question: (i.title || '').trim(), answer: i.text || '', link: i.link as string | undefined }))).filter((p) => p.question);
  // No PAA box from any engine: typed questions from autocomplete stand in (empty answer marks them).
  if (!paa.length) paa = (await suggestQuestions(q).catch(() => [] as string[])).map((question) => ({ question, answer: '', link: undefined }));
  return {
    results: {
      results: {
        // An unresolved engine redirect (google.co.in/goto?url=...) is no use to the writer and must not be opened from
        // this network: the bare domain stands in (no https://, so lib/topLength.ts does not fetch it as a page).
        organic: r.results.map((x) => { const link = isEngineLink(x.url) && x.domain ? x.domain : x.url; return { position: x.rank, title: x.title, link, url: link, snippet: x.snippet, domain: x.domain }; }),
        people_also_ask: paa,
        ...(featured_snippet ? { featured_snippet } : {}),
        related_searches: of(f, 'related_searches').flatMap((x) => (x.items || []).map((i) => ({ query: (i.title || i.text || '').trim() }))).filter((x) => x.query),
        // SerpHouse's own name and shape, which lib/researchBrief.ts formatBrief and lib/blogKeywords.ts read.
        related_search: of(f, 'related_searches').flatMap((x) => (x.items || []).map((i) => ({ title: (i.title || i.text || '').trim() }))).filter((x) => x.title),
        ai_overview: ai ? { contents: [{ snippet: ai.text || '' }, ...(ai.items || []).length ? [{ snippet: '', list: (ai.items || []).map((i) => ({ title: i.title || '', snippet: i.text || '' })) }] : []], references: (ai.links || []).map((l) => ({ link: l.url, title: l.title })) } : undefined,
      },
    },
  };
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
// questions: People Also Ask and related questions. related: related searches. similar / longtail: Bing / DuckDuckGo autocomplete
// (the seed + a, b, c ... and "how / what / can / is" prefixes). volume stays null: nothing free gives it (use Search Console
// for our own keywords). difficulty is computed from the SERP, one search per keyword, so it is only added to the first few.
const UA = { 'User-Agent': 'curl/8.4.0', Accept: '*/*' };
async function autocomplete(q: string): Promise<string[]> {
  const key = { suggest: q };
  const hit = cacheGet<string[]>(key, 72);
  if (hit) return hit;
  // Bing and DuckDuckGo suggestion endpoints (no Google). Bing answers [query, [suggestions]], DuckDuckGo [{phrase}].
  // Only strings are kept: a malformed answer must not reach (and be cached for) the callers that split() them.
  const strs = (a: unknown): string[] => (Array.isArray(a) ? a.filter((x): x is string => typeof x === 'string' && !!x.trim()) : []);
  // Strict: autocomplete also leaves through a Webshare address; with none, it is skipped, never sent direct.
  const proxy = await proxyFor().catch(() => '');
  if (!proxy || !(await isWebshareProxy(proxy)) || !(await webshareBudget()).ok) return [];
  const dispatcher = new ProxyAgent(proxy);
  const fetch = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => proxiedFetch(url, { ...init, dispatcher });
  const out = await guarded('suggest', async () => {
    const bing = await fetch(`https://api.bing.com/osjson.aspx?query=${encodeURIComponent(q)}`, { headers: UA, signal: AbortSignal.timeout(15000) }).then((r) => r.json()).catch(() => null) as any;
    const bs = strs(bing?.[1]);
    if (bs.length) return bs;
    const ddg = await fetch(`https://duckduckgo.com/ac/?q=${encodeURIComponent(q)}&type=list`, { headers: UA, signal: AbortSignal.timeout(15000) }).then((r) => r.json()).catch(() => null) as any;
    if (Array.isArray(ddg?.[1])) return strs(ddg[1]);
    return strs(Array.isArray(ddg) ? ddg.map((x: any) => x?.phrase) : []);
  }).catch(() => [] as string[]);
  if (out.length) cachePut(key, out);
  return out;
}

export async function researchKeywords(type: 'similar' | 'related' | 'questions' | 'longtail', seed: string, { limit = 30, scoreTop = 3 }: { limit?: number; scoreTop?: number } = {}) {
  let list: string[] = [];
  if (type === 'questions' || type === 'related') {
    const r = await searchFirst(seed, { limit: 10, region: 'US', lang: 'EN' });
    const f = r.features || [];
    list = type === 'questions'
      ? of(f, 'people_also_ask', 'related_questions').flatMap((x) => (x.items || []).map((i) => i.title || ''))
      : of(f, 'related_searches').flatMap((x) => (x.items || []).map((i) => i.title || i.text || ''));
  } else {
    const prefixes = type === 'longtail' ? ['how to ', 'what is ', 'can ', 'is ', 'do i need '].map((p) => p + seed) : ['', ...'abcdefgh'.split('').map((c) => `${seed} ${c}`)];
    for (const p of prefixes) { list.push(...(await autocomplete(p || seed))); if (list.length >= limit * 2) break; }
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
