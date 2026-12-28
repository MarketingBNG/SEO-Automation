// Module 3: Surfer clone. Reads the pages that rank for a keyword and works out which words and phrases
// they use, and how often. Output matches lib/surfer.ts getTermsForKeyword: { editorId, terms: [{ term, target_range: { min, max } }] },
// so lib/researchBrief.ts and lib/blogKeywords.ts can switch over without changes.
import { searchFirst, hostOf, googleAllowed, type SerpResult, type Engine } from './client';
import { cacheGet, cachePut } from './guard';

const STOP = new Set(('a an and are as at be but by for from has have he her his i if in into is it its of on or our she so than that the their them then there these they this to was we were what when which who will with you your not can do does how more most also about up out all any been being just like may one only other over some such their very would should could').split(' '));

export function tokens(text: string): string[] {
  return text.toLowerCase().replace(/\[[^\]]*\]\([^)]*\)/g, ' ').replace(/https?:\/\/\S+/g, ' ').replace(/[^a-z0-9'\s-]/g, ' ').split(/\s+/).map((w) => w.replace(/^['-]+|['-]+$/g, '')).filter(Boolean);
}

// Where a phrase must stop: a table cell (markdown "|"), a line, a bullet, a sentence end, a dash used as a pause.
// Without these, a table row "| Fee-based | Yes | Yes |" gave the term "fee-based yes yes" and two sentences glued
// into "certificates these must" (SEO Lab ITIN prompt, 28 Dec 2026).
const SEGMENT = /[|•·\n\r\t]+|[.!?;:](?=\s|$)|\s[-\u2013\u2014]\s/;
export const segments = (text: string): string[] => String(text || '').split(SEGMENT).filter((x) => x && x.trim());

// Counts 1-3 word phrases per page (a phrase never starts or ends on a stop word, never crosses a segment, and never
// repeats a word: "yes yes").
export function countTerms(text: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const seg of segments(text)) {
    const w = tokens(seg);
    for (let n = 1; n <= 3; n++) {
      for (let i = 0; i + n <= w.length; i++) {
        const g = w.slice(i, i + n);
        if (STOP.has(g[0]) || STOP.has(g[n - 1]) || g.some((x) => x.length < 2 || /^\d+$/.test(x))) continue;
        if (new Set(g).size < g.length) continue;
        const k = g.join(' ');
        out.set(k, (out.get(k) || 0) + 1);
      }
    }
  }
  return out;
}

export type Term = { term: string; target_range: { min: number; max: number }; pages: number; avg: number };

// A term counts when at least `minPages` of the pages use it (40%, at least 2, but never more than the pages read, so
// terms come even from one or two pages). The range is the 25th to 75th percentile of its counts on those pages.
export function buildTerms(pageTexts: string[], { minPages = Math.min(pageTexts.length, Math.max(2, Math.ceil(pageTexts.length * 0.4))), top = 80 } = {}): Term[] {
  const per = pageTexts.map(countTerms);
  const all = new Set<string>();
  per.forEach((m) => m.forEach((_, k) => all.add(k)));
  const rows: Term[] = [];
  for (const term of all) {
    const counts = per.map((m) => m.get(term) || 0);
    const used = counts.filter((c) => c > 0).sort((a, b) => a - b);
    if (used.length < minPages) continue;
    const q = (p: number) => used[Math.min(used.length - 1, Math.floor(p * used.length))];
    const lo = q(0.25), hi = q(0.75);
    rows.push({ term, target_range: { min: lo, max: Math.max(hi, lo) }, pages: used.length, avg: used.reduce((s, c) => s + c, 0) / pageTexts.length });
  }
  // Longer phrases and wider use rank first; a one-word term already inside a kept phrase is dropped.
  rows.sort((a, b) => b.pages * b.term.split(' ').length - a.pages * a.term.split(' ').length || b.avg - a.avg);
  const kept: Term[] = [];
  for (const r of rows) {
    if (kept.length >= top) break;
    if (r.term.split(' ').length === 1 && kept.some((k) => k.term.includes(r.term) && k.pages >= r.pages)) continue;
    kept.push(r);
  }
  return kept;
}

// Strips HTML to readable text: comments, scripts, styles and page furniture go first, then every tag, then the entities.
export function htmlToText(html: string): string {
  const cp = (c: number) => (c > 32 && c <= 0x10ffff ? String.fromCodePoint(c) : ' ');
  return html
    .replace(/<!--[\s\S]*?-->/g, ' ') // comments can hide markup and boilerplate text
    .replace(/<script[\s\S]*?<\/script\s*>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style\s*>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript\s*>/gi, ' ')
    .replace(/<(nav|header|footer|aside|form)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    // Block tags end a line, so a phrase never runs from one cell, item or paragraph into the next (countTerms).
    .replace(/<\/?(p|div|li|ul|ol|tr|td|th|table|caption|h[1-6]|br|section|article|dt|dd|blockquote)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&#39;|&#x27;|&apos;|&#8216;|&#8217;|&lsquo;|&rsquo;/gi, "'")
    .replace(/&quot;|&#34;|&#8220;|&#8221;|&ldquo;|&rdquo;/gi, '"')
    // Named entities with no word meaning become spaces, so "mdash" never counts as a term on every page.
    .replace(/&(mdash|ndash|hellip|middot|bull|laquo|raquo|copy|reg|trade|deg|sect|para|shy|ensp|emsp|thinsp|zwnj|zwj)\s*;/gi, ' ')
    // Generic numeric entities (decimal and hex); control codes and out-of-range values become spaces.
    .replace(/&#x([0-9a-f]{1,6});/gi, (_, h) => cp(parseInt(h, 16)))
    .replace(/&#(\d{1,7});/g, (_, d) => cp(Number(d)))
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&amp;/gi, '&')
    .replace(/[ \t\f\v\r]+/g, ' ')
    .replace(/ *\n[\s]*/g, '\n')
    .trim();
}

// Search engines sometimes list redirect URLs instead of the ranking page itself: Google /url?q= (and goto-style
// url=), DuckDuckGo /l/?uddg=, Bing /ck/a?u=a1<base64>. Resolving them gives the real host for filtering,
// dedupe and ranking checks, and the real page for the fetch fallback. Anything unrecognised is returned as-is.
export function unwrapRedirect(url: string): string {
  try {
    const u = new URL(url);
    const h = u.hostname.toLowerCase();
    const ok = (t: string | null): t is string => !!t && /^https?:\/\//i.test(t);
    if (/(^|\.)google\.[a-z.]{2,6}$/.test(h)) {
      const t = u.searchParams.get('q') || u.searchParams.get('url') || u.searchParams.get('adurl');
      if ((/^\/(url|imgres|aclk)$/.test(u.pathname) || /goto/i.test(u.pathname)) && ok(t)) return t;
    }
    if (/(^|\.)duckduckgo\.com$/.test(h) && u.pathname.startsWith('/l/')) {
      const t = u.searchParams.get('uddg');
      if (ok(t)) return t;
    }
    if (/(^|\.)bing\.com$/.test(h) && u.pathname.startsWith('/ck/')) {
      const t = u.searchParams.get('u');
      if (t && t.startsWith('a1')) {
        const d = Buffer.from(t.slice(2).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
        if (ok(d)) return d;
      }
    }
    return url;
  } catch { return url; }
}

// Dedupe key for a ranking page: scheme, www., fragments, tracking params and a trailing slash do not make a
// different page, so http://www.x.com/a/?utm_source=y and https://x.com/a are one page. Falls back to the raw
// string for anything that does not parse as a URL.
export function normalizeUrl(url: string): string {
  try {
    const u = new URL(unwrapRedirect(url));
    for (const k of [...u.searchParams.keys()]) if (/^utm_|^(gclid|fbclid|msclkid|mc_cid|mc_eid)$/i.test(k)) u.searchParams.delete(k);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    const path = u.pathname.replace(/\/+$/, '') || '/';
    const qs = u.searchParams.toString();
    return `${host}${path}${qs ? '?' + qs : ''}`;
  } catch { return url; }
}

// Fallback for a result OpenSerp's extractor could not read (bot wall, script-only page): fetch the ranking
// page itself and strip the HTML. These are the ranked sites, not search engines, so the guard does not apply.
// Returns null on any failure or when so little text comes back that the page was a shell or a block screen.
async function fetchPageText(url: string, timeoutMs = 15000): Promise<string | null> {
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'en-IN,en;q=0.8' },
    });
    if (!res.ok || !/text\/html|application\/xhtml/.test(res.headers.get('content-type') || 'text/html')) return null;
    // Read at most ~800 KB: a huge (or endless) body is cut off instead of being buffered whole.
    let html = '';
    if (res.body) {
      const reader = res.body.getReader();
      const dec = new TextDecoder('utf-8'); // same decoding as res.text(); the overall timeout still applies to reads
      let bytes = 0;
      while (bytes < 800000) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        html += dec.decode(value, { stream: true });
      }
      await reader.cancel().catch(() => {});
    } else {
      html = (await res.text()).slice(0, 800000);
    }
    const text = htmlToText(html);
    return text.length >= 600 ? text : null;
  } catch { return null; }
}

// A ranking page's text, read WITHOUT the Webshare proxy (these are the ranked websites, not a search engine,
// so they do not need the proxy's data): OpenSerp's extractor with no proxy header (OpenSerp has no global
// proxy, so it fetches from this network and can render script-only pages), then a plain fetch as fallback.
async function readPageDirect(url: string): Promise<string | null> {
  // Never open a search engine's own link (an unresolved Google /goto or Bing redirect) from this network:
  // all search-engine traffic leaves through Webshare only. Such a result is skipped.
  if (isEngineLink(url)) return null;
  try {
    const base = (process.env.OPENSERP_URL || 'http://127.0.0.1:7000').replace(/\/+$/, '');
    const res = await fetch(`${base}/extract?${new URLSearchParams({ url, mode: 'auto', format: 'json' })}`, { signal: AbortSignal.timeout(45000) });
    if (res.ok) {
      const j: any = await res.json().catch(() => ({}));
      const text = String(j.markdown || j.text || j.content || '');
      if (text.length >= 600) return text;
    }
  } catch {}
  return fetchPageText(url);
}

// Country words in a keyword are its intent ("company registration in usa from india" is about the USA): a page
// that never names the country is about something else (seen: Indian company-law pages for that keyword, which
// still had 3 of its 4 words). Bare "us" counts only as the capitalised abbreviation, not the pronoun.
const US = (t: string) => /\bUSA?\b|\bU\.S\./.test(t) || /\b(america|american|united states)\b/i.test(t);
const PLACES: Record<string, (t: string) => boolean> = {
  usa: US, us: US, america: US, american: US,
  india: (t) => /\bindian?\b/i.test(t),
  uk: (t) => /\bUK\b|\bU\.K\./.test(t) || /\b(united kingdom|britain|british)\b/i.test(t),
  uae: (t) => /\bUAE\b/.test(t) || /\b(dubai|emirates)\b/i.test(t),
  dubai: (t) => /\b(dubai|uae)\b/i.test(t),
  canada: (t) => /\bcanad(a|ian)\b/i.test(t),
  singapore: (t) => /\bsingapore\b/i.test(t),
  australia: (t) => /\baustralian?\b/i.test(t),
  germany: (t) => /\b(germany|german)\b/i.test(t),
};
const namesPlaces = (keyword: string, text: string) => tokens(keyword).filter((w) => PLACES[w]).every((w) => PLACES[w](text));

// A link on a search engine's own host (google.*, bing.com, duckduckgo.com ...): a redirect wrapper that was
// not resolved to the real page. Opening it would be a request to the engine from this network.
export const isEngineLink = (u: string) => /(^|\.)(google\.[a-z.]+|bing\.com|duckduckgo\.com|yandex\.[a-z.]+|baidu\.com|ecosia\.org)$/i.test(hostOf(u));

const MEDIA_HOST = /(^|\.)(google|bing|duckduckgo|youtube|pinterest|facebook|instagram|reddit|quora|wikipedia)\./i;

// Terms change slowly (they come from competitors' pages), so a keyword's terms are kept for 30 days
// (LAB_TERMS_CACHE_DAYS). Within that time asking again costs no search and no proxy data.
const termsCacheHours = () => Math.max(1, Number(process.env.LAB_TERMS_CACHE_DAYS) || 30) * 24;
// v2 (28 Dec 2026): terms built before phrases stopped at cells, lines and sentence ends are not reused.
const termsCacheKey = (keyword: string, region: string, n: number) => ({ terms: keyword.toLowerCase().trim(), region, n, v: 2 });
// True when the keyword's terms are still kept (fetched within the last 30 days): asking costs nothing.
// Terms built from another engine's results (Google refused that day) are kept 1 day, not 30: the next day's
// Google page 1 (what the rank check reads) replaces them.
async function keptTerms<T extends { basedOn?: string }>(key: unknown): Promise<T | null> {
  const v = await cacheGet<T>(key, termsCacheHours());
  if (v && v.basedOn && v.basedOn !== 'google' && !(await cacheGet<T>(key, 24))) return null;
  return v;
}
export async function hasKeptTerms(keyword: string, region = 'IN'): Promise<boolean> {
  return (await keptTerms(termsCacheKey(keyword, region, 5))) !== null;
}

export async function getTermsForKeyword(keyword: string, o: { pages?: number; region?: string } = {}) {
  const n = Math.min(5, o.pages ?? 5);
  const termsKey = termsCacheKey(keyword, o.region ?? 'IN', n);
  const kept = await keptTerms<{ editorId: null; source: string; basedOn?: string; pages: string[]; terms: ReturnType<typeof buildTerms> }>(termsKey);
  if (kept) return kept;
  // Keep only pages that really are about the keyword: not search engines or media sites, and the text must contain most of the keyword's words.
  const kw = tokens(keyword).filter((w) => !STOP.has(w) && w.length > 1);
  const relevant = (x: SerpResult) => {
    if (MEDIA_HOST.test(x.domain)) return false;
    const have = new Set(tokens(x.extracted!.content!));
    if (!namesPlaces(keyword, `${x.title || ''} ${x.extracted!.content!}`)) return false;
    return kw.length === 0 || kw.filter((w) => have.has(w)).length / kw.length >= 0.6;
  };
  const read = (r: { results: SerpResult[] }) => r.results.filter((x) => x.extracted?.content && !x.extracted.error && relevant(x));
  // The search server sometimes answers with a results page for a different query, and its extractor cannot read
  // every page. So pages are GATHERED across attempts (fresh retry past the cache, then the other engine first),
  // never thrown away, and a result the extractor could not read is fetched directly as a fallback.
  const got = new Map<string, SerpResult>();
  const usedEngines = new Set<string>(); // which engines' results the kept pages came from
  let lastError = '';
  // The SERP comes from Google page 1 first: the rank check already fetched it, so it is usually a cache hit
  // (no new search). No extract= on the search: page text is read directly (readPageDirect), not through the proxy.
  // Redirect URLs (google /url?q=, bing /ck/a, ddg /l/?uddg=) are resolved first, so the real host is what
  // MEDIA_HOST and relevant() see, and the real page is what the fallback fetches. Dedupe is by normalized
  // URL, so http/https, www. and utm params never count the same page twice.
  const take = async (list: SerpResult[], engine: string, rejected?: SerpResult[]) => {
    const results = list.map((x) => { const u = unwrapRedirect(x.url); return u === x.url ? x : { ...x, url: u, domain: hostOf(u) || x.domain }; });
    for (const x of read({ results })) { const k = normalizeUrl(x.url); if (!got.has(k)) { got.set(k, x); usedEngines.add(engine); } }
    for (const x of results) { // the extractor failed on these: read them ourselves, best-ranked first
      if (got.size >= n) break;
      const k = normalizeUrl(x.url);
      if (got.has(k) || (x.extracted?.content && !x.extracted.error) || MEDIA_HOST.test(x.domain)) continue;
      const content = await readPageDirect(x.url);
      if (!content) continue;
      const y = { ...x, extracted: { content } };
      if (relevant(y)) { got.set(k, y); usedEngines.add(engine); }
      else rejected?.push(y);
    }
  };
  // First the Google India page 1 the rank check saved today (seolab_serp_snapshots): no search, no proxy data.
  if ((o.region ?? 'IN') === 'IN') {
    const snap = await import('../seolab/serpStore').then((m) => m.getSerpSnapshot(keyword, 'google', 'IN')).catch(() => null);
    if (snap && !snap.degraded && snap.serp?.organic?.length && Date.now() - new Date(snap.fetchedAt).getTime() < 24 * 3600000) {
      // The rank check already judged this page to be Google's answer for the keyword. When not one of its sites passes
      // the word and country filter ("american gst rate": Indian GST pages without the US, US sales tax pages without
      // "gst"), its readable sites are used as they are, as Surfer reads Google's top pages, instead of a new search.
      const snapRejected: SerpResult[] = [];
      await take(snap.serp.organic.map((x: any) => ({ rank: x.position, engine: 'google', title: x.title || '', url: x.url, domain: x.domain || hostOf(x.url), snippet: x.snippet || '' }) as SerpResult), 'google', snapRejected);
      if (!got.size) for (const y of snapRejected.slice(0, n)) { got.set(normalizeUrl(y.url), y); usedEngines.add('google'); }
    }
  }
  // Google only, as production (Surfer reads Google's top pages): no other engine is searched.
  const firstOrder: Engine[] = googleAllowed() ? ['google'] : [];
  // No minimum number of pages: the saved page's readable sites are enough, and a new Google search (proxy data) is
  // made only when not one site of it could be read.
  for (const attempt of (got.size >= 1 || !firstOrder.length ? [] : [{ order: firstOrder }, { fresh: true, order: firstOrder }]) as { fresh?: boolean; order?: Engine[] }[]) {
    const r = await searchFirst(keyword, { limit: 10, region: o.region ?? 'IN', fresh: attempt.fresh }, attempt.order);
    if (r.error) { lastError = r.error; continue; }
    // A page for another query is flagged unrelated by the client; its pages would only be read and thrown away.
    if (r.unrelated) { lastError = `${r.engine} answered with results for a different query`; continue; }
    await take(r.results, r.engine);
    if (got.size >= 1) break;
  }
  const withText = [...got.values()].slice(0, n);
  if (!withText.length) throw new Error(lastError || `No ranking page could be read for "${keyword}"`);
  const basedOn = usedEngines.size === 1 && usedEngines.has('google') ? 'google' : [...usedEngines].join('+');
  const result = { editorId: null, source: 'openserp', basedOn, pages: withText.map((x) => x.url), terms: buildTerms(withText.map((x) => x.extracted!.content!)) };
  await cachePut(termsKey, result);
  return result;
}
