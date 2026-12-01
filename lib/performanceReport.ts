// @ts-nocheck -- PORT NOTE: ported 1:1 from untyped JS; type checking disabled for this file only (logic unchanged).
import prisma from './prisma';
import { sqlNowOffset } from './time';
import * as questionBankMod from './questionBank';
import { querySearchAnalytics, googleAuth } from './searchConsole';
import { eventsAffecting } from './seoCalendar';
import { livePosts } from './site';
import { listSites, getSiteRankings, oneRowPerKeyword } from './seranking';
// Performance of the site in three lenses, computed in code from Search Console, GA4, the website,
// SE Ranking, the crawl and the latest strategy run. No AI calls, so it is free and always exact.
//   SEO: rankings and organic traffic (classic blue links).
//   AEO: answer engines: question searches, People Also Ask, FAQ coverage.
//   GEO: generative AI: visits from AI assistants, AI Overview citations, content freshness.


const DAY = 24 * 60 * 60 * 1000;
const BRAND = /usa? ?-?india ?-?cfo|usaindia/i;
const QUESTION = /^(how|what|why|when|where|which|who|can|could|does|do|did|is|are|was|were|will|should|would|need)\b|\?$/i;
const AI_SOURCE = 'chatgpt\\.com|chat\\.openai\\.com|openai|perplexity|gemini\\.google|copilot|edgeservices\\.bing\\.com|claude\\.ai';

const iso = (d) => new Date(d).toISOString().slice(0, 10);
const addDays = (dateStr, n) => iso(Date.parse(`${dateStr}T00:00:00Z`) + n * DAY);
const round = (n, d = 1) => (typeof n === 'number' && Number.isFinite(n) ? Math.round(n * 10 ** d) / 10 ** d : null);
const pct = (now, before) => (before ? round(((now - before) / before) * 100) : null);

function windows(days) {
  const end = iso(Date.now() - 2 * DAY); // the latest ~48 hours of Search Console data are incomplete
  const curStart = addDays(end, -(days - 1));
  const prevEnd = addDays(curStart, -1);
  const prevStart = addDays(prevEnd, -(days - 1));
  const weeks = Math.max(12, Math.ceil((days * 2) / 7));
  const seriesStart = addDays(end, -(weeks * 7 - 1));
  return { end, current: { startDate: curStart, endDate: end }, previous: { startDate: prevStart, endDate: prevEnd }, weeks, seriesStart };
}

// Weekly buckets ending on `end`, oldest first.
function weekBuckets(end, weeks) {
  const out: any[] = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const e = addDays(end, -i * 7);
    out.push({ start: addDays(e, -6), end: e });
  }
  return out;
}

const inRange = (date, r) => date >= r.startDate && date <= r.endDate;

function bucketSum(rows, buckets, pick) {
  return buckets.map((b) => rows.reduce((s, r) => (r.date >= b.start && r.date <= b.end ? s + pick(r) : s), 0));
}

function sumRange(rows, range, pick) {
  return rows.reduce((s, r) => (inRange(r.date, range) ? s + pick(r) : s), 0);
}

function kpi(label, now, before, opts = {}) {
  return { label, now: round(now, opts.digits ?? 0), before: round(before, opts.digits ?? 0), changePct: now == null || before == null ? null : pct(now, before), unit: opts.unit || '', lowerIsBetter: Boolean(opts.lowerIsBetter), note: opts.note || '' };
}

// traffic light from a % change (or a points change for position)
function light(change, { good = 5, bad = -10, invert = false }: any = {}) {
  if (change === null || change === undefined) return 'unknown';
  const c = invert ? -change : change;
  return c >= good ? 'good' : c <= bad ? 'bad' : 'watch';
}

async function ga4Report(body) {
  const propertyId = process.env.GA4_PROPERTY_ID;
  if (!propertyId) throw new Error('GA4_PROPERTY_ID is not set');
  const client = await googleAuth(['https://www.googleapis.com/auth/analytics.readonly']).getClient();
  const token = (await client.getAccessToken()).token;
  const call = () => fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`, {
    signal: AbortSignal.timeout(60000),
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  // A dropped connection ("fetch failed") is tried once more; the error then names the real cause.
  const res = await call().catch(async () => {
    await new Promise((r) => setTimeout(r, 2000));
    return call().catch((e: any) => { throw new Error(`GA4 could not be reached: ${e?.cause?.code || e?.cause?.message || e?.message || e}`); });
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`GA4: ${json.error?.message || res.status}`);
  return json.rows || [];
}
const gaDate = (v) => `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`;

// The website's live posts with their text (FAQ and freshness counts).
async function sitePosts() {
  // At most 25 s on post texts per report; the rest come from the cache on the next load.
  // The whole website read gets at most 30 s: when the site is slow or refusing (429), the report shows
  // everything else at once and says the website data is missing, instead of waiting out retries.
  return Promise.race([
    livePosts({ full: true, budgetMs: 25000 }),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('The website did not answer within 30 s (it may be rate-limiting the dashboard: 429). Shown without website data.')), 30000)),
  ]);
}

function contentStats(posts) {
  const now = Date.now();
  const withFaq = posts.filter((p) => /<h[2-4][^>]*>(?:\s|<[^>]+>)*(FAQ|Frequently Asked Questions)/i.test(p.content || '')).length;
  const fresh90 = posts.filter((p) => now - Date.parse(p.modified) <= 90 * DAY).length;
  const fresh365 = posts.filter((p) => now - Date.parse(p.modified) <= 365 * DAY).length;
  const stale = posts.filter((p) => now - Date.parse(p.modified) > 730 * DAY).length;
  return { posts: posts.length, withFaq, faqPct: posts.length ? round((withFaq / posts.length) * 100) : null, fresh90, fresh90Pct: posts.length ? round((fresh90 / posts.length) * 100) : null, fresh365, stale2y: stale };
}

async function gatherPerformance(days = 28) {
  const w = windows(days);
  const buckets = weekBuckets(w.end, w.weeks);
  // Full dates (YYYY-MM-DD, each week's first day): the charts show them as '12 Sep' and the week as
  // '12 Sep - 18 Sep 2026', so the day a number changed is easy to read.
  const labels = buckets.map((b) => b.start);
  const errors: any = {};
  const safe = async (name, fn) => {
    try {
      return await fn();
    } catch (e: any) {
      errors[name] = e.message;
      return null;
    }
  };

  const range = { startDate: w.seriesStart, endDate: w.end };
  const [daily, qRows, pageCur, pagePrev, gaOrganic, gaAi, posts, gaLanding, clarity] = await Promise.all([
    safe('searchConsole', () => querySearchAnalytics({ ...range, dimensions: ['date'], rowLimit: 25000 })),
    safe('searchConsoleQueries', () => querySearchAnalytics({ ...range, dimensions: ['date', 'query'], rowLimit: 25000 })),
    safe('pages', () => querySearchAnalytics({ ...w.current, dimensions: ['page'], rowLimit: 500 })),
    safe('pagesBefore', () => querySearchAnalytics({ ...w.previous, dimensions: ['page'], rowLimit: 500 })),
    safe('ga4Organic', () =>
      ga4Report({
        dateRanges: [{ startDate: w.seriesStart, endDate: w.end }],
        dimensions: [{ name: 'date' }],
        // engagedSessions and userEngagementDuration feed the SXO view (engagement of search visits).
        metrics: [{ name: 'sessions' }, { name: 'conversions' }, { name: 'engagedSessions' }, { name: 'userEngagementDuration' }],
        dimensionFilter: { filter: { fieldName: 'sessionDefaultChannelGroup', stringFilter: { value: 'Organic Search' } } },
        limit: 1000,
      })
    ),
    safe('ga4Ai', () =>
      ga4Report({
        dateRanges: [{ startDate: w.seriesStart, endDate: w.end }],
        dimensions: [{ name: 'date' }, { name: 'sessionSource' }],
        metrics: [{ name: 'sessions' }, { name: 'conversions' }],
        dimensionFilter: { filter: { fieldName: 'sessionSource', stringFilter: { matchType: 'PARTIAL_REGEXP', value: AI_SOURCE, caseSensitive: false } } },
        limit: 5000,
      })
    ),
    safe('website', sitePosts),
    // SXO: search landing pages this period, with engagement and conversions.
    safe('ga4Landing', () =>
      ga4Report({
        dateRanges: [{ startDate: w.current.startDate, endDate: w.current.endDate }],
        dimensions: [{ name: 'landingPage' }],
        metrics: [{ name: 'sessions' }, { name: 'engagedSessions' }, { name: 'userEngagementDuration' }, { name: 'conversions' }],
        dimensionFilter: { filter: { fieldName: 'sessionDefaultChannelGroup', stringFilter: { value: 'Organic Search' } } },
        orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
        limit: 50,
      })
    ),
    safe('clarity', clarityInsights),
  ]);

  const dayRows = (daily || []).map((r) => ({ date: r.keys[0], clicks: r.clicks, impressions: r.impressions, position: r.position }));
  const qs = (qRows || []).map((r) => ({ date: r.keys[0], query: r.keys[1], clicks: r.clicks, impressions: r.impressions, position: r.position }));
  const organic = (gaOrganic || []).map((r) => ({ date: gaDate(r.dimensionValues[0].value), sessions: Number(r.metricValues[0].value), conversions: Number(r.metricValues[1].value), engaged: Number(r.metricValues[2]?.value || 0), engagementSec: Number(r.metricValues[3]?.value || 0) }));
  const ai = (gaAi || []).map((r) => ({ date: gaDate(r.dimensionValues[0].value), source: r.dimensionValues[1].value, sessions: Number(r.metricValues[0].value), conversions: Number(r.metricValues[1].value) }));

  // ---------- SEO ----------
  const brandRows = qs.filter((r) => BRAND.test(r.query));
  const questionRows = qs.filter((r) => !BRAND.test(r.query) && QUESTION.test(r.query.trim()));
  const posW = (rows, range) => {
    const sel = rows.filter((r) => inRange(r.date, range));
    const impr = sel.reduce((s, r) => s + r.impressions, 0);
    return impr ? sel.reduce((s, r) => s + r.position * r.impressions, 0) / impr : null;
  };
  const clicksNow = sumRange(dayRows, w.current, (r) => r.clicks);
  const clicksBefore = sumRange(dayRows, w.previous, (r) => r.clicks);
  const imprNow = sumRange(dayRows, w.current, (r) => r.impressions);
  const imprBefore = sumRange(dayRows, w.previous, (r) => r.impressions);
  const brandNow = sumRange(brandRows, w.current, (r) => r.clicks);
  const brandBefore = sumRange(brandRows, w.previous, (r) => r.clicks);
  const posNow = posW(dayRows, w.current);
  const posBefore = posW(dayRows, w.previous);
  const orgSessNow = sumRange(organic, w.current, (r) => r.sessions);
  const orgSessBefore = sumRange(organic, w.previous, (r) => r.sessions);
  const orgConvNow = sumRange(organic, w.current, (r) => r.conversions);
  const orgConvBefore = sumRange(organic, w.previous, (r) => r.conversions);

  const byPage = new Map((pagePrev || []).map((r) => [r.keys[0], r.clicks]));
  const pageDiffs = (pageCur || []).map((r) => ({ page: r.keys[0], clicks: r.clicks, before: byPage.get(r.keys[0]) || 0, change: r.clicks - (byPage.get(r.keys[0]) || 0) }));
  const topPages = [...pageDiffs].sort((a, b) => b.clicks - a.clicks).slice(0, 10);
  const losers = pageDiffs.filter((p) => p.change < 0).sort((a, b) => a.change - b.change).slice(0, 5);
  const gainers = pageDiffs.filter((p) => p.change > 0).sort((a, b) => b.change - a.change).slice(0, 5);

  let tracked: any = null;
  await safe('seRanking', async () => {
    const sites = await listSites();
    if (!sites.length) return;
    const rows = oneRowPerKeyword(await getSiteRankings(sites[0].id));
    const bucket = (p) => (!p ? 'notRanked' : p <= 3 ? 'top3' : p <= 10 ? 'top4to10' : p <= 20 ? 'top11to20' : 'top21to100');
    const distribution = { top3: 0, top4to10: 0, top11to20: 0, top21to100: 0, notRanked: 0 };
    for (const r of rows) distribution[bucket(r.position)]++;
    tracked = { total: rows.length, distribution, top10: distribution.top3 + distribution.top4to10 };
  });
  const crawl = await prisma.technical_crawls.findFirst({ orderBy: { id: 'desc' } });

  const seoClicksChange = pct(clicksNow, clicksBefore);
  const seo = {
    status: light(seoClicksChange),
    kpis: [
      kpi('Google clicks', clicksNow, clicksBefore),
      kpi('Non-branded clicks', clicksNow - brandNow, clicksBefore - brandBefore, { note: 'All clicks minus searches for the brand name' }),
      kpi('Impressions', imprNow, imprBefore, { note: 'Comparable only when both periods start after 28 Apr 2026' }),
      kpi('Click-through rate', imprNow ? (clicksNow / imprNow) * 100 : 0, imprBefore ? (clicksBefore / imprBefore) * 100 : 0, { digits: 2, unit: '%' }),
      // No impressions means no position (null, shown as '-'), not position 0 and a '-100%' gain.
      kpi('Average position', posNow, posBefore, { digits: 1, lowerIsBetter: true }),
      kpi('Organic visits (GA4)', orgSessNow, orgSessBefore),
      kpi('Organic conversions (GA4)', orgConvNow, orgConvBefore),
    ],
    series: {
      labels,
      clicks: bucketSum(dayRows, buckets, (r) => r.clicks),
      nonBrandedClicks: buckets.map((b, i) => bucketSum(dayRows, [b], (r) => r.clicks)[0] - bucketSum(brandRows, [b], (r) => r.clicks)[0]),
      impressions: bucketSum(dayRows, buckets, (r) => r.impressions),
      organicVisits: bucketSum(organic, buckets, (r) => r.sessions),
    },
    topPages,
    gainers,
    losers,
    tracked,
    technical: crawl
      ? { importedAt: crawl.created_at, urls: crawl.total_urls, broken: crawl.broken_count, missingTitles: crawl.missing_title_count, missingMeta: crawl.missing_meta_count, thin: crawl.thin_content_count }
      : null,
  };
  seo.headline = `Google clicks were ${clicksNow} in the last ${days} days, ${seoClicksChange === null ? 'with no earlier period to compare' : `${seoClicksChange >= 0 ? 'up' : 'down'} ${Math.abs(seoClicksChange)}% on the ${days} days before`}. ${tracked ? `${tracked.top10} of ${tracked.total} tracked keywords are in the top 10.` : ''}`.trim();

  // ---------- AEO ----------
  const qClicksNow = sumRange(questionRows, w.current, (r) => r.clicks);
  const qClicksBefore = sumRange(questionRows, w.previous, (r) => r.clicks);
  const qImprNow = sumRange(questionRows, w.current, (r) => r.impressions);
  const qImprBefore = sumRange(questionRows, w.previous, (r) => r.impressions);
  const qNow = new Map();
  for (const r of questionRows.filter((x) => inRange(x.date, w.current))) {
    const e = qNow.get(r.query) || { query: r.query, clicks: 0, impressions: 0, posSum: 0 };
    e.clicks += r.clicks;
    e.impressions += r.impressions;
    e.posSum += r.position * r.impressions;
    qNow.set(r.query, e);
  }
  const topQuestions = [...qNow.values()]
    .map((e) => ({ query: e.query, clicks: e.clicks, impressions: e.impressions, position: round(e.impressions ? e.posSum / e.impressions : 0) }))
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, 10);
  const stats = posts ? contentStats(posts) : null;
  const bank = await questionBankMod.summary(days);
  const drafts = await prisma.drafts.findMany({
    where: { AND: [{ people_also_ask: { not: null } }, { people_also_ask: { not: '[]' } }], created_at: { gte: sqlNowOffset('-90 days') } },
    select: { people_also_ask: true },
  });
  let paaTotal = 0;
  let paaUsed = 0;
  for (const d of drafts) {
    try {
      for (const q of JSON.parse(d.people_also_ask)) {
        paaTotal++;
        if (q.used) paaUsed++;
      }
    } catch {
      /* ignore a malformed row */
    }
  }
  const aeoStatus = qClicksBefore + qClicksNow < 10 ? 'watch' : light(pct(qClicksNow, qClicksBefore));
  const aeo = {
    status: aeoStatus,
    kpis: [
      kpi('Clicks from question searches', qClicksNow, qClicksBefore, { note: 'Searches that ask a question (how, what, can...)' }),
      kpi('Impressions on question searches', qImprNow, qImprBefore),
      kpi('Blog posts with an FAQ', stats?.withFaq ?? 0, stats?.withFaq ?? 0, { note: stats ? `${stats.faqPct}% of ${stats.posts} published posts` : 'Website not reachable' }),
      kpi('Google questions in the question bank', bank.total, bank.total, { note: `${bank.newCount} confirmed new in ${days} days` }),
      kpi('Google questions answered in recent drafts', paaUsed, paaUsed, { note: paaTotal ? `${paaUsed} of ${paaTotal} in drafts from the last 90 days` : 'No recent drafts yet' }),
    ],
    series: {
      labels,
      questionClicks: bucketSum(questionRows, buckets, (r) => r.clicks),
      questionImpressions: bucketSum(questionRows, buckets, (r) => r.impressions),
    },
    topQuestions,
    content: stats,
    questionBank: bank,
    notMeasurable: 'Featured snippet wins and People Also Ask appearances of our pages are not available from any connected tool.',
  };
  aeo.headline = `${qClicksNow} clicks came from question-style searches (${pct(qClicksNow, qClicksBefore) === null ? 'no earlier period' : `${pct(qClicksNow, qClicksBefore) >= 0 ? '+' : ''}${pct(qClicksNow, qClicksBefore)}%`}). ${stats ? `${stats.faqPct}% of published posts have an FAQ.` : ''}`.trim();

  // ---------- GEO ----------
  const aiNow = sumRange(ai, w.current, (r) => r.sessions);
  const aiBefore = sumRange(ai, w.previous, (r) => r.sessions);
  const aiConvNow = sumRange(ai, w.current, (r) => r.conversions);
  const aiConvBefore = sumRange(ai, w.previous, (r) => r.conversions);
  const bySource: any = {};
  for (const r of ai.filter((x) => inRange(x.date, w.current))) bySource[r.source] = (bySource[r.source] || 0) + r.sessions;
  const sources = Object.entries(bySource).map(([source, sessions]) => ({ source, sessions })).sort((a, b) => b.sessions - a.sessions);
  const sourceNames = [...new Set(ai.map((r) => r.source))];
  const strat = await prisma.seo_strategies.findFirst({
    where: { OR: [{ report_json: { not: null } }, { plan_json: { not: null } }], status: { not: 'rejected' } },
    select: { created_at: true, data_snapshot: true },
    orderBy: { id: 'desc' },
  });
  let overview: any = null;
  if (strat) {
    try {
      const a = JSON.parse(strat.data_snapshot).analysis || {};
      if (a.aiVisibilitySummary) overview = { ...a.aiVisibilitySummary, checkedAt: strat.created_at, rows: (a.aiVisibility || []).filter((r) => !r.error) };
    } catch {
      /* ignore an unreadable snapshot */
    }
  }
  const brandChange = pct(brandNow, brandBefore);
  const geoChange = pct(aiNow, aiBefore);
  let geoStatus = light(geoChange, { good: 10, bad: -25 });
  if (aiNow + aiBefore < 10) geoStatus = 'watch';
  if (overview && overview.withAiOverview > 0 && overview.citingUs === 0 && geoStatus === 'good') geoStatus = 'watch';
  const geo = {
    status: geoStatus,
    kpis: [
      kpi('Visits from AI assistants', aiNow, aiBefore, { note: 'ChatGPT, Gemini, Claude, Perplexity, Copilot (GA4)' }),
      kpi('Conversions from AI visits', aiConvNow, aiConvBefore),
      kpi('Brand-name searches (clicks)', brandNow, brandBefore, { note: 'People who search for USAIndiaCFO after seeing it mentioned' }),
      kpi('Posts updated in the last 90 days', stats?.fresh90 ?? 0, stats?.fresh90 ?? 0, { note: stats ? `${stats.fresh90Pct ?? 0}% of posts. AI answers favour recently updated pages` : 'Website not reachable' }),
      kpi('AI Overviews that cite us', overview?.citingUs ?? 0, overview?.citingUs ?? 0, { note: overview ? `of ${overview.withAiOverview} with an AI Overview, ${overview.checked} keywords checked ${String(overview.checkedAt).slice(0, 10)}` : 'Generate a strategy to run this check' }),
    ],
    series: {
      labels,
      aiVisits: bucketSum(ai, buckets, (r) => r.sessions),
      brandClicks: bucketSum(brandRows, buckets, (r) => r.clicks),
      bySource: sourceNames.slice(0, 5).map((s) => ({ source: s, values: bucketSum(ai.filter((r) => r.source === s), buckets, (r) => r.sessions) })),
    },
    sources,
    overview,
    content: stats,
    notMeasurable: 'Mentions inside ChatGPT, Perplexity or Gemini answers that nobody clicks cannot be counted with the connected tools.',
  };
  geo.headline = `${aiNow} visits came from AI assistants (${geoChange === null ? 'no earlier period' : `${geoChange >= 0 ? '+' : ''}${geoChange}%`}). ${overview ? `Google AI Overviews cite us for ${overview.citingUs} of ${overview.withAiOverview} keywords that show one.` : ''}`.trim();


  // ---------- SXO ----------
  // Search experience: what happens after the click (GA4 engagement and conversions of search visits,
  // low click-through pages from Search Console, Clarity frustration signals, mobile Core Web Vitals).
  const engNow = sumRange(organic, w.current, (r) => r.engaged);
  const engBefore = sumRange(organic, w.previous, (r) => r.engaged);
  const secNow = sumRange(organic, w.current, (r) => r.engagementSec);
  const secBefore = sumRange(organic, w.previous, (r) => r.engagementSec);
  const rate = (a, b) => (b ? round((a / b) * 100) : null);
  const engRateNow = rate(engNow, orgSessNow);
  const engRateBefore = rate(engBefore, orgSessBefore);
  const convRateNow = rate(orgConvNow, orgSessNow);
  const convRateBefore = rate(orgConvBefore, orgSessBefore);
  const timeNow = orgSessNow ? round(secNow / orgSessNow, 0) : null;
  const timeBefore = orgSessBefore ? round(secBefore / orgSessBefore, 0) : null;
  const landing = (gaLanding || []).map((r) => {
    const sessions = Number(r.metricValues[0].value);
    return { page: r.dimensionValues[0].value, sessions, engagementRate: sessions ? round((Number(r.metricValues[1].value) / sessions) * 100) : null, avgEngagementSec: sessions ? round(Number(r.metricValues[2].value) / sessions, 0) : null, conversions: Number(r.metricValues[3].value) };
  });
  // Pages read as problems only on a meaningful base (at least 20 search visits this period).
  const lowEngagement = landing.filter((l) => l.sessions >= 20 && engRateNow !== null && l.engagementRate !== null && l.engagementRate < engRateNow * 0.75).sort((a, b) => b.sessions - a.sessions).slice(0, 10);
  const noConversions = landing.filter((l) => l.sessions >= 20 && l.conversions === 0).sort((a, b) => b.sessions - a.sessions).slice(0, 10);
  // Low click-through: on page 1 (position 10 or better), at least 200 impressions, and CTR under half
  // the site's own CTR for this period.
  const siteImpr = (pageCur || []).reduce((n, r) => n + r.impressions, 0);
  const siteCtr = siteImpr ? (pageCur || []).reduce((n, r) => n + r.clicks, 0) / siteImpr : 0;
  const lowCtr = (pageCur || [])
    .filter((r) => r.impressions >= 200 && r.position <= 10 && siteCtr > 0 && r.ctr < siteCtr / 2)
    .map((r) => ({ page: r.keys[0], impressions: r.impressions, clicks: r.clicks, ctr: round(r.ctr * 100, 2), position: round(r.position) }))
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, 10);
  // Clarity: share of sessions with each frustration signal (last few days, as Clarity reports it).
  const clarityRows = clarity
    ? Object.entries(clarity)
        .filter(([, m]: any) => m && m.sessionsWithMetricPercentage !== undefined)
        .map(([name, m]: any) => ({ signal: CLARITY_LABEL[name] || name, sessionsPct: round(Number(m.sessionsWithMetricPercentage)), sessions: Math.round((Number(clarity.Traffic?.totalSessionCount || 0) * Number(m.sessionsWithMetricPercentage || 0)) / 100) }))
    : null;
  let speed: any = null;
  try {
    const snap = await prisma.seo_strategies.findFirst({ where: { data_snapshot: { not: null } }, orderBy: { id: 'desc' }, select: { created_at: true, data_snapshot: true } });
    const ps = snap ? JSON.parse(snap.data_snapshot || '{}').pageSpeed : null;
    if (ps) speed = { checkedAt: String(snap.created_at).slice(0, 10), url: ps.url, score: ps.scores?.performance ?? null, lab: ps.labMetrics || null, field: ps.fieldData || null };
  } catch {
    /* no strategy snapshot yet */
  }
  const engChange = engRateNow !== null && engRateBefore !== null ? round(engRateNow - engRateBefore) : null;
  let sxoStatus = orgSessNow + orgSessBefore < 60 ? 'watch' : engChange === null ? 'unknown' : engChange >= 2 ? 'good' : engChange <= -5 ? 'bad' : 'watch';
  if (sxoStatus === 'good' && (lowEngagement.length >= 5 || noConversions.length >= 8)) sxoStatus = 'watch';
  const sxo: any = {
    status: sxoStatus,
    kpis: [
      kpi('Engagement rate of search visits (%)', engRateNow ?? 0, engRateBefore ?? 0, { note: 'GA4: engaged sessions / sessions, Organic Search. Engaged = over 10 seconds, a key event, or 2+ pages' }),
      kpi('Average engagement time per search visit (seconds)', timeNow ?? 0, timeBefore ?? 0, { note: 'GA4: time the page was in focus' }),
      kpi('Conversion rate of search visits (%)', convRateNow ?? 0, convRateBefore ?? 0, { note: 'GA4: conversions / sessions, Organic Search' }),
      kpi('Pages with search traffic but no conversions', noConversions.length, noConversions.length, { note: 'At least 20 search visits this period' }),
      kpi('Page-1 results that searchers skip (low CTR)', lowCtr.length, lowCtr.length, { note: siteCtr ? `CTR under half the site's ${round(siteCtr * 100, 2)}%` : 'No Search Console page data' }),
    ],
    series: {
      labels,
      engagementRate: buckets.map((b) => {
        const rows = organic.filter((r) => r.date >= b.start && r.date <= b.end);
        const sess = rows.reduce((n, r) => n + r.sessions, 0);
        return sess ? round((rows.reduce((n, r) => n + r.engaged, 0) / sess) * 100) : 0;
      }),
      conversionRate: buckets.map((b) => {
        const rows = organic.filter((r) => r.date >= b.start && r.date <= b.end);
        const sess = rows.reduce((n, r) => n + r.sessions, 0);
        return sess ? round((rows.reduce((n, r) => n + r.conversions, 0) / sess) * 100, 2) : 0;
      }),
    },
    landing: landing.slice(0, 15),
    lowEngagement,
    noConversions,
    lowCtr,
    clarity: clarityRows,
    clarityTotal: clarity?.Traffic?.totalSessionCount ?? null,
    speed,
    notMeasurable: 'Clarity reports only the last few days and is cached for 6 hours (its API allows about 10 calls a day). Page speed comes from the latest strategy run.',
  };
  sxo.headline = `${engRateNow ?? '-'}% of search visits were engaged (${engChange === null ? 'no earlier period' : `${engChange >= 0 ? '+' : ''}${engChange} points`}); ${convRateNow ?? '-'}% converted. ${noConversions.length} page(s) get search traffic but no conversions.`;

  // ---------- Overall ----------
  const rank = { good: 2, watch: 1, bad: 0, unknown: 1 };
  const statuses = [seo.status, aeo.status, geo.status, sxo.status];
  const avg = statuses.reduce((s, x) => s + rank[x], 0) / statuses.length;
  const overallStatus = statuses.includes('bad') && avg < 1 ? 'bad' : avg >= 1.6 ? 'good' : 'watch';
  const overall = {
    status: overallStatus,
    items: [
      { pillar: 'SEO', status: seo.status, headline: seo.headline },
      { pillar: 'AEO', status: aeo.status, headline: aeo.headline },
      { pillar: 'GEO', status: geo.status, headline: geo.headline },
      { pillar: 'SXO', status: sxo.status, headline: sxo.headline },
    ],
  };

  return {
    generatedAt: new Date().toISOString(),
    days,
    ranges: { current: w.current, previous: w.previous },
    dataNotes: eventsAffecting({ current: w.current, previous: w.previous }).map((e) => `${e.start}${e.end ? ` to ${e.end}` : ' onward'}: ${e.note}`),
    seo,
    aeo,
    geo,
    sxo,
    overall,
    errors,
  };
}

// Clarity's export API allows about 10 calls a day per project: its numbers are kept for 6 hours.
const CLARITY_LABEL: Record<string, string> = { RageClickCount: 'Rage clicks', DeadClickCount: 'Dead clicks', ScriptErrorCount: 'JavaScript errors', ErrorClickCount: 'Error clicks', QuickbackClick: 'Quick backs', ExcessiveScroll: 'Excessive scrolling' };
async function clarityInsights() {
  const g = globalThis as any;
  const hit = g.__clarityInsights;
  if (hit && Date.now() - hit.at < 6 * 3600 * 1000) return hit.data;
  const { getInsights } = await import('./clarity');
  const raw: any = await getInsights({ numOfDays: 3 });
  const byName: any = {};
  for (const m of raw || []) byName[m.metricName] = m.information?.[0] || {};
  g.__clarityInsights = { at: Date.now(), data: byName };
  return byName;
}

const cache = new Map();
async function cachedPerformance(days = 28, { fresh = false }: any = {}) {
  const hit = cache.get(days);
  if (!fresh && hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.data;
  const data = await gatherPerformance(days);
  cache.set(days, { at: Date.now(), data });
  return data;
}

export { gatherPerformance, cachedPerformance, windows, weekBuckets, bucketSum, sumRange, inRange, pct, round, ga4Report, gaDate, sitePosts, addDays, iso };

// Shared with lib/blogAnalytics.js
