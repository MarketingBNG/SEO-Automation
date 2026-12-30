// SE Ranking search volume (US, India) and difficulty for the lab's keywords, fetched by the lab itself (30 Dec 2026).
// Production's strategy asks /keywords/similar for the seed keyword, which that list does not include, so its volumes
// come back empty (lib/strategy/inputs.ts, reported, not changed here). The lab asks POST /keywords/export instead:
// about 100 credits per request whatever the number of keywords, one request for US and one for India.
// - Each keyword's answer is kept until the admin asks for the latest with its refresh button, a "no data" answer
//   too, so a keyword is paid for once unless someone asks again.
// - Only the daily run fetches (lib/seolab/daily.ts), all of the day's new keywords in one go; the page only reads.
// - A monthly cap (settings key lab_volume_monthly_cap, default 1000 credits, IST month) stops fetching when reached.
import type { PlanMetric } from './strategySource';

export type SavedVolume = { us: number | null; india: number | null; kd: number | null; cpc?: number | null; at: number };
export type VolumeMap = Record<string, SavedVolume>;

export const VOLUME_KEY = 'lab-volume';
export const CREDITS_PER_REQUEST = 100;
export const DEFAULT_MONTHLY_CAP = 1000;
// Keywords per request. The lab's lists are 10 to 40 keywords; larger lists are split (each part is its own request).
export const PER_REQUEST = 100;

const clean = (k: unknown) => String(k || '').toLowerCase().trim();
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
export const istMonth = (now = Date.now()) => new Date(now + 5.5 * 3600000).toISOString().slice(0, 7);
const spendKey = (now: number) => `lab-volume-spend:${istMonth(now)}`;

// Keywords with no answer kept. A kept answer stays until someone asks for the latest with the keyword's refresh
// button (user, 30 Dec 2026: no automatic refresh once the data is in).
export function volumesDue(map: VolumeMap, keywords: string[]): string[] {
  return [...new Set(keywords.map(clean).filter(Boolean))].filter((k) => !map[k]);
}

// One SE Ranking export answer (a list of { keyword, volume, difficulty, is_data_found }) per market, into the map.
export function applyExport(map: VolumeMap, keywords: string[], us: any[], india: any[], now = Date.now()): VolumeMap {
  const index = (rows: any[]) => new Map((Array.isArray(rows) ? rows : []).map((r) => [clean(r?.keyword), r]));
  const u = index(us);
  const i = index(india);
  const val = (r: any, f: string) => (r && r.is_data_found !== false ? num(r[f]) : null);
  const out = { ...map };
  for (const k of keywords.map(clean)) {
    const a = u.get(k);
    const b = i.get(k);
    out[k] = { us: val(a, 'volume'), india: val(b, 'volume'), kd: val(a, 'difficulty') ?? val(b, 'difficulty'), cpc: val(a, 'cpc'), at: now };
  }
  return out;
}

// Kept answers that carry a number, in the planMetrics shape.
export function keptMetrics(map: VolumeMap, keywords: string[]): Record<string, PlanMetric> {
  const out: Record<string, PlanMetric> = {};
  for (const k of keywords.map(clean)) {
    const v = map[k];
    const cpc = v?.cpc ?? null;
    if (v && (v.us !== null || v.india !== null || v.kd !== null || cpc !== null)) out[k] = { us: v.us, india: v.india, kd: v.kd, cpc };
  }
  return out;
}

// The lab's own SE Ranking answer first (it is the newer one, and a refresh must show), the strategy's number where
// the lab has none.
export function mergeMetrics(plan: Record<string, PlanMetric>, lab: Record<string, PlanMetric>): Record<string, PlanMetric> {
  const out: Record<string, PlanMetric> = {};
  for (const k of new Set([...Object.keys(plan), ...Object.keys(lab)])) {
    const a = lab[k];
    const b = plan[k];
    const m = { us: a?.us ?? b?.us ?? null, india: a?.india ?? b?.india ?? null, kd: a?.kd ?? b?.kd ?? null, cpc: a?.cpc ?? b?.cpc ?? null };
    if (m.us !== null || m.india !== null || m.kd !== null || m.cpc !== null) out[k] = m;
  }
  return out;
}

type Deps = {
  readMap: () => Promise<VolumeMap>;
  writeMap: (change: (cur: VolumeMap) => VolumeMap) => Promise<void>;
  readSpent: (key: string) => Promise<number>;
  addSpent: (key: string, credits: number) => Promise<void>;
  cap: () => Promise<number>;
  exportMetrics: (keywords: string[], source: 'us' | 'in') => Promise<any[]>;
};

async function realDeps(): Promise<Deps> {
  const { kvGet, kvUpdate } = await import('./store');
  const settings = await import('@/lib/settings');
  return {
    readMap: async () => (await kvGet<VolumeMap>(VOLUME_KEY))?.value || {},
    writeMap: async (change) => { await kvUpdate<VolumeMap>(VOLUME_KEY, {}, change); },
    readSpent: async (key) => (await kvGet<{ credits: number }>(key))?.value?.credits || 0,
    addSpent: async (key, credits) => { await kvUpdate<{ credits: number }>(key, { credits: 0 }, (c) => ({ credits: (c?.credits || 0) + credits })); },
    cap: async () => {
      const n = parseInt((await settings.get('lab_volume_monthly_cap')) || '', 10);
      return Number.isFinite(n) && n >= 0 ? n : DEFAULT_MONTHLY_CAP;
    },
    exportMetrics: async (keywords, source) => {
      const key = process.env.SERANKING_API_KEY;
      if (!key) throw new Error('SERANKING_API_KEY is not set');
      const res = await fetch(`https://api.seranking.com/v1/keywords/export?source=${source}`, {
        method: 'POST',
        headers: { Authorization: `Token ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ keywords }),
        signal: AbortSignal.timeout(60000),
      });
      const json: any = await res.json().catch(() => null);
      if (!res.ok) throw new Error(`SE Ranking export ${source} (${res.status}): ${JSON.stringify(json).slice(0, 200)}`);
      return Array.isArray(json) ? json : [];
    },
  };
}

export type VolumeRun = { due: number; fetched: number; credits: number; spentThisMonth: number; cap: number; stopped?: string };

// Fetches the keywords with no answer kept (all given ones with refresh), within the monthly cap. Each request's credits
// are counted before it is sent, so a request that fails still counts and the cap is never passed.
// refresh: fetch these keywords even when an answer is kept (the keyword's refresh button).
export async function fetchMissingVolumes(keywords: string[], { now = Date.now(), deps, refresh = false }: { now?: number; deps?: Deps; refresh?: boolean } = {}): Promise<VolumeRun> {
  const d = deps || (await realDeps());
  const due = refresh ? [...new Set(keywords.map(clean).filter(Boolean))] : volumesDue(await d.readMap(), keywords);
  const cap = await d.cap();
  let spent = await d.readSpent(spendKey(now));
  const run: VolumeRun = { due: due.length, fetched: 0, credits: 0, spentThisMonth: spent, cap };
  for (let i = 0; i < due.length; i += PER_REQUEST) {
    const part = due.slice(i, i + PER_REQUEST);
    if (spent + 2 * CREDITS_PER_REQUEST > cap) { run.stopped = `monthly cap reached (${spent} of ${cap} credits used this month)`; break; }
    await d.addSpent(spendKey(now), CREDITS_PER_REQUEST);
    spent += CREDITS_PER_REQUEST;
    run.credits += CREDITS_PER_REQUEST;
    const us = await d.exportMetrics(part, 'us');
    await d.addSpent(spendKey(now), CREDITS_PER_REQUEST);
    spent += CREDITS_PER_REQUEST;
    run.credits += CREDITS_PER_REQUEST;
    const india = await d.exportMetrics(part, 'in');
    await d.writeMap((cur) => applyExport(cur || {}, part, us, india, now));
    run.fetched += part.length;
  }
  run.spentThisMonth = spent;
  return run;
}

// Any time, not only in the daily run (user, 30 Dec 2026: "SE Ranking data can be asked for at any time"): the Prompts
// list asks for the keywords with no answer kept as soon as it is read, and waits for them at most `waitMs` (the fetch
// goes on in the background past that, and the next read shows it). One fetch at a time in this server. After a failed
// fetch the next try waits RETRY_AFTER_FAIL_MS: credits are counted before each request, so retrying on every page
// load could use up the monthly cap with nothing saved. Returns null when nothing was due or a retry is waiting.
export const RETRY_AFTER_FAIL_MS = 60 * 60 * 1000;
const FAIL_KEY = 'lab-volume-failed-at';
type Kv = { get: (key: string) => Promise<unknown>; set: (key: string, value: unknown) => Promise<void> };
export async function fetchVolumesNow(
  keywords: string[],
  { waitMs = 15000, now = Date.now(), deps, kv }: { waitMs?: number; now?: number; deps?: Deps; kv?: Kv } = {},
): Promise<VolumeRun | null> {
  const g = globalThis as { __labVolumeFetch?: Promise<VolumeRun | null> | null };
  const wait = (p: Promise<VolumeRun | null>) =>
    Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), waitMs).unref?.())]);
  if (g.__labVolumeFetch) return wait(g.__labVolumeFetch);
  const d = deps || (await realDeps());
  if (!volumesDue(await d.readMap(), keywords).length) return null;
  const store: Kv = kv || (await import('./store').then((m) => ({ get: async (k: string) => (await m.kvGet(k))?.value, set: m.kvSet })));
  const failedAt = Number(await store.get(FAIL_KEY)) || 0;
  if (now - failedAt < RETRY_AFTER_FAIL_MS) return null;
  const run = fetchMissingVolumes(keywords, { now, deps: d })
    .catch(async (e) => {
      await store.set(FAIL_KEY, now).catch(() => {});
      console.error('[seolab] volume fetch failed:', e?.message || e);
      return null;
    })
    .finally(() => { g.__labVolumeFetch = null; });
  g.__labVolumeFetch = run;
  return wait(run);
}

// The keyword's refresh button: the latest numbers for one keyword, even when an answer is kept. SE Ranking charges
// per request, not per keyword, so this costs the same 200 credits (US and India) as a full list; the monthly cap holds.
export async function refreshKeywordVolume(keyword: string, { now = Date.now(), deps }: { now?: number; deps?: Deps } = {}): Promise<{ run: VolumeRun; metric: PlanMetric | null }> {
  const d = deps || (await realDeps());
  const run = await fetchMissingVolumes([keyword], { now, deps: d, refresh: true });
  return { run, metric: keptMetrics(await d.readMap(), [keyword])[clean(keyword)] || null };
}

// What the page shows: kept answers only, never a request.
export async function savedVolumes(keywords: string[]): Promise<Record<string, PlanMetric>> {
  const { kvGet } = await import('./store');
  return keptMetrics((await kvGet<VolumeMap>(VOLUME_KEY))?.value || {}, keywords);
}
