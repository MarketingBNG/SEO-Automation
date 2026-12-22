// Managed job queue on top of guard.ts. Jobs survive restarts (data/queue.json), run one at a time, and are never lost to a block:
//  - a block or a paused engine DEFERS the job (it goes back to the queue with a later start time) instead of failing it
//  - an ordinary error retries with backoff (2, 4, 8 min) and fails after 3 attempts
//  - a job's engines come from engines() (Google only, as production)
// It never tries to get past a block: no CAPTCHA solving, no IP rotation. It waits, and reports.
import fs from 'node:fs';
import path from 'node:path';
import { dataDir, usage } from './guard';
import { checkRank } from './rank';
import { getTermsForKeyword } from './terms';
import { findOpenSites } from './openSites';

export type JobType = 'rank' | 'terms' | 'sites';
export type Job = {
  id: number; type: JobType; payload: any; priority: number;
  status: 'queued' | 'running' | 'done' | 'failed';
  attempts: number; notBefore: number; createdAt: string; finishedAt?: string; result?: unknown; error?: string; deferrals: number;
};

const FILE = path.join(dataDir, 'queue.json');
const load = (): Job[] => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return []; } };
const save = (jobs: Job[]) => { fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(jobs, null, 1)); };

export class Deferred extends Error { constructor(msg: string, public until: number) { super(msg); } }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const BACKOFF_MIN = [2, 4, 8];
const MAX_ATTEMPTS = 3;
const isBlocked = (e?: string) => !!e && /blocked|paused|cap of|switched off|empty page/i.test(e);

export function enqueue(type: JobType, payload: any, o: { priority?: number } = {}): Job {
  const jobs = load();
  const dup = jobs.find((j) => j.type === type && j.status === 'queued' && JSON.stringify(j.payload) === JSON.stringify(payload));
  if (dup) return dup;
  const job: Job = { id: Math.max(0, ...jobs.map((j) => j.id)) + 1, type, payload, priority: o.priority ?? 5, status: 'queued', attempts: 0, notBefore: 0, createdAt: new Date().toISOString(), deferrals: 0 };
  save([...jobs, job]);
  return job;
}

// When a whole job came back as blocked, wait until the earliest engine that is open again (or 30 min).
async function deferUntil(): Promise<number> {
  const paused = Object.values(await usage()).map((u: any) => (u.pausedUntil ? Date.parse(u.pausedUntil) : 0)).filter((t) => t > Date.now());
  return paused.length ? Math.min(...paused) : Date.now() + 30 * 60000;
}

const handlers: Record<JobType, (p: any) => Promise<unknown>> = {
  rank: async (p) => {
    const rows = await checkRank(p.keyword, p.site, { depth: p.depth ?? 30 });
    if (rows.every((r) => r.error)) {
      if (rows.every((r) => isBlocked(r.error))) throw new Deferred(rows.map((r) => r.error).join('; '), await deferUntil());
      throw new Error(rows.map((r) => r.error).join('; '));
    }
    return rows;
  },
  terms: async (p) => {
    try { return await getTermsForKeyword(p.keyword); }
    catch (e: any) { if (isBlocked(e.message)) throw new Deferred(e.message, await deferUntil()); throw e; }
  },
  sites: async (p) => {
    const r = await findOpenSites(p.niche, { perEngine: p.perEngine ?? 100 });
    if (!r.sites.length && r.searched.every((s) => !s.results) && r.engineErrors.every(isBlocked)) throw new Deferred(r.engineErrors.join('; '), await deferUntil());
    return r;
  },
};

// Works through the queue: highest priority (lowest number) first, then oldest. Returns when nothing is ready or `maxJobs` is reached.
// waitForDeferred: keep waiting (up to this many ms) for deferred jobs to become due instead of returning.
export async function runQueue(o: { maxJobs?: number; waitForDeferred?: number; log?: (m: string) => void } = {}) {
  const log = o.log ?? (() => {});
  const stopAt = Date.now() + (o.waitForDeferred ?? 0);
  let done = 0;
  for (;;) {
    if (o.maxJobs && done >= o.maxJobs) break;
    const jobs = load();
    const ready = jobs.filter((j) => j.status === 'queued' && j.notBefore <= Date.now()).sort((a, b) => a.priority - b.priority || a.id - b.id)[0];
    if (!ready) {
      const next = jobs.filter((j) => j.status === 'queued').map((j) => j.notBefore).sort()[0];
      if (next && next < stopAt) { log(`waiting until ${new Date(next).toLocaleTimeString()} for deferred jobs`); await sleep(Math.max(1000, Math.min(next - Date.now(), 60000))); continue; }
      break;
    }
    ready.status = 'running'; ready.attempts++; save(jobs);
    log(`job ${ready.id} ${ready.type} ${JSON.stringify(ready.payload)} (attempt ${ready.attempts})`);
    const finish = (patch: Partial<Job>) => { const all = load(); const j = all.find((x) => x.id === ready.id)!; Object.assign(j, patch); save(all); };
    try {
      const result = await handlers[ready.type](ready.payload);
      finish({ status: 'done', result, finishedAt: new Date().toISOString(), error: undefined });
      done++; log(`  done`);
    } catch (e: any) {
      if (e instanceof Deferred) {
        finish({ status: 'queued', attempts: ready.attempts - 1, notBefore: e.until, deferrals: ready.deferrals + 1, error: e.message });
        log(`  deferred until ${new Date(e.until).toLocaleTimeString()}: ${e.message}`);
      } else if (ready.attempts >= MAX_ATTEMPTS) {
        finish({ status: 'failed', error: e.message, finishedAt: new Date().toISOString() });
        log(`  FAILED: ${e.message}`); done++;
      } else {
        finish({ status: 'queued', notBefore: Date.now() + BACKOFF_MIN[ready.attempts - 1] * 60000, error: e.message });
        log(`  retry later: ${e.message}`);
      }
    }
  }
  return status();
}

export function status() {
  const jobs = load();
  const count = (s: Job['status']) => jobs.filter((j) => j.status === s).length;
  return { queued: count('queued'), running: count('running'), done: count('done'), failed: count('failed'), deferred: jobs.filter((j) => j.status === 'queued' && j.notBefore > Date.now()).length };
}
export const listJobs = () => load();
// A job left "running" by a crash goes back to the queue.
export function recover() { const jobs = load(); jobs.forEach((j) => { if (j.status === 'running') j.status = 'queued'; }); save(jobs); }
