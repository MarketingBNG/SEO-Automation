// SEO Lab: the keywords the regular blog pipeline actually works on - the approved Monthly
// Strategy's keyword table plus the blog calendar's main keywords (the ~15-30 "snapshot"
// keywords SerpHouse serves today), not the full SE Ranking tracked list.
import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { hasKeptTerms } from '@/lib/openserp/terms';
import { listSerpSnapshots } from '@/lib/seolab/serpStore';
import { latestLabStrategy } from '@/lib/seolab/strategy/prompt';
import { labProductionStrategy, labStrategyLabel, planMarks, planMetrics } from '@/lib/seolab/strategySource';
import { savedVolumes, mergeMetrics, fetchVolumesNow } from '@/lib/seolab/volume';
import { kvGet } from '@/lib/seolab/store';
import { methodNotAllowed } from '../../_lib/http';

export const runtime = 'nodejs';

export async function GET() {
  try {
    // The SEO Lab's own monthly strategy (built in parallel by the Claude API, the production way;
    // lib/seolab/strategy/prompt.ts). Until the lab has built one, the approved production strategy, so the
    // Prompts list is never empty. The blog prompts use the same rule (lib/seolab/writerSystem.ts).
    let s: any;
    let plan: any;
    let fromLab = false;
    const lab = await latestLabStrategy().catch(() => null);
    if (lab?.plan) {
      s = { period: `SEO Lab strategy, ${lab.period}` };
      plan = lab.plan;
      fromLab = true;
    } else {
      // This month's production strategy, approved or still waiting for review (lib/seolab/strategySource.ts).
      const pick = await labProductionStrategy();
      if (!pick?.row.plan_json) return NextResponse.json({ error: 'No production strategy yet: generate one on the Strategy page (the SEO Lab uses the one covering today, approved or pending review)' }, { status: 404 });
      s = { period: pick.row.period, label: labStrategyLabel(pick), pending: pick.pending };
      plan = JSON.parse(pick.row.plan_json);
    }
    // Priority order, so that when the day's proxy data runs out the keywords that matter most are done:
    // 1. blog calendar keywords whose post is coming (soonest publish date first; up to 2 days past still counts)
    // 2. the strategy's priority keywords, in the strategy's own score order
    // 3. calendar keywords whose post is older
    // At most LAB_DAILY_KEYWORDS (default 30) a run. Terms (termsKeywords): every keyword whose Google page the rank
    // check saved (no proxy data), plus those whose blog is due within LAB_TERMS_DAYS_AHEAD days (default 14).
    const now = Date.now();
    const clean = (k: unknown) => String(k || '').toLowerCase().trim();
    const at = (d: unknown) => { const t = Date.parse(String(d || '').replace(' ', 'T') + 'Z'); return Number.isFinite(t) ? t : NaN; };
    const cal = (plan.blogPlan?.calendar || []).map((b: any) => ({ kw: clean(b?.mainKeyword), t: at(b?.publishDate) })).filter((b: any) => b.kw);
    const upcoming = cal.filter((b: any) => !(b.t < now - 2 * 86_400_000)).sort((x: any, y: any) => (x.t || Infinity) - (y.t || Infinity));
    const past = cal.filter((b: any) => b.t < now - 2 * 86_400_000).sort((x: any, y: any) => y.t - x.t);
    const ordered = [...upcoming.map((b: any) => b.kw), ...(plan.keywords || []).map((k: any) => clean(k?.keyword)), ...past.map((b: any) => b.kw)].filter(Boolean);
    const max = Math.max(1, Number(process.env.LAB_DAILY_KEYWORDS) || 30);
    const keywords = [...new Set<string>(ordered)].slice(0, max);
    if (!keywords.length) return NextResponse.json({ error: `The ${fromLab ? 'lab' : 'approved'} strategy has no priority keywords` }, { status: 404 });
    const ahead = Math.max(1, Number(process.env.LAB_TERMS_DAYS_AHEAD) || 14) * 86_400_000;
    const due = [...new Set<string>(upcoming.filter((b: any) => Number.isFinite(b.t) && b.t <= now + ahead).map((b: any) => b.kw))].filter((k) => keywords.includes(k));
    // Terms already kept (last 30 days) cost nothing, so they are always included. When no blog is due soon
    // (or the calendar is empty), up to LAB_TERMS_PER_DAY (default 5) keywords without kept terms are added
    // in priority order, so over the days every keyword gets its terms while the daily cost stays small.
    const keptFlags = await Promise.all(keywords.map((k) => hasKeptTerms(k).catch(() => false)));
    const kept = keywords.filter((_, i) => keptFlags[i]);
    const perDay = Math.max(0, Number(process.env.LAB_TERMS_PER_DAY ?? 5));
    const fill = due.length ? [] : keywords.filter((k) => !kept.includes(k)).slice(0, perDay);
    // The per-blog context production's autopilot gives the writer for a calendar blog (lib/strategy/autopilot.ts
    // writeDraft: planned title, channels, the pillar this blog serves, refresh URL), word for word, so each lab
    // prompt carries the same pillar split (40% Visibility / 30% Traction / 30% Conversion) the strategy planned.
    // A keyword that is not a calendar blog gets none, as in production (its notes come from the person).
    const notes: Record<string, string> = {};
    for (const b of plan.blogPlan?.calendar || []) {
      const k = clean(b?.mainKeyword);
      if (!k || notes[k] || !keywords.includes(k)) continue;
      const tags = Array.isArray(b.tags) ? b.tags : [];
      notes[k] = `Planned title: ${b.title}. Channels: ${tags.join(', ')}.${b.pillar ? ` Pillar this blog serves: ${b.pillar}.` : ''}${b.refreshUrl ? ` Refresh of ${b.refreshUrl}.` : ''}`;
    }
    // Keywords whose Google India results the rank check saved (no SERP data is sent, only which keywords have it):
    // the Prompts list marks the others "data incomplete" for every role, without sending anyone the raw SERP.
    const saved = new Set((await listSerpSnapshots('IN').catch(() => [])).filter((x: any) => x.row && !x.row.error).map((x: any) => String(x.keyword).toLowerCase().trim()));
    const haveSerp = keywords.filter((k) => saved.has(k));
    // Terms of a keyword whose Google page 1 the rank check saved read that saved page (lib/openserp/terms.ts): no
    // search and no proxy data, so they are always fetched, whether or not the keyword's blog is due soon.
    const termsKeywords = [...new Set<string>([...due, ...kept, ...fill, ...haveSerp])];
    // Prompts the daily run builds ahead (lib/seolab/promptJob.ts): calendar blogs due within LAB_PROMPT_DAYS_AHEAD days
    // (default 3), so their full data is collected while there is time to wait out a resting country.
    const promptAhead = Math.max(0, Number(process.env.LAB_PROMPT_DAYS_AHEAD ?? 3)) * 86_400_000;
    const promptKeywords = [...new Set<string>(upcoming.filter((b: any) => Number.isFinite(b.t) && b.t <= now + promptAhead).map((b: any) => b.kw))].filter((k) => keywords.includes(k));
    // The strategy's own New / Refresh for each keyword, shown next to it on the Prompts list.
    const marks = planMarks(plan, keywords);
    // Search volume for keywords with none kept is asked for now (SE Ranking, within the monthly cap), not only in the
    // daily run; the list waits for it at most 15 seconds.
    await fetchVolumesNow(keywords).catch(() => null);
    // The morning daily run (lib/seolab/scheduler.ts, lib/seolab/daily.ts): running now, and when its last run ended
    // and why it stopped, if it did. The Prompts list tells an employee from this when the missing data will come.
    const lastRun = (await kvGet<{ day?: string; at?: string; stopped?: string }>('lab-daily:last-summary').catch(() => null))?.value;
    const daily = {
      running: !!(globalThis as any).__seolabDailyRunning,
      last: lastRun?.at ? { at: lastRun.at, today: lastRun.day === new Date(now).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }), ...(lastRun.stopped ? { stopped: String(lastRun.stopped) } : {}) } : null,
    };
    return NextResponse.json({ daily, keywords, termsKeywords, promptKeywords, keptTerms: kept, haveSerp, notes, planMarks: marks, planMetrics: mergeMetrics(planMetrics(plan, keywords), await savedVolumes(keywords).catch(() => ({}))), source: fromLab ? 'lab strategy' : `production strategy ${s.label}`, period: s.period, pending: !!s.pending });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
export { methodNotAllowed as POST, methodNotAllowed as PUT, methodNotAllowed as PATCH, methodNotAllowed as DELETE };
