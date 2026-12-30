// SE Ranking search volume (US, India) and difficulty for the lab's keywords, fetched by the lab itself (30 Dec 2026).
// Production's strategy asks /keywords/similar for the seed keyword, which that list does not include, so its volumes
// come back empty (lib/strategy/inputs.ts, reported, not changed here). The lab asks POST /keywords/export instead:
// about 100 credits per request whatever the number of keywords, one request for US and one for India.
// - Each keyword's answer is kept 30 days, a "no data" answer too, so a keyword is paid for once a month at most.
// - Only the daily run fetches (lib/seolab/daily.ts), all of the day's new keywords in one go; the page only reads.
// - A monthly cap (settings key lab_volume_monthly_cap, default 1000 credits, IST month) stops fetching when reached.
import type { PlanMetric } from './strategySource';

export type SavedVolume = { us: number | null; india: number | null; kd: number | null; at: number };
export type VolumeMap = Record<string, SavedVolume>;

export const VOLUME_KEY = 'lab-volume';
export const VOLUME_DAYS = 30;
export const CREDITS_PER_REQUEST = 100;
export const DEFAULT_MONTHLY_CAP = 1000;
// Keywords per request. The lab's lists are 10 to 40 keywords; larger lists are split (each part is its own request).
export const PER_REQUEST = 100;

const clean = (k: unknown) => String(k || '').toLowerCase().trim();
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
export const istMonth = (now = Date.now()) => new Date(now + 5.5 * 3600000).toISOString().slice(0, 7);
const spendKey = (now: number) => `lab-volume-spend:${istMonth(now)}`;

// Keywords with no answer kept, or one older than 30 days.
export function volumesDue(map: VolumeMap, keywords: string[], now = Date.now()): string[] {
  const maxAge = VOLUME_DAYS * 24 * 3600000;
  return [...new Set(keywords.map(clean).filter(Boolean))].filter((k) => !map[k] || now - map[k].at > maxAge);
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
    out[k] = { us: val(a, 'volume'), india: val(b, 'volume'), kd: val(a, 'difficulty') ?? val(b, 'difficulty'), at: now };
  }
  return out;
}

// Kept answers (within 30 days) that carry a number, in the planMetrics shape.
export function keptMetrics(map: VolumeMap, keywords: string[], now = Date.now()): Record<string, PlanMetric> {
  const maxAge = VOLUME_DAYS * 24 * 3600000;
  const out: Record<string, PlanMetric> = {};
  for (const k of keywords.map(clean)) {
    const v = map[k];
    if (v && now - v.at <= maxAge && (v.us !== null || v.india !== null || v.kd !== null)) out[k] = { us: v.us, india: v.india, kd: v.kd };
  }
  return out;
}

// The strategy's numbers first; a number it lacks comes from the lab's own fetch.
export function mergeMetrics(plan: Record<string, PlanMetric>, lab: Record<string, PlanMetric>): Record<string, PlanMetric> {
  const out: Record<string, PlanMetric> = {};
  for (const k of new Set([...Object.keys(plan), ...Object.keys(lab)])) {
    const a = plan[k];
    const b = lab[k];
    const m = { us: a?.us ?? b?.us ?? null, india: a?.india ?? b?.india ?? null, kd: a?.kd ?? b?.kd ?? null };
    if (m.us !== null || m.india !== null || m.kd !== null) out[k] = m;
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

// Fetches the keywords with no answer kept (or one older than 30 days), within the monthly cap. Each request's credits
// are counted before it is sent, so a request that fails still counts and the cap is never passed.
export async function fetchMissingVolumes(keywords: string[], { now = Date.now(), deps }: { now?: number; deps?: Deps } = {}): Promise<VolumeRun> {
  const d = deps || (await realDeps());
  const due = volumesDue(await d.readMap(), keywords, now);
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

// What the page shows: kept answers only, never a request.
export async function savedVolumes(keywords: string[], now = Date.now()): Promise<Record<string, PlanMetric>> {
  const { kvGet } = await import('./store');
  return keptMetrics((await kvGet<VolumeMap>(VOLUME_KEY))?.value || {}, keywords, now);
}
