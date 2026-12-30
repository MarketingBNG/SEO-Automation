// Module 3: Surfer clone. Reads the pages that rank for a keyword and works out which words and phrases
// they use, and how often. Output matches lib/surfer.ts getTermsForKeyword: { editorId, terms: [{ term, target_range: { min, max } }] },
// so lib/researchBrief.ts and lib/blogKeywords.ts can switch over without changes.
import { searchFirst, hostOf, googleAllowed, type SerpResult, type Engine } from './client';
import { cacheGet, cachePut } from './guard';
import { resolveByBreadcrumb } from './breadcrumb';
import { offSensePage } from '../seolab/promptHygiene';

const STOP = new Set(('a an and are as at be but by for from has have he her his i if in into is it its of on or our she so than that the their them then there these they this to was we were what when which who will with you your not can do does how more most also about up out all any been being just like may one only other over some such their very would should could ' +
  // Contractions are stop words too: "you're" and "you'll" took places in the EIN list (29 Dec 2026).
  "you're you'll you've you'd it's we're we'll we've they're they'll they've i'm i've i'll don't doesn't didn't can't won't isn't aren't wasn't there's that's what's here's let's").split(' '));

export function tokens(text: string): string[] {
  // A markdown link keeps its text ("[Form W-7, Application for Individual Taxpayer Identification Number](url)" is page
  // content; dropping it whole lost that term on irs.gov, 29 Dec 2026); an image's alt text and every URL go.
  // "U.S." and "U.S.A." are one word ("us", "usa"), not the letters u and s; a curly apostrophe is a plain one, so
  // "LLC’s" stays one word and leaves no stray "s".
  return text.toLowerCase().replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\[([^\]]*)\]\([^)]*\)/g, ' $1 ').replace(/https?:\/\/\S+/g, ' ')
    .replace(/[\u2018\u2019]/g, "'").replace(/\bu\.\s?s\.(\s?a\.)?/g, (m) => (/a\.$/.test(m) ? ' usa ' : ' us '))
    .replace(/[^a-z0-9'\s-]/g, ' ').split(/\s+/).map((w) => w.replace(/^['-]+|['-]+$/g, '')).filter(Boolean);
}

// A number is part of a term only when it names something: "Form 8938", "Section 6038", "Schedule 3" (Surfer's FBAR
// list has "form 8938", which the clone dropped with every other number; 29 Dec 2026). Elsewhere a number ("in 2025",
// "step 1", "top 10") is dropped as before.
const NUMBER_LABELS = new Set('form forms section sec schedule publication pub rule chapter article clause notice letter gstr itr cp'.split(' '));
const wordOk = (g: string[], j: number) => {
  const x = g[j];
  if (/^\d+$/.test(x)) return j > 0 && NUMBER_LABELS.has(g[j - 1]);
  // A single letter counts inside a phrase ("c corporation", "schedule c", "s corp": Surfer has "c corporation"), never alone.
  if (x.length < 2) return g.length > 1 && x !== 'a' && x !== 'i';
  return true;
};

// Two spellings of one term are one term: "form w-7" / "form w 7", "c-corporation" / "c corporation", "itin application"
// / "itin applications", "need an ein" / "needs an ein". Each took its own writer slot and split its page count, so
// neither reached the 30% rule on its own (comparison test, 29 Dec 2026).
const singular = (w: string) => {
  if (w.length <= 3 || !w.endsWith('s') || /(ss|us|is|'s)$/.test(w)) return w;
  if (/(x|ch|sh|ss)es$/.test(w)) return w.slice(0, -2);
  if (/ies$/.test(w) && w.length > 4) return `${w.slice(0, -3)}y`;
  return w.slice(0, -1);
};
export const termKey = (term: string) => term.toLowerCase().replace(/-/g, ' ').split(/\s+/).filter(Boolean).map(singular).join(' ');

// Where a phrase must stop: a table cell (markdown "|"), a line, a bullet, a sentence end, a dash used as a pause.
// Without these, a table row "| Fee-based | Yes | Yes |" gave the term "fee-based yes yes" and two sentences glued
// into "certificates these must" (SEO Lab ITIN prompt, 28 Dec 2026).
const SEGMENT = /[|•·\n\r\t]+|[.!?;:](?=\s|$)|\s[-\u2013\u2014]\s/;
// "U.S." is read as "US" before the text is cut at sentence ends, or "U.S. tax" was cut after "U.S" and left the term "u s".
export const segments = (text: string): string[] => String(text || '').replace(/\b[Uu]\.\s?[Ss]\.(\s?[Aa]\.)?/g, (m) => (/a\.$/i.test(m) ? 'USA' : 'US')).split(SEGMENT).filter((x) => x && x.trim());

// Counts 1-4 word phrases per page (a phrase never starts or ends on a stop word, never crosses a segment, and never
// repeats a word: "yes yes").
export function countTerms(text: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const seg of segments(text)) {
    const w = tokens(seg);
    // Up to 4 words: Surfer's terms include "individual taxpayer identification number" and "federal income tax return",
    // which a 3-word limit could never produce (comparison test, 29 Dec 2026).
    for (let n = 1; n <= 4; n++) {
      for (let i = 0; i + n <= w.length; i++) {
        const g = w.slice(i, i + n);
        if (STOP.has(g[0]) || STOP.has(g[n - 1]) || g.some((_, j) => !wordOk(g, j))) continue;
        if (new Set(g).size < g.length) continue;
        const k = g.join(' ');
        out.set(k, (out.get(k) || 0) + 1);
      }
    }
  }
  return out;
}

// headings: on how many pages the term is in a heading (a markdown # line); Surfer marks heading terms too, and they
// rank high in its lists.
export type Term = { term: string; target_range: { min: number; max: number }; pages: number; avg: number; headings?: number };
const headingText = (text: string) => String(text || '').split(/\n+/).filter((l) => /^\s*#{1,6}\s/.test(l)).join('\n');

// A term counts when at least `minPages` of the pages use it (30%, at least 2, but never more than the pages read, so
// terms come even from one or two pages). The range is the 25th to 75th percentile of its counts on those pages.
export function buildTerms(pageTexts: string[], { minPages = Math.min(pageTexts.length, Math.max(2, Math.ceil(pageTexts.length * 0.3))), top = 300 } = {}): Term[] {
  // Spellings of one term are counted together (termKey); the term is shown in its most used spelling.
  const surfaces = new Map<string, Map<string, number>>();
  const byKey = (m: Map<string, number>, track = false) => {
    const out = new Map<string, number>();
    m.forEach((c, k) => {
      const key = termKey(k);
      out.set(key, (out.get(key) || 0) + c);
      if (track) { const s = surfaces.get(key) || new Map<string, number>(); s.set(k, (s.get(k) || 0) + c); surfaces.set(key, s); }
    });
    return out;
  };
  const per = pageTexts.map((t) => byKey(countTerms(t), true));
  const perHead = pageTexts.map((t) => byKey(countTerms(headingText(t))));
  const all = new Set<string>();
  per.forEach((m) => m.forEach((_, k) => all.add(k)));
  const rows: Term[] = [];
  for (const key of all) {
    const term = [...(surfaces.get(key) || new Map([[key, 1]]))].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
    const counts = per.map((m) => m.get(key) || 0);
    const used = counts.filter((c) => c > 0).sort((a, b) => a - b);
    if (used.length < minPages) continue;
    const q = (p: number) => used[Math.min(used.length - 1, Math.floor(p * used.length))];
    const lo = q(0.25), hi = q(0.75);
    rows.push({ term, target_range: { min: lo, max: Math.max(hi, lo) }, pages: used.length, avg: used.reduce((s, c) => s + c, 0) / pageTexts.length, headings: perHead.filter((m) => m.has(key)).length });
  }
  // Longer phrases and wider use rank first; a one-word term already inside a kept phrase is dropped.
  rows.sort((a, b) => b.pages * b.term.split(' ').length - a.pages * a.term.split(' ').length || b.avg - a.avg);
  const kept: Term[] = [];
  for (const r of rows) {
    if (kept.length >= top) break;
    // Whole words only: "pan" is not inside "company registration" (a plain substring test dropped it).
    if (r.term.split(' ').length === 1 && kept.some((k) => ` ${k.term} `.includes(` ${r.term} `) && k.pages >= r.pages)) continue;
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

// How many ranking pages a keyword's terms are built from. Surfer reads about 10 of Google's top pages; with 1 or 2
// pages every phrase of one site passes the "used on 40% of pages" rule, so one H&R Block offer page gave the ITIN
// terms "no cash value" and "void if transferred" (comparison test, 29 Dec 2026: 0 of Surfer's top 30 terms).
// LAB_TERMS_PAGES, 3 to 10.
export const termsPages = () => Math.min(10, Math.max(3, Number(process.env.LAB_TERMS_PAGES) || 10));
// Below this many readable pages, one more Google page (results 11-20) is read before the terms are built.
const MIN_GOOD_PAGES = 6;
// At most this many pages from one site, so one site's template text cannot pass the 40% rule on its own.
const PER_SITE = 2;
// Fewer pages than this and the terms are marked low quality (quality: 'low').
const LOW_QUALITY_BELOW = 4;

// Legal small print and promotions: offer terms, disclaimers, cookie and copyright lines. They sit inside the page
// body (outside <footer>), so htmlToText keeps them, and on a page whose main text is drawn by script they are all
// that is left. A line with one strong sign, or two weak ones, is dropped before the terms are counted.
const LEGAL_STRONG = /\b(terms (and|&) conditions|void where prohibited|restrictions (may )?apply|no cash value|not valid (with|in|for)|offer (is )?(valid|expires|ends|good)|valid (only )?(at|for) (participating|new)|participating (locations|offices)|reserves? the right|all rights reserved|copyright|cookies?|privacy (policy|notice)|unsubscribe|promo(tion(al)?)? code|coupon|limited[- ]time|see (offer )?details|member fdic|subject to (change|approval|credit)|for (general )?informational purposes|does not (constitute|provide|create) (legal|tax|an attorney)|not (intended|meant) (as|to be) (legal|tax)|registered trademarks?|trademarks? of|affiliate (links?|commissions?)|advertis(ement|ing disclosure)|refer(ral)? (a friend|bonus)|new clients? only|terms of (use|service))\b|©/i;
// Promotion words only: tax words such as refund, eligible, valid, expired and cancel are normal on these topics (an
// ITIN page says "refund" and "eligible" in one line), so they are not signs here.
const LEGAL_WEAK = /\b(offer|offers|participating|discount|discounts|promotion|promotional|redeem|redeemed|coupon|prohibited|pathward|emerald|disbursed|waived|cashback|voucher)\b/gi;
export function cleanPageText(text: string): string {
  return String(text || '')
    .split(/\n+/)
    .filter((line) => {
      const l = line.trim();
      if (!l) return false;
      if (LEGAL_STRONG.test(l)) return false;
      if ((l.match(LEGAL_WEAK) || []).length >= 2) return false;
      // A menu line: only links, each a short label ("Home", "Our services"). A link with a real sentence or title as its
      // text is content and stays.
      const anchors = [...l.matchAll(/(?<!!)\[([^\]]*)\]\([^)]*\)/g)].map((m) => m[1].trim());
      const bare = l.replace(/!?\[[^\]]*\]\([^)]*\)/g, ' ').replace(/https?:\/\/\S+/g, ' ').replace(/[*#>|,\-\s]+/g, ' ').trim();
      if (bare.split(/\s+/).filter(Boolean).length < 2 && (anchors.length ? anchors.every((a) => a.split(/\s+/).filter(Boolean).length <= 3) : /https?:\/\//.test(l))) return false;
      return true;
    })
    .join('\n');
}

// Keyword words that do not decide what a page is about ("itin services": a page on ITINs that never says "services"
// is still about the keyword, so irs.gov's ITIN page counts). The other words must be on the page.
const LOOSE = new Set('services service online best free guide process application applications apply filing file requirements requirement fees fee cost costs price prices near list top checklist how step steps'.split(' '));
const stem = (w: string) => (w.length > 3 ? w.replace(/ies$/, 'y').replace(/s$/, '') : w);
export function aboutKeyword(keyword: string, title: string, text: string): boolean {
  const all = `${title || ''} ${text || ''}`;
  if (!namesPlaces(keyword, all)) return false;
  const kw = tokens(keyword).filter((w) => !STOP.has(w) && w.length > 1 && !PLACES[w]);
  const core = kw.filter((w) => !LOOSE.has(w));
  const need = core.length ? core : kw;
  if (!need.length) return true;
  const have = new Set(tokens(all).map(stem));
  return need.filter((w) => have.has(stem(w))).length / need.length >= (core.length ? 0.67 : 0.6);
}

// Terms change slowly (they come from competitors' pages), so a keyword's terms are kept for 30 days
// (LAB_TERMS_CACHE_DAYS). Within that time asking again costs no search and no proxy data.
const termsCacheHours = () => Math.max(1, Number(process.env.LAB_TERMS_CACHE_DAYS) || 30) * 24;
// v4 (29 Dec 2026): up to 10 pages, legal and promo lines removed, Google /goto results found by breadcrumb; older
// terms (built from 1-5 uncleaned pages) are not reused.
// v9 (29 Dec 2026): numbers after Form/Section, single letters ("c corporation"), U.S., and spellings merged; v8 pools are rebuilt.
// v10 (30 Dec 2026): pages about an acronym's other sense are left out (offSensePage); v9 pools are rebuilt.
// v11 (30 Dec 2026): the trained Surfer-clone model's 40 terms (modelTerms, lib/seolab/termModel) are kept beside the
// pool; v10 pools are rebuilt once, from the saved Google pages (no search, no proxy data).
const termsCacheKey = (keyword: string, region: string, n: number) => ({ terms: keyword.toLowerCase().trim(), region, n, v: 11 });
// True when the keyword's terms are still kept (fetched within the last 30 days): asking costs nothing.
// Terms built from another engine's results (Google refused that day) are kept 1 day, not 30: the next day's
// Google page 1 (what the rank check reads) replaces them.
async function keptTerms<T extends { basedOn?: string }>(key: unknown): Promise<T | null> {
  const v = await cacheGet<T>(key, termsCacheHours());
  if (v && v.basedOn && v.basedOn !== 'google' && !(await cacheGet<T>(key, 24))) return null;
  // A low-quality pool (fewer than LOW_QUALITY_BELOW pages read) is kept 1 day, so the next day can read more pages.
  if (v && (v as any).quality === 'low' && !(await cacheGet<T>(key, 24))) return null;
  return v;
}
export async function hasKeptTerms(keyword: string, region = 'IN'): Promise<boolean> {
  return (await keptTerms(termsCacheKey(keyword, region, termsPages()))) !== null;
}
// The kept terms themselves (the same answer getTermsForKeyword gives), or null: no search and no page read.
export async function keptTermsForKeyword(keyword: string, region = 'IN') {
  return keptTerms<any>(termsCacheKey(keyword, region, termsPages()));
}

export async function getTermsForKeyword(keyword: string, o: { pages?: number; region?: string } = {}) {
  const n = Math.min(termsPages(), o.pages ?? termsPages());
  const region = o.region ?? 'IN';
  const termsKey = termsCacheKey(keyword, region, n);
  const kept = await keptTerms<{ editorId: null; source: string; basedOn?: string; pages: string[]; terms: ReturnType<typeof buildTerms> }>(termsKey);
  if (kept) return kept;
  // Pages are GATHERED across sources (saved Google pages, then a search, then Google page 2), never thrown away.
  // Each page's text is cleaned of small print first, then kept only when it is about the keyword.
  const got = new Map<string, SerpResult>();
  const perSite = new Map<string, number>();
  const usedEngines = new Set<string>();
  const tried = new Set<string>();
  const rejected: SerpResult[] = []; // readable but off-topic: used only when nothing else could be read
  let lastError = '';
  const keep = (k: string, x: SerpResult, engine: string) => {
    got.set(k, x);
    perSite.set(hostOf(x.url) || x.domain, (perSite.get(hostOf(x.url) || x.domain) || 0) + 1);
    usedEngines.add(engine);
  };
  // Redirect URLs (google /url?q=, bing /ck/a, ddg /l/?uddg=) are resolved first, so the real host is what the
  // filters see and the real page is what is read. Pages are read directly (not through the proxy), 4 at a time.
  const take = async (list: SerpResult[], engine: string) => {
    // An opaque Google /goto link (no destination in it) is keyed by site and title until its page is found.
    const siteOf = (x: SerpResult) => (isEngineLink(x.url) ? x.domain : hostOf(x.url) || x.domain);
    const queue = list
      .map((x) => { const u = unwrapRedirect(x.url); return u === x.url ? x : { ...x, url: u, domain: hostOf(u) || x.domain }; })
      .filter((x) => {
        const k = isEngineLink(x.url) ? `goto:${x.domain}|${x.title}` : normalizeUrl(x.url);
        if (tried.has(k) || got.has(k) || MEDIA_HOST.test(x.domain) || (isEngineLink(x.url) && !x.displayUrl && !x.domain)) return false;
        tried.add(k);
        return true;
      });
    for (let i = 0; i < queue.length && got.size < n; i += 4) {
      const batch = queue.slice(i, i + 4).filter((x) => (perSite.get(siteOf(x)) || 0) < PER_SITE);
      const pages = await Promise.all(batch.map(async (x): Promise<{ url: string; text: string } | null> => {
        // The link is never opened: the page is found from Google's breadcrumb on the ranked site itself.
        if (isEngineLink(x.url)) {
          const found = await resolveByBreadcrumb(x, readPageDirect).catch(() => null);
          if (!found) return null;
          const text = cleanPageText(found.text);
          return text.length >= 600 ? { url: found.url, text } : null;
        }
        const raw = x.extracted?.content && !x.extracted.error ? x.extracted.content : await readPageDirect(x.url);
        const text = raw ? cleanPageText(raw) : '';
        return text.length >= 600 ? { url: x.url, text } : null;
      }));
      batch.forEach((x, j) => {
        const page = pages[j];
        if (!page || got.size >= n) return;
        const k = normalizeUrl(page.url);
        if (got.has(k) || (perSite.get(hostOf(page.url) || x.domain) || 0) >= PER_SITE) return;
        const y = { ...x, url: page.url, domain: hostOf(page.url) || x.domain, extracted: { content: page.text } };
        // A page about the acronym's other sense (a loan's APR for "apr filing") is never used, not even as a fallback.
        if (offSensePage(keyword, x.title || '', page.url, page.text)) return;
        if (aboutKeyword(keyword, x.title || '', page.text)) keep(k, y, engine);
        else rejected.push(y);
      });
    }
  };
  const fromSnapshot = (snap: any) => snap.serp.organic.map((x: any) => ({ rank: x.position, engine: 'google', title: x.title || '', url: x.url, domain: x.domain || hostOf(x.url), snippet: x.snippet || '', displayUrl: x.displayUrl }) as SerpResult);
  // First the Google page 1 the rank check saved (seolab_serp_snapshots), for the keyword's market and then the
  // other market: no search, no proxy data. The brief covers both the US and India, as the writer does.
  const markets = region === 'IN' ? ['IN', 'US'] : [region, 'IN'];
  for (const m of markets) {
    if (got.size >= n) break;
    const snap = await import('../seolab/serpStore').then((s) => s.getSerpSnapshot(keyword, 'google', m)).catch(() => null);
    if (snap && !snap.degraded && snap.serp?.organic?.length && Date.now() - new Date(snap.fetchedAt).getTime() < 7 * 24 * 3600000) await take(fromSnapshot(snap), 'google');
  }
  // Then a Google search (usually a cache hit: the rank check made it), and Google page 2 when page 1 left fewer
  // than MIN_GOOD_PAGES readable pages. Each new page is one search through Webshare. Google only, as production.
  if (googleAllowed() && got.size < MIN_GOOD_PAGES) {
    for (const attempt of [{}, { start: 10 }, ...(got.size ? [] : [{ fresh: true }])] as { fresh?: boolean; start?: number }[]) {
      if (got.size >= MIN_GOOD_PAGES) break;
      const r = await searchFirst(keyword, { limit: 10, region, fresh: attempt.fresh, start: attempt.start }, ['google']);
      if (r.error) { lastError = r.error; continue; }
      if (r.unrelated) { lastError = `${r.engine} answered with results for a different query`; continue; }
      await take(r.results, r.engine);
    }
  }
  // Nothing passed the topic filter: the readable pages Google ranked are used as they are, as Surfer reads
  // Google's top pages ("american gst rate": Indian GST pages without the US, US sales tax pages without "gst").
  if (!got.size) for (const y of rejected.slice(0, n)) keep(normalizeUrl(y.url), y, 'google');
  const withText = [...got.values()].slice(0, n);
  if (!withText.length) throw new Error(lastError || `No ranking page could be read for "${keyword}"`);
  const basedOn = usedEngines.size === 1 && usedEngines.has('google') ? 'google' : [...usedEngines].join('+');
  // The model's pick (the lab's coverage terms, lib/seolab/termModel); the pool below stays as it was for every other
  // reader. A model that cannot run leaves the earlier rule-based pick in place.
  const model = await import('../seolab/termModel')
    .then((m) => (m.termModelOn() ? { name: m.MODEL_NAME, terms: m.modelTermsFor(keyword, withText.map((x) => ({ url: x.url, text: x.extracted!.content! }))) } : null))
    .catch((e) => { console.error('[seolab] term model failed:', e?.message || e); return null; });
  const result = {
    editorId: null,
    source: 'openserp',
    basedOn,
    quality: withText.length < LOW_QUALITY_BELOW ? 'low' : 'ok',
    pages: withText.map((x) => x.url),
    terms: buildTerms(withText.map((x) => x.extracted!.content!)),
    ...(model?.terms.length ? { modelTerms: model.terms, termModel: model.name } : {}),
  };
  await cachePut(termsKey, result);
  return result;
}
