import { guarded, cacheGet, cacheGetAged, cachePut, reportBlock, reportOk, EngineBlocked, isLanePaused, laneLastUsedAt, lanePausedUntil } from './guard';
import { resolveProxyUrl, resolveProxyPool, proxyLane, proxyCountry, buildOpenSerpHeaders, isWebshareProxy, webshareBudget, rememberSession } from './webshareProxy';
import { isNonRetryableRankError, isTransientBlockError } from '../seolab/indiaRankPolicy';
// Module 1: thin client for a self-hosted OpenSerp server (openserp/, github.com/karust/openserp).
// No API key and no per-search billing. Set OPENSERP_URL (default http://127.0.0.1:7000) and, when the
// server sits behind a proxy pool, OPENSERP_PROXY_URL (sent as a header, see openserp/docs/openapi.yaml).

export type Engine = 'google' | 'bing' | 'duckduckgo';
// Google is paused, not removed: it blocked the first request from our network, so we stay off it until a set time
// (default 18:00 IST on 2026-12-14, override with OPENSERP_GOOGLE_FROM as an ISO time). OPENSERP_ALLOW_GOOGLE=0 keeps it off for good.
// Google only, as production searches (SERPHouse is Google): Bing and DuckDuckGo are never searched (see searchOnce).
export const googleAllowed = () => process.env.OPENSERP_ALLOW_GOOGLE !== '0' && Date.now() >= Date.parse(process.env.OPENSERP_GOOGLE_FROM || '2026-12-14T18:00:00+05:30');
export const engines = (): Engine[] => (googleAllowed() ? ['google'] : []);

export type SerpResult = {
  rank: number;
  engine: string;
  title: string;
  url: string;
  domain: string;
  snippet: string;
  ad?: boolean;
  extracted?: { content?: string; error?: string };
  // Google's breadcrumb ("https://www.irs.gov › businesses › …") when the link itself is an opaque /goto token.
  displayUrl?: string;
};

export type Feature = { type: string; title?: string; text?: string; items?: { title?: string; text?: string; link?: string }[]; links?: { title?: string; url?: string }[] };
// via: the country of the home IP that fetched the page when it was not the market's own (a fallback country; Google
// still answered for the market through gl + uule).
export type SerpResponse = { engine: Engine; results: SerpResult[]; features?: Feature[]; error?: string; unrelated?: boolean; incomplete?: boolean; ads?: SerpResult[]; via?: string };

const STOP = new Set(['for', 'the', 'and', 'how', 'to', 'in', 'of', 'a', 'an', 'is', 'do', 'does', 'with', 'from', 'on', 'my', 'vs', 'what', 'can', 'i']);
/** An engine sometimes answers with a SERP for another topic. A SERP is "unrelated" when fewer than 30% of its results
 *  (title, snippet or URL) contain at least half of the query's distinctive words. Such a page is flagged and never cached. */
export function isUnrelatedSerp(query: string, results: SerpResult[]): boolean {
  const words = [...new Set(query.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 2 && !STOP.has(w)))];
  if (!words.length || results.length < 3) return false;
  const need = Math.max(1, Math.ceil(words.length / 2));
  const ok = results.filter((r) => { const h = `${r.title} ${r.snippet} ${r.url}`.toLowerCase(); return words.filter((w) => h.includes(w)).length >= need; }).length;
  return ok / results.length < 0.3;
}

const base = () => (process.env.OPENSERP_URL || 'http://127.0.0.1:7000').replace(/\/+$/, '');

// One Webshare address for callers that only need to know a proxy exists (stats, tracker labels).
// search() itself rotates through the whole Webshare pool (resolveProxyPool) and never goes direct.
export async function proxyFor(region?: string, engine?: string): Promise<string> {
  return resolveProxyUrl(region, engine);
}

type SearchOpts = { limit?: number; lang?: string; region?: string; extract?: number; timeoutMs?: number; site?: string; fresh?: boolean; start?: number; stopAt?: string };

// One engine, up to `limit` organic results (OpenSerp allows 1-100). extract=N also returns the page text
// of the top N results as Markdown, which is what the terms module reads.
// Answers from the last 5 minutes, whatever the disk-cache rules said (a short Google page is never put on
// disk). The rank route asks for the same SERP twice in a row (rank, then SERP detail), and this keeps the
// second ask from becoming a second paid search.
const recent = new Map<string, { at: number; value: SerpResponse }>();
export async function search(engine: Engine, text: string, o: SearchOpts = {}): Promise<SerpResponse> {
  const mk = JSON.stringify([engine, text, o.limit ?? 10, o.lang, o.region, o.extract, o.site, o.start || 0]);
  const m = o.fresh ? undefined : recent.get(mk);
  if (m && Date.now() - m.at < 5 * 60_000) return m.value;
  const r = await searchOnce(engine, text, o);
  if (!r.error && r.results.length) {
    recent.set(mk, { at: Date.now(), value: r });
    if (recent.size > 500) recent.delete(recent.keys().next().value as string);
  }
  return r;
}

const searchCacheKey = (engine: Engine, text: string, o: SearchOpts) => ({ engine, text, limit: o.limit ?? 10, lang: o.lang, region: o.region, extract: o.extract, site: o.site, ...(o.start ? { start: o.start } : {}) });

/** The last good answer this lab saved for the same search, up to maxHours old, with when it was saved; no search is
 *  made. The writer brief uses it when the live search cannot run this time (captchas on every new address). */
export async function savedSearch(engine: Engine, text: string, o: SearchOpts, maxHours: number): Promise<(SerpResponse & { savedAt: number }) | null> {
  const hit = await cacheGetAged<SerpResponse>(searchCacheKey(engine, text, o), maxHours);
  return hit && !hit.value.error && hit.value.results?.length ? { ...hit.value, savedAt: hit.at } : null;
}

async function searchOnce(engine: Engine, text: string, o: SearchOpts = {}): Promise<SerpResponse> {
  // Production's SERP data is Google's (SERPHouse), so the lab's is too: no other engine is ever searched.
  if (engine !== 'google') return { engine, results: [], error: `Only Google is searched (as production does through SERPHouse); ${engine} is off` };
  if (engine === 'google' && !googleAllowed()) return { engine, results: [], error: 'Google is paused until 6 pm IST (OPENSERP_GOOGLE_FROM)' };
  const key = searchCacheKey(engine, text, o);
  const hit = o.fresh ? null : await cacheGet<SerpResponse>(key);
  if (hit) return hit;
  // Google stopped honouring num= (results per page), so a limit above 10 used to come back as one page:
  // 8-9 organic results ("not in top 9"), or fewer than 8 on a page full of boxes ("incomplete SERP").
  // So a deeper Google search is fetched page by page (start=0, 10, 20 ...), each page its own search
  // through the Webshare rotation, and the pages are joined and ranked 1..N.
  if (engine === 'google' && (o.limit ?? 10) > 10 && o.start === undefined && !o.extract) return googlePages(text, o, key);
  const q = new URLSearchParams({ text, limit: String(Math.min(100, Math.max(1, o.limit ?? 10))) });
  if (o.start) q.set('start', String(o.start));
  if (o.lang) q.set('lang', o.lang);
  if (o.region) q.set('region', o.region);
  if (o.site) q.set('site', o.site);
  if (o.extract) q.set('extract', String(Math.min(5, o.extract)));
  // Never open a Google redirect link (/goto, /url): the OpenSerp server's own setting (resolve_urls: true) made it
  // request each one. The lab finds the page from the url= value, Google's breadcrumb or the site's sitemap instead.
  if (engine === 'google') q.set('resolve_urls', '0');
  // Strict Webshare-only, with rotation and bypass (the design in lib/seolab/indiaRankPolicy.ts):
  //  - every search leaves through an address from the Webshare API list; with none, it is refused,
  //    never sent from this network (OpenSerp has no global proxy, so no header would mean direct)
  //  - each address is its own guard lane: its own gap, its own breaker; the engine-wide daily cap counts them all
  //  - a captcha / 429 / block / empty page rests only that address (15, 45, 120 min: LAB_LANE_BREAKER_MIN) and the search moves to the next one
  //  - a timeout or 502/503/504 moves to the next address without resting it
  //  - a bad request (400 bad proxy / bad parameter) fails at once: another address would get the same answer
  //  - on a Rotating Residential plan the pool is two sticky sessions at the gateway, in the region's country
  //    (lib/openserp/webshareProxy.ts): one lane per country, so a block rests that country's searches
  //    (10, 30, 90 min) instead of trying address after address
  // Monthly Webshare data budget: no search once today's share (or the month) is used up.
  const budget = await webshareBudget();
  if (!budget.ok) return { engine, results: [], error: `BUDGET_EXCEEDED: ${budget.reason}` };
  const rawPool = await resolveProxyPool(o.region).catch(() => [] as string[]);
  // Resting addresses go to the back; among the rest, the one used longest ago goes first (a stable sort
  // keeps the region-first, round-robin order for ties). So consecutive searches spread over the free
  // addresses instead of queueing on the first free one and waiting out its gap.
  const enginePaused = await isLanePaused(engine);
  const restingSet = new Set<string>();
  if (!enginePaused) for (const u of rawPool) if (await isLanePaused(engine, proxyLane(u))) restingSet.add(u);
  const resting = (u: string) => restingSet.has(u);
  // Residential keeps its order (the region's own country, then the fallback countries); only resting lanes move back.
  const resRaw = rawPool.length > 0 && proxyLane(rawPool[0]).startsWith('res:');
  const homeCountry = resRaw ? proxyCountry(rawPool[0]) : '';
  const pool = [...rawPool].sort((x, y) => Number(resting(x)) - Number(resting(y)) || (resRaw ? 0 : laneLastUsedAt(engine, proxyLane(x)) - laneLastUsedAt(engine, proxyLane(y))));
  if (!pool.length) {
    return { engine, results: [], error: `PROXY_REQUIRED: No Webshare proxy available for region=${o.region || 'default'}. Check WEBSHARE_API_TOKEN; searches never go direct.` };
  }
  // At most 3 addresses per round (each try loads a page and costs data); the page then waits for an address to rest.
  // Residential: every session of the pool (LAB_RES_CAPTCHA_TRIES), each a new home IP. A captcha there does not rest
  // the country at once (all sessions share its lane): the next new IP is tried, and only when every try of this
  // search got a captcha (about 75 KB each) does the country rest.
  const resPool = proxyLane(pool[0]).startsWith('res:');
  const maxTries = resPool ? pool.length : Math.max(1, Math.min(pool.length, Number(process.env.OPENSERP_PROXY_MAX_RETRIES) || 3));
  let resBlocks = 0;
  // Residential, per country lane: tries and captchas of this search, so only a country whose every try got a captcha rests.
  const laneTries = new Map<string, number>(), laneBlocks = new Map<string, number>();
  const restFullyBlockedLanes = async () => { if (resPool) for (const [lane, n] of laneTries) if (n && laneBlocks.get(lane) === n) await reportBlock(engine, lane); };
  const blockedTry = async (proxy: string, lane: string, why: string): Promise<{ next: string }> => {
    if (resPool) { rememberSession(proxy, false); resBlocks++; laneBlocks.set(lane, (laneBlocks.get(lane) || 0) + 1); return { next: `${why}; next try from a new IP` }; }
    await reportBlock(engine, lane);
    return { next: why };
  };
  type Step = { done: SerpResponse } | { next: string };
  let tried = 0;
  let lastReason = '';
  const restingLanes: string[] = [];
  for (const proxy of pool) {
    if (tried >= maxTries) break;
    const lane = proxyLane(proxy);
    if (!(await isLanePaused(engine)) && (await isLanePaused(engine, lane))) { restingLanes.push(lane); continue; } // this address is resting; the next one goes
    const headers = buildOpenSerpHeaders(proxy);
    if (!headers['X-Proxy-URL'] || !(await isWebshareProxy(proxy))) continue;
    tried++;
    laneTries.set(lane, (laneTries.get(lane) || 0) + 1);
    let step: Step;
    try {
      step = await guarded(engine, async (): Promise<Step> => {
        let res = await fetch(`${base()}/${engine}/search?${q}`, { headers, signal: AbortSignal.timeout(o.timeoutMs ?? 120000) });
        let json: any = await res.json().catch(() => ({}));
        // 503 circuit_open is OpenSerp's own ENGINE-wide breaker, not this address: every other address would
        // get the same answer at once and burn the round. config.yaml keeps it from tripping on rotation; if it
        // is open anyway, wait out its short recovery (5 s there) and ask again through the same address.
        if (res.status === 503 && /circuit_open|circuit breaker/i.test(JSON.stringify(json))) {
          await new Promise((r) => setTimeout(r, 6000));
          res = await fetch(`${base()}/${engine}/search?${q}`, { headers, signal: AbortSignal.timeout(o.timeoutMs ?? 120000) });
          json = await res.json().catch(() => ({}));
        }
        const message = String(json.error?.message || json.message || json.error || res.statusText || '');
        // OpenSerp names the failure in "error" ("captcha_detected", "blocked", "proxy_connect"...: core/server.go
        // mapSearchError; "code" is the HTTP status). Only without a name is the text read, and then not for "rate",
        // which also matched "generate" or "separate" inside a proxy error.
        const code = typeof json.error === 'string' && /^[a-z_]+$/.test(json.error) ? json.error : String(json.error?.code || '');
        const blocked = code ? /^(captcha_detected|blocked)$/.test(code) : [403, 429, 502, 503].includes(res.status) && /captcha|blocked|rate.?limit|denied|unusual traffic|too many/i.test(JSON.stringify(json));
        if (blocked || res.status === 429) return blockedTry(proxy, lane, `blocked (${res.status})`);
        if (!res.ok) {
          const err = { status: res.status, message: `${message} ${JSON.stringify(json)}` };
          if (isNonRetryableRankError(err)) return { done: { engine, results: [], error: `OpenSerp ${engine} ${res.status}: ${message}` } };
          if (isTransientBlockError(err)) return { next: `${res.status} ${message}` };
          return { done: { engine, results: [], error: `OpenSerp ${engine} ${res.status}: ${message}` } };
        }
        // OpenSerp sends sponsored rows in the same list with ad:true / type:"ad". They are split off so they never count as an organic rank.
        // People-also-ask answers come in the same list too (type "people_also_ask", negative rank): they are Google's
        // questions, not ranking pages, so they go to the features as a People also ask block, never into the ranks.
        const rows: any[] = json.results || [];
        const isPaa = (r: any) => r.type === 'people_also_ask' || r.type === 'related_questions' || (typeof r.rank === 'number' && r.rank < 0);
        const paaRows = rows.filter(isPaa).filter((r) => String(r.title || '').trim());
        const all: SerpResult[] = rows.filter((r) => !isPaa(r)).map((r: any, i: number) => ({
          rank: r.rank ?? r.position?.organic ?? i + 1, engine, title: r.title || '', url: r.url || '', domain: r.domain || hostOf(r.url || r.display_url), snippet: r.snippet || r.description || '', extracted: r.extracted, displayUrl: r.display_url || undefined,
          ad: r.ad === true || r.type === 'ad',
        }));
        const results = all.filter((r) => !r.ad), ads = all.filter((r) => r.ad);
        const serpFeatures = (json.serp_features || []) as Feature[];
        if (paaRows.length && !serpFeatures.some((f) => (f.type === 'people_also_ask' || f.type === 'related_questions') && f.items?.length)) {
          serpFeatures.push({ type: 'people_also_ask', title: 'People also ask', items: paaRows.map((r) => ({ title: String(r.title).trim(), text: r.description || r.snippet || '', link: r.url || undefined })) });
        }
        // A later Google page with no results means Google has no more results for this query: not a block.
        if (!results.length && o.start) return { done: { engine, results: [], features: [], ads } };
        // An empty first page for a normal query usually means a silent block of this address.
        if (!results.length) return blockedTry(proxy, lane, 'empty page (probably blocked)');
        await reportOk(engine, lane);
        rememberSession(proxy, true);
        const country = proxyCountry(proxy);
        const out: SerpResponse = { engine, results, features: serpFeatures, ads, ...(country && homeCountry && country !== homeCountry ? { via: country } : {}) };
        if (isUnrelatedSerp(text, results)) { out.unrelated = true; return { done: out }; } // flagged, not cached
        // A short Google page (ads, bank or map boxes push organic results off it) is what Google shows for the
        // query, as SERPHouse would report it: kept and cached like any page. Marked incomplete and not cached, it
        // was searched again on every pass and Retry, spending proxy data for the same short page.
        await cachePut(key, out);
        return { done: out };
      }, { lane, retry: resPool && resBlocks > 0 });
    } catch (e: any) {
      if (e instanceof EngineBlocked) {
        // This address is resting or hit its own cap: try the next one. Engine-wide pause or cap: stop.
        if (e.message.startsWith(`${engine}:`)) { lastReason = 'address resting'; continue; }
        return { engine, results: [], error: e.message };
      }
      const err = { code: e?.code || e?.cause?.code, message: `${e?.name || ''} ${e?.message || e}` };
      if (isTransientBlockError(err)) { lastReason = String(e?.message || e); continue; }
      return { engine, results: [], error: `OpenSerp ${engine}: ${e?.message || e}` };
    }
    if ('done' in step) { await restFullyBlockedLanes(); return step.done; }
    lastReason = step.next;
  }
  // Residential: each country whose every try in this search got a captcha rests now (10, then 30, then 90 minutes).
  await restFullyBlockedLanes();
  if (resPool && resBlocks && resBlocks === tried) {
    const countries = [...new Set([...laneTries.keys()].map((l) => l.slice(l.lastIndexOf(':') + 1).toUpperCase()))].join(', then ');
    return {
      engine,
      results: [],
      error: `PROXY_ROTATION_EXHAUSTED: ${engine} showed a captcha to all ${tried} home IPs tried for this ${o.region === 'IN' ? 'India' : o.region || ''} search (${countries}), so ${o.region === 'IN' ? 'India' : 'these'} searches rest for a while. Blocked addresses rest and are tried again later.`,
    };
  }
  // Nothing was tried because every address is resting after a block: say so, and when they are back, instead of
  // "tried 0 ... none answered", which read as if the addresses had been tried and failed.
  if (!tried && restingLanes.length) {
    const lanesResting = [...new Set(restingLanes)];
    const backAt = Math.min(...(await Promise.all(lanesResting.map((l) => lanePausedUntil(engine, l).catch(() => 0)))).filter((t) => t > Date.now()));
    const at = Number.isFinite(backAt) ? new Date(backAt).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }) + ' IST' : '';
    return {
      engine,
      results: [],
      error: `PROXY_ROTATION_EXHAUSTED: ${engine} blocked the ${o.region === 'IN' ? 'India' : o.region || 'default'} Webshare address${lanesResting.length > 1 ? 'es' : ''} earlier (captcha or 429), so ${lanesResting.length > 1 ? 'they rest' : 'it rests'}${at ? ` until about ${at}` : ' for a while'}. No search was made and no data was used; Retry after that.`,
    };
  }
  return {
    engine,
    results: [],
    error: `PROXY_ROTATION_EXHAUSTED: ${engine} for region=${o.region || 'default'}: tried ${tried} of ${pool.length} Webshare addresses, none answered${lastReason ? ` (last: ${lastReason})` : ''}. Blocked addresses rest and are tried again later.`,
  };
}

// One Google page that has to arrive. When every Webshare address failed or is resting, it waits for the
// first address to come back from its rest and tries again, up to LAB_GOOGLE_WAIT_MAX_MIN (default 20) of
// waiting in all. An engine-wide stop (daily cap, engine breaker, Google switched off) is returned at once.
async function googlePageMustArrive(text: string, o: SearchOpts, start: number): Promise<SerpResponse> {
  const deadline = Date.now() + Math.max(0, Number(process.env.LAB_GOOGLE_WAIT_MAX_MIN ?? 20)) * 60000;
  // Rounds of up to 3 addresses each (LAB_GOOGLE_PAGE_ROUNDS, default 3), so a page never burns data on
  // more than ~9 captcha pages; between rounds it waits at least a minute or until a resting address is back.
  const rounds = Math.max(1, Number(process.env.LAB_GOOGLE_PAGE_ROUNDS) || 3);
  for (let round = 1; ; round++) {
    const page = await search('google', text, { ...o, limit: 10, start, fresh: o.fresh });
    if (!page.error || page.results.length) return page;
    const retryable = /PROXY_ROTATION_EXHAUSTED|timeout|timed out|blocked|empty page/i.test(page.error) && !/cap of/i.test(page.error);
    if (!retryable || (await isLanePaused('google'))) return page;
    const lanes = (await resolveProxyPool(o.region).catch(() => [] as string[])).map(proxyLane);
    const backAt = Math.min(...(await Promise.all(lanes.map(async (l) => (await lanePausedUntil('google', l)) || Date.now()))));
    const waitMs = Math.max(60_000, backAt - Date.now() + 1000);
    if (round >= rounds || !lanes.length || Date.now() + waitMs > deadline) return page;
    await new Promise((r) => setTimeout(r, waitMs));
  }
}

// Joins Google pages (10 a page) into one SERP of up to `limit` organic results. Every page goes through
// googlePageMustArrive, so a captcha on one address only delays the page, it does not drop it.
// Only if a page still cannot arrive after the wait does the row show what was fetched ("not in top N"),
// and such a partial SERP is not cached, so the next run completes it.
// Google running out of results (a short or empty page) ends the walk early.
async function googlePages(text: string, o: SearchOpts, key: object): Promise<SerpResponse> {
  const want = Math.min(100, o.limit ?? 10);
  const results: SerpResult[] = [];
  const ads: SerpResult[] = [];
  const seen = new Set<string>();
  let features: Feature[] | undefined;
  let partial = false;
  // stopAt: the site whose rank is wanted. Once it shows up, the deeper pages cannot change its rank, so they are skipped.
  const stopHost = (o.stopAt || '').toLowerCase();
  const isStop = (d: string) => !!stopHost && (d === stopHost || d.endsWith(`.${stopHost}`));
  for (let start = 0; start < want; start += 10) {
    const page = await googlePageMustArrive(text, o, start);
    if (page.error && !page.results.length) {
      if (start === 0) return page;
      partial = true;
      break;
    }
    if (start === 0) features = page.features;
    for (const r of page.results) {
      const id = `${r.domain}|${r.title}`;
      if (seen.has(id)) continue;
      seen.add(id);
      results.push({ ...r, rank: results.length + 1 });
    }
    ads.push(...(page.ads ?? []));
    // Google has no more pages for this query. Page 1 is the exception: boxes can leave it short while page 2
    // still has results, so page 2 is read once before deciding.
    if (page.results.length < 5 && (start > 0 || page.results.length === 0)) break;
    if (results.some((r) => isStop(r.domain))) break; // the site is found: deeper pages cannot change its rank
  }
  const out: SerpResponse = { engine: 'google', results: results.slice(0, want), features, ads };
  if (isUnrelatedSerp(text, out.results)) { out.unrelated = true; return out; }
  // Incomplete only when a page could not be fetched: a short SERP that Google itself ended is complete
  // ("not in top 6"), as SERPHouse reports it, and is cached so it is not searched again.
  if (partial && out.results.length < 8) { out.incomplete = true; return out; }
  if (!partial) await cachePut(key, out);
  return out;
}

// Every engine in the list at once (only Google is ever searched). An engine that fails comes back with an error and no results; the others still count.
export async function searchAll(text: string, o: SearchOpts = {}, list: Engine[] = engines()) {
  return Promise.all(list.map((e) => search(e, text, o)));
}

// First engine that answers with results, in the given order (default: Google, the only engine searched). Used where one SERP is enough.
export async function searchFirst(text: string, o: SearchOpts = {}, order: Engine[] = engines()): Promise<SerpResponse> {
  let last: SerpResponse = { engine: order[0], results: [], error: 'no engine available' };
  for (const e of order) {
    const r = await search(e, text, o);
    if (!r.error && r.results.length) return r;
    last = r;
  }
  return last;
}

export async function health(): Promise<{ ok: boolean; detail: string }> {
  try {
    // OpenSerp's own health endpoint: no search, no proxy data.
    const res = await fetch(`${base()}/health`, { method: 'HEAD', signal: AbortSignal.timeout(15000) });
    return res.ok ? { ok: true, detail: `OpenSerp up at ${base()}` } : { ok: false, detail: `OpenSerp ${res.status} at ${base()}` };
  } catch (e: any) {
    return { ok: false, detail: String(e?.message || e) };
  }
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
}
