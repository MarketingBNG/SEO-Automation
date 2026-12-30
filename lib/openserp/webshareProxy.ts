// Ported Webshare v2 + rotating proxy client for OpenSerp (strict no-direct-fallback)

type EngineName = "google" | "bing" | "yahoo" | "duckduckgo" | string;

interface WebshareProxy {
  username?: string;
  password?: string;
  proxy_address?: string;
  port?: number;
  ports?: { http?: number; socks5?: number };
  country_code?: string;
  valid?: boolean;
}

interface ProxyCache {
  urls: string[];
  byCountry: Record<string, string[]>;
  expiresAt: number;
  backoffUntil: number;
}

const cache: ProxyCache = {
  urls: [],
  byCountry: {},
  expiresAt: 0,
  backoffUntil: 0,
};

let rotateCursor = 0;

function isValidProxyUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "invalid-proxy" || /:\s*port\b/i.test(trimmed)) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return (parsed.protocol === "http:" || parsed.protocol === "https:" || parsed.protocol === "socks5:") && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

function parseProxyList(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter((u) => Boolean(u) && isValidProxyUrl(u));
}

function formatWebshareUrl(p: WebshareProxy): string | null {
  if (p.valid === false) return null;
  const host = p.proxy_address?.trim();
  const port = p.port ?? p.ports?.http; // the v2 list answers "port"; "ports.http" kept for older shapes
  if (!host || !port) return null;
  const user = p.username ? encodeURIComponent(p.username) : "";
  const pass = p.password ? encodeURIComponent(p.password) : "";
  const auth = user || pass ? `${user}:${pass}@` : "";
  return `http://${auth}${host}:${port}`;
}

async function fetchWebshareProxies(): Promise<{ all: string[]; byCountry: Record<string, string[]> }> {
  const token = process.env.WEBSHARE_API_TOKEN?.trim();
  if (!token) {
    return { all: [], byCountry: {} };
  }

  if (await isResidentialPlan()) return { all: [], byCountry: {} };

  const now = Date.now();
  if (now < cache.backoffUntil) {
    return { all: cache.urls, byCountry: cache.byCountry };
  }
  if (now < cache.expiresAt && cache.urls.length > 0) {
    return { all: cache.urls, byCountry: cache.byCountry };
  }

  try {
    const res = await fetch("https://proxy.webshare.io/api/v2/proxy/list/?mode=direct&page_size=100", {
      headers: { Authorization: `Token ${token}` },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      cache.backoffUntil = now + 60_000;
      return { all: cache.urls, byCountry: cache.byCountry };
    }

    const data = (await res.json()) as { results?: WebshareProxy[] };
    const all: string[] = [];
    const byCountry: Record<string, string[]> = {};

    for (const item of data.results ?? []) {
      const url = formatWebshareUrl(item);
      if (!url) continue;
      all.push(url);
      const cc = (item.country_code || "").toUpperCase();
      if (cc) {
        byCountry[cc] = byCountry[cc] ?? [];
        byCountry[cc].push(url);
      }
    }

    cache.urls = all;
    cache.byCountry = byCountry;
    cache.expiresAt = now + 5 * 60_000;
    cache.backoffUntil = 0;
    return { all, byCountry };
  } catch {
    cache.backoffUntil = now + 60_000;
    return { all: cache.urls, byCountry: cache.byCountry };
  }
}

function nextFromList(list: string[]): string | null {
  if (!list.length) return null;
  const idx = rotateCursor % list.length;
  rotateCursor = (rotateCursor + 1) % 1_000_000_000;
  return list[idx];
}

export async function resolveProxyUrl(region?: string, engine?: EngineName): Promise<string> {
  if (await isResidentialPlan()) return (await residentialPool(region))[0] || "";
  const cc = (region || "").trim().toUpperCase();
  const allowFallbackAny = process.env.WEBSHARE_FALLBACK_ANY !== "0";

  // Strict: every search leaves through a Webshare address, never this network.
  // IN takes an Indian address first (OPENSERP_PROXY_IN, then Webshare IN); when the plan has none,
  // it takes any Webshare address (the search still asks Google for region=IN). "" means no
  // proxy at all, and client.search then refuses the search instead of going direct.
  if (cc === "IN") {
    const inEnv = nextFromList(parseProxyList(process.env.OPENSERP_PROXY_IN));
    if (inEnv) return inEnv;
    const ws = await fetchWebshareProxies();
    void engine;
    const inPool = (ws.byCountry.IN ?? []).filter(isValidProxyUrl);
    return nextFromList(inPool.length ? inPool : (ws.all ?? []).filter(isValidProxyUrl)) || "";
  }

  // 1. Explicit comma-separated env overrides first (with cross-region fallback)
  const envCandidates = [
    ...parseProxyList(cc === "IN" ? process.env.OPENSERP_PROXY_IN : undefined),
    ...parseProxyList(cc === "US" ? process.env.OPENSERP_PROXY_US : undefined),
    ...parseProxyList(process.env.OPENSERP_PROXY_URL),
    ...parseProxyList(process.env.OPENSERP_PROXY_US),
    ...parseProxyList(process.env.OPENSERP_PROXY_IN),
  ];

  const pickedEnv = nextFromList(envCandidates);
  if (pickedEnv) return pickedEnv;

  // 2. Webshare API v2 pool (regional first, then outside-India/any pool fallback)
  const ws = await fetchWebshareProxies();
  const regionalPool = (cc ? ws.byCountry[cc] ?? [] : []).filter(isValidProxyUrl);
  const allPool = (ws.all ?? []).filter(isValidProxyUrl);
  const pool = regionalPool.length > 0 ? regionalPool : allowFallbackAny ? allPool : [];
  const pickedWs = nextFromList(pool);

  if (pickedWs) return pickedWs;

  // Return empty string so callers can fall back to direct instead of failing pre-Google
  void engine;
  return "";
}

// The whole Webshare pool for one search, in the order to try it: addresses in the region's country
// first, then the rest of the pool (WEBSHARE_FALLBACK_ANY=0 keeps it to the region only). The start
// point moves round-robin on every call, so consecutive searches leave from different addresses.
// Only addresses the Webshare API returned are listed; .env addresses are never used here.
export async function resolveProxyPool(region?: string): Promise<string[]> {
  if (await isResidentialPlan()) return residentialPool(region);
  const cc = (region || "").trim().toUpperCase();
  const ws = await fetchWebshareProxies();
  const all = (ws.all ?? []).filter(isValidProxyUrl);
  const home = cc ? (ws.byCountry[cc] ?? []).filter(isValidProxyUrl) : [];
  const rotate = (list: string[]) => {
    if (!list.length) return list;
    const start = rotateCursor % list.length;
    return [...list.slice(start), ...list.slice(0, start)];
  };
  const rest = process.env.WEBSHARE_FALLBACK_ANY === "0" && home.length ? [] : all.filter((u) => !home.includes(u));
  const pool = [...rotate(home), ...rotate(rest)];
  rotateCursor = (rotateCursor + 1) % 1_000_000_000;
  return pool;
}

// The guard lane for one proxy: host:port only, so credentials never reach the state file or the UI.
// Residential: one lane per country at the gateway ("res:p.webshare.io:80:in"), so all searches through it
// keep one gap between them and a block rests that country's searches, instead of trying IP after IP.
export function proxyLane(proxyUrl: string): string {
  try {
    const p = new URL(proxyUrl);
    const m = /-([a-z]{2})-\d+$/i.exec(decodeURIComponent(p.username || ""));
    if (m && /[a-z]/i.test(p.hostname)) return `res:${p.hostname}:${p.port || 80}:${m[1].toLowerCase()}`;
    return `${p.hostname}:${p.port}`;
  } catch {
    return "invalid-proxy";
  }
}

export function buildOpenSerpHeaders(proxyUrl: string): Record<string, string> {
  if (!proxyUrl || !isValidProxyUrl(proxyUrl)) return {};
  // The country of the home IP (residential sessions name it), so OpenSerp sets the browser's timezone to match the IP
  // (core/profile_context.go timezoneForExitCountry). Not X-Proxy-Country, which would change OpenSerp's cache key.
  const exit = proxyCountry(proxyUrl);
  return {
    "X-Proxy-URL": proxyUrl,
    ...(exit ? { "X-Proxy-Exit-Country": exit.toUpperCase() } : {}),
  };
}

// Second lock: a proxy counts only if its host:port is in the list the Webshare API returned for
// WEBSHARE_API_TOKEN. Anything else (an address typed into .env, an office address) is refused.
export async function isWebshareProxy(proxyUrl: string): Promise<boolean> {
  if (!proxyUrl || !isValidProxyUrl(proxyUrl)) return false;
  // URL drops a default port (":80" on http), so it is put back: p.webshare.io:80 must compare as written.
  const hostPort = (u: string) => { try { const p = new URL(u); return `${p.hostname}:${p.port || (p.protocol === "https:" ? 443 : 80)}`; } catch { return ""; } };
  const want = hostPort(proxyUrl);
  if (await isResidentialPlan()) {
    // Residential: the gateway and the plan's own username, both as the Webshare API gave them.
    const a = await residentialAccess();
    let user = "";
    try { user = decodeURIComponent(new URL(proxyUrl).username); } catch {}
    return !!a && want === `${a.host}:${a.port}` && user.startsWith(`${a.user}-`);
  }
  const ws = await fetchWebshareProxies();
  return !!want && (ws.all ?? []).some((u) => hostPort(u) === want);
}

// ---- Monthly data budget (Webshare plan bandwidth, e.g. 1 GB a month) ----
// The numbers come from Webshare itself (subscription dates, plan bandwidth_limit, stats/aggregate), so
// every tool that uses these proxies is counted, not only this app. What is left of the month, minus a
// reserve (WEBSHARE_RESERVE_MB, default 100), is spread evenly over the days left in the billing cycle, at most
// WEBSHARE_DAILY_CAP_MB (default 30) a day;
// when today's share is used up, searches stop until the next UTC day. If Webshare cannot be read and
// no reading from the last 30 minutes exists, searches stop (fail closed: the plan limit is never risked).
export type WebshareBudget = {
  ok: boolean;
  reason?: string;
  limitBytes: number;
  usedBytes: number;
  usedTodayBytes: number;
  todayAllowanceBytes: number;
  cycleEnd: string;
};

let budgetCache: { at: number; value: WebshareBudget } | null = null;
const MB = 1_000_000;

// One-day extra for a run that cannot wait for tomorrow: WEBSHARE_EXTRA_TODAY_MB="YYYY-MM-DD:MB" (UTC date, at
// most 200 MB) adds MB to that day's share only, and does nothing on any other day, so it ends by itself.
// The month cap and its reserve still hold, and what it takes comes out of the days left (each gets a little less).
// The admin's "Add 100 MB for today" button (app/api/seolab/data-extra) gives EXTRA_BUTTON_MB more than what was
// already used today when it was pressed (stored in the lab store under webshare-extra:<UTC date>), so the full
// 100 MB can be used even when the day had already gone past its share. Once a day; the month cap and reserve hold.
export const EXTRA_BUTTON_MB = 100;
const extraKey = (dayStart: number) => `webshare-extra:${new Date(dayStart).toISOString().slice(0, 10)}`;
export const todayStart = (now = Date.now()) => Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate());
function envExtraToday(dayStart: number): number {
  const m = /^(\d{4}-\d{2}-\d{2}):(\d+(?:\.\d+)?)$/.exec((process.env.WEBSHARE_EXTRA_TODAY_MB || '').trim());
  return m && m[1] === new Date(dayStart).toISOString().slice(0, 10) ? Math.min(200, Number(m[2])) * MB : 0;
}
// Today's allowance from the admin's button: what was used when it was pressed plus EXTRA_BUTTON_MB (0 = not pressed).
async function buttonAllowance(dayStart: number): Promise<number> {
  const stored = await import('@/lib/seolab/store').then((s) => s.kvGet<{ mb: number; baseBytes?: number }>(extraKey(dayStart))).catch(() => null);
  const mb = Math.min(EXTRA_BUTTON_MB, Math.max(0, Number(stored?.value?.mb) || 0));
  return mb ? Math.max(0, Number(stored?.value?.baseBytes) || 0) + mb * MB : 0;
}
// The admin's one-day extra: once a day, EXTRA_BUTTON_MB on top of what was used so far today.
// A smaller extra already given today (the button gave 30 MB before 29 Dec 2026, or a hand-set value) is topped up
// to EXTRA_BUTTON_MB on the same base, so the day's extra never passes EXTRA_BUTTON_MB in all. Refused only when today
// already has the full amount; `mb` is then what today has, so the message names the real figure.
export async function addExtraToday(by: string, usedTodayBytes: number): Promise<{ added: boolean; mb: number; addedMb: number }> {
  const { kvGet, kvSet } = await import('@/lib/seolab/store');
  const key = extraKey(todayStart());
  const stored = (await kvGet<{ mb: number; baseBytes?: number }>(key))?.value;
  const had = Math.max(0, Number(stored?.mb) || 0);
  if (had >= EXTRA_BUTTON_MB) return { added: false, mb: had, addedMb: 0 };
  const baseBytes = had ? Math.max(0, Number(stored?.baseBytes) || 0) : Math.max(0, usedTodayBytes);
  await kvSet(key, { mb: EXTRA_BUTTON_MB, baseBytes, by, at: new Date().toISOString(), ...(had ? { toppedUpFromMb: had } : {}) });
  budgetCache = null;
  return { added: true, mb: EXTRA_BUTTON_MB, addedMb: EXTRA_BUTTON_MB - had };
}

async function wsGet(path: string, token: string): Promise<any> {
  const res = await fetch(`https://proxy.webshare.io/api/v2/${path}`, { headers: { Authorization: `Token ${token}` }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`Webshare ${path} ${res.status}`);
  return res.json();
}

export async function webshareBudget({ fresh = false } = {}): Promise<WebshareBudget> {
  const now = Date.now();
  if (!fresh && budgetCache && now - budgetCache.at < 2 * 60_000) return budgetCache.value;
  const token = process.env.WEBSHARE_API_TOKEN?.trim();
  const fail = (reason: string): WebshareBudget => ({ ok: false, reason, limitBytes: 0, usedBytes: 0, usedTodayBytes: 0, todayAllowanceBytes: 0, cycleEnd: '' });
  if (!token) return fail('WEBSHARE_API_TOKEN is not set');
  try {
    const sub = await wsGet('subscription/', token);
    const plans = await wsGet('subscription/plan/', token);
    const plan = (plans.results || []).find((p: any) => p.id === sub.plan) || (plans.results || [])[0] || {};
    const limitGb = Number(process.env.WEBSHARE_BANDWIDTH_GB || plan.bandwidth_limit || 1);
    const limitBytes = limitGb * 1000 * MB;
    const reserve = Number(process.env.WEBSHARE_RESERVE_MB ?? 100) * MB;
    const start = sub.start_date as string;
    const end = Date.parse(sub.end_date);
    const iso = (t: number) => new Date(t).toISOString().replace(/\.\d+Z$/, 'Z');
    const dayStart = todayStart(now);
    const cycle = await wsGet(`stats/aggregate/?timestamp__gte=${encodeURIComponent(start)}&timestamp__lte=${iso(now)}`, token);
    const today = await wsGet(`stats/aggregate/?timestamp__gte=${iso(Math.max(dayStart, Date.parse(start)))}&timestamp__lte=${iso(now)}`, token);
    const usedBytes = Number(cycle.bandwidth_total || 0);
    const usedTodayBytes = Math.min(usedBytes, Number(today.bandwidth_total || 0));
    const daysLeft = Math.max(1, Math.ceil((end - dayStart) / 86_400_000));
    const leftAtDayStart = limitBytes - reserve - (usedBytes - usedTodayBytes);
    // Hard daily cap (WEBSHARE_DAILY_CAP_MB, default 30): the even share never goes above it, so data left unused on
    // quiet days is not spent in one burst later in the month. A one-day extra (WEBSHARE_EXTRA_TODAY_MB) still adds on top.
    const capRaw = Number(process.env.WEBSHARE_DAILY_CAP_MB ?? 30);
    const dailyCap = (Number.isFinite(capRaw) && capRaw >= 0 ? capRaw : 30) * MB;
    const share = Math.max(Math.min(dailyCap, leftAtDayStart / daysLeft) + envExtraToday(dayStart), await buttonAllowance(dayStart));
    const todayAllowanceBytes = Math.max(0, Math.min(leftAtDayStart, share));
    const mb = (b: number) => `${(b / MB).toFixed(1)} MB`;
    let reason: string | undefined;
    if (usedBytes >= limitBytes - reserve) reason = `Webshare monthly data cap of ${mb(limitBytes - reserve)} reached (${mb(usedBytes)} used of ${limitGb} GB, ${mb(reserve)} kept in reserve); resumes on ${sub.end_date.slice(0, 10)}`;
    else if (usedTodayBytes >= todayAllowanceBytes) reason = `Webshare daily data cap of ${mb(todayAllowanceBytes)} reached (${mb(usedTodayBytes)} used today; ${mb(limitBytes - usedBytes)} left for ${daysLeft} day(s)); resumes tomorrow (UTC)`;
    const value: WebshareBudget = { ok: !reason, reason, limitBytes, usedBytes, usedTodayBytes, todayAllowanceBytes, cycleEnd: sub.end_date };
    budgetCache = { at: now, value };
    return value;
  } catch (e: any) {
    if (budgetCache && now - budgetCache.at < 30 * 60_000) return budgetCache.value;
    return fail(`Webshare data usage could not be read (${e?.message || e}); searches stay stopped so the monthly cap is never risked`);
  }
}
// ---- Rotating Residential plan (Webshare "backbone" connection) ----
// A residential plan has no fixed address list: every request goes to one gateway (p.webshare.io:80) and the
// username picks the exit, "<user>-<country>-<session>" (apidocs.webshare.io/proxy-connection): a 2-letter
// country, then a numeric session id that keeps the same home IP for as long as it is used (sticky). Each
// search gets a NEW session id, so each search leaves from a different home IP in the chosen country, while
// the page's own requests (one search loads many) all leave from the same one, as a real visitor's would.
// The country follows the search's region: India searches from Indian IPs, US searches from US IPs
// (WEBSHARE_COUNTRIES, default "IN:in,US:us"; WEBSHARE_DEFAULT_COUNTRY for any other region, default "in").
// The plan is detected from Webshare (plan proxy_subtype "residential"); WEBSHARE_POOL=residential|datacenter
// forces it. The free / datacenter plan keeps working exactly as before (its own address list).
type ResidentialAccess = { host: string; port: number; user: string; pass: string };
let kindCache: { at: number; residential: boolean } | null = null;
let resCache: { at: number; value: ResidentialAccess | null } | null = null;

async function isResidentialPlan(): Promise<boolean> {
  const forced = (process.env.WEBSHARE_POOL || "auto").trim().toLowerCase();
  if (forced === "residential") return true;
  if (forced === "datacenter") return false;
  const token = process.env.WEBSHARE_API_TOKEN?.trim();
  if (!token) return false;
  if (kindCache && Date.now() - kindCache.at < 30 * 60_000) return kindCache.residential;
  try {
    const sub = await wsGet("subscription/", token);
    const plans = await wsGet("subscription/plan/", token);
    const plan = (plans.results || []).find((p: any) => p.id === sub.plan) || (plans.results || [])[0] || {};
    const residential = [plan.proxy_subtype, plan.pool_filter, plan.proxy_type].some((v) => String(v || "").toLowerCase() === "residential");
    kindCache = { at: Date.now(), residential };
    return residential;
  } catch {
    return kindCache?.residential ?? false;
  }
}

// The gateway and the plan's proxy username/password, from the Webshare API (proxy config, else the first
// entry of the backbone list). Never from .env, so an address typed there can never be used.
async function residentialAccess(): Promise<ResidentialAccess | null> {
  const token = process.env.WEBSHARE_API_TOKEN?.trim();
  if (!token) return null;
  if (resCache && Date.now() - resCache.at < 10 * 60_000) return resCache.value;
  try {
    const cfg = await wsGet("proxy/config/", token).catch(() => ({} as any));
    const list = await wsGet("proxy/list/?mode=backbone&page_size=1", token).catch(() => ({} as any));
    const entry = (list.results || [])[0] || {};
    // A list username can already carry a suffix ("<user>-1", "<user>-rotate"); the plan's own is the part before it.
    const user = String(cfg.username || String(entry.username || "").replace(/-(rotate|\d+)$/i, "")).trim();
    const pass = String(cfg.password || entry.password || "").trim();
    const addr = String(entry.proxy_address || "").trim();
    const host = addr && /[a-z]/i.test(addr) ? addr : "p.webshare.io"; // the documented gateway when the list gives none
    const port = Number(entry.port || 80);
    const value = user && pass ? { host, port, user, pass } : null;
    resCache = { at: Date.now(), value };
    return value;
  } catch {
    return resCache?.value ?? null;
  }
}

function residentialCountry(region?: string): string {
  const cc = (region || "").trim().toUpperCase();
  const map: Record<string, string> = {};
  for (const pair of (process.env.WEBSHARE_COUNTRIES || "IN:in,US:us").split(",")) {
    const [r, c] = pair.split(":").map((s) => s.trim());
    if (r && /^[a-z]{2}$/i.test(c || "")) map[r.toUpperCase()] = c.toLowerCase();
  }
  const fallback = (process.env.WEBSHARE_DEFAULT_COUNTRY || "in").trim().toLowerCase();
  return map[cc] || (/^[a-z]{2}$/.test(fallback) ? fallback : "in");
}

let sessionSeq = Math.floor(Math.random() * 1_000_000);
function residentialUrl(a: ResidentialAccess, country: string): string {
  sessionSeq = (sessionSeq + 1 + Math.floor(Math.random() * 97)) % 100_000_000;
  const user = `${a.user}-${country}-${sessionSeq + 1}`;
  return `http://${encodeURIComponent(user)}:${encodeURIComponent(a.pass)}@${a.host}:${a.port}`;
}

// Residential pool for one search: LAB_RES_CAPTCHA_TRIES (default 6, at most 10) sticky sessions, each a different
// home IP in the region's country. A captcha costs about 75 KB (a full results page about 2 MB), so on a captcha the
// search moves straight to the next new IP instead of resting the whole country; only when every try of the search
// got a captcha does the country rest (lib/openserp/client.ts). A session that got a results page is tried first
// for the next searches for LAB_RES_KEEP_MIN minutes (default 15): the same home IP with its Google cookies, which
// Google trusts more than a new visitor. It is dropped at its first captcha.
const goodSession = new Map<string, { url: string; at: number }>();
export function rememberSession(proxyUrl: string, ok: boolean): void {
  const lane = proxyLane(proxyUrl);
  if (!lane.startsWith("res:")) return;
  if (ok) goodSession.set(lane, { url: proxyUrl, at: Date.now() });
  else if (goodSession.get(lane)?.url === proxyUrl) goodSession.delete(lane);
}
// Other countries a region's search may leave from when its own country's home IPs all get a captcha or rest:
// WEBSHARE_FALLBACK_COUNTRIES="IN:us|ca,US:ca" (region:country|country, "off" for none). The search still asks
// Google for the region's market: OpenSerp sends gl and uule (google/url.go), so Google answers for that market
// from any IP. Each country is its own lane with its own breaker, so one country resting no longer stops a market.
// Off by default: a test on 2026-12-28 (5 searches) found Google answers differently from another country's IPs
// despite gl + uule. Same-country repeats shared 67% of the top domains; other-country fetches of the same searches
// shared 12% (India from US IPs 0/8 and 3/9, US from Canadian IPs 0/7), so such a page is not the market's results.
export function fallbackCountries(region?: string): string[] {
  const raw = (process.env.WEBSHARE_FALLBACK_COUNTRIES ?? "off").trim();
  if (!raw || raw.toLowerCase() === "off") return [];
  const cc = (region || "").trim().toUpperCase();
  const own = residentialCountry(region);
  for (const pair of raw.split(",")) {
    const [r, list] = pair.split(":").map((s) => (s || "").trim());
    if (r.toUpperCase() !== cc || !list) continue;
    return [...new Set(list.toLowerCase().split("|").map((s) => s.trim()).filter((c) => /^[a-z]{2}$/.test(c) && c !== own))];
  }
  return [];
}

async function residentialPool(region?: string): Promise<string[]> {
  const a = await residentialAccess();
  if (!a) return [];
  const keepMs = Math.max(0, Number(process.env.LAB_RES_KEEP_MIN ?? 15)) * 60_000;
  // One country's sessions: the session that last got a results page first (kept LAB_RES_KEEP_MIN), then new home IPs.
  const sessions = (country: string, tries: number): string[] => {
    const fresh = Array.from({ length: tries }, () => residentialUrl(a, country));
    const keep = goodSession.get(`res:${a.host}:${a.port}:${country}`);
    if (keep && Date.now() - keep.at < keepMs && keep.url.includes(`@${a.host}:${a.port}`)) return [keep.url, ...fresh.slice(0, tries - 1)];
    return fresh;
  };
  const tries = Math.min(10, Math.max(1, Number(process.env.LAB_RES_CAPTCHA_TRIES) || 6));
  const backupTries = Math.min(6, Math.max(1, Number(process.env.LAB_RES_FALLBACK_TRIES) || 3));
  // The region's own country first, then each fallback country (client.ts keeps this order and skips resting lanes).
  return [...sessions(residentialCountry(region), tries), ...fallbackCountries(region).flatMap((c) => sessions(c, backupTries))];
}

/** The 2-letter country a residential proxy URL leaves from ("in", "us"), or "" for any other proxy. */
export function proxyCountry(proxyUrl: string): string {
  const lane = proxyLane(proxyUrl);
  return lane.startsWith("res:") ? lane.slice(lane.lastIndexOf(":") + 1) : "";
}
