// Module 3: Surfer clone. Reads the pages that rank for a keyword and works out which words and phrases
// they use, and how often. Output matches lib/surfer.ts getTermsForKeyword: { editorId, terms: [{ term, target_range: { min, max } }] },
// so lib/researchBrief.ts and lib/blogKeywords.ts can switch over without changes.
import { searchFirst, engines, hostOf, type SerpResult, type Engine } from './client';

const STOP = new Set(('a an and are as at be but by for from has have he her his i if in into is it its of on or our she so than that the their them then there these they this to was we were what when which who will with you your not can do does how more most also about up out all any been being just like may one only other over some such their very would should could').split(' '));

export function tokens(text: string): string[] {
  return text.toLowerCase().replace(/\[[^\]]*\]\([^)]*\)/g, ' ').replace(/https?:\/\/\S+/g, ' ').replace(/[^a-z0-9'\s-]/g, ' ').split(/\s+/).map((w) => w.replace(/^['-]+|['-]+$/g, '')).filter(Boolean);
}

// Counts 1-3 word phrases per page (a phrase never starts or ends on a stop word).
export function countTerms(text: string): Map<string, number> {
  const w = tokens(text);
  const out = new Map<string, number>();
  for (let n = 1; n <= 3; n++) {
    for (let i = 0; i + n <= w.length; i++) {
      const g = w.slice(i, i + n);
      if (STOP.has(g[0]) || STOP.has(g[n - 1]) || g.some((x) => x.length < 2 || /^\d+$/.test(x))) continue;
      const k = g.join(' ');
      out.set(k, (out.get(k) || 0) + 1);
    }
  }
  return out;
}

export type Term = { term: string; target_range: { min: number; max: number }; pages: number; avg: number };

// A term counts when at least `minPages` of the pages use it. The range is the 25th to 75th percentile of its counts on those pages.
export function buildTerms(pageTexts: string[], { minPages = Math.max(2, Math.ceil(pageTexts.length * 0.4)), top = 80 } = {}): Term[] {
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
    .replace(/\s+/g, ' ')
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

const MEDIA_HOST = /(^|\.)(google|bing|duckduckgo|youtube|pinterest|facebook|instagram|reddit|quora|wikipedia)\./i;

export async function getTermsForKeyword(keyword: string, o: { pages?: number; region?: string } = {}) {
  const n = Math.min(5, o.pages ?? 5);
  // Keep only pages that really are about the keyword: not search engines or media sites, and the text must contain most of the keyword's words.
  const kw = tokens(keyword).filter((w) => !STOP.has(w) && w.length > 1);
  const relevant = (x: SerpResult) => {
    if (MEDIA_HOST.test(x.domain)) return false;
    const have = new Set(tokens(x.extracted!.content!));
    return kw.length === 0 || kw.filter((w) => have.has(w)).length / kw.length >= 0.6;
  };
  const read = (r: { results: SerpResult[] }) => r.results.filter((x) => x.extracted?.content && !x.extracted.error && relevant(x));
  // The search server sometimes answers with a results page for a different query, and its extractor cannot read
  // every page. So pages are GATHERED across attempts (fresh retry past the cache, then the other engine first),
  // never thrown away, and a result the extractor could not read is fetched directly as a fallback.
  const got = new Map<string, SerpResult>();
  let lastError = '';
  for (const attempt of [{}, { fresh: true }, { fresh: true, order: [...engines()].reverse() }] as { fresh?: boolean; order?: Engine[] }[]) {
    const r = await searchFirst(keyword, { limit: 10, extract: n, region: o.region ?? 'IN', fresh: attempt.fresh }, attempt.order);
    if (r.error) { lastError = r.error; continue; }
    // Redirect URLs (google /url?q=, bing /ck/a, ddg /l/?uddg=) are resolved first, so the real host is what
    // MEDIA_HOST and relevant() see, and the real page is what the fallback fetches. Dedupe is by normalized
    // URL, so http/https, www. and utm params never count the same page twice.
    const results = r.results.map((x) => { const u = unwrapRedirect(x.url); return u === x.url ? x : { ...x, url: u, domain: hostOf(u) || x.domain }; });
    for (const x of read({ results })) { const k = normalizeUrl(x.url); if (!got.has(k)) got.set(k, x); }
    for (const x of results) { // the extractor failed on these: read them ourselves, best-ranked first
      if (got.size >= n) break;
      const k = normalizeUrl(x.url);
      if (got.has(k) || (x.extracted?.content && !x.extracted.error) || MEDIA_HOST.test(x.domain)) continue;
      const content = await fetchPageText(x.url);
      if (!content) continue;
      const y = { ...x, extracted: { content } };
      if (relevant(y)) got.set(k, y);
    }
    if (got.size >= 3) break;
  }
  const withText = [...got.values()].slice(0, n);
  if (withText.length < 3) throw new Error(lastError || `Only ${withText.length} ranking page(s) could be read for "${keyword}"; need at least 3`);
  return { editorId: null, source: 'openserp', pages: withText.map((x) => x.url), terms: buildTerms(withText.map((x) => x.extracted!.content!)) };
}
