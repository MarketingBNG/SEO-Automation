// Module 2: rank check, the replacement for SERPHouse checkRanking and SE Ranking's tracked positions.
import { searchAll, hostOf, engines, type Engine } from './client';

export type RankRow = { keyword: string; engine: string; position: number | null; url: string | null; checked: number; error?: string; hasAds?: boolean; adRank?: number | null };

// Google often wraps result URLs as google.*/goto?url=<opaque blob>; the blob is not decodable
// client-side, but the result's `domain` is the real site, so show that instead of the wrapper.
export function displayUrl(u: string | null, domain: string | undefined): string | null {
  if (!u) return u;
  try {
    const h = new URL(u).hostname.toLowerCase();
    if (/(^|\.)google\.[a-z.]+$/.test(h) && domain) return `https://${domain}`;
  } catch {}
  return u;
}

function toRow(keyword: string, host: string, r: Awaited<ReturnType<typeof searchAll>>[number]): RankRow {
  const hit = r.results.find((x) => x.domain === host || x.domain.endsWith(`.${host}`));
  const ai = (r.ads ?? []).findIndex((x) => x.domain === host || x.domain.endsWith(`.${host}`));
  // A SERP for another topic is an error, never "not found", so it cannot look like a lost ranking.
  return { keyword, engine: r.engine, position: hit ? hit.rank : null, url: hit ? displayUrl(hit.url, hit.domain) : null, checked: r.results.length, error: r.error ?? (r.unrelated ? 'unrelated SERP, not counted' : r.incomplete ? 'incomplete SERP, not counted' : undefined), hasAds: (r.ads?.length ?? 0) > 0, adRank: ai < 0 ? null : ai + 1 };
}

// Where `siteDomain` sits in the top `depth` results, per engine (null = not found).
// A miss is confirmed before it is reported: one SERP fetch is a volatile snapshot, so a
// "not found" is final only after a second, fresh (cache-bypassing) fetch also misses.
// Found positions are never retried.
export async function checkRank(keyword: string, siteDomain: string, o: { depth?: number; engines?: Engine[]; region?: string; retryMissing?: boolean } = {}): Promise<RankRow[]> {
  const host = hostOf(/^https?:/.test(siteDomain) ? siteDomain : `https://${siteDomain}`);
  const opts = { limit: o.depth ?? 100, region: o.region ?? 'IN' };
  const responses = await searchAll(keyword, opts, o.engines ?? engines());
  let rows = responses.map((r) => toRow(keyword, host, r));
  const missed = o.retryMissing ? rows.filter((x) => x.position === null && !x.error && x.checked > 0).map((x) => x.engine as Engine) : [];
  if (missed.length) {
    const again = await searchAll(keyword, { ...opts, fresh: true }, missed);
    const retried = new Map(again.map((r) => [r.engine as string, toRow(keyword, host, r)]));
    rows = rows.map((x) => {
      const re = retried.get(x.engine);
      return re && re.position !== null ? re : x;
    });
  }
  return rows;
}

export type RankStatus = "ranked" | "not_in_top_n" | "incomplete_serp" | "cap_reached";

export interface RankCheckRow {
  keyword: string;
  position: number | null;
  allPositions: number[];
  matchedUrl: string | null;
  status: RankStatus;
  error?: string;
  resultsSeen: number;
  isComplete: boolean;
}

export function shouldConfirmMiss(row: RankCheckRow): boolean {
  return row.isComplete && row.status === "not_in_top_n" && row.position === null && !row.error;
}
