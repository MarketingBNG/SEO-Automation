import fs from 'node:fs';
import path from 'node:path';
import { search, hostOf, proxyFor, type Engine, type SerpResponse } from './client';

export type CsvTrackOptions = {
  keywords: string[];
  targetDomain?: string;
  site?: string;
  engines?: Engine[];
  region?: string;
  lang?: string;
  limit?: number;
  fresh?: boolean;
  outPath?: string;
  delayMs?: number;
};

export type CsvRankRow = {
  timestamp: string;
  engine: Engine;
  region: string;
  keyword: string;
  domain: string;
  rank: string;
  route: string;
  organic_rank: string;
  ad_rank: string;
  has_ads: boolean;
  proxy_used: string;
  status: string;
};

export type CsvTrackResult = {
  rows: CsvRankRow[];
  file: string;
};

function cleanHost(raw?: string): string {
  if (!raw) return '';
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .split(/[/?#\s]/)[0] ?? '';
}

function resolveDomain(item: { domain?: string; url?: string }): string {
  return cleanHost(item.domain) || hostOf(item.url || '');
}

function maskProxy(proxyUrl?: string): string {
  if (!proxyUrl) return 'direct';
  return proxyUrl.replace(/:\/\/([^:@]+):([^@]+)@/, '://$1:***@');
}

function rowStatus(res: SerpResponse): string {
  if (res.error) return `error: ${res.error}`;
  if (res.unrelated) return 'unrelated';
  if (res.incomplete) return 'incomplete';
  return 'ok';
}

function csvEscape(v: string | boolean): string {
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function appendRow(filePath: string, row: CsvRankRow): void {
  const cols: (keyof CsvRankRow)[] = [
    'timestamp',
    'engine',
    'region',
    'keyword',
    'domain',
    'rank',
    'route',
    'organic_rank',
    'ad_rank',
    'has_ads',
    'proxy_used',
    'status',
  ];

  const resolved = path.resolve(filePath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });

  const line = cols.map((c) => csvEscape(row[c])).join(',') + '\n';
  if (!fs.existsSync(resolved)) {
    fs.writeFileSync(resolved, cols.join(',') + '\n' + line, 'utf8');
  } else {
    fs.appendFileSync(resolved, line, 'utf8');
  }
}

export async function runCsvTrack(opts: CsvTrackOptions): Promise<CsvTrackResult> {
  const target = cleanHost(opts.targetDomain ?? opts.site);
  const region = (opts.region || 'IN').toUpperCase();
  const engineList: Engine[] = opts.engines?.length ? opts.engines : ['google', 'bing', 'duckduckgo'];
  const outPath = path.resolve(opts.outPath || path.join('out', 'rank_history.csv'));
  const delayMs = opts.delayMs ?? 3000;
  const regionProxies = (await Promise.all([await proxyFor(region).catch(() => '')])).filter((p): p is string => Boolean(p));
  const maxRotateAttempts = Math.max(1, regionProxies.length);
  const rows: CsvRankRow[] = [];

  for (const keyword of opts.keywords) {
    for (const engine of engineList) {
      let res: SerpResponse | undefined;
      let usedProxyLabel = regionProxies.length > 0 ? `pool(${regionProxies.length})` : 'direct';

      for (let attempt = 0; attempt < maxRotateAttempts; attempt++) {
        const expectedProxy = regionProxies.length > 0
          ? regionProxies[attempt % regionProxies.length]
          : undefined;
        usedProxyLabel = maskProxy(expectedProxy);

        res = await search(engine, keyword, {
          region,
          lang: opts.lang,
          limit: opts.limit ?? 10,
          fresh: opts.fresh || attempt > 0,
        });

        const needsNextProxy = Boolean(res.error || res.unrelated || res.incomplete);
        if (!needsNextProxy || attempt === maxRotateAttempts - 1) {
          break;
        }
      }

      const finalRes: SerpResponse = res ?? { engine, results: [], error: 'no response' };
      const status = rowStatus(finalRes);
      const organicHit = finalRes.results.find((r) => resolveDomain(r) === target);
      const adList = finalRes.ads || [];
      const adHit = adList.find((a) => resolveDomain(a) === target);

      const organicRank = finalRes.error
        ? 'error'
        : finalRes.unrelated
          ? 'unrelated'
          : finalRes.incomplete
            ? 'incomplete'
            : organicHit
              ? String(organicHit.rank)
              : 'not_found';

      const row: CsvRankRow = {
        timestamp: new Date().toISOString(),
        engine,
        region,
        keyword,
        domain: target,
        rank: organicRank,
        route: usedProxyLabel,
        organic_rank: organicRank,
        ad_rank: adHit ? String(adHit.rank) : adList.length > 0 ? 'no_ad_match' : 'no_ads',
        has_ads: adList.length > 0,
        proxy_used: usedProxyLabel,
        status,
      };

      rows.push(row);
      appendRow(outPath, row);

      if (delayMs > 0) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
  }

  return { rows, file: outPath };
}

export const runCsvTracker = runCsvTrack;