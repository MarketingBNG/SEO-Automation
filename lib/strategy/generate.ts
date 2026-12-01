// @ts-nocheck -- the AI output is untyped JSON; every field is checked and rebuilt in code below.
// Monthly strategy generator. Claude does deep research (web search, no credit cap) and judgment;
// code fills every number from real dashboard data, computes the priority score, and validates.
import prisma from '../prisma';
import * as activity from '../activity';
import * as settings from '../settings';
import { goalBlock, normalizePillar } from '../goal';
import { callClaude } from '../anthropic';
import { gatherStrategyInputs, keywordData } from './inputs';
import {
  CORE_OBJECTIVE, SAFEGUARDS, SAFE_BACKLINK_METHODS, CHANNELS, priorityScore, validatePlan, keywordKey, metric, strategyWindow, windowOf,
  DEFAULT_DIRECTORIES_PER_DAY,
  STRATEGY_DAYS,
} from './core';
import { publicSite } from '../siteConnector';
import { guideForPrompt } from '../channelGuide';

// The strongest model available, at maximum effort, for strategy research. Override in Vercel.
const STRATEGY_MODEL = () => process.env.STRATEGY_MODEL || process.env.ANTHROPIC_MODEL || 'claude-opus-5-5';
const STRATEGY_SEARCHES = () => Number(process.env.STRATEGY_MAX_SEARCHES) || 80;

function systemPrompt(siteUrl: string) {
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
service, comparisons, costs, "how to choose", with a clear path to the service page). Organic leads
and clients from Zoho CRM measure Conversion; use them when the data has them.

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
  visibility, Zoho leads) before choosing. In summary.reasoning.evidence give 4-8 data points, each as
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

// Reads the strategy JSON from Claude's reply: between the markers, in a ```json fence, or the
// outermost {...} block, in that order.
export function parseJson(text: string) {
  const tries: string[] = [];
  const m = text.match(/===JSON===([\s\S]*?)(?:===END===|$)/);
  if (m) tries.push(m[1]);
  const f = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (f) tries.push(f[1]);
  const a = text.indexOf('{');
  const b = text.lastIndexOf('}');
  if (a >= 0 && b > a) tries.push(text.slice(a, b + 1));
  let lastErr: any = new Error('No JSON found in the reply');
  for (const t of tries) {
    try {
      const v = JSON.parse(t.trim().replace(/^```(?:json)?/, '').replace(/```$/, '').trim());
      if (v && typeof v === 'object') return v;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

const TAGS = (t) => (Array.isArray(t) ? t.filter((x) => CHANNELS.includes(x)) : []);
const noDash = (v) => (typeof v === 'string' ? v.replace(/\u2014/g, ', ').replace(/\u2013/g, '-') : v);
function scrub(o) {
  if (Array.isArray(o)) return o.map(scrub);
  if (o && typeof o === 'object') return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, scrub(v)]));
  return noDash(o);
}

// Publish slots inside the strategy window: the given weekdays at the given IST time, in UTC text.
// Slots earlier than `notBefore` (default: 48 hours from now, so a blog can be drafted, fact-checked
// and reviewed first) are skipped.
export function calendarSlots(window: any, days: string[], timeIst: string, count: number, notBefore = new Date(Date.now() + 48 * 3600000)) {
  const w = typeof window === 'string' || !window?.start ? windowOf(window) : window;
  const start = new Date(`${w.start}T00:00:00Z`);
  const end = new Date(`${w.end}T00:00:00Z`);
  const [h, m] = String(timeIst || '10:00').split(':').map(Number);
  const wanted = new Set(days.map((d) => d.slice(0, 3).toLowerCase()));
  const out: string[] = [];
  for (let d = new Date(start); d <= end && out.length < count; d.setUTCDate(d.getUTCDate() + 1)) {
    const name = d.toLocaleString('en-US', { weekday: 'short', timeZone: 'UTC' }).toLowerCase();
    if (!wanted.has(name)) continue;
    const utc = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, m) - 330 * 60000); // IST is UTC+5:30
    if (utc < notBefore) continue;
    out.push(utc.toISOString().slice(0, 19).replace('T', ' '));
  }
  return out;
}

// Turns the AI's choices plus real data into the stored 11-section plan.
// What runs automatically after approval (Section 7). Kept here so an update can refresh it.
export const AUTOMATION = [
  { platform: 'Claude API', what: 'Writes each blog with deep research, then fact-checks and corrects it against official sources until two checks in a row are clean', when: '2 days before each slot, again when review opens and after any edit' },
  { platform: 'Dashboard', what: 'Opens the 48-hour review: a manager approves or rejects with feedback (a rejected blog is rewritten and comes back with a note on what changed); if nobody rejects it, it publishes automatically under a partner\'s name with a cover image', when: '48 hours before each publish slot' },
  { platform: 'Website (dashboard connector)', what: 'Publishes the reviewed or auto-approved blog with FAQ schema', when: 'At each publish slot' },
  { platform: 'Bing IndexNow', what: 'Submits each new or updated URL', when: 'Right after publishing' },
  { platform: 'Google Search Console', what: 'Sitemap resubmitted so Google recrawls the new URL', when: 'Right after publishing' },
  { platform: 'SE Ranking', what: 'Adds the main keyword to rank tracking; daily rank check with 5+ drop alert', when: 'After publishing; daily' },
  { platform: 'Website (dashboard connector)', what: 'Adds internal links from 2 to 3 older related posts', when: 'Right after publishing' },
  { platform: 'Surfer', what: 'Content score check (75+ required)', when: 'Before each publish' },
  { platform: 'SERPHouse', what: 'Featured snippet, PAA and AI Overview checks', when: 'Weekly plan vs actual' },
  { platform: 'SE Ranking AI Search and AI Results Tracker', what: 'ChatGPT, Perplexity, Gemini, AI Overviews and AI Mode mentions and links', when: 'Each strategy run and weekly plan vs actual' },
  { platform: 'Screaming Frog', what: 'Crawl upload parsed into Section 8 fixes', when: 'On each upload (required before approval)' },
  { platform: 'Website (dashboard connector)', what: 'Applies the ticked Section 8 fixes on blog posts (SEO titles, meta descriptions, broken links, FAQs for thin pages), saving the old value for undo; 301 redirects and pages are listed for a developer', when: 'A few per run after approval' },
  { platform: 'Smartlead', what: 'Each backlink target is added as a lead to the outreach campaign with a personalised opening line; Smartlead sends the emails and follow-ups', when: 'Daily, up to 5 leads, from each task send date' },
  { platform: 'SE Ranking', what: 'Competitors found from Google results for our keywords; backlink gap built from them; new links verified', when: 'Each strategy run or update; daily link check' },
];

export async function buildPlan(ai, inputs, period, window = windowOf(period)) {
  ai = scrub(ai);
  const rankBy = new Map((inputs.rankings || []).map((r) => [keywordKey(r.keyword), r]));

  const keywords = [];
  for (const k of ai.keywords || []) {
    const r = rankBy.get(keywordKey(k.keyword));
    const d = r ? { volumeUs: null, volumeIndia: null, difficulty: null } : await keywordData(k.keyword);
    const row = {
      keyword: k.keyword,
      intent: k.intent,
      volumeUs: metric(d.volumeUs ?? (r?.volume || null), 'SE Ranking', 'current monthly average', 'US volume'),
      volumeIndia: metric(d.volumeIndia, 'SE Ranking', 'current monthly average', 'India volume'),
      difficulty: metric(d.difficulty, 'SE Ranking', 'current', 'difficulty'),
      currentPosition: metric(r?.position > 0 ? r.position : null, 'SE Ranking', r?.date || inputs.gatheredAt, 'current position'),
      serpFeature: k.serpFeature,
      tags: TAGS(k.tags),
      pillar: normalizePillar(k.pillar),
      businessValue: Math.max(0, Math.min(5, Number(k.businessValue) || 0)),
      blogTitle: k.blogTitle,
      newOrRefresh: k.newOrRefresh === 'refresh' ? 'refresh' : 'new',
      refreshUrl: k.refreshUrl || '',
      focusService: k.focusService || '',
      cluster: k.cluster || '',
    };
    row.score = priorityScore({
      businessValue: row.businessValue,
      volumeUs: row.volumeUs.value,
      volumeIndia: row.volumeIndia.value,
      difficulty: row.difficulty.value,
      currentPosition: row.currentPosition.value,
    });
    keywords.push(row);
  }
  keywords.sort((a, b) => b.score - a.score);

  const days = (ai.blogPlan?.postingDays?.length ? ai.blogPlan.postingDays : String((await settings.get('posting_days')) || 'Tue,Thu').split(','))
    .map((s) => s.trim())
    .filter(Boolean);
  const time = (await settings.get('posting_time_ist')) || '10:00';
  const cal = ai.blogPlan?.calendar || [];
  const slots = calendarSlots(window, days, time, cal.length);
  const calendar = cal.slice(0, slots.length).map((b, i) => ({
    publishDate: slots[i],
    title: b.title,
    mainKeyword: b.mainKeyword,
    cluster: b.cluster || '',
    tags: TAGS(b.tags),
    pillar: normalizePillar(b.pillar),
    focusService: b.focusService || '',
    refreshUrl: b.refreshUrl || '',
    reviewDeadline: slots[i],
    reviewOpens: new Date(Date.parse(slots[i].replace(' ', 'T') + 'Z') - 24 * 3600000).toISOString().slice(0, 19).replace('T', ' '),
    status: 'planned',
  }));

  // Backlink send dates spread across weekdays of the month.
  const sendSlots = calendarSlots(window, ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], '11:00', 40, new Date(0));
  const backlinks = (ai.backlinks || []).map((b, i) => ({
    targetSite: b.targetSite,
    method: b.method,
    ourPage: b.ourPage,
    sendDate: (sendSlots[i % Math.max(1, sendSlots.length)] || '').slice(0, 10),
    status: 'planned',
    tags: TAGS(b.tags),
  }));

  // Section 8: refresh triggers computed in code from the data.
  const refreshes = [];
  for (const r of inputs.rankings || []) {
    if (r.previousPosition > 0 && r.position > 0 && r.position - r.previousPosition >= 3)
      refreshes.push({ page: r.keyword, trigger: `Dropped ${r.position - r.previousPosition} positions (${r.previousPosition} to ${r.position})`, source: `SE Ranking, ${r.date}`, tags: ['SEO'] });
    else if (r.position >= 11 && r.position <= 20)
      refreshes.push({ page: r.keyword, trigger: `Stuck at position ${r.position} (11 to 20)`, source: `SE Ranking, ${r.date}`, tags: ['SEO'] });
  }
  const a = inputs.snapshot?.analysis || {};
  for (const s of a.strikingDistance?.clickProblems || []) {
    if (s.impressions >= 500 && s.ctr < 2)
      refreshes.push({ page: s.page, trigger: `High impressions (${s.impressions}), low CTR (${s.ctr}%) for "${s.query}"`, source: `Search Console, last ${s.windowDays} days`, tags: ['SEO', 'AEO'] });
  }
  for (const g of a.regulatoryRefresh || []) refreshes.push({ page: g.url || g.page, trigger: 'Changed tax rule (Income-tax Act 2025 wording)', source: 'Website content scan', tags: ['SEO', 'AEO', 'GEO'] });

  const L = inputs.lastMonth;
  const t = ai.targets || {};
  const tg = (channel, kpi, last, target) => ({ channel, kpi, lastMonth: last, target: target === undefined || target === null ? null : Number(target) });
  const targets = [
    tg('SEO', 'Clicks', L.SEO.clicks, t.SEO?.clicks),
    tg('SEO', 'Impressions', L.SEO.impressions, t.SEO?.impressions),
    tg('SEO', 'Top 3 keywords', L.SEO.top3, t.SEO?.top3),
    tg('SEO', 'Top 10 keywords', L.SEO.top10, t.SEO?.top10),
    tg('SEO', 'Referring domains', L.SEO.referringDomains, t.SEO?.referringDomains),
    tg('AEO', 'Featured snippets', L.AEO.featuredSnippets, t.AEO?.featuredSnippets),
    tg('AEO', 'PAA appearances', L.AEO.paa, t.AEO?.paa),
    tg('AEO', 'AI Overview citations', L.AEO.aiOverview, t.AEO?.aiOverview),
    tg('GEO', 'AI chat mentions', L.GEO.aiMentions, t.GEO?.aiMentions),
    tg('GEO', 'AI chat answers linking to us', L.GEO.aiLinks, t.GEO?.aiLinks),
    ...(L.SXO
      ? [
          tg('SXO', 'Engagement rate of search visits (%)', L.SXO.engagementRate, t.SXO?.engagementRate),
          tg('SXO', 'Conversion rate of search visits (%)', L.SXO.conversionRate, t.SXO?.conversionRate),
          tg('SXO', 'Engagement time per search visit (seconds)', L.SXO.engagementTime, t.SXO?.engagementTime),
        ]
      : []),
    { channel: 'Signal', kpi: 'Organic leads (Zoho CRM)', lastMonth: L.Signal.organicLeads, target: null },
  ];

  const crawl = inputs.crawl;
  return {
    schema: 3, // 3: SXO is a channel (targets, tags, required work)
    period,
    startDate: window.start,
    endDate: window.end,
    coreObjective: CORE_OBJECTIVE,
    lastMonthTrend: inputs.lastMonthTrend,
    trendSources: inputs.trendSources,
    reportRange: inputs.reportRange,
    dataMissing: inputs.missing,
    summary: {
      month: period,
      focus: ai.summary?.focus || '',
      pillars: ai.summary?.pillars && typeof ai.summary.pillars === 'object' ? ai.summary.pillars : {},
      strategyType: ai.summary?.strategyType || '',
      whyThisType: ai.summary?.whyThisType || '',
      declineNotes: ai.summary?.declineNotes || {},
      reasoning: {
        whyThisStrategy: String(ai.summary?.reasoning?.whyThisStrategy || ''),
        evidence: (Array.isArray(ai.summary?.reasoning?.evidence) ? ai.summary.reasoning.evidence : []).map(String).slice(0, 12),
        changesFromLastMonth: (Array.isArray(ai.summary?.reasoning?.changesFromLastMonth) ? ai.summary.reasoning.changesFromLastMonth : []).slice(0, 15).map((c) => ({ change: String(c?.change || ''), why: String(c?.why || ''), effect: String(c?.effect || '') })),
      },
    },
    sxo: { items: (ai.sxo?.items || []).slice(0, 15).map((x) => ({ page: String(x?.page || ''), signal: String(x?.signal || ''), problem: String(x?.problem || ''), fix: String(x?.fix || ''), expectedEffect: String(x?.expectedEffect || ''), owner: String(x?.owner || ''), tags: TAGS(x?.tags).length ? TAGS(x?.tags) : ['SXO'] })) },
    teamChangesReview: (Array.isArray(ai.teamChangesReview) ? ai.teamChangesReview : []).slice(0, 30).map((r) => ({ when: String(r?.when || ''), who: String(r?.who || ''), change: String(r?.change || ''), verdict: ['good', 'partly right', 'risky'].includes(String(r?.verdict)) ? String(r.verdict) : 'partly right', why: String(r?.why || ''), effect: String(r?.effect || ''), lesson: String(r?.lesson || '') })),
    lessons: (Array.isArray(ai.lessons) ? ai.lessons : []).map(String).filter((l) => l.length > 15).slice(0, 8),
    upcomingContent: (Array.isArray(ai.upcomingContent) ? ai.upcomingContent : []).slice(0, 10).map((u) => ({ title: String(u?.title || ''), mainKeyword: String(u?.mainKeyword || ''), suggestedMonth: String(u?.suggestedMonth || ''), why: String(u?.why || '') })),
    included: (ai.included || []).map((x) => ({ item: x.item, tags: TAGS(x.tags) })),
    keywords,
    blogPlan: {
      newCount: calendar.filter((b) => !b.refreshUrl).length,
      refreshCount: calendar.filter((b) => b.refreshUrl).length,
      postingDays: days,
      postingTime: `${time} IST`,
      calendar,
    },
    aeoGeo: { items: (ai.aeoGeo?.items || []).map((x) => ({ ...x, tags: TAGS(x.tags) })) },
    backlinks,
    automation: AUTOMATION,
    technical: {
      crawl: crawl ? { uploadedAt: crawl.uploadedAt, uploadedBy: crawl.uploadedBy, totalUrls: crawl.totalUrls } : null,
      fixes: [...(crawl ? technicalFixesFromCrawl(crawl) : []), ...(ai.technical?.fixes || []).map((f) => ({ ...f, tags: TAGS(f.tags), fromAi: true }))],
      refreshes: refreshes.slice(0, 40),
    },
    targets,
    directories: { perDay: DEFAULT_DIRECTORIES_PER_DAY, perMonth: DEFAULT_DIRECTORIES_PER_DAY * STRATEGY_DAYS },
    safeguards: SAFEGUARDS,
  };
}

// Section 8 only, rebuilt from a new crawl without another AI run.
export function technicalFixesFromCrawl(crawl) {
  const fixes = [];
  for (const p of crawl?.problems || []) {
    for (const issue of p.issues || []) {
      const fix = /status code/.test(issue) ? 'Fix or 301 redirect the URL and update links pointing to it'
        : /Missing title/.test(issue) ? 'Write a unique title under 60 characters'
        : /Duplicate title/.test(issue) ? 'Make the title unique to this page'
        : /meta/.test(issue) ? 'Write a meta description under 160 characters'
        : /Thin/.test(issue) ? 'Expand with a direct answer, FAQ and examples, or merge into a stronger page'
        : 'Review';
      fixes.push({ url: p.url, issue, fix, tags: /Thin/.test(issue) ? ['SEO', 'AEO'] : ['SEO'] });
    }
  }
  for (const l of crawl?.linkIssues || []) fixes.push({ url: l.source, issue: `Broken link to ${l.target} (${l.status})`, fix: 'Replace or remove the broken link', tags: ['SEO'] });
  return fixes.slice(0, 80);
}

// rowId: an existing 'generating' row (background job) to fill in instead of creating a new one.
// window: the 30 days the strategy covers (default: starting today).
// checkpoint: awaited between steps; it pauses (waits) or stops (throws) the run when asked.
export async function generateStrategy({ window = strategyWindow(), actor = 'Monthly auto-run', onProgress, signal, rowId, checkpoint = async () => {} }: any = {}) {
  const period = window.label;
  const siteUrl = publicSite();
  await checkpoint();
  onProgress?.('Collecting real data from every connected tool', 3);
  const inputs = await gatherStrategyInputs({
    onStep: async (l, f) => {
      onProgress?.(l, Math.round(3 + 40 * f));
      await checkpoint();
    },
  });

  await checkpoint();
  onProgress?.('Deep research and writing the strategy (the longest step, several minutes)', 45);
  const { snapshot, rankings, ...rest } = inputs;
  // The request is frozen for the run (lib/aiReplay.ts frozenInput): a strategy resumed after a pause,
  // a restart or on another day sends the same request, so its saved research answer is reused.
  const { frozenInput } = await import('../aiReplay');
  const request = await frozenInput('strategy-request', async () => {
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
    const { lessonsBlock } = await import('../lessons');
    return {
      system: systemPrompt(siteUrl) + (await lessonsBlock()) + (await import('../agentMemory').then(async (m) => { const r = await m.recall('strategy', { limit: 20, kinds: ['lesson', 'mistake', 'preference'] }); return r ? `\n\nWHAT EARLIER STRATEGIES LEARNED (follow it where the data still supports it):\n${r}` : ''; }).catch(() => '')),
      messages: [{ role: 'user', content: `Build the strategy for the 30 days from ${window.start} to ${window.end} (${period}). Targets are for these 30 days. Data (JSON):\n${JSON.stringify(payload).slice(0, 180000)}` }],
    };
  });
  const messages = request.messages;
  const opts = { maxUses: STRATEGY_SEARCHES(), effort: 'max', model: STRATEGY_MODEL(), feature: 'strategy' };
  const { text } = await callClaude(request.system, messages, signal, opts);
  let ai;
  try {
    ai = parseJson(text);
  } catch {
    // The research is done but the reply was not readable JSON (for example cut off or written as
    // prose). Keep the research and only ask for it to be written out as JSON, without new web
    // searches, so the research credits are not spent again. Up to two attempts.
    let lastErr: any;
    for (let attempt = 1; attempt <= 2 && !ai; attempt++) {
      await checkpoint();
      onProgress?.(`Turning the research into the strategy format (attempt ${attempt})`, 80);
      const convert = await callClaude(
        systemPrompt(siteUrl),
        [
          {
            role: 'user',
            content: `${messages[0].content}\n\nYOUR RESEARCH NOTES FROM THE PREVIOUS STEP (use them, do not research again):\n${text.slice(-120000)}\n\nNow return ONLY the strategy as valid JSON between ===JSON=== and ===END===, in the exact shape from the instructions. No other text.`,
          },
        ],
        signal,
        { ...opts, maxUses: 1, effort: 'high' }
      );
      try {
        ai = parseJson(convert.text);
      } catch (e) {
        lastErr = e;
      }
    }
    if (!ai) throw new Error(`Claude finished the research but did not return the strategy in the required format (${lastErr?.message}). Click Generate to try again.`);
  }

  await checkpoint();
  onProgress?.('Filling numbers from data and validating', 85);
  const plan = await buildPlan(ai, inputs, period, window);
  const used = new Set((await prisma.strategy_keywords.findMany({ select: { keyword_key: true } })).map((k) => k.keyword_key));
  for (const d of await prisma.drafts.findMany({ where: { status: 'published' }, select: { keyword: { select: { keyword: true } } } })) if (d.keyword?.keyword) used.add(keywordKey(d.keyword.keyword));
  const validation = validatePlan(plan, { usedKeywords: used, focusServices: inputs.focusServices });

  // Older strategies for the same month that were never approved are replaced by this one.
  await prisma.seo_strategies.updateMany({ where: { period, status: { in: ['pending_review'] }, ...(rowId ? { id: { not: rowId } } : {}) }, data: { status: 'superseded' } });
  const data = {
    period,
    start_date: window.start,
    end_date: window.end,
    summary: plan.summary.focus,
    plan_json: JSON.stringify(plan),
    validation: JSON.stringify(validation),
    data_snapshot: JSON.stringify(snapshot || {}),
    status: 'pending_review',
    version: 1,
    progress_stage: 'Done',
    progress_percent: 100,
    error: null,
  };
  const row = rowId ? await prisma.seo_strategies.update({ where: { id: rowId }, data }) : await prisma.seo_strategies.create({ data });
  await activity.log('strategy.generated', { entityType: 'seo_strategy', entityId: row.id, details: `${period}: ${validation.errors.length} validation error(s)`, actor });
  // What this run learned (from the data and the team's changes) is kept for the next strategies.
  const { remember } = await import('../agentMemory');
  for (const l of plan.lessons || []) await remember({ agent: 'strategy', kind: 'lesson', title: l.slice(0, 150), body: l, source: 'strategy', sourceRef: `strategy:${row.id}` }).catch(() => {});
  onProgress?.('Done', 100);
  return row.id;
}
