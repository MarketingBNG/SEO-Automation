// SEO Lab daily run by hand (the server runs it by itself once a day: lib/seolab/scheduler.ts). The steps are in
// lib/seolab/daily.ts: lab strategy when due, keywords, rank check with drop alerts, terms, prompts ahead.
//   npx tsx --env-file=.env.local scripts/seolab-daily.ts
import { runLabDaily, markLabDailyDone } from '../lib/seolab/daily';

const log = (...a: unknown[]) => console.log(new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }), ...a);

(async () => {
  log('SEO Lab daily run: start');
  const s = await runLabDaily(log);
  await markLabDailyDone();
  log(`SEO Lab daily run: done (${s.ranked}/${s.keywords} ranked, ${s.alerts.length} drop alert(s), ${s.terms} terms, prompts ${s.prompts.ready} ready / ${s.prompts.notBuilt} not built)`);
  process.exit(0);
})().catch((e) => { log('daily run failed:', e?.message || e); process.exit(1); });
