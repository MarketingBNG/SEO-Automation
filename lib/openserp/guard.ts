// Ban protection. Every search goes through here. Rules, all configurable by env:
//  - one request at a time per engine:lane (each Webshare address is its own lane), with a random gap
//    (default 45-120 s for Google, 8-20 s for Bing, 10-25 s for DuckDuckGo)
//  - an engine-wide daily cap over all lanes (default 1500 Google; Bing and DuckDuckGo 0: only Google is searched,
//    as production does) + optional LAB_CAP_<ENGINE>_LANE
//  - answers cached for 24 h, so asking again costs nothing
//  - counts, rests and the cache are kept in Postgres (seolab_store, lib/seolab/store.ts), shared by every
//    server process and the daily script, and kept across deploys
//  - a block (429, captcha, 403, empty page) opens a breaker on that lane only: 1 h, then 3 h, then 12 h
//  - results above the first page are fetched slowly, one page at a time, never in parallel
import path from 'node:path';
import { createHash } from 'node:crypto';
import { kvGet, kvSet, kvUpdate, kvPrune } from '@/lib/seolab/store';

// Only the older stand-alone tracker (lib/openserp/tracker.ts, not used by SEO Lab) still writes files here.
const DIR = path.resolve(process.env.LAB_DATA || path.join(process.cwd(), 'data'));
const STATE_KEY = 'guard:state';

type EngineState = { day: string; used: number; blocks: number; pausedUntil: number };
// retry: the next try of the same search after a block, from a new home IP (residential); it waits a short gap.
export type GuardOpts = { lane?: string; retry?: boolean };

const gaps: Record<string, [number, number]> = { google: [45000, 120000], bing: [8000, 20000], duckduckgo: [10000, 25000] };
const caps: Record<string, number> = { google: 1500, bing: 0, duckduckgo: 0 };
const BREAKER_HOURS = [1, 3, 12];
// One Webshare address resting after a captcha: much shorter than the engine-wide breaker, because the
// rotation has other addresses and a datacenter address usually clears within minutes. Env: "15,45,120".
const LANE_BREAKER_MIN = (process.env.LAB_LANE_BREAKER_MIN || '15,45,120').split(',').map(Number).filter((n) => n > 0);
// Residential plan: one lane per country at the gateway ("res:..."; lib/openserp/webshareProxy.ts proxyLane). Every
// search there leaves from a new home IP, so the gap between searches is shorter (LAB_GAP_RESIDENTIAL_SEC, default
// "20,45" seconds) and a block rests that country's searches for 10, then 30, then 90 minutes (LAB_RES_BREAKER_MIN).
const isResLane = (lane?: string) => !!lane && lane.startsWith('res:');
const RES_GAP_SEC = (process.env.LAB_GAP_RESIDENTIAL_SEC || '20,45').split(',').map(Number).filter((n) => n > 0);
const RES_BREAKER_MIN = (process.env.LAB_RES_BREAKER_MIN || '10,30,90').split(',').map(Number).filter((n) => n > 0);
// After a captcha or 429 on a residential lane the next try leaves from a NEW home IP, which Google has not seen, so the
// 20-45 s gap between searches is not needed there (LAB_RES_RETRY_GAP_SEC, default "3,8"). The 20-45 s gap made the 6
// tries of one search take over 4 minutes, so a search with 3-4 captchas in a row ran out of time and came back empty.
const RES_RETRY_GAP_SEC = (process.env.LAB_RES_RETRY_GAP_SEC || '3,8').split(',').map(Number).filter((n) => n >= 0);

const today = () => new Date().toISOString().slice(0, 10);
const stateKey = (engine: string, lane?: string) => (lane ? `${engine}:${lane}` : engine);

// A one-second copy in this process, so one search's checks over many addresses cost one query.
let memo: { at: number; value: Record<string, EngineState> } | null = null;
async function load(): Promise<Record<string, EngineState>> {
  if (memo && Date.now() - memo.at < 1000) return memo.value;
  const value = (await kvGet<Record<string, EngineState>>(STATE_KEY))?.value || {};
  memo = { at: Date.now(), value };
  return value;
}
// Changes the state as one locked step (no lost count when two processes search at once). `change` may throw.
async function update(change: (all: Record<string, EngineState>) => void): Promise<void> {
  const value = await kvUpdate<Record<string, EngineState>>(STATE_KEY, {}, (all) => {
    change(all);
    return all;
  });
  memo = { at: Date.now(), value };
}
function stateEntry(all: Record<string, EngineState>, key: string): EngineState {
  const s = all[key];
  return s && s.day === today()
    ? { ...s }
    : { day: today(), used: 0, blocks: s?.blocks ?? 0, pausedUntil: s?.pausedUntil ?? 0 };
}
function pruneExpiredLanes(all: Record<string, EngineState>) {
  const t = today();
  const now = Date.now();
  for (const [k, v] of Object.entries(all)) {
    if (k.includes(':') && v.day !== t && (!v.pausedUntil || v.pausedUntil <= now)) delete all[k];
  }
}

const lastAt = new Map<string, number>();
const queue = new Map<string, Promise<unknown>>();
const jitter = (engine: string, lane?: string, retry = false) => {
  if (retry && isResLane(lane) && RES_RETRY_GAP_SEC.length) {
    const [ra, rb] = [RES_RETRY_GAP_SEC[0] * 1000, (RES_RETRY_GAP_SEC[1] ?? RES_RETRY_GAP_SEC[0]) * 1000];
    return ra + Math.random() * (rb - ra);
  }
  const [a, b] = isResLane(lane) && RES_GAP_SEC.length ? [RES_GAP_SEC[0] * 1000, (RES_GAP_SEC[1] ?? RES_GAP_SEC[0]) * 1000] : gaps[engine] || [8000, 20000];
  const k = Number(process.env.LAB_GAP_SCALE ?? 1);
  return (a + Math.random() * (b - a)) * k;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class EngineBlocked extends Error {}

// When this process last sent a search on engine:lane (0 = never). Lets the caller pick the address
// that has rested longest, so a rotation spreads over the pool instead of waiting on one address's gap.
// Until when engine:lane rests after a block (0 = not resting). Lets a search wait for the first address back.
export async function lanePausedUntil(engine: string, lane?: string): Promise<number> {
  const p = stateEntry(await load(), stateKey(engine, lane)).pausedUntil;
  return p > Date.now() ? p : 0;
}

export function laneLastUsedAt(engine: string, lane?: string): number {
  return lastAt.get(stateKey(engine, lane)) || 0;
}

export async function isLanePaused(engine: string, lane?: string): Promise<boolean> {
  const all = await load();
  const now = Date.now();
  if (now < stateEntry(all, engine).pausedUntil) return true;
  if (lane && now < stateEntry(all, stateKey(engine, lane)).pausedUntil) return true;
  return false;
}

// Runs `fn` only when allowed: serialised per key (engine or engine:lane), spaced, under cap, breaker closed.
export function guarded<T>(engine: string, fn: () => Promise<T>, opts: GuardOpts = {}): Promise<T> {
  const lane = opts.lane;
  const key = stateKey(engine, lane);
  const prev = queue.get(key) || Promise.resolve();

  const run = prev.catch(() => {}).then(async () => {
    const engineCap = Number(process.env[`LAB_CAP_${engine.toUpperCase()}`] ?? caps[engine] ?? 100);
    const laneCap = lane ? Number(process.env[`LAB_CAP_${engine.toUpperCase()}_LANE`] ?? engineCap) : engineCap;

    const checkLimits = (snap: Record<string, EngineState>) => {
      const now = Date.now();
      const curLane = stateEntry(snap, key);
      const curEngine = lane ? stateEntry(snap, engine) : curLane;
      if (now < curEngine.pausedUntil) {
        throw new EngineBlocked(`${engine} is paused after a block until ${new Date(curEngine.pausedUntil).toLocaleTimeString()}`);
      }
      if (lane && now < curLane.pausedUntil) {
        throw new EngineBlocked(`${key} is paused after a block until ${new Date(curLane.pausedUntil).toLocaleTimeString()}`);
      }
      if (curEngine.used >= engineCap) {
        throw new EngineBlocked(`${engine} reached today's cap of ${engineCap} searches`);
      }
      if (lane && curLane.used >= laneCap) {
        throw new EngineBlocked(`${key} reached today's lane cap of ${laneCap} searches`);
      }
      return { curLane, curEngine };
    };

    checkLimits(await load());

    const wait = (lastAt.get(key) || 0) + jitter(engine, lane, opts.retry) - Date.now();
    if (wait > 0) await sleep(wait);

    // Re-read after sleep (locked) so parallel lanes and processes never overwrite each other or ignore a fresh block/cap.
    await update((fresh) => {
      const { curLane, curEngine } = checkLimits(fresh);
      curLane.used++;
      fresh[key] = curLane;
      if (lane) {
        curEngine.used++;
        fresh[engine] = curEngine;
      }
      pruneExpiredLanes(fresh);
    });
    lastAt.set(key, Date.now());
    return fn();
  });

  queue.set(key, run.catch(() => {}));
  return run;
}

// Call when an engine/lane answered with a block. Opens the breaker for longer each time (1 h, 3 h, 12 h).
export async function reportBlock(engine: string, lane?: string): Promise<void> {
  const key = stateKey(engine, lane);
  await update((all) => {
    const st = stateEntry(all, key);
    const laneMin = isResLane(lane) && RES_BREAKER_MIN.length ? RES_BREAKER_MIN : LANE_BREAKER_MIN;
    st.pausedUntil = lane && laneMin.length
      ? Date.now() + laneMin[Math.min(st.blocks, laneMin.length - 1)] * 60000
      : Date.now() + BREAKER_HOURS[Math.min(st.blocks, BREAKER_HOURS.length - 1)] * 3600000;
    st.blocks++;
    all[key] = st;
  });
}

export async function reportOk(engine: string, lane?: string): Promise<void> {
  const key = stateKey(engine, lane);
  if (!stateEntry(await load(), key).blocks) return;
  await update((all) => {
    const st = stateEntry(all, key);
    st.blocks = 0;
    all[key] = st;
  });
}

export async function usage() {
  const all = await load();
  const t = today();
  const now = Date.now();
  return Object.fromEntries(
    ['google', 'bing', 'duckduckgo'].map((e) => {
      const x = all[e];
      const lanes: Record<string, { usedToday: number; pausedUntil: string | null }> = {};
      for (const [k, v] of Object.entries(all)) {
        if (k.startsWith(`${e}:`)) {
          lanes[k.slice(e.length + 1)] = {
            usedToday: v.day === t ? v.used : 0,
            pausedUntil: v.pausedUntil && v.pausedUntil > now ? new Date(v.pausedUntil).toISOString() : null,
          };
        }
      }
      return [
        e,
        {
          usedToday: x && x.day === t ? x.used : 0,
          cap: Number(process.env[`LAB_CAP_${e.toUpperCase()}`] ?? caps[e]),
          pausedUntil: x?.pausedUntil && x.pausedUntil > now ? new Date(x.pausedUntil).toISOString() : null,
          lanes,
        },
      ];
    })
  );
}

const cacheKey = (key: unknown) => 'cache:' + createHash('sha256').update(JSON.stringify(key)).digest('hex').slice(0, 32);

// A saved answer and when it was saved, up to maxHours old (the brief's fallback when a live search cannot run).
export async function cacheGetAged<T>(key: unknown, maxHours: number): Promise<{ value: T; at: number } | null> {
  try {
    const hit = await kvGet<{ at: number; value: T }>(cacheKey(key));
    return hit && Date.now() - hit.value.at < maxHours * 3600000 ? { value: hit.value.value, at: hit.value.at } : null;
  } catch { return null; }
}

export async function cacheGet<T>(key: unknown, ttlHours = 24): Promise<T | null> {
  try {
    const hit = await kvGet<{ at: number; value: T }>(cacheKey(key));
    return hit && Date.now() - hit.value.at < ttlHours * 3600000 ? hit.value.value : null;
  } catch { return null; }
}

// A failed cache write never fails the search it follows. Entries older than the longest keep (terms: 30 days,
// LAB_TERMS_CACHE_DAYS) are dropped, at most every 6 hours per process.
let prunedAt = 0;
export async function cachePut(key: unknown, value: unknown): Promise<void> {
  try {
    await kvSet(cacheKey(key), { at: Date.now(), value });
    if (Date.now() - prunedAt > 6 * 3600000) {
      prunedAt = Date.now();
      const days = Math.max(31, (Number(process.env.LAB_TERMS_CACHE_DAYS) || 30) + 1);
      await kvPrune('cache:', days * 86_400_000);
    }
  } catch {}
}

export const dataDir = DIR;
gaps.suggest = [2000, 5000];
caps.suggest = 600;
