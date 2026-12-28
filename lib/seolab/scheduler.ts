// SEO Lab scheduler: runs the lab daily run (lib/seolab/daily.ts) once a day, the way production's built-in scheduler
// runs its daily work (lib/scheduler.ts: a check every 15 minutes, the daily part once a day). Separate from
// production's: its own timer, its own "done today" mark in the lab store, and nothing it does touches production's
// tables, alerts or AI queue. LAB_DAILY_AT (IST, default 06:00, after Webshare's daily data share resets at 05:30 IST)
// sets the earliest time; LAB_SCHEDULER=off turns it off; it runs only where OpenSerp is set up (OPENSERP_URL).
const EVERY_MS = 15 * 60 * 1000;
const STUCK_MS = 6 * 3600 * 1000; // a daily run can wait out resting countries for its prompts; past this it counts as stuck

export function startLabScheduler() {
  const g = globalThis as any;
  if (process.env.LAB_SCHEDULER === 'off' || !process.env.OPENSERP_URL || g.__seolabScheduler) return;
  const run = async () => {
    if (g.__seolabDailyRunning && Date.now() - (g.__seolabDailyStartedAt || 0) < STUCK_MS) return;
    try {
      const { labDailyDue, markLabDailyDone, runLabDaily } = await import('./daily');
      if (!(await labDailyDue())) return;
      g.__seolabDailyRunning = true;
      g.__seolabDailyStartedAt = Date.now();
      const log = (...a: unknown[]) => console.log('[SEO Lab daily]', ...a);
      log('start');
      const s = await runLabDaily(log);
      // A run stopped by the keyword list (no lab strategy yet) is done for the day too: it would stop the same way.
      await markLabDailyDone();
      log(`done: ${s.ranked}/${s.keywords} ranked, ${s.alerts.length} drop alert(s), ${s.terms} terms, prompts ${s.prompts.ready} ready / ${s.prompts.notBuilt} not built${s.stopped ? `; stopped: ${s.stopped}` : ''}`);
    } catch (e: any) {
      console.error('[SEO Lab daily] failed:', e?.message || e);
    } finally {
      g.__seolabDailyRunning = false;
    }
  };
  setTimeout(run, 2 * 60 * 1000);
  g.__seolabScheduler = setInterval(run, EVERY_MS);
  console.log(`SEO Lab scheduler started (daily run from ${process.env.LAB_DAILY_AT || '06:00'} IST).`);
}
