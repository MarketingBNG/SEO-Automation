// SEO Lab daily run: the lab monthly strategy when one is due (production's timing), then the same work as the
// "Run" button (keywords -> rank -> terms), meant to run once a day at a set time (to be scheduled on the
// Coolify server, where the app and OpenSerp run), so the day's Webshare data share is spent on the most
// important keywords first.
// It calls the lab's own API route handlers directly (same code path, same caches, same snapshots the UI reads),
// so a later click on Run in the dashboard is served from the saved results and costs nothing.
//   npx tsx --env-file=.env.local scripts/seolab-daily.ts
// Stops on its own when the day's data share or Google's daily cap is used up; the rest goes on the next day.
import { NextRequest } from 'next/server';
import { GET as keywordsGET } from '../app/api/seolab/keywords/route';
import { GET as rankGET } from '../app/api/seolab/rank/route';
import { GET as termsGET } from '../app/api/seolab/terms/route';
import { labStrategyDue, buildLabStrategy } from '../lib/seolab/strategy/prompt';

const log = (...a: unknown[]) => console.log(new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }), ...a);
const stopNow = (e?: string) => !!e && /cap of|BUDGET_EXCEEDED/i.test(e);

async function call(fn: (req: NextRequest) => Promise<Response>, url: string): Promise<{ status: number; body: any }> {
  const res = await fn(new NextRequest(new URL(url, 'http://localhost')));
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

(async () => {
  log('SEO Lab daily run: start');
  // Lab monthly strategy, on production's timing: a new one when none covers the coming 3 days (lib/scheduler.ts).
  // Run first, so on that one day a month its Google checks get the day's data share. Like production, the data then
  // goes to Claude (API credits, feature 'seolab-strategy') and the plan is saved in Postgres (seolab_store).
  try {
    const d = await labStrategyDue();
    if (!d.due) log(`lab strategy: covered (${d.covering}), nothing to build`);
    else {
      log('lab strategy: none covers the coming 3 days, building a new one (production timing)');
      const r: any = await buildLabStrategy();
      const c = r.sources.serpClone;
      log(`lab strategy: built for ${r.period}; ${r.plan?.keywords?.length ?? 0} keywords, ${r.plan?.blogPlan?.calendar?.length ?? 0} blogs, ${r.validation?.errors?.length ?? 0} check error(s), API cost $${r.costUsd ?? 0}; Google ${c.fromSaved} saved, ${c.searched} searched, ${c.failed} missing; ${r.missing.length} other item(s) missing. Paste it into Claude.ai from the lab tab.`);
    }
  } catch (e: any) {
    log('lab strategy failed:', e?.message || e);
  }
  const k = await call(keywordsGET as any, '/api/seolab/keywords');
  if (k.status !== 200) { log('keywords:', k.body.error || k.status); process.exit(1); }
  const keywords: string[] = k.body.keywords || [];
  const termsKeywords: string[] = k.body.termsKeywords || [];
  log(`${keywords.length} keyword(s) in priority order; terms for ${termsKeywords.length} (blogs due soon, already kept, or today's new ones)`);

  let stopped = false;
  for (const kw of keywords) {
    const r = await call(rankGET, `/api/seolab/rank?keyword=${encodeURIComponent(kw)}&wait=1`);
    const row = r.body.row;
    const err: string | undefined = r.body.error || row?.error;
    const when = r.body.fetchedAt ? new Date(r.body.fetchedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : '';
    const note = r.body.degraded ? `(live check failed: ${r.body.warning || 'unknown'}; showing the result from ${when})` : r.body.cached ? `(already checked today at ${when}, no search)` : '';
    log('rank ', JSON.stringify(kw), err ? `ERROR ${err}` : row?.position ? `#${row.position}` : `not in top ${row?.checked ?? '?'}`, note);
    if (stopNow(err) || (r.body.degraded && stopNow(r.body.warning))) { log('stopping: today\'s data share / cap is used up; the rest runs tomorrow'); stopped = true; break; }
  }
  if (!stopped) {
    for (const kw of termsKeywords) {
      const t = await call(termsGET, `/api/seolab/terms?keyword=${encodeURIComponent(kw)}&wait=1`);
      log('terms', JSON.stringify(kw), t.body.error ? `ERROR ${t.body.error}` : `${t.body.terms?.length ?? 0} terms from ${t.body.pages?.length ?? 0} pages`);
      if (stopNow(t.body.error)) { log('stopping: today\'s data share / cap is used up'); break; }
    }
  }
  log('SEO Lab daily run: done');
  process.exit(0);
})().catch((e) => { log('daily run failed:', e?.message || e); process.exit(1); });
