// Module 4: crawler for sites that look open to blog posting ("write for us", guest post, submit a post ...).
// For one keyword it pulls up to 100 results per engine (Bing and DuckDuckGo; Google is off, see client.ts), merges them by URL, and scores
// each URL from its title, address and snippet. This finds candidates only; a person still checks the page.
import { search, engines, type Engine, type SerpResponse } from './client';

const SIGNALS: [RegExp, number][] = [
  [/write\s+for\s+us/i, 5], [/guest\s+(post|blog|author|article|contribut)/i, 5], [/submit\s+(a\s+|your\s+)?(guest\s+)?(post|article|blog|story)/i, 4],
  [/contribut(e|or|ing)\s+(a\s+|an\s+)?(article|post|blog)?/i, 2], [/become\s+a\s+(guest\s+)?(contributor|author|writer)/i, 4], [/(accepting|accepts)\s+(guest\s+)?(posts|articles)/i, 4],
  [/(author|writer|contributor)\s+guidelines|submission\s+guidelines/i, 3], [/sponsored\s+post|advertise\s+with\s+us/i, 1],
];
const URL_SIGNALS: [RegExp, number][] = [[/write-for-us|writeforus|guest-post|guest-blog|submit-(a-)?(post|article)|contribute|become-a-(contributor|writer|author)/i, 4]];

export type OpenSite = { url: string; domain: string; score: number; signals: string[]; engines: Record<string, number>; title: string };

export function scoreResult(title: string, url: string, snippet: string) {
  let score = 0;
  const signals: string[] = [];
  for (const [re, w] of SIGNALS) {
    const m = `${title} ${snippet}`.match(re);
    if (m) { score += w; signals.push(m[0].toLowerCase()); }
  }
  for (const [re, w] of URL_SIGNALS) {
    const m = url.match(re);
    if (m) { score += w; signals.push(`url:${m[0].toLowerCase()}`); }
  }
  return { score, signals };
}

// Phrasings that invite posts. Each is a separate search. Bing returns about 20 results per query and DuckDuckGo often times out
// on 100, so coverage comes from many phrasings rather than from one deep page.
export const QUERY_FORMS = [
  (k: string) => `${k} "write for us"`,
  (k: string) => `${k} "guest post"`,
  (k: string) => `${k} "guest blog" OR "guest author"`,
  (k: string) => `${k} "submit a post" OR "submit an article"`,
  (k: string) => `${k} "become a contributor" OR "contribute to our blog"`,
  (k: string) => `${k} "accepting guest posts" OR "guest posting guidelines"`,
  (k: string) => `${k} intitle:"write for us"`,
  (k: string) => `${k} inurl:write-for-us OR inurl:guest-post`,
];

// One search that backs off to smaller pages when the server times out (a timeout is not a block, so it is not paused).
async function searchSteps(engine: Engine, q: string, limit: number) {
  let r = await search(engine, q, { limit });
  for (const smaller of [50, 20]) {
    if (!(r.error && /timeout|504/i.test(r.error)) || smaller >= limit) break;
    r = await search(engine, q, { limit: smaller });
  }
  return r;
}

// `keyword` is the niche ("accounting", "us tax"). The queries add the posting phrases, so results are pages that invite posts.
export async function findOpenSites(keyword: string, o: { perEngine?: number; engines?: Engine[]; minScore?: number; forms?: number } = {}) {
  const queries = QUERY_FORMS.slice(0, o.forms ?? QUERY_FORMS.length).map((f) => f(keyword));
  const responses: SerpResponse[] = [];
  for (const q of queries) {
    // The engines are independent, so they run side by side; each one is still serialised and spaced by guard.ts.
    responses.push(...(await Promise.all((o.engines ?? engines()).map((e) => searchSteps(e, q, o.perEngine ?? 100)))));
  }
  const byUrl = new Map<string, OpenSite>();
  for (const r of responses) {
    for (const x of r.results) {
      const key = x.url.replace(/[#?].*$/, '').replace(/\/+$/, '').toLowerCase();
      const { score, signals } = scoreResult(x.title, x.url, x.snippet);
      const cur = byUrl.get(key) || { url: x.url, domain: x.domain, score: 0, signals: [], engines: {}, title: x.title };
      cur.score = Math.max(cur.score, score);
      cur.signals = [...new Set([...cur.signals, ...signals])];
      cur.engines[r.engine] = Math.min(cur.engines[r.engine] ?? 1e9, x.rank);
      byUrl.set(key, cur);
    }
  }
  // Appearing in more than one engine adds a point: two engines agreeing is a sign it is a real posting page.
  const sites = [...byUrl.values()].map((s) => ({ ...s, score: s.score + (Object.keys(s.engines).length > 1 ? 1 : 0) })).filter((s) => s.score >= (o.minScore ?? 3));
  sites.sort((a, b) => b.score - a.score);
  return { keyword, sites, engineErrors: [...new Set(responses.filter((r) => r.error).map((r) => r.error!))], searched: responses.map((r) => ({ engine: r.engine, results: r.results.length })) };
}

// Optional second look: opens the page itself (a plain, polite fetch of the third-party site, not a search engine) and checks it
// still invites posts and shows a way to send one (an email address or a form). Does not post anything.
export async function verifyOpen(url: string) {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; SEO-Lab-checker)' }, signal: AbortSignal.timeout(15000), redirect: 'follow' });
    if (!res.ok) return { url, ok: false, reason: `HTTP ${res.status}` };
    const html = (await res.text()).slice(0, 400000);
    const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>/g, ' ');
    const { score, signals } = scoreResult('', '', text);
    const email = (text.match(/[\w.+-]+@[\w-]+\.[\w.-]+/g) || []).find((e) => !/\.(png|jpg|gif|svg|webp)$/i.test(e)) || null;
    const form = /<form[\s>]/i.test(html);
    const nofollow = /nofollow|sponsored/i.test(text) ? 'mentions nofollow/sponsored' : null;
    return { url, ok: score >= 3 && (!!email || form), score, signals, email, form, note: nofollow };
  } catch (e: any) { return { url, ok: false, reason: String(e?.message || e) }; }
}
