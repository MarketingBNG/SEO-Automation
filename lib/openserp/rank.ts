// Module 2: rank check, the replacement for SERPHouse checkRanking and SE Ranking's tracked positions.
import { kvGet, kvUpdate } from '@/lib/seolab/store';
import { searchAll, hostOf, engines, type Engine } from './client';

export type RankRow = { keyword: string; engine: string; position: number | null; url: string | null; checked: number; error?: string; hasAds?: boolean; adRank?: number | null; depth?: number };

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
// Data-saving depth plan for Google (each Google page is one search and costs proxy data):
//  - the walk stops at the page where the site shows up (stopAt), so a page-1 rank costs one page
//  - a keyword whose last full check did not find the site in the top `depth` is checked on page 1 only,
//    and gets the full-depth check again once a week (LAB_DEEP_CHECK_DAYS, default 7)
// Remembered in Postgres (seolab_store, key rank-depth), per keyword and region.
type DepthMemo = Record<string, { deepAt: number; found: boolean }>;
const DEPTH_KEY = 'rank-depth';
async function readDepth(): Promise<DepthMemo> {
  try { return (await kvGet<DepthMemo>(DEPTH_KEY))?.value || {}; } catch { return {}; }
}
const depthKey = (keyword: string, region: string) => `${keyword.toLowerCase().trim()}|${region}`;
export async function plannedDepth(keyword: string, region: string, want: number): Promise<number> {
  if (want <= 10) return want;
  const e = (await readDepth())[depthKey(keyword, region)];
  const week = Math.max(1, Number(process.env.LAB_DEEP_CHECK_DAYS) || 7) * 86_400_000;
  return e && !e.found && Date.now() - e.deepAt < week ? 10 : want;
}
async function rememberDepth(keyword: string, region: string, used: number, want: number, row: RankRow | undefined) {
  if (!row || row.error) return;
  if (row.position === null && used < want) return;
  const k = depthKey(keyword, region);
  await kvUpdate<DepthMemo>(DEPTH_KEY, {}, (m) => {
    m[k] = row.position !== null ? { deepAt: m[k]?.deepAt ?? Date.now(), found: true } : { deepAt: Date.now(), found: false };
    return m;
  }).catch(() => {});
}

export async function checkRank(keyword: string, siteDomain: string, o: { depth?: number; engines?: Engine[]; region?: string; retryMissing?: boolean } = {}): Promise<RankRow[]> {
  const host = hostOf(/^https?:/.test(siteDomain) ? siteDomain : `https://${siteDomain}`);
  const region = o.region ?? 'IN';
  const list = o.engines ?? engines();
  const want = o.depth ?? 100;
  const googleOnly = list.length > 0 && list.every((e) => e === 'google');
  const depth = googleOnly ? await plannedDepth(keyword, region, want) : want;
  const opts = { limit: depth, region, stopAt: host };
  const responses = await searchAll(keyword, opts, list);
  let rows = responses.map((r) => ({ ...toRow(keyword, host, r), depth }));
  if (googleOnly) await rememberDepth(keyword, region, depth, want, rows[0]);
  const missed = o.retryMissing ? rows.filter((x) => x.position === null && !x.error && x.checked > 0).map((x) => x.engine as Engine) : [];
  if (missed.length) {
    const again = await searchAll(keyword, { ...opts, fresh: true }, missed);
    const retried = new Map(again.map((r) => [r.engine as string, { ...toRow(keyword, host, r), depth }]));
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
