// SEO Lab: a writer prompt is built only from full data. A prompt with the US or India Google results or the coverage
// terms missing is no use to the writer, so "Build prompt" starts a job that first collects those three parts. A part
// that cannot come this time (captchas on every home IP, a country resting) is tried again after a wait, and only the
// parts still missing are searched again (the searches that worked are cached). The prompt is built once all three
// are in; if the wait runs out (LAB_PROMPT_WAIT_MIN, default 120), the job ends with what is missing and why, and no
// prompt. A saved copy of a search (the rank check's India snapshot, or the lab's last good answer up to 7 days old,
// labelled with its date in the prompt) counts as data. Jobs live in the lab store, so a page that is reloaded, or a
// server that restarts, finds the job again (a restart resumes it on the next ask).
import { createHash } from 'node:crypto';
import { kvGet, kvSet } from './store';
import { gatherLabBrief } from './brief';
import { buildLabWriterPrompt } from './writerPrompt';
import { resolveProxyPool, proxyLane } from '@/lib/openserp/webshareProxy';
import { lanePausedUntil } from '@/lib/openserp/guard';

import { ALL, SEARCHED, needed, briefGaps, promptGaps, hopeless, type Part, type PromptJob } from './promptGaps';
export { PARTS, jobMessage, type PromptJob } from './promptGaps';

// A built prompt is served again for LAB_PROMPT_KEEP_HOURS (default 30) for the same keyword and notes, so one the daily
// run built ahead is still there when the person presses Build prompt that day. Press with other notes builds anew.
const readyKeepMs = () => Math.max(1, Number(process.env.LAB_PROMPT_KEEP_HOURS ?? 30)) * 3600_000;
const g = globalThis as any;
const running: Set<string> = (g.__seolabPromptJobs ||= new Set());

export const jobKey = (keyword: string, notes = '') => `prompt-job:${createHash('sha256').update(`${keyword.trim().toLowerCase()}|${notes.trim()}`).digest('hex').slice(0, 24)}`;
const waitMinutes = () => Math.min(24 * 60, Math.max(0, Number(process.env.LAB_PROMPT_WAIT_MIN ?? 120)));
const retryGapMs = () => Math.max(30_000, Number(process.env.LAB_PROMPT_RETRY_SEC ?? 180) * 1000);

// When a search for the missing parts can next succeed: the first moment one of their countries' lanes is back.
async function nextChance(missing: Part[]): Promise<number> {
  const searched = missing.filter((p) => SEARCHED.includes(p));
  if (!searched.length) return Date.now() + retryGapMs();
  const regions = [...new Set(searched.map((p) => (p === 'serpIndia' ? 'IN' : 'US')))];
  const lanes = [...new Set((await Promise.all(regions.map((r) => resolveProxyPool(r).catch(() => [] as string[])))).flat().map(proxyLane))];
  const now = Date.now();
  const back = await Promise.all(lanes.map((l) => lanePausedUntil('google', l).catch(() => 0)));
  const free = back.some((t) => !t || t <= now);
  return now + (free ? retryGapMs() : Math.max(retryGapMs(), Math.min(...back) - now + 5_000));
}

const save = (key: string, job: PromptJob) => kvSet(key, { ...job, updatedAt: Date.now() });

async function run(key: string, job: PromptJob): Promise<void> {
  if (running.has(key)) return;
  running.add(key);
  try {
    for (;;) {
      job.attempts++;
      // Only the parts still missing are searched; each round spends proxy data only on them.
      const need = needed();
      const want = (job.missing.length ? job.missing : ALL).filter((p) => ALL.includes(p) && need.includes(p));
      const brief = want.length ? await gatherLabBrief(job.keyword, { only: want }) : { notes: [] };
      let gaps = briefGaps(brief, want);
      if (!gaps.length) {
        const out = await buildLabWriterPrompt(job.keyword, job.notes);
        gaps = promptGaps(out);
        if (!gaps.length) {
          Object.assign(job, { status: 'ready', result: out, missing: [], why: {}, nextTryAt: undefined });
          await save(key, job);
          return;
        }
      }
      job.missing = gaps.map((x) => x.part);
      job.why = Object.fromEntries(gaps.map((x) => [x.part, x.why]));
      const next = await nextChance(job.missing);
      if (gaps.some((x) => hopeless(x.why)) || next > job.deadline) {
        Object.assign(job, { status: 'incomplete', nextTryAt: undefined });
        await save(key, job);
        return;
      }
      job.nextTryAt = next;
      await save(key, job);
      await new Promise((r) => setTimeout(r, Math.max(0, next - Date.now())));
    }
  } catch (e: any) {
    Object.assign(job, { status: 'incomplete', nextTryAt: undefined, missing: job.missing.length ? job.missing : SEARCHED });
    job.why[job.missing[0]] = `the job stopped: ${String(e?.message || e)}`;
    await save(key, job).catch(() => {});
  } finally {
    running.delete(key);
  }
}

/** Starts (or finds) the job for a keyword. poll=true never starts a new one; it only reports, and resumes a job a
 *  server restart cut off. again=true starts over even when a built prompt is kept. */
export async function promptJob(keyword: string, notes = '', { poll = false, again = false } = {}): Promise<PromptJob | null> {
  const key = jobKey(keyword, notes);
  const cur = (await kvGet<PromptJob>(key).catch(() => null))?.value ?? null;
  if (cur && running.has(key)) return cur;
  if (cur && !again) {
    if (cur.status === 'ready' && Date.now() - cur.updatedAt < readyKeepMs()) return cur;
    if (cur.status === 'collecting' && Date.now() < cur.deadline) { void run(key, cur); return cur; } // cut off by a restart
    if (poll) return cur;
  }
  if (poll) return cur;
  const now = Date.now();
  const job: PromptJob = { keyword, notes, status: 'collecting', startedAt: now, updatedAt: now, deadline: now + waitMinutes() * 60_000, attempts: 0, missing: [], why: {} };
  await save(key, job);
  void run(key, job);
  return job;
}

/** Starts the job and waits until it is ready or has given up (the daily run, scripts). */
export async function waitForPromptJob(keyword: string, notes = '', { again = false, pollMs = 15_000 } = {}): Promise<PromptJob | null> {
  let job = await promptJob(keyword, notes, { again });
  while (job && job.status === 'collecting') {
    await new Promise((r) => setTimeout(r, pollMs));
    job = await promptJob(keyword, notes, { poll: true });
  }
  return job;
}
