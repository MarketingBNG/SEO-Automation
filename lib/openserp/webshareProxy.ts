// Ported Webshare v2 + rotating proxy client for OpenSerp (strict no-direct-fallback)

type EngineName = "google" | "bing" | "yahoo" | "duckduckgo" | string;

interface WebshareProxy {
  username?: string;
  password?: string;
  proxy_address?: string;
  port?: number;
  http_port?: number;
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

function parseProxyList(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function formatWebshareUrl(p: WebshareProxy): string | null {
  if (p.valid === false) return null;
  const host = p.proxy_address?.trim();
  const port = p.ports?.http ?? p.port ?? p.http_port;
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

const quarantinedProxies = new Map<string, number>();

export function quarantineProxy(proxyUrl: string, ttlMs = 10 * 60_000): void {
  if (!proxyUrl) return;
  quarantinedProxies.set(proxyUrl, Date.now() + ttlMs);
}

export function clearProxyQuarantine(proxyUrl: string): void {
  if (!proxyUrl) return;
  quarantinedProxies.delete(proxyUrl);
}

function filterQuarantined(list: string[]): string[] {
  const now = Date.now();
  const active: string[] = [];
  for (const u of list) {
    const until = quarantinedProxies.get(u);
    if (until && until > now) continue;
    if (until) quarantinedProxies.delete(u);
    active.push(u);
  }
  return active;
}
export async function resolveProxyUrl(region?: string, engine?: EngineName): Promise<string> {
  const cc = (region || "").trim().toUpperCase();
  const allowFallbackAny = process.env.WEBSHARE_FALLBACK_ANY === "1";

  // 1. Explicit comma-separated env overrides first
  const envCandidates = [
    ...parseProxyList(cc === "IN" ? process.env.OPENSERP_PROXY_IN : undefined),
    ...parseProxyList(cc === "US" ? process.env.OPENSERP_PROXY_US : undefined),
    ...parseProxyList(process.env.OPENSERP_PROXY_URL),
  ];

  const pickedEnv = nextFromList(envCandidates);
  if (pickedEnv) return pickedEnv;

  // 2. Webshare API v2 pool (strictly no silent direct/office IP fallback)
  const ws = await fetchWebshareProxies();
  const regionalPool = cc ? ws.byCountry[cc] ?? [] : [];
  const pool = regionalPool.length > 0 ? regionalPool : allowFallbackAny ? ws.all : [];
  const pickedWs = nextFromList(pool);

  if (pickedWs) return pickedWs;

  // Engine tag kept in signature for caller compatibility; never bypass proxy silently
  const engLabel = engine ? ` engine=${engine}` : "";
  throw new Error(
    `PROXY_REQUIRED: No proxy available for region=${cc || "default"}${engLabel}. Set OPENSERP_PROXY_* or WEBSHARE_API_TOKEN.`
  );
}

export async function getActiveProxyCount(region?: string): Promise<number> {
  const cc = (region || "").trim().toUpperCase();
  const allowFallbackAny = process.env.WEBSHARE_FALLBACK_ANY === "1";
  const envCandidates = [
    ...parseProxyList(cc === "IN" ? process.env.OPENSERP_PROXY_IN : undefined),
    ...parseProxyList(cc === "US" ? process.env.OPENSERP_PROXY_US : undefined),
    ...parseProxyList(process.env.OPENSERP_PROXY_URL),
  ];
  const ws = await fetchWebshareProxies();
  const regionalPool = cc ? ws.byCountry[cc] ?? [] : [];
  const rawPool = envCandidates.length > 0
    ? envCandidates
    : regionalPool.length > 0
      ? regionalPool
      : allowFallbackAny
        ? ws.all
        : [];
  return filterQuarantined(rawPool).length;
}
export function assertValidProxyUrl(proxyUrl?: string): string {
  const trimmed = (proxyUrl || "").trim();
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) {
    throw new Error("PROXY_REQUIRED: Refusing SERP request without valid proxy URL (no office IP fallback).");
  }
  return trimmed;
}

export function buildOpenSerpHeaders(proxyUrl: string): Record<string, string> {
  const validUrl = assertValidProxyUrl(proxyUrl);
  return {
    "X-Proxy-URL": validUrl,
  };
}
