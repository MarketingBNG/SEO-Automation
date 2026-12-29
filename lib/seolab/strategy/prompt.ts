// @ts-nocheck -- builds the same untyped payload as production.
// SEO Lab: the monthly strategy, built in parallel to production and never touching it.
// The data comes from the lab copy of the strategy inputs (lib/seolab/strategy/inputs.ts: SE Ranking, Search Console,
// GA4 and the database are the real tools; SERPHouse is replaced by the OpenSerp clone; Zoho CRM is not read). The rest is production's
// generateStrategy (lib/strategy/generate.ts), step for step: the same request to Claude through production's
// callClaude (same model, effort and web-search budget, Testing mode and the credit pause respected, spend recorded
// as feature 'seolab-strategy'), the same "write it out as JSON" retry, production's parseJson (with a lab repair for a small JSON slip, jsonRepair.ts), buildPlan and
// validatePlan. Finished AI steps are saved (lib/aiReplay.ts), so a restart does not pay twice. The plan is kept in
// Postgres table seolab_store only: no strategy row, no approval, nothing written to production's strategy tables.
import { kvGet, kvSet, kvKeys } from '@/lib/seolab/store';
import { goalBlock } from '@/lib/goal';
import { CORE_OBJECTIVE, SAFE_BACKLINK_METHODS, keywordKey, strategyWindow } from '@/lib/strategy/core';
import { publicSite } from '@/lib/siteConnector';
import { guideForPrompt } from '@/lib/channelGuide';
import { lessonsBlock } from '@/lib/lessons';
import { recallReadOnly } from '@/lib/seolab/memoryRead';
import { gatherStrategyInputs } from '@/lib/seolab/strategy/inputs';
import { serpStats, resetSerpStats } from '@/lib/seolab/labSerp';
// Production helpers, imported unchanged: the same reply parser, plan builder and checks production runs on Claude's answer.
import { buildPlan } from '@/lib/strategy/generate';
import { validatePlan } from '@/lib/strategy/core';
import prisma from '@/lib/prisma';
import { callClaude } from '@/lib/anthropic';
import { withReplay, frozenInput, clearReplay, replayScope, requestHash } from '@/lib/aiReplay';
import { parseLabJson } from '@/lib/seolab/strategy/jsonRepair';

// COPY of the system prompt in lib/strategy/generate.ts (copied 2026-12-22; production's is not exported, and
// exporting it would change the production file).
export function labStrategySystemPrompt(siteUrl: string) {
  return `You are the head of search for USAIndiaCFO (${siteUrl}), a Virtual CFO firm for US-India
cross-border individuals and businesses (US and India tax, FEMA/RBI, entity setup, US GAAP, GST/ROC,
fundraising, family office). The site sits in a YMYL finance niche.

${goalBlock()}

The channels that carry the pillars:
- SEO: ${CORE_OBJECTIVE.channels[0].meaning}
- AEO: ${CORE_OBJECTIVE.channels[1].meaning}
- GEO: ${CORE_OBJECTIVE.channels[2].meaning}
- SXO (search experience): the visit that search brings must succeed. The reader lands, recognises
  their situation, gets the answer and takes the next step. Measure it with the data in "sxoSignals":
  organic landing pages with sessions, engagement rate and conversions (GA4), pages with traffic but no
  conversions, Search Console pages with high impressions and low CTR (title and answer do not match the
  search), Microsoft Clarity (rage clicks, dead clicks, scroll depth, quick backs) and PageSpeed mobile
  scores. SXO fixes are page changes: match the format to the search intent, answer in the first two
  paragraphs, decision tables, a records checklist, a clear CTA for the reader's decision, readable for a
  founder, fast on mobile.
All channels and all three pillars get real focus every month. The company name, the landing
pages and the service pages must win the top results for every related search: brand searches,
service searches, and the questions buyers ask. Build the month around the pillars: about 40% of blogs
mainly for Visibility, 30% for Traction and 30% for Conversion (buyer-intent topics that name a
service, comparisons, costs, "how to choose", with a clear path to the service page).

${guideForPrompt()}

RESEARCH LIKE IT MATTERS. Credits are not a constraint. Use web search extensively:
- Who ranks in the top 10 for each candidate topic in the US and India, what their pages cover, how
  fresh they are, what they miss (outdated law, ignored personas such as NRIs, Indian founders, US
  companies entering India, missing sub-questions).
- What Google AI Overviews, featured snippets and People Also Ask show for the topics, and which
  sources ChatGPT, Perplexity and Gemini tend to cite for them.
- Current rules: verify every regulatory claim against the primary source (irs.gov, incometax.gov.in,
  rbi.org.in, cbic-gst.gov.in, mca.gov.in, sebi.gov.in).
Read as many ranking pages as you need to be sure.

DATA RULES (strict):
- Use ONLY numbers from the JSON you are given. Never invent volumes, positions, clicks or counts.
  Code fills all metric columns from the data after you answer; you choose topics and set targets.
- If a number you need is missing, write "DATA MISSING: <metric>" in your text.
- Every item you output must carry "tags": one or more of "SEO", "AEO", "GEO", "SXO", and every keyword and
  calendar blog must carry "pillar": exactly one of "Visibility", "Traction", "Conversion".
- Targets must be strictly higher than last month's actual for every channel KPI that has a number.
- SXO is a full channel, like SEO, AEO and GEO: every month the plan has SXO targets (engagement rate,
  conversion rate and engagement time of search visits), SXO-tagged work (sxo.items, and blogs, refreshes
  or fixes that improve the experience of a page are tagged SXO too), and, when its lastMonthTrend is
  zero or negative, the same 40% priority and declineNotes.SXO as any other channel.
- If a channel's lastMonthTrend is zero or negative, that channel gets top priority: at least 40% of
  blogs and 40% of tasks tagged with it, and summary.declineNotes.<channel> explains why it fell
  (from the data) and how this month fixes it.
- Keywords: one main keyword per blog; never reuse a keyword from "usedKeywords". At least 60% of
  blogs support a focus service. Intent mix about 50% informational, 35% commercial, 15% comparison.
  businessValue is 0-5 (5 = query names a paid service the firm sells). Every keyword in the plan
  is tracked in SE Ranking automatically; "seRankingTracking" says how many are tracked now and the
  maximum (4,500). Keep the keyword plan within the free slots and prefer keywords already tracked.
- Backlinks: only these methods, spelled exactly: ${SAFE_BACKLINK_METHODS.join('; ')}. Use the
  SE Ranking backlink gap list for outreach targets. Never paid links, link farms, comment spam or PBNs.
  targetSite MUST be one real website domain (for example "examplecpa.com"), never a description,
  a list, a platform name with notes, or "DATA MISSING". One row per site. Outreach is sent
  automatically to that domain. If you have no real domains for a method, leave that method out.
- No em dashes anywhere.

ANALYSE EVERYTHING, THEN EXPLAIN (strict):
- Read every number in the data (report, Search Console, GA4, Clarity, PageSpeed, SE Ranking, AI
  visibility) before choosing. In summary.reasoning.evidence give 4-8 data points, each as
  "metric (source, period): value -> what it means for this month".
- summary.reasoning.whyThisStrategy: why this strategy type and focus, in 3-6 plain sentences tied to the
  evidence. Name the trade-off (what we are not doing this month and why).
- summary.reasoning.changesFromLastMonth: compare with "previousPlan" (when present). For each real
  change (focus, strategy type, pillar mix, topics, channels, cadence) give what changed, why (the data),
  and what it will change in practice (which pages, which numbers should move, what the team will see).
  If there was no previous plan, say so in one row.
- sxo.items: 3-10 pages from sxoSignals with a measured problem. For each: the page, the signal (the
  number and source), the problem, the fix, the expected effect, and who does it (content team or
  developer). Never invent a page or a number.
- teamChangesReview: judge each meaningful change in "teamChanges" and "teamContentEdits" made by the
  admin or a manager (strategy edits, rejected or rescheduled blogs, settings, keywords, blog edits).
  For each: when, who, what changed, verdict ("good", "partly right" or "risky"), why (against the data,
  search intent, accuracy and the playbook), its effect on rankings, AI citations, the reader or the
  schedule, and a one-line lesson. Be honest and specific: agree when the change is right, say plainly
  when it is risky and what to do instead. Skip trivial changes. Empty list if there are none.
- lessons: 3-8 one-sentence lessons (starting with a verb) learned from the data, the team's changes and
  last month's results, that future strategies and blogs should follow. Only what the evidence shows.
- upcomingContent: 4-8 topics for the month AFTER this one (a pipeline, not scheduled yet), each with
  title, main keyword, suggested month and why (the data or trend that makes it worth planning now).

Return ONLY JSON between ===JSON=== and ===END=== with this shape:
{
 "summary": { "focus": "one line", "pillars": { "Visibility": "this month's aim and how", "Traction": "...", "Conversion": "..." }, "strategyType": "e.g. Recovery | Growth | Authority | Defend and expand",
   "whyThisType": "based on last month's report numbers", "declineNotes": { "SEO|AEO|GEO|SXO": { "whyFell": "", "howFixed": "" } },
   "reasoning": { "whyThisStrategy": "", "evidence": ["metric (source, period): value -> meaning"], "changesFromLastMonth": [ { "change": "", "why": "", "effect": "" } ] } },
 "sxo": { "items": [ { "page": "", "signal": "", "problem": "", "fix": "", "expectedEffect": "", "owner": "content team|developer", "tags": ["SXO"] } ] },
 "teamChangesReview": [ { "when": "", "who": "", "change": "", "verdict": "good|partly right|risky", "why": "", "effect": "", "lesson": "" } ],
 "lessons": [ "" ],
 "upcomingContent": [ { "title": "", "mainKeyword": "", "suggestedMonth": "", "why": "" } ],
 "included": [ { "item": "", "tags": ["SEO"] } ],
 "keywords": [ { "keyword": "", "intent": "informational|commercial|comparison", "serpFeature": "featured snippet|PAA|AI Overview|local pack|none",
   "tags": [], "pillar": "Visibility|Traction|Conversion", "businessValue": 0, "blogTitle": "", "newOrRefresh": "new|refresh", "refreshUrl": "", "focusService": "", "cluster": "" } ],
 "blogPlan": { "postingDays": ["Tue","Thu"], "calendar": [ { "title": "", "mainKeyword": "", "cluster": "", "tags": [], "pillar": "Visibility|Traction|Conversion", "focusService": "", "refreshUrl": "" } ] },
 "aeoGeo": { "items": [ { "type": "featured snippet|PAA|AI Overview|AI chat citation", "target": "query or topic", "page": "url or planned blog title",
   "directAnswerBlock": true, "faqSchema": true, "comparisonTable": false, "tags": [] } ] },
 "backlinks": [ { "targetSite": "", "method": "", "ourPage": "", "tags": [] } ],
 "technical": { "fixes": [ { "url": "", "issue": "", "fix": "", "tags": [] } ] },
 "targets": { "SEO": { "clicks": 0, "impressions": 0, "top3": 0, "top10": 0, "referringDomains": 0 },
   "AEO": { "featuredSnippets": 0, "paa": 0, "aiOverview": 0 }, "GEO": { "aiMentions": 0, "aiLinks": 0 },
   "SXO": { "engagementRate": 0, "conversionRate": 0, "engagementTime": 0 } }
}`;
}

// Saved in Postgres (seolab_store): strategy:<window start> (the plan and its sources) and
// strategy-inputs:<window start> (the data it was built from). Production's seo_strategies is never written.
const keyFor = (start: string) => `strategy:${start}`;
const inputsKeyFor = (start: string) => `strategy-inputs:${start}`;

// The Google checks a build's data step made, read from the saved data itself (inputs.serpFeatures). A build that
// reused the saved data (Build again after a failed format step) searched nothing itself, so its own count was 0 and
// the card showed "Google results: Not available" although the plan was built from those checks.
type SerpSeen = { saved: number; live: number; missing: number; errors: string[] };
function serpFromInputs(inputs: any): SerpSeen | null {
  const sf = inputs?.serpFeatures;
  if (!sf) return null;
  const errors = (sf.rows || []).filter((r: any) => r?.error).map((r: any) => `${r.keyword} (${r.market}): ${r.error}`).slice(0, 10);
  return { saved: Number(sf.checked) || 0, live: 0, missing: Number(sf.failed) || 0, errors };
}
const noneSeen = (g: any) => !g || !(Number(g.fromSaved) || Number(g.searched) || Number(g.failed));

// The lab does not read Zoho CRM. Production's buildPlan always adds an "Organic leads (Zoho CRM)" signal row,
// so it gets an empty one and the row is taken out of the plan afterwards. Data saved before this change
// (a reused data step, or a plan already saved) loses its Zoho parts the same way.
const isZoho = (x: unknown) => /zoho/i.test(String(x || ''));
function dropZohoInputs(inputs: any) {
  if (!inputs) return inputs;
  if (inputs.lastMonth?.Signal) { const { Signal, ...lm } = inputs.lastMonth; inputs.lastMonth = lm; }
  if (Array.isArray(inputs.missing)) inputs.missing = inputs.missing.filter((m: unknown) => !isZoho(m));
  if (inputs.snapshot) { delete inputs.snapshot.zohoLeads; delete inputs.snapshot.zohoError; }
  return inputs;
}
function dropZohoPlan(plan: any) {
  if (plan && Array.isArray(plan.targets)) plan.targets = plan.targets.filter((t: any) => t?.channel !== 'Signal');
  return plan;
}

// Which strategy the lab uses. 'production' (the default, 29 Dec 2026): production's approved strategy, the same plan
// the team works from, and no lab build, so the lab spends no Claude API credits at all (its only Claude call was this
// build). Production's strategy reads Google and terms through lib/serphouse.ts and lib/surfer.ts, which the backup
// switch (lib/serpProvider.ts) hands to the clones, so it keeps working if SERPHouse or Surfer is dropped.
// LAB_STRATEGY=lab brings back the lab's own monthly build.
export const labStrategyMode = (): 'production' | 'lab' => ((process.env.LAB_STRATEGY || 'production').trim().toLowerCase() === 'lab' ? 'lab' : 'production');

export async function latestLabStrategy() {
  // Production mode: no lab plan, so the writer and the keyword list take production's approved strategy (their fallback).
  if (labStrategyMode() === 'production') return null;
  const keys = await kvKeys('strategy:');
  if (!keys.length) return null;
  const latest = (await kvGet<any>(keys[keys.length - 1]))?.value ?? null;
  if (latest) {
    dropZohoPlan(latest.plan);
    if (Array.isArray(latest.missing)) latest.missing = latest.missing.filter((m: unknown) => !isZoho(m));
  }
  // Plans saved before this fix: their Google count comes from the data they were built from.
  if (latest?.sources && latest.window?.start && noneSeen(latest.sources.serpClone)) {
    const seen = serpFromInputs((await kvGet<any>(inputsKeyFor(latest.window.start)).catch(() => null))?.value);
    if (seen) latest.sources.serpClone = { fromSaved: seen.saved, searched: seen.live, failed: seen.missing, errors: seen.errors };
  }
  return latest;
}

// Production's timing (lib/scheduler.ts): checked once a day, a new 30-day strategy is made when none covers the
// coming 3 days. Here the lab's own saved strategies are checked the same way, so the lab builds its strategy on
// the same day production makes a new one (production: first scheduler tick of the UTC day; the lab: its daily run).
// nextOn: the first day a new one is due (3 days before the saved one ends). Until then nothing builds one: not the
// daily cron (scripts/seolab-daily.ts) and not the Build button (app/api/seolab/strategy refuses it).
export async function labStrategyDue(now = new Date()): Promise<{ due: boolean; covering: string | null; nextOn: string | null }> {
  if (labStrategyMode() === 'production') return { due: false, covering: 'production strategy', nextOn: null };
  const soon = new Date(now.getTime() + 3 * 86400000).toISOString().slice(0, 10);
  for (const k of await kvKeys('strategy:')) {
    const s = (await kvGet<any>(k))?.value;
    if (s?.window?.end && s.window.end >= soon) {
      const nextOn = new Date(Date.parse(`${s.window.end}T00:00:00Z`) - 2 * 86400000).toISOString().slice(0, 10);
      return { due: false, covering: s.period, nextOn };
    }
  }
  return { due: true, covering: null, nextOn: null };
}

// Production's model and web-search budget for the strategy (lib/strategy/generate.ts; not exported there).
const STRATEGY_MODEL = () => process.env.STRATEGY_MODEL || process.env.ANTHROPIC_MODEL || 'claude-opus-5-5';
const STRATEGY_SEARCHES = () => Number(process.env.STRATEGY_MAX_SEARCHES) || 80;
const FEATURE = 'seolab-strategy';

// Production generateStrategy, step for step, with the clone in SERPHouse's and Surfer's place.
export async function buildLabStrategy({ onProgress, signal }: { onProgress?: (label: string, pct: number) => void; signal?: AbortSignal } = {}) {
  if (labStrategyMode() === 'production') throw new Error('The lab uses production\'s approved strategy (LAB_STRATEGY=production), so it builds none of its own and makes no Claude call. Set LAB_STRATEGY=lab to build one.');
  const window = strategyWindow();
  const scope = `seolab-strategy-${window.start}`;
  const result = await withReplay(scope, () => runLabStrategy(window, { onProgress, signal }));
  await clearReplay(scope).catch(() => {});
  return result;
}

async function runLabStrategy(window, { onProgress, signal }: { onProgress?: (label: string, pct: number) => void; signal?: AbortSignal }) {
  const period = window.label;
  const siteUrl = publicSite();
  const startedAt = new Date().toISOString();
  const lastUsage = await prisma.ai_usage.findFirst({ orderBy: { id: 'desc' }, select: { id: true } }).catch(() => null);
  resetSerpStats();
  onProgress?.('Collecting real data from every connected tool', 3);
  // Frozen for the run like production's request: a resumed run sends the same data, so its saved answer is reused.
  const inputs = dropZohoInputs(await frozenInput('seolab-strategy-inputs', () => gatherStrategyInputs({ onStep: async (l, f) => onProgress?.(l, Math.round(3 + 57 * f)) })));
  // Counted in this run, or, when the data was reused from an earlier attempt (nothing searched now), from that data.
  const ranNow = serpStats.saved + serpStats.live + serpStats.missing > 0;
  const serpSeen: SerpSeen = (!ranNow && serpFromInputs(inputs)) || { ...serpStats, errors: [...serpStats.errors] };

  const { snapshot, rankings, ...rest } = inputs;
  const request = await frozenInput('seolab-strategy-request', async () => {
    // The payload, exactly as production builds it (lib/strategy/generate.ts generateStrategy).
    const payload = {
      period,
      today: new Date().toISOString().slice(0, 10),
      ...rest,
      trackedKeywords: (rankings || []).slice(0, 150),
      seRankingTracking: { trackedNow: new Set((rankings || []).map((r: any) => keywordKey(r.keyword))).size, maxTracked: 4500, note: 'Plan limit 5,000 tracked keywords with 500 kept free. Every keyword in this plan is tracked automatically.' },
      analysis: snapshot?.analysis ? {
        scoreboard: snapshot.analysis.scoreboard,
        strikingDistance: snapshot.analysis.strikingDistance,
        decay: snapshot.analysis.decay,
        cannibalization: snapshot.analysis.cannibalization,
        regulatoryRefresh: snapshot.analysis.regulatoryRefresh,
        aiVisibility: snapshot.analysis.aiVisibility,
        searchCompetitors: snapshot.analysis.searchCompetitors,
        candidates: snapshot.analysis.candidates,
      } : 'DATA MISSING: site analysis',
      // Search experience (SXO): how visits from search behave on the page.
      sxoSignals: {
        organicLandingPages: snapshot?.monthOverMonth?.organicLandingPages || 'DATA MISSING: GA4 organic landing pages',
        trafficButNoConversions: snapshot?.monthOverMonth?.trafficButNoConversions || [],
        organicSessionsChangePct: snapshot?.monthOverMonth?.organic?.sessionsPct ?? null,
        lowCtrPages: snapshot?.analysis?.strikingDistance?.clickProblems || [],
        clarity: snapshot?.clarity || (snapshot?.clarityError ? `DATA MISSING: Clarity (${snapshot.clarityError})` : 'DATA MISSING: Clarity'),
        pageSpeedMobile: snapshot?.pageSpeed ? { url: snapshot.pageSpeed.url, scores: snapshot.pageSpeed.scores, lab: snapshot.pageSpeed.labMetrics, realUsers: snapshot.pageSpeed.fieldData } : `DATA MISSING: PageSpeed${snapshot?.pageSpeedError ? ` (${snapshot.pageSpeedError})` : ''}`,
      },
    };
    const memory = await recallReadOnly('strategy', { limit: 20, kinds: ['lesson', 'mistake', 'preference'] }).catch(() => '');
    return {
      system: labStrategySystemPrompt(siteUrl) + (await lessonsBlock()) + (memory ? `\n\nWHAT EARLIER STRATEGIES LEARNED (follow it where the data still supports it):\n${memory}` : ''),
      messages: [{ role: 'user', content: `Build the strategy for the 30 days from ${window.start} to ${window.end} (${period}). Targets are for these 30 days. Data (JSON):\n${JSON.stringify(payload).slice(0, 180000)}` }],
    };
  });

  // The Claude call, as production: same model, effort and web-search budget.
  onProgress?.('Claude is researching and writing the strategy (web search, takes a while)', 62);
  const opts = { maxUses: STRATEGY_SEARCHES(), effort: 'max', model: STRATEGY_MODEL(), feature: FEATURE };
  const { text } = await callClaude(request.system, request.messages, signal, opts);
  let ai;
  try {
    // Production's parseJson first; a small syntax slip (an unescaped quote in a text) is repaired instead of
    // throwing the research away (lib/seolab/strategy/jsonRepair.ts).
    ai = parseLabJson(text).value;
  } catch {
    // Production: the research is kept and only the JSON is asked for again, without new web searches.
    let lastErr: any;
    const convertSystem = labStrategySystemPrompt(siteUrl);
    const convertMessages = [{ role: 'user', content: `${request.messages[0].content}\n\nYOUR RESEARCH NOTES FROM THE PREVIOUS STEP (use them, do not research again):\n${text.slice(-120000)}\n\nNow return ONLY the strategy as valid JSON between ===JSON=== and ===END===, in the exact shape from the instructions. No other text.` }];
    // Lab only: the format step runs at low effort. Thinking shares the 32,000-token answer limit with the
    // text, and at high effort it used most of it, so the strategy JSON came back cut off part-way (22 Dec 2026:
    // the reply ended after about 17,000 characters). The research is already done; this step only writes it out.
    const convertOpts = { ...opts, maxUses: 1, effort: 'low' };
    for (let attempt = 1; attempt <= 2 && !ai; attempt++) {
      if (signal?.aborted) throw new Error('Stopped by user');
      onProgress?.(`Turning the research into the strategy format (attempt ${attempt})`, 80);
      const convert = await callClaude(convertSystem, convertMessages, signal, convertOpts);
      try {
        ai = parseLabJson(convert.text).value;
      } catch (e: any) {
        lastErr = convert.stopReason === 'max_tokens' ? new Error(`the reply was cut off at the length limit; ${e?.message}`) : e;
      }
    }
    if (!ai) {
      // The research stays saved (the costly step, reused on the next build), but the unreadable format answer
      // is dropped: kept, Build again would get the same broken answer back from the saved steps and fail at
      // once without asking Claude again. Same key as callClaude's saved step (lib/anthropic.ts).
      const scope = replayScope()?.scope;
      if (scope) {
        const hash = requestHash({ systemPrompt: convertSystem, userMessages: convertMessages, rest: convertOpts });
        await prisma.ai_replay.deleteMany({ where: { scope, hash } }).catch(() => {});
      }
      throw new Error(`Claude finished the research but did not return the strategy in the required format (${lastErr?.message}). Build again to retry.`);
    }
  }

  onProgress?.('Filling numbers from data and validating', 85);
  const plan = dropZohoPlan(await buildPlan(ai, { ...inputs, lastMonth: { ...inputs.lastMonth, Signal: { organicLeads: null } } }, period, window));
  // Same "already used" list production checks against (read only).
  const used = new Set((await prisma.strategy_keywords.findMany({ select: { keyword_key: true } })).map((k) => k.keyword_key));
  for (const d of await prisma.drafts.findMany({ where: { status: 'published' }, select: { keyword: { select: { keyword: true } } } })) if (d.keyword?.keyword) used.add(keywordKey(d.keyword.keyword));
  const validation = validatePlan(plan, { usedKeywords: used, focusServices: inputs.focusServices });

  // Which source answered, for the lab card (the same checks production makes, with the clone in SERPHouse's place).
  const a = snapshot?.analysis || {};
  const sources = {
    seRanking: { rankings: (rankings || []).length, aiVisibility: Boolean(inputs.aiVisibility), backlinkGap: (inputs.backlinkGap || []).length },
    searchConsole: { ok: !a.errors?.searchConsoleBase, error: a.errors?.searchConsoleBase || snapshot?.searchConsoleError || null },
    ga4: { ok: !snapshot?.ga4Error, error: snapshot?.ga4Error || null },
    serpClone: { fromSaved: serpSeen.saved, searched: serpSeen.live, failed: serpSeen.missing, errors: serpSeen.errors },
    competitors: inputs.competitors || [],
  };
  const cost = Number((await prisma.ai_usage.aggregate({ _sum: { cost_usd: true }, where: { feature: FEATURE, ...(lastUsage ? { id: { gt: lastUsage.id } } : {}) } }).catch(() => null))?._sum?.cost_usd || 0);
  const result = {
    startedAt,
    builtAt: new Date().toISOString(),
    period,
    window,
    plan,
    validation,
    costUsd: Math.round(cost * 100) / 100,
    model: STRATEGY_MODEL(),
    missing: inputs.missing || [],
    sources,
  };
  await kvSet(keyFor(window.start), result);
  await kvSet(inputsKeyFor(window.start), inputs);
  onProgress?.('Done', 100);
  return result;
}
