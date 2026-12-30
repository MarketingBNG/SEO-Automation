// SEO Lab: is each keyword already covered on usaindiacfo.com? For every keyword of the month the lab
// says "refresh <url>" (a live post or page already answers this search), "new angle" (related posts exist
// but none answers this search, so a new post takes a distinct angle and links to them) or "new" (nothing on
// the site covers it). The judge is Claude Opus 5.5, in one call for the whole list, reading the site itself:
// every live post (title, address, dates, length, meta description, every H2/H3, FAQ questions, opening
// text), the service pages, where Google ranks our pages for the keyword, and the strategy's own note.
// It only reads the website (through the dashboard connector and its public sitemap); nothing is changed.
// Cost: one batch request (half price, no fast mode), recorded on the AI credits page as "SEO Lab site check".
import crypto from 'crypto';
import { kvGet, kvSet } from './store';
import { getSerpSnapshot } from './serpStore';

export type SiteDecision = 'refresh' | 'angle' | 'new';
export type SiteVerdict = {
  keyword: string;
  decision: SiteDecision;
  url: string; // the post or page to refresh (refresh only)
  related: { url: string; why: string }[]; // posts to link to and not repeat
  angle: string; // the distinct angle (new angle only)
  reason: string;
  confidence: 'high' | 'medium' | 'low';
  recentlyUpdated: boolean;
};
export type SiteCheck = {
  key: string;
  status: 'running' | 'done' | 'failed';
  startedAt: string;
  finishedAt?: string;
  error?: string;
  keywords: string[];
  verdicts?: Record<string, SiteVerdict>;
  inventory?: { posts: number; pages: number; newest: string };
  by?: string;
  attempts?: number; // runs that failed in a row for this list (the automatic retry stops at AUTO_RETRIES)
};

export type SitePage = { url: string; path: string; kind: 'post' | 'page'; title: string; meta: string; updated: string; published: string; words: number; headings: string[]; faq: string[]; intro: string };

const MODEL = () => process.env.LAB_SITE_CHECK_MODEL || 'claude-opus-5-5';
const STALE_MS = 50 * 60_000; // a check still "running" after this long died with a restart: it may start again
// A failed check starts again by itself (page open or the daily run), at most AUTO_RETRIES times in a row for one list
// and RETRY_AFTER_MS after the last failure, so a lasting fault cannot spend Claude credits on every page load.
// Recheck site (admin) still runs it at any time (user, 30 Dec 2026: no button press needed).
export const AUTO_RETRIES = 3;
export const RETRY_AFTER_MS = 30 * 60_000;
const PAGES_KEY = 'lab-site-pages:v1';
const PAGES_TTL = 7 * 86_400_000;

const decode = (s: string) =>
  String(s || '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&rsquo;|&lsquo;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const textOf = (html: string) => decode(String(html || '').replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const pathOf = (url: string) => { try { const u = new URL(url); return u.pathname.endsWith('/') ? u.pathname : `${u.pathname}/`; } catch { return url; } };
const day = (d: string | null | undefined) => (d ? String(d).slice(0, 10) : '');

/** Headings (H2 and H3, in order), the FAQ questions and the opening text of an article's HTML. */
export function outlineOf(html: string): { headings: string[]; faq: string[]; intro: string; words: number } {
  const headings: string[] = [];
  const faq: string[] = [];
  let inFaq = false;
  for (const m of String(html || '').matchAll(/<h([23])[^>]*>([\s\S]*?)<\/h\1>/gi)) {
    const t = textOf(m[2]);
    if (!t) continue;
    if (m[1] === '2') inFaq = /^(frequently asked questions|faqs?|common questions)\b/i.test(t);
    else if (inFaq) { faq.push(t); continue; }
    headings.push(m[1] === '3' ? `- ${t}` : t);
  }
  const text = textOf(html);
  const words = text ? text.split(' ').length : 0;
  return { headings, faq, intro: text.split(' ').slice(0, 90).join(' '), words };
}

// The service and other pages (not posts): title, meta description and headings, from the public
// sitemap. Read at most once a week; a page that does not answer is left out.
async function sitePages(origin: string): Promise<SitePage[]> {
  const kept = await kvGet<{ at: number; pages: SitePage[] }>(PAGES_KEY).catch(() => null);
  if (kept?.value?.pages?.length && Date.now() - kept.value.at < PAGES_TTL) return kept.value.pages;
  const get = async (url: string) => {
    const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (USAIndiaCFO dashboard site check)' }, signal: AbortSignal.timeout(15_000) });
    return r.ok ? r.text() : '';
  };
  const xml = await get(`${origin}/sitemap-pages.xml`).catch(() => '');
  const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim()).filter((u) => u.startsWith(origin));
  const pages: SitePage[] = [];
  let i = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (i < urls.length) {
      const url = urls[i++];
      const html = await get(url).catch(() => '');
      if (!html) continue;
      const title = textOf(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] || '');
      const meta = decode(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i.exec(html)?.[1] || '');
      const body = /<main[\s\S]*?<\/main>/i.exec(html)?.[0] || html;
      const o = outlineOf(body);
      pages.push({ url, path: pathOf(url), kind: 'page', title, meta, updated: '', published: '', words: o.words, headings: o.headings.slice(0, 12), faq: o.faq.slice(0, 8), intro: o.intro });
    }
  }));
  if (pages.length) await kvSet(PAGES_KEY, { at: Date.now(), pages }).catch(() => {});
  return pages;
}

/** Every live post (through the dashboard's website connector) and the site's other pages. */
export async function siteInventory(): Promise<{ posts: SitePage[]; pages: SitePage[] }> {
  const { livePosts } = await import('@/lib/site');
  const live = await livePosts({ full: true, budgetMs: 4 * 60_000 });
  const posts: SitePage[] = live.map((p) => {
    const o = outlineOf(p.content);
    return {
      url: p.link,
      path: pathOf(p.link),
      kind: 'post',
      title: decode(p.title),
      meta: decode(p.seoDescription || textOf(p.excerpt)),
      updated: day(p.modified),
      published: day(p.date),
      words: o.words,
      headings: o.headings,
      faq: o.faq,
      intro: o.intro,
    };
  });
  const origin = (() => { try { return new URL(live[0]?.link || '').origin; } catch { return ''; } })();
  const pages = origin ? await sitePages(origin).catch(() => []) : [];
  const postPaths = new Set(posts.map((p) => p.path));
  return { posts, pages: pages.filter((p) => !postPaths.has(p.path)) };
}

// Topic words: lower case, no small words, plural and hyphen forms folded, "U.S." read as "us".
const STOP = new Set(['the', 'and', 'for', 'with', 'how', 'what', 'why', 'when', 'your', 'you', 'are', 'from', 'into', 'about', 'can', 'does', 'this', 'that', 'its', 'our', 'all', 'new', 'not', 'who', 'which', 'a', 'an', 'of', 'to', 'in', 'on', 'is', 'do', 'guide', 'complete', 'usaindiacfo', 'insights']);
const fold = (w: string) => (w.length > 4 && w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
export const topicWords = (text: string) => [...new Set(String(text || '').toLowerCase().replace(/u\.s\.?/g, 'us').split(/[^a-z0-9]+/).filter((w) => w && !STOP.has(w)).map(fold))];

/** The posts and pages closest to a keyword (shared topic words in the address, title, meta and headings), best first. */
export function candidatesFor(keyword: string, all: SitePage[], rankedPaths: string[] = [], limit = 6): SitePage[] {
  const kw = topicWords(keyword);
  if (!kw.length) return [];
  return all
    .map((p) => {
      const strong = new Set(topicWords(`${p.path} ${p.title}`));
      const weak = new Set(topicWords(`${p.meta} ${p.headings.join(' ')}`));
      const score = kw.reduce((s, w) => s + (strong.has(w) ? 2 : weak.has(w) ? 1 : 0), 0) + (rankedPaths.includes(p.path) ? 10 : 0);
      return { p, score };
    })
    .filter((x) => x.score >= Math.min(2, kw.length * 2))
    .sort((a, b) => b.score - a.score || (b.p.updated || '').localeCompare(a.p.updated || ''))
    .slice(0, limit)
    .map((x) => x.p);
}

const SYSTEM = `You are the content lead of USAIndiaCFO (usaindiacfo.com), a firm that serves Indian founders, NRIs,
US companies with Indian owners and Indian companies investing abroad (US and India tax, compliance, company
setup, CFO services). Before a blog is written for a keyword, you decide whether the website already covers it.

For EACH keyword, give exactly one decision:
- "refresh": a live post or page on our site already targets the SAME search intent (same question, same kind
  of page: guide, service page, comparison or list). Writing a new post would compete with it. Name the ONE
  address to update: the one Google already ranks for the keyword when there is one, otherwise the most
  complete or most recent one.
- "angle": related posts exist, but none answers THIS search: a different intent (a commercial "services" or
  "companies" search where we only have a guide, or the reverse), a different audience, or a narrower or
  different question. A new post is right, with a distinct angle: say the angle in one sentence, and list the
  posts it must link to and must not repeat.
- "new": nothing on the site covers the topic.

How to judge (strict):
- Judge by intent and content (title, headings, FAQ, opening text, meta), never by shared words alone.
  "us tax companies in india" is a services search; a guide on "US tax filing in India" is a different intent.
- Read the whole site list, not only the candidates: a post with different wording can cover the same topic
  (for example "US expats" for "US citizens living in India").
- A service page counts: a services keyword that our service page already answers is a "refresh" of that page.
- Several posts on one topic: pick the single best address for "refresh" and list the others in "related"
  (they compete with it; say so in "why").
- recentlyUpdated is true when the refresh target was updated within the last 60 days (dates are given).
- The strategy's note ("Refresh of <url>") is a hint, not a rule: check it against the site.
- Use ONLY addresses from the site list given. Never invent an address. If unsure, say so with confidence "low".
- Plain English, no em dashes.

Answer with ONLY this JSON, no other text:
{"keywords":[{"keyword":"<exactly as given>","decision":"refresh|angle|new","url":"<address to refresh, else empty>",
"related":[{"url":"<address>","why":"<one short line>"}],"angle":"<new angle in one sentence, else empty>",
"reason":"<two sentences at most, citing what on the site decided it>","confidence":"high|medium|low",
"recentlyUpdated":false}]}`;

const line = (p: SitePage) =>
  `${p.path} | ${p.kind} | ${p.title}${p.updated ? ` | updated ${p.updated}` : ''}${p.words ? ` | ${p.words} words` : ''}${p.meta ? ` | meta: ${p.meta.slice(0, 160)}` : ''}${p.headings.length ? ` | H2/H3: ${p.headings.filter((h) => !h.startsWith('- ')).slice(0, 14).join('; ')}` : ''}`;
const detail = (p: SitePage) =>
  [
    `  ${p.path} (${p.kind}${p.published ? `, published ${p.published}` : ''}${p.updated ? `, updated ${p.updated}` : ''}, ${p.words} words)`,
    `  Title: ${p.title}`,
    p.meta ? `  Meta: ${p.meta}` : '',
    p.headings.length ? `  Headings: ${p.headings.join(' / ')}` : '',
    p.faq.length ? `  FAQ: ${p.faq.join(' / ')}` : '',
    p.intro ? `  Opening: ${p.intro}` : '',
  ].filter(Boolean).join('\n');

/** One rank line for the request, and the ranked page's address when Google showed it. Google often lists our
 *  result behind an opaque link, so only the domain is known (the address is then the bare domain): the page is
 *  not named, and the home page must not be taken for it. */
export function rankLine(region: string, row: { position?: number | null; url?: string | null; checked?: number | null }): { text: string; path: string } {
  if (!row.position) return { text: `Google ${region}: we are not in the top ${row.checked || 30}`, path: '' };
  const path = row.url ? pathOf(String(row.url).startsWith('http') ? String(row.url) : `https://${row.url}`) : '/';
  if (path === '/') return { text: `Google ${region}: one of our pages at #${row.position} (Google did not show which page)`, path: '' };
  return { text: `Google ${region}: our ${path} at #${row.position}`, path };
}

/** The request: every keyword with its strategy note, our Google ranks and its closest pages, then the whole site. */
export async function buildSiteCheckRequest(keywords: string[], notes: Record<string, string>, inv: { posts: SitePage[]; pages: SitePage[] }) {
  const all = [...inv.posts, ...inv.pages];
  const blocks: string[] = [];
  for (const kw of keywords) {
    const ranks: string[] = [];
    const rankedPaths: string[] = [];
    for (const region of ['IN', 'US']) {
      const snap = await getSerpSnapshot(kw, 'google', region).catch(() => null);
      const row = snap?.row;
      if (!row || row.error) continue;
      const r = rankLine(region, row);
      ranks.push(r.text);
      if (r.path) rankedPaths.push(r.path);
    }
    const cands = candidatesFor(kw, all, rankedPaths);
    blocks.push(
      [
        `KEYWORD: "${kw}"`,
        notes[kw] ? `Strategy note: ${notes[kw]}` : 'Strategy note: none (not a calendar blog)',
        ranks.length ? ranks.join('; ') : 'Google rank: not checked yet',
        cands.length ? `Closest pages on our site (by shared words; check the full list too):\n${cands.map(detail).join('\n')}` : 'Closest pages on our site: none share its words (check the full list).',
      ].join('\n')
    );
  }
  const today = new Date().toISOString().slice(0, 10);
  const user = [
    `Today: ${today}. Keywords to judge: ${keywords.length}.`,
    '',
    blocks.join('\n\n'),
    '',
    `FULL SITE LIST (${inv.posts.length} live posts, ${inv.pages.length} other pages; address | kind | title | updated | length | meta | H2/H3):`,
    ...all.map(line),
  ].join('\n');
  return { system: SYSTEM, user, addresses: new Set(all.map((p) => p.path)), updated: new Map(all.map((p) => [p.path, p.updated])) };
}

/** The model's JSON, checked: known decisions only, addresses only from the site, one verdict per keyword. */
export function parseVerdicts(text: string, keywords: string[], addresses: Set<string>, updated: Map<string, string>, now = Date.now()): Record<string, SiteVerdict> {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('the site check did not answer in the required format');
  const json = JSON.parse(text.slice(start, end + 1));
  const known = (u: string) => { const p = pathOf(String(u || '').trim().startsWith('/') ? `https://x${String(u).trim()}` : String(u || '').trim()); return addresses.has(p) ? p : ''; };
  const out: Record<string, SiteVerdict> = {};
  const want = new Map(keywords.map((k) => [k.toLowerCase().trim(), k]));
  for (const v of json?.keywords || []) {
    const kw = want.get(String(v?.keyword || '').toLowerCase().trim());
    if (!kw) continue;
    let decision: SiteDecision = v.decision === 'refresh' || v.decision === 'angle' || v.decision === 'new' ? v.decision : 'angle';
    const url = decision === 'refresh' ? known(v.url) : '';
    let confidence: SiteVerdict['confidence'] = v.confidence === 'high' || v.confidence === 'medium' ? v.confidence : 'low';
    let reason = String(v.reason || '').replace(/\s*[\u2013\u2014]\s*/g, ', ').trim();
    if (decision === 'refresh' && !url) { decision = 'angle'; confidence = 'low'; reason = `The refresh address given is not a live page on the site, so this needs a person's check. ${reason}`.trim(); }
    const related = (Array.isArray(v.related) ? v.related : []).map((r: any) => ({ url: known(r?.url), why: String(r?.why || '').replace(/\s*[\u2013\u2014]\s*/g, ', ').trim() })).filter((r: any) => r.url && r.url !== url).slice(0, 6);
    const upd = url ? updated.get(url) || '' : '';
    out[kw] = {
      keyword: kw,
      decision,
      url,
      related,
      angle: decision === 'angle' ? String(v.angle || '').replace(/\s*[\u2013\u2014]\s*/g, ', ').trim() : '',
      reason,
      confidence,
      recentlyUpdated: !!upd && now - Date.parse(upd) < 60 * 86_400_000,
    };
  }
  return out;
}

export const siteCheckKey = (keywords: string[], notes: Record<string, string>, period = '') =>
  `lab-site-check:${crypto.createHash('sha1').update(JSON.stringify({ period, k: [...keywords].sort(), n: keywords.map((k) => notes[k] || '') })).digest('hex').slice(0, 16)}`;

export async function getSiteCheck(key: string): Promise<SiteCheck | null> {
  const v = (await kvGet<SiteCheck>(key).catch(() => null))?.value || null;
  if (v?.status === 'running' && Date.now() - Date.parse(v.startedAt) > STALE_MS) return { ...v, status: 'failed', finishedAt: v.finishedAt || new Date(Date.parse(v.startedAt) + STALE_MS).toISOString(), error: 'The check stopped (the server restarted). It starts again by itself.' };
  return v;
}

const running = new Set<string>();
/** A failed check that may start again on its own now: under AUTO_RETRIES failures in a row, RETRY_AFTER_MS after the last. */
export function autoRetryDue(cur: SiteCheck | null, now = Date.now()): boolean {
  if (cur?.status !== 'failed') return false;
  const last = Date.parse(cur.finishedAt || cur.startedAt);
  return (cur.attempts ?? 1) < AUTO_RETRIES && (!Number.isFinite(last) || now - last >= RETRY_AFTER_MS);
}

/** Starts the check in the background (once per keyword list; a failed one again on its own, see autoRetryDue; force:
 *  again in any case). Returns the record as it stands. */
export async function startSiteCheck(keywords: string[], notes: Record<string, string>, period: string, { force = false, by = '' } = {}): Promise<SiteCheck> {
  const key = siteCheckKey(keywords, notes, period);
  const cur = await getSiteCheck(key);
  if (running.has(key) || (cur?.status === 'running')) return cur || { key, status: 'running', startedAt: new Date().toISOString(), keywords };
  if (cur && !force && (cur.status === 'done' || (cur.status === 'failed' && !autoRetryDue(cur)))) return cur;
  // Failures in a row so far: kept through an automatic retry, back to none when the admin forces a new check.
  const failedBefore = cur?.status === 'failed' && !force ? (cur.attempts ?? 1) : 0;
  const rec: SiteCheck = { key, status: 'running', startedAt: new Date().toISOString(), keywords, by, ...(failedBefore ? { attempts: failedBefore } : {}) };
  await kvSet(key, rec);
  running.add(key);
  void (async () => {
    try {
      const inv = await siteInventory();
      if (!inv.posts.length) throw new Error('No live posts came back from the website connector');
      const req = await buildSiteCheckRequest(keywords, notes, inv);
      const { callClaude } = await import('@/lib/anthropic');
      const batch = process.env.LAB_SITE_CHECK_BATCH !== 'off';
      const { text } = await callClaude(req.system, [{ role: 'user', content: req.user }], undefined, { maxUses: 0, effort: 'high', model: MODEL(), feature: 'seolab-site-check', batch });
      const verdicts = parseVerdicts(text, keywords, req.addresses, req.updated);
      const newest = [...inv.posts].map((p) => p.updated).sort().pop() || '';
      await kvSet(key, { ...rec, status: 'done', finishedAt: new Date().toISOString(), verdicts, inventory: { posts: inv.posts.length, pages: inv.pages.length, newest } } satisfies SiteCheck);
    } catch (e: any) {
      await kvSet(key, { ...rec, status: 'failed', finishedAt: new Date().toISOString(), error: String(e?.message || e).slice(0, 400), attempts: failedBefore + 1 } satisfies SiteCheck).catch(() => {});
    } finally {
      running.delete(key);
    }
  })();
  return rec;
}
