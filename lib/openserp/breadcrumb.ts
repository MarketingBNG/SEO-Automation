// Finds the page behind an opaque Google link. Google now lists most results as /goto?url=<token>: the destination
// is not in the link, and the /goto page itself answers 200 with a script-only page (no Location header, no meta
// refresh; checked 29 Dec 2026), so it cannot be resolved without running Google's script. The result still shows
// Google's breadcrumb ("irs.gov › forms-pubs › about-form-ss-4", OpenSerp's display_url), and that is enough:
//   1. a complete breadcrumb of URL slugs is the path: https://irs.gov/forms-pubs/about-form-ss-4
//   2. a cut ("how-to-get-an-emplo...") or labelled ("Home › Hiring resources") one is looked up in the site's sitemap,
//      matching the breadcrumb's slugs and the result's title.
// Every candidate is checked by reading it: the page must carry most words of the result's title. Only the ranked
// website is contacted (robots.txt, sitemap, the page), never a search engine, so no proxy data is used.

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const STOP = new Set('a an and are as at be by for from how in into is it of on or the to what with your you vs'.split(' '));
const words = (s: string) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter((w) => w.length > 1 && !STOP.has(w));

export type Breadcrumb = { host: string; segs: string[]; tail: string | null; labelled: boolean };

// "https://www.irs.gov › tin › itin › how-to-apply..." -> host irs.gov, segs [tin, itin], tail "how-to-apply".
export function parseBreadcrumb(display: string | undefined | null): Breadcrumb | null {
  const parts = String(display || '').split(/\s*›\s*/).map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return null;
  const host = parts[0].replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/.*$/, '').toLowerCase();
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) return null;
  const rest = parts.slice(1);
  let tail: string | null = null;
  const last = rest[rest.length - 1];
  if (last && /(\.\.\.|…)$/.test(last)) { tail = last.replace(/(\.\.\.|…)$/, '').trim().toLowerCase() || null; rest.pop(); }
  // A slug has no spaces and no capitals; "Home", "Hiring resources" are labels, not parts of the path.
  const labelled = rest.some((s) => /\s|[A-Z]/.test(s)) || (!!tail && /\s/.test(tail));
  return { host, segs: rest.map((s) => s.toLowerCase()), tail, labelled };
}

// Direct guesses, only for a complete breadcrumb of slugs.
export function directCandidates(b: Breadcrumb): string[] {
  if (b.labelled || b.tail) return [];
  const path = b.segs.length ? `/${b.segs.join('/')}` : '/';
  return [`https://${b.host}${path}`, `https://www.${b.host}${path}`, ...(b.segs.length ? [`https://${b.host}${path}/`] : [])];
}

// How well a sitemap URL fits the breadcrumb and the title. -1 when it cannot be the page.
export function scoreUrl(u: string, b: Breadcrumb, title: string): number {
  let url: URL;
  try { url = new URL(u); } catch { return -1; }
  if (url.hostname.toLowerCase().replace(/^www\./, '') !== b.host) return -1;
  const segs = url.pathname.toLowerCase().split('/').filter(Boolean);
  if (!b.labelled && b.segs.some((s) => !segs.includes(s))) return -1; // Google may skip a segment, never invent one
  if (b.tail && !b.labelled && !segs.some((s) => s.startsWith(b.tail!))) return -1;
  const slug = new Set(words(segs.join(' ')));
  const tw = words(title.replace(/\s*[|–—-]\s*[^|–—-]*$/, '').replace(/\.\.\.|…/g, ''));
  const hit = tw.filter((w) => slug.has(w)).length;
  return (tw.length ? hit / tw.length : 0) + (b.tail && segs.some((s) => s.startsWith(b.tail!)) ? 1 : 0);
}

// Reads at most `max` bytes of a URL on the ranked site. Null on any failure.
async function getText(url: string, max = 3_000_000, timeoutMs = 10000): Promise<string | null> {
  try {
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(timeoutMs), headers: { 'User-Agent': UA, Accept: 'text/html,application/xml,text/xml,text/plain' } });
    if (!res.ok || !res.body) return null;
    const reader = res.body.getReader();
    const dec = new TextDecoder('utf-8');
    let out = '', bytes = 0;
    while (bytes < max) { const { done, value } = await reader.read(); if (done) break; bytes += value.byteLength; out += dec.decode(value, { stream: true }); }
    await reader.cancel().catch(() => {});
    return out;
  } catch { return null; }
}

const locs = (xml: string) => [...xml.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]\s]+)/gi)].map((m) => m[1].replace(/&amp;/g, '&'));

// The site's sitemap URLs that best fit the breadcrumb, best first (at most `top`). Reads robots.txt's Sitemap lines
// (or /sitemap.xml, /sitemap_index.xml), and at most 6 child sitemaps of an index, preferring ones whose name shares
// a word with the breadcrumb or the title (post, page and blog maps next). Gzipped maps are skipped.
export async function sitemapCandidates(b: Breadcrumb, title: string, top = 3, deadline = Date.now() + 20000): Promise<string[]> {
  const base = [`https://${b.host}`, `https://www.${b.host}`];
  let roots: string[] = [];
  for (const origin of base) {
    const robots = await getText(`${origin}/robots.txt`, 200_000, 6000);
    if (robots) roots = [...robots.matchAll(/^\s*sitemap:\s*(\S+)/gim)].map((m) => m[1]);
    if (roots.length) break;
  }
  if (!roots.length) roots = [`https://${b.host}/sitemap.xml`, `https://${b.host}/sitemap_index.xml`, `https://www.${b.host}/sitemap.xml`];
  const hints = new Set([...b.segs, ...(b.tail ? [b.tail] : []), ...words(title)].flatMap((s) => words(s)));
  const pages = new Set<string>();
  const queue = roots.filter((r) => !/\.gz$/i.test(r)).slice(0, 3);
  let fetched = 0;
  while (queue.length && fetched < 8 && Date.now() < deadline) {
    const xml = await getText(queue.shift()!);
    fetched++;
    if (!xml) continue;
    const found = locs(xml);
    if (/<sitemapindex/i.test(xml)) {
      const kids = found.filter((k) => !/\.gz$/i.test(k));
      const rank = (k: string) => (words(k).some((w) => hints.has(w)) ? 2 : 0) + (/post|page|blog|article|guide|resource/i.test(k) ? 1 : 0);
      queue.push(...kids.sort((x, y) => rank(y) - rank(x)).slice(0, 6));
    } else found.forEach((u) => pages.add(u));
  }
  return [...pages].map((u) => ({ u, s: scoreUrl(u, b, title) })).filter((x) => x.s > 0.3).sort((x, y) => y.s - x.s).slice(0, top).map((x) => x.u);
}

// True when a page's text carries most of the result's title words (the page Google listed, not a neighbour).
export function matchesTitle(title: string, text: string): boolean {
  const tw = words(String(title || '').replace(/\s*[|–—]\s*[^|–—]*$/, '').replace(/\.\.\.|…/g, ''));
  if (tw.length < 2) return true;
  const have = new Set(words(String(text || '').slice(0, 200_000)));
  return tw.filter((w) => have.has(w)).length / tw.length >= 0.6;
}

// The page behind an opaque link: its URL and text, or null. `read` returns a page's readable text (or null).
export async function resolveByBreadcrumb(
  r: { title: string; displayUrl?: string; domain?: string },
  read: (url: string) => Promise<string | null>,
): Promise<{ url: string; text: string } | null> {
  const b = parseBreadcrumb(r.displayUrl) || (r.domain ? parseBreadcrumb(r.domain) : null);
  if (!b) return null;
  const tryAll = async (urls: string[]) => {
    for (const u of urls) {
      const text = await read(u);
      if (text && matchesTitle(r.title, text)) return { url: u, text };
    }
    return null;
  };
  return (await tryAll(directCandidates(b))) || (await tryAll(await sitemapCandidates(b, r.title)));
}
