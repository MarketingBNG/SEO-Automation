import { guarded, cacheGet, cachePut, reportBlock, reportOk, EngineBlocked } from './guard';
import { resolveProxyUrl, buildOpenSerpHeaders, quarantineProxy, clearProxyQuarantine, getActiveProxyCount } from './webshareProxy';

function proxyLaneKey(proxyUrl: string): string | undefined {
  if (!proxyUrl) return undefined;
  try {
    const u = new URL(proxyUrl);
    return `${u.hostname}:${u.port || 'default'}`;
  } catch {
    return proxyUrl.replace(/:\/\/([^:@]+):([^@]+)@/, '://$1:***@').slice(0, 48);
  }
}
// Module 1: thin client for a self-hosted OpenSerp server (openserp/, github.com/karust/openserp).
// No API key and no per-search billing. Set OPENSERP_URL (default http://127.0.0.1:7000) and, when the
// server sits behind a proxy pool, OPENSERP_PROXY_URL (sent as a header, see openserp/docs/openapi.yaml).

export type Engine = 'google' | 'bing' | 'duckduckgo';
// Google is paused, not removed: it blocked the first request from our network, so we stay off it until a set time
// (default 18:00 IST on 2026-12-14, override with OPENSERP_GOOGLE_FROM as an ISO time). OPENSERP_ALLOW_GOOGLE=0 keeps it off for good.
// Before that time every tool uses Bing and DuckDuckGo; after it Google joins as a third engine.
export const googleAllowed = () => process.env.OPENSERP_ALLOW_GOOGLE !== '0' && Date.now() >= Date.parse(process.env.OPENSERP_GOOGLE_FROM || '2026-12-14T18:00:00+05:30');
export const engines = (): Engine[] => (googleAllowed() ? ['bing', 'duckduckgo', 'google'] : ['bing', 'duckduckgo']);

export type SerpResult = {
  rank: number;
  engine: string;
  title: string;
  url: string;
  domain: string;
  snippet: string;
  ad?: boolean;
  extracted?: { content?: string; error?: string };
};

export type Feature = { type: string; title?: string; text?: string; items?: { title?: string; text?: string; link?: string }[]; links?: { title?: string; url?: string }[] };
export type SerpResponse = { engine: Engine; results: SerpResult[]; features?: Feature[]; error?: string; unrelated?: boolean; incomplete?: boolean; ads?: SerpResult[] };

const STOP = new Set(['for', 'the', 'and', 'how', 'to', 'in', 'of', 'a', 'an', 'is', 'do', 'does', 'with', 'from', 'on', 'my', 'vs', 'what', 'can', 'i']);
/** Bing sometimes answers with a SERP for another topic. A SERP is "unrelated" when fewer than 30% of its results
 *  (title, snippet or URL) contain at least half of the query's distinctive words. Such a page is flagged and never cached. */
export function isUnrelatedSerp(query: string, results: SerpResult[]): boolean {
  const words = [...new Set(query.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 2 && !STOP.has(w)))];
  if (!words.length || results.length < 3) return false;
  const need = Math.max(1, Math.ceil(words.length / 2));
  const ok = results.filter((r) => { const h = `${r.title} ${r.snippet} ${r.url}`.toLowerCase(); return words.filter((w) => h.includes(w)).length >= need; }).length;
  return ok / results.length < 0.3;
}

const base = () => (process.env.OPENSERP_URL || 'http://127.0.0.1:7000').replace(/\/+$/, '');

// Region tags. Bing localises results by the exit address, so a US search should leave from a US address and an India search from an
// Indian one. OPENSERP_PROXY_US and OPENSERP_PROXY_IN each hold ONE proxy URL (no pool, no rotation, no failover to another address).
// A region with no proxy set goes direct, which from an Indian network is the India view. A search with no region uses OPENSERP_PROXY_URL if set.
export async function proxyFor(region?: string, engine?: string): Promise<string> {
  return resolveProxyUrl(region, engine);
}

type SearchOpts = { limit?: number; lang?: string; region?: string; extract?: number; timeoutMs?: number; site?: string; fresh?: boolean };

// One engine, up to `limit` organic results (OpenSerp allows 1-100). extract=N also returns the page text
// of the top N results as Markdown, which is what the terms module reads.
export async function search(engine: Engine, text: string, o: SearchOpts = {}): Promise<SerpResponse> {
  if (engine === 'google' && !googleAllowed()) return { engine, results: [], error: 'Google is paused until 6 pm IST (OPENSERP_GOOGLE_FROM)' };
  const key = { engine, text, limit: o.limit ?? 10, lang: o.lang, region: o.region, extract: o.extract, site: o.site };
  const hit = o.fresh ? null : cacheGet<SerpResponse>(key);
  if (hit) return hit;
  const q = new URLSearchParams({ text, limit: String(Math.min(100, Math.max(1, o.limit ?? 10))) });
  if (o.lang) q.set('lang', o.lang);
  if (o.region) q.set('region', o.region);
  if (o.site) q.set('site', o.site);
  if (o.extract) q.set('extract', String(Math.min(5, o.extract)));

  const activeCount = await getActiveProxyCount(o.region).catch(() => 0);
  const maxAttempts = engine === 'google' ? Math.max(1, Math.min(activeCount || 1, 5)) : 1;
  let lastError = `OpenSerp ${engine}: proxy pool exhausted`;
  let exhausted = false;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let proxy = '';
    try {
      proxy = await proxyFor(o.region, engine);
      const headers: Record<string, string> = { ...buildOpenSerpHeaders(proxy) };

      const lane = engine === 'google' ? proxyLaneKey(proxy) : undefined;
      const res = await guarded(engine, async () => {
        const resp = await fetch(`${base()}/${engine}/search?${q}`, { headers, signal: AbortSignal.timeout(o.timeoutMs ?? 120000) });
        const json: any = await resp.json().catch(() => ({}));
        const rawText = JSON.stringify(json);
        const isBlockStatus = [403, 429, 502, 503].includes(resp.status);
        const blocked = resp.status === 429 || (isBlockStatus && /captcha|block|rate|denied|unusual|too many/i.test(rawText));

        if (blocked) {
          const ttl = resp.status === 429 || resp.status === 403 ? 15 * 60_000 : 5 * 60_000;
          quarantineProxy(proxy, ttl);
          return { kind: 'blocked' as const, status: resp.status, error: `OpenSerp ${engine}: blocked by the engine (${resp.status})` };
        }

        if (!resp.ok) {
          return { kind: 'error' as const, status: resp.status, error: `OpenSerp ${engine} ${resp.status}: ${json.error?.message || json.error || resp.statusText}` };
        }

        const all: SerpResult[] = (json.results || []).map((r: any, i: number) => ({
          rank: r.rank ?? r.position?.organic ?? i + 1, engine, title: r.title || '', url: r.url || '', domain: r.domain || hostOf(r.url || r.display_url), snippet: r.snippet || r.description || '', extracted: r.extracted,
          ad: r.ad === true || r.type === 'ad',
        }));
        const results = all.filter((r) => !r.ad), ads = all.filter((r) => r.ad);

        if (!results.length) {
          quarantineProxy(proxy, 10 * 60_000);
          return { kind: 'empty' as const, results, error: `OpenSerp ${engine}: empty page (probably blocked)` };
        }

        clearProxyQuarantine(proxy);
        reportOk(engine, lane);
        const out: SerpResponse = { engine, results, features: (json.serp_features || []) as Feature[], ads };
        if (isUnrelatedSerp(text, results)) { out.unrelated = true; return { kind: 'ok' as const, out }; }
        if (engine === 'google' && results.length < 8) { out.incomplete = true; return { kind: 'ok' as const, out }; }
        cachePut(key, out);
        return { kind: 'ok' as const, out };
      }, lane ? { lane } : undefined);

      if (res.kind === 'ok') return res.out;
      lastError = res.error;
      if (res.kind === 'blocked' || res.kind === 'empty') {
        exhausted = true;
        continue;
      }
      return { engine, results: [], error: res.error };
    } catch (e: any) {
      if (e instanceof EngineBlocked) {
        return { engine, results: [], error: e.message };
      }
      if (proxy) quarantineProxy(proxy, 3 * 60_000);
      lastError = `OpenSerp ${engine}: ${e?.message || e}`;
      if (/PROXY_REQUIRED/i.test(String(e?.message || e))) {
        return { engine, results: [], error: lastError };
      }
    }
  }

  if (exhausted && engine === 'google') {
    const remaining = await getActiveProxyCount(o.region).catch(() => 0);
    if (remaining === 0) {
      reportBlock(engine);
      return { engine, results: [], error: `${lastError}; proxy pool exhausted, paused` };
    }
  }

  return { engine, results: [], error: lastError };
}
// All three engines at once. An engine that fails comes back with an error and no results; the others still count.
export async function searchAll(text: string, o: SearchOpts = {}, list: Engine[] = engines()) {
  return Promise.all(list.map((e) => search(e, text, o)));
}

// First engine that answers with results, in the given order (default Bing, then DuckDuckGo). Used where one SERP is enough.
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
    const r = await search('duckduckgo', 'test', { limit: 1, timeoutMs: 30000 });
    return r.error ? { ok: false, detail: r.error } : { ok: true, detail: `${r.results.length} result(s) from ${base()}` };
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
