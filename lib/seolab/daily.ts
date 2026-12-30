// SEO Lab daily run, in the order of production's daily blog funnel (lib/scheduler.ts, lib/strategy/autopilot.ts
// runDaily), with the lab's own tools and its own store only (nothing in production's tables or alerts):
//   1. strategy: a new lab monthly strategy when none covers the coming 3 days (production's timing)
//   2. keywords: the lab strategy's keywords in priority order (blogs due soonest first)
//   3. rank check: each keyword's Google India position through OpenSerp, saved as the lab's snapshot; as production's
//      dailyRankCheck does with SE Ranking, a keyword that fell 5+ positions (or out of the checked depth) is an alert,
//      and each day's position is kept as the keyword's history (lab store: lab-rank-history:, lab-rank-alerts:)
//   4. terms: coverage terms for the blogs due soon
//   5. prompts ahead: for blogs due in the next days, the full data is collected and the writer prompt built now
//      (lib/seolab/promptJob.ts), so the person gets it at once from Build prompt
// It calls the lab's own route handlers (same code path, caches and snapshots the lab tab reads). It stops on its
// own when the day's data share or Google's daily cap is used up; the rest goes on the next day.
import { NextRequest } from 'next/server';
import { kvGet, kvSet, kvUpdate } from './store';
import { rankDrop } from './rankDrop';
export { rankDrop };

export type DailyLog = (...a: unknown[]) => void;
export type RankAlert = { keyword: string; before: number; after: number | null; drop: number };
export type DailySummary = { strategy: string; keywords: number; ranked: number; alerts: RankAlert[]; terms: number; prompts: { ready: number; notBuilt: number }; stopped: string | null };

const stopNow = (e?: string) => !!e && /cap of|BUDGET_EXCEEDED/i.test(e);
const istDay = (t = Date.now()) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

async function call(fn: (req: NextRequest) => Promise<Response>, url: string): Promise<{ status: number; body: any }> {
  const res = await fn(new NextRequest(new URL(url, 'http://localhost')));
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

export async function runLabDaily(log: DailyLog = console.log): Promise<DailySummary> {
  const { GET: keywordsGET } = await import('@/app/api/seolab/keywords/route');
  const { GET: rankGET } = await import('@/app/api/seolab/rank/route');
  const { GET: termsGET } = await import('@/app/api/seolab/terms/route');
  const { labStrategyDue, buildLabStrategy } = await import('./strategy/prompt');
  const { waitForPromptJob, jobMessage } = await import('./promptJob');
  const { getSerpSnapshot } = await import('./serpStore');
  const out: DailySummary = { strategy: '', keywords: 0, ranked: 0, alerts: [], terms: 0, prompts: { ready: 0, notBuilt: 0 }, stopped: null };

  // 1. Lab monthly strategy, on production's timing. First, so on that one day a month its Google checks get the day's
  // data share. The data goes to Claude (API credits, feature 'seolab-strategy') and the plan is saved in the lab store.
  try {
    const d = await labStrategyDue();
    if (!d.due) out.strategy = `covered (${d.covering})`;
    else {
      log('lab strategy: none covers the coming 3 days, building a new one (production timing)');
      const r: any = await buildLabStrategy();
      const c = r.sources.serpClone;
      out.strategy = `built for ${r.period}`;
      log(`lab strategy: built for ${r.period}; ${r.plan?.keywords?.length ?? 0} keywords, ${r.plan?.blogPlan?.calendar?.length ?? 0} blogs, ${r.validation?.errors?.length ?? 0} check error(s), API cost $${r.costUsd ?? 0}; Google ${c.fromSaved} saved, ${c.searched} searched, ${c.failed} missing. Paste it into Claude.ai from the lab tab.`);
    }
  } catch (e: any) {
    out.strategy = `failed: ${e?.message || e}`;
  }
  log(`lab strategy: ${out.strategy}`);

  // 2. Keywords in priority order.
  const k = await call(keywordsGET as any, '/api/seolab/keywords');
  if (k.status !== 200) { out.stopped = `keywords: ${k.body.error || k.status}`; log(out.stopped); return out; }
  const keywords: string[] = k.body.keywords || [];
  const termsKeywords: string[] = k.body.termsKeywords || [];
  const promptKeywords: string[] = k.body.promptKeywords || [];
  const kwNotes: Record<string, string> = k.body.notes || {};
  // 2a. Site check for this list (lib/seolab/siteMatch.ts): starts in the background when there is none yet or a failed
  // one is due again, so the Prompts list has its Update old blog / New blog verdicts without anyone pressing a button.
  try {
    const { startSiteCheck } = await import('./siteMatch');
    const sc = await startSiteCheck(keywords, kwNotes, String(k.body.period || ''), { by: 'daily run' });
    log(`site check: ${sc.status}${sc.error ? ` (${sc.error})` : ''}`);
  } catch (e: any) {
    log(`site check: could not start: ${e?.message || e}`);
  }
  out.keywords = keywords.length;
  log(`${keywords.length} keyword(s) in priority order; terms for ${termsKeywords.length}; prompts ahead for ${promptKeywords.length}`);

  // 2b. SE Ranking search volume for keywords with none kept (lib/seolab/volume.ts): one request per market for all of
  // them, about 100 credits each, kept until refreshed by hand, within the monthly cap. No request when every keyword is kept.
  try {
    const { fetchMissingVolumes } = await import('./volume');
    const v = await fetchMissingVolumes(keywords);
    log(`volume: ${v.due ? `${v.fetched} of ${v.due} keyword(s) fetched, ${v.credits} credits` : 'all kept, no request'}; ${v.spentThisMonth} of ${v.cap} credits used this month${v.stopped ? `; ${v.stopped}` : ''}`);
  } catch (e: any) {
    log(`volume: failed: ${e?.message || e}`);
  }

  // 3. Rank check with history and drop alerts.
  const today = istDay();
  // Keywords whose Google page this run saved: their terms read that saved page (no search, no proxy data), so they
  // join step 4 even though the keyword list above was read before the page existed (29 Dec 2026: 4 of 10 got none).
  const savedNow: string[] = [];
  for (const kw of keywords) {
    const prev = await getSerpSnapshot(kw, 'google', 'IN').catch(() => null);
    const before = prev && !prev.degraded && istDay(new Date(prev.fetchedAt).getTime()) !== today ? (prev.row?.position ?? null) : null;
    const r = await call(rankGET, `/api/seolab/rank?keyword=${encodeURIComponent(kw)}&wait=1`);
    const row = r.body.row;
    const err: string | undefined = r.body.error || row?.error;
    const when = r.body.fetchedAt ? new Date(r.body.fetchedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : '';
    const note = r.body.degraded ? `(live check failed: ${r.body.warning || 'unknown'}; showing the result from ${when})` : r.body.cached ? `(already checked today at ${when}, no search)` : '';
    log('rank ', JSON.stringify(kw), err ? `ERROR ${err}` : row?.position ? `#${row.position}` : `not in top ${row?.checked ?? row?.resultsSeen ?? '?'}`, note);
    if (row && !err && !r.body.degraded) {
      out.ranked++;
      savedNow.push(kw);
      await kvUpdate<{ day: string; position: number | null }[]>(`lab-rank-history:${kw.toLowerCase()}`, [], (h) => [...h.filter((x) => x.day !== today), { day: today, position: row.position ?? null }].slice(-120));
      const drop = rankDrop(before, row);
      if (drop) out.alerts.push({ keyword: kw, before: before as number, after: row.position ?? null, drop });
    }
    if (stopNow(err) || (r.body.degraded && stopNow(r.body.warning))) { out.stopped = 'today\'s data share / cap is used up; the rest runs tomorrow'; break; }
  }
  if (out.alerts.length) {
    await kvSet(`lab-rank-alerts:${today}`, out.alerts);
    log(`Rank drop alert (lab): ${out.alerts.length} keyword(s) fell 5+ positions:\n${out.alerts.map((a) => `  ${a.keyword}: ${a.before} to ${a.after ?? 'not in top 30'} (down ${a.drop})`).join('\n')}`);
  }

  // 4. Terms for the blogs due soon.
  if (!out.stopped) {
    for (const kw of [...new Set([...termsKeywords, ...savedNow])]) {
      const t = await call(termsGET, `/api/seolab/terms?keyword=${encodeURIComponent(kw)}&wait=1`);
      log('terms', JSON.stringify(kw), t.body.error ? `ERROR ${t.body.error}` : `${t.body.terms?.length ?? 0} terms from ${t.body.pages?.length ?? 0} pages`);
      if (!t.body.error) out.terms++;
      if (stopNow(t.body.error)) { out.stopped = 'today\'s data share / cap is used up'; break; }
    }
  }

  // 5. Prompts ahead, built only from full data (they wait out a resting country if need be).
  if (!out.stopped) {
    for (const kw of promptKeywords) {
      const job = await waitForPromptJob(kw, kwNotes[kw] || '');
      const s = job?.result?.summary || {};
      if (job?.status === 'ready') out.prompts.ready++; else out.prompts.notBuilt++;
      log('prompt', JSON.stringify(kw), job?.status === 'ready' ? `ready (US ${s.organicUS}, India ${s.organicIndia}, ${s.surferTerms} terms, ${job.attempts} round(s))` : `NOT built: ${job ? jobMessage(job) : 'no job'}`);
      if (job && stopNow(Object.values(job.why || {}).join(' '))) { out.stopped = 'today\'s data share / cap is used up'; break; }
    }
  }
  if (out.stopped) log('stopping:', out.stopped);
  await kvSet('lab-daily:last-summary', { day: today, at: new Date().toISOString(), ...out });
  return out;
}

/** The last day the daily run finished (IST date), and whether one is due now. */
export async function labDailyDue(now = Date.now()): Promise<boolean> {
  const at = (process.env.LAB_DAILY_AT || '06:00').trim();
  const [h, m] = at.split(':').map((x) => Number(x) || 0);
  const ist = new Date(now + 5.5 * 3600_000);
  const minutes = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  if (minutes < h * 60 + m) return false;
  const last = (await kvGet<string>('lab-daily:last').catch(() => null))?.value;
  return last !== istDay(now);
}

export const markLabDailyDone = (now = Date.now()) => kvSet('lab-daily:last', istDay(now));
