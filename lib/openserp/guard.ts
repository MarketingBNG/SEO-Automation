// Ban protection. Every search goes through here. Rules, all configurable by env:
//  - one request at a time per engine:lane (each Webshare address is its own lane), with a random gap
//    (default 45-120 s for Google, 8-20 s for Bing, 10-25 s for DuckDuckGo)
//  - an engine-wide daily cap over all lanes (default 1500 Google, 300 Bing, 400 DuckDuckGo) + optional LAB_CAP_<ENGINE>_LANE
//  - answers cached on disk for 24 h, so asking again costs nothing
//  - a block (429, captcha, 403, empty page) opens a breaker on that lane only: 1 h, then 3 h, then 12 h
//  - results above the first page are fetched slowly, one page at a time, never in parallel
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const DIR = path.resolve(process.env.LAB_DATA || path.join(process.cwd(), 'data'));
const STATE = path.join(DIR, 'state.json');
const CACHE = path.join(DIR, 'cache');

type EngineState = { day: string; used: number; blocks: number; pausedUntil: number };
export type GuardOpts = { lane?: string };

const gaps: Record<string, [number, number]> = { google: [45000, 120000], bing: [8000, 20000], duckduckgo: [10000, 25000] };
const caps: Record<string, number> = { google: 1500, bing: 300, duckduckgo: 400 };
const BREAKER_HOURS = [1, 3, 12];
// One Webshare address resting after a captcha: much shorter than the engine-wide breaker, because the
// rotation has other addresses and a datacenter address usually clears within minutes. Env: "15,45,120".
const LANE_BREAKER_MIN = (process.env.LAB_LANE_BREAKER_MIN || '15,45,120').split(',').map(Number).filter((n) => n > 0);

const today = () => new Date().toISOString().slice(0, 10);
const stateKey = (engine: string, lane?: string) => (lane ? `${engine}:${lane}` : engine);

function load(): Record<string, EngineState> {
  try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return {}; }
}
function save(s: Record<string, EngineState>) {
  fs.mkdirSync(DIR, { recursive: true });
  const tmp = `${STATE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(s, null, 1));
  fs.renameSync(tmp, STATE);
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
const jitter = (engine: string) => {
  const [a, b] = gaps[engine] || [8000, 20000];
  const k = Number(process.env.LAB_GAP_SCALE ?? 1);
  return (a + Math.random() * (b - a)) * k;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class EngineBlocked extends Error {}

// When this process last sent a search on engine:lane (0 = never). Lets the caller pick the address
// that has rested longest, so a rotation spreads over the pool instead of waiting on one address's gap.
// Until when engine:lane rests after a block (0 = not resting). Lets a search wait for the first address back.
export function lanePausedUntil(engine: string, lane?: string): number {
  const p = stateEntry(load(), stateKey(engine, lane)).pausedUntil;
  return p > Date.now() ? p : 0;
}

export function laneLastUsedAt(engine: string, lane?: string): number {
  return lastAt.get(stateKey(engine, lane)) || 0;
}

export function isLanePaused(engine: string, lane?: string): boolean {
  const all = load();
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

    checkLimits(load());

    const wait = (lastAt.get(key) || 0) + jitter(engine) - Date.now();
    if (wait > 0) await sleep(wait);

    // Re-read after sleep so parallel lanes never overwrite each other or ignore a fresh block/cap.
    const fresh = load();
    const { curLane, curEngine } = checkLimits(fresh);
    curLane.used++;
    fresh[key] = curLane;
    if (lane) {
      curEngine.used++;
      fresh[engine] = curEngine;
    }
    pruneExpiredLanes(fresh);
    save(fresh);
    lastAt.set(key, Date.now());
    return fn();
  });

  queue.set(key, run.catch(() => {}));
  return run;
}

// Call when an engine/lane answered with a block. Opens the breaker for longer each time (1 h, 3 h, 12 h).
export function reportBlock(engine: string, lane?: string) {
  const key = stateKey(engine, lane);
  const all = load();
  const st = stateEntry(all, key);
  st.pausedUntil = lane && LANE_BREAKER_MIN.length
    ? Date.now() + LANE_BREAKER_MIN[Math.min(st.blocks, LANE_BREAKER_MIN.length - 1)] * 60000
    : Date.now() + BREAKER_HOURS[Math.min(st.blocks, BREAKER_HOURS.length - 1)] * 3600000;
  st.blocks++;
  all[key] = st;
  save(all);
}

export function reportOk(engine: string, lane?: string) {
  const key = stateKey(engine, lane);
  const all = load();
  const st = stateEntry(all, key);
  if (st.blocks) {
    st.blocks = 0;
    all[key] = st;
    save(all);
  }
}

export function usage() {
  const all = load();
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

export function cacheGet<T>(key: unknown, ttlHours = 24): T | null {
  try {
    const f = path.join(CACHE, createHash('sha256').update(JSON.stringify(key)).digest('hex').slice(0, 32) + '.json');
    const { at, value } = JSON.parse(fs.readFileSync(f, 'utf8'));
    return Date.now() - at < ttlHours * 3600000 ? (value as T) : null;
  } catch { return null; }
}

export function cachePut(key: unknown, value: unknown) {
  fs.mkdirSync(CACHE, { recursive: true });
  fs.writeFileSync(
    path.join(CACHE, createHash('sha256').update(JSON.stringify(key)).digest('hex').slice(0, 32) + '.json'),
    JSON.stringify({ at: Date.now(), value })
  );
}

export const dataDir = DIR;
gaps.suggest = [2000, 5000];
caps.suggest = 600;
