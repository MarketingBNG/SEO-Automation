// Module 5: rank tracker, the SE Ranking replacement. Keeps a keyword list, checks each keyword on each engine
// at most once a day (cached and spaced by guard.ts), appends every result to data/ranks.jsonl, and reports
// the change against the previous check. One keyword = up to 3 searches per day, so 50 keywords = 150 searches.
import fs from 'node:fs';
import path from 'node:path';
import { checkRank } from './rank';
import { dataDir } from './guard';
import { proxyFor } from './client';

const KW = path.join(dataDir, 'keywords.json');
const LOG = path.join(dataDir, 'ranks.jsonl');
export type Row = {
  date: string;
  keyword: string;
  engine: string;
  region?: string;
  proxyUsed?: string;
  position: number | null;
  url: string | null;
  error?: string;
  hasAds?: boolean;
  adRank?: number | null;
};

export const readKeywords = (): { site: string; keywords: string[] } => {
  try {
    return JSON.parse(fs.readFileSync(KW, 'utf8'));
  } catch {
    return { site: '', keywords: [] };
  }
};

export function setKeywords(site: string, keywords: string[]) {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(
    KW,
    JSON.stringify({ site, keywords: [...new Set(keywords.map((k) => k.trim()).filter(Boolean))] }, null, 1)
  );
}

export const history = (): Row[] => {
  try {
    return fs
      .readFileSync(LOG, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l));
  } catch {
    return [];
  }
};

function maskProxy(proxyUrl?: string): string {
  if (!proxyUrl) return 'direct';
  return proxyUrl.replace(/:\/\/([^:@]+):([^@]+)@/, '://$1:***@');
}

// Checks every keyword. depth 30 keeps it to a few result pages; use 100 only for keywords that matter.
export async function runTracking(
  o: { depth?: number; limit?: number; region?: string; fresh?: boolean } = {}
) {
  const { site, keywords } = readKeywords();
  if (!site || !keywords.length) {
    throw new Error('No keywords set. Run: npm run cli -- keywords <site> "kw1" "kw2" ...');
  }

  const region = (o.region || process.env.OPENSERP_TRACK_REGION || 'IN').toUpperCase();
  const regionProxies = (await Promise.all([await proxyFor().catch(() => '')])).filter((p): p is string => Boolean(p));
  const maxRotateAttempts = Math.max(1, regionProxies.length);
  const date = new Date().toISOString().slice(0, 10);
  const done = new Set(
    history()
      .filter((r) => r.date === date && !r.error && (!o.region || (r.region || 'IN').toUpperCase() === region))
      .map((r) => `${r.keyword}|${r.engine}`)
  );

  const rows: Row[] = [];
  for (const keyword of keywords.slice(0, o.limit ?? keywords.length)) {
    for (let attempt = 0; attempt < maxRotateAttempts; attempt++) {
      const proxyLabel =
        regionProxies.length > 0
          ? maskProxy(regionProxies[attempt % regionProxies.length])
          : 'direct';

      const res = await checkRank(keyword, site, {
        depth: o.depth ?? 30,
        region,
      });

      let anyRetryableFailure = false;
      for (const r of res) {
        if (done.has(`${keyword}|${r.engine}`)) continue;
        if (r.error) anyRetryableFailure = true;

        const isLastAttempt = attempt === maxRotateAttempts - 1;
        if (!r.error || isLastAttempt) {
          // A failed check is logged as an error, not as "not found", so a block never looks like a lost ranking.
          rows.push({
            date,
            keyword,
            engine: r.engine,
            region,
            proxyUsed: proxyLabel,
            position: r.error ? null : r.position,
            url: r.url,
            hasAds: r.hasAds,
            adRank: r.adRank,
            ...(r.error ? { error: r.error } : {}),
          });
          done.add(`${keyword}|${r.engine}`);
        }
      }

      if (!anyRetryableFailure) break;
    }
  }

  fs.mkdirSync(path.dirname(LOG), { recursive: true });
  fs.appendFileSync(LOG, rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : ''));
  return rows;
}

// Latest position per keyword and engine, and the move since the check before it (positive = moved up).
export function report() {
  const good = history().filter((r) => !r.error);
  const by = new Map<string, Row[]>();
  for (const r of good) {
    const key = `${r.keyword}|${r.engine}|${(r.region || 'IN').toUpperCase()}`;
    by.set(key, [...(by.get(key) || []), r]);
  }
  return [...by.values()]
    .map((rs) => {
      const cur = rs[rs.length - 1];
      const prev = rs[rs.length - 2];
      const change = cur.position && prev?.position ? prev.position - cur.position : null;
      return {
        keyword: cur.keyword,
        engine: cur.engine,
        region: cur.region || 'IN',
        position: cur.position,
        previous: prev?.position ?? null,
        change,
        date: cur.date,
        url: cur.url,
        hasAds: cur.hasAds ?? null,
        adRank: cur.adRank ?? null,
        proxyUsed: cur.proxyUsed ?? 'direct',
      };
    })
    .sort((a, b) => a.keyword.localeCompare(b.keyword));
}

export function addKeywords(keywords: string[]) {
  const cur = readKeywords();
  const merged = [...cur.keywords, ...keywords];
  setKeywords(cur.site || process.env.OPENSERP_SITE || 'usaindiacfo.com', merged);
}