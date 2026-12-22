// @ts-nocheck -- matches the untyped style of the integration modules it reads from.
// SEO LAB COPY of lib/strategy/inputs.ts gatherStrategyInputs (copied 2026-12-22, not imported). Differences:
// SERPHouse is replaced by lib/seolab/labSerp.ts (saved snapshot, else the OpenSerp clone via Webshare IPs), the site
// analysis is the lab copy, and competitors are filtered in code without the Claude API and without saving to
// Settings. SE Ranking, Search Console, GA4, Zoho and the database are read exactly as production reads them.
// Collects the real numbers a strategy is built from. Every number carries its source and date
// range; anything a tool could not return becomes "DATA MISSING: <metric>" instead of a guess.
// Analytics and the month-end report are read, never rebuilt.
import prisma from '@/lib/prisma';
import { cachedPerformance } from '@/lib/performanceReport';
import { gatherSnapshot } from '@/lib/seolab/strategy/snapshot';
import { listSites, getSiteRankings, researchKeywords, getReferringDomainsCount, getBacklinkGap } from '@/lib/seranking';
import { labSerp as liveSearch } from '@/lib/seolab/labSerp';
import { getLeadSourceBreakdown } from '@/lib/zoho';
import { hasStoredTokens } from '@/lib/zohoAuth';
import * as settings from '@/lib/settings';
import { gatherAiVisibility } from '@/lib/aiVisibility';
import { metric, keywordKey, CRAWL_MAX_AGE_DAYS } from '@/lib/strategy/core';
import { competitorList, candidateDomains } from '@/lib/competitors';
import { publicHost } from '@/lib/siteConnector';

const SITE_HOST = () => publicHost();

// Gives up on a step that takes too long, so one slow or silent tool can never stall the strategy.
// The step's number then shows as DATA MISSING with the reason.
export function limit(promise, minutes, label) {
  let t;
  const timer = new Promise((_, reject) => {
    t = setTimeout(() => reject(new Error(`${label} did not answer within ${minutes} minute(s)`)), minutes * 60000);
  });
  return Promise.race([promise, timer]).finally(() => clearTimeout(t));
}

const kpiOf = (block, label) => (block?.kpis || []).find((k) => k.label === label) || null;

// SERP features we hold for the priority keywords, from live SERPHouse checks (US and India).
export async function serpFeatureCounts(keywords: string[]) {
  const host = SITE_HOST();
  const rows: any[] = [];
  const pairs = keywords.flatMap((q) => ['United States', 'India'].map((loc) => ({ q, loc })));
  // Four live searches at a time, each limited to 90 seconds.
  for (let i = 0; i < pairs.length; i += 4) {
    await Promise.all(pairs.slice(i, i + 4).map(async ({ q, loc }) => {
      try {
        const json = await liveSearch({ q, loc, timeoutMs: 90000 });
        const r = json.results?.results || {};
        const fs = r.featured_snippet || r.answer_box || r.featured_snippets?.[0] || null;
        const fsLink = String(fs?.link || fs?.url || '');
        const paa = r.people_also_ask || [];
        const aio = r.ai_overview;
        rows.push({
          keyword: q,
          market: loc,
          featuredSnippetOurs: fsLink.includes(host),
          paaOurs: paa.filter((p) => String(p.link || p.url || '').includes(host)).length,
          aiOverviewCitesUs: Boolean((aio?.references || []).some((x) => String(x.link || '').includes(host))),
          hasAiOverview: Boolean(aio?.contents?.length),
        });
      } catch (e: any) {
        rows.push({ keyword: q, market: loc, error: e.message });
      }
    }));
  }
  const ok = rows.filter((r) => !r.error);
  return {
    checked: ok.length,
    failed: rows.length - ok.length,
    featuredSnippets: ok.length ? ok.filter((r) => r.featuredSnippetOurs).length : null,
    paaAppearances: ok.length ? ok.reduce((s, r) => s + r.paaOurs, 0) : null,
    aiOverviewCitations: ok.length ? ok.filter((r) => r.aiOverviewCitesUs).length : null,
    rows,
  };
}

// Keyword data from SE Ranking for one keyword in the US and India databases.
export async function keywordData(keyword: string) {
  const pick = async (source) => {
    try {
      const list = await researchKeywords('similar', keyword, { source, limit: 50 });
      return list.find((k) => keywordKey(k.keyword) === keywordKey(keyword)) || null;
    } catch {
      return null;
    }
  };
  const [us, india] = [await pick('us'), await pick('in')];
  return {
    volumeUs: us?.volume ?? null,
    volumeIndia: india?.volume ?? null,
    difficulty: us?.difficulty ?? india?.difficulty ?? null,
  };
}

export async function gatherStrategyInputs({ onStep }: any = {}) {
  const today = new Date().toISOString().slice(0, 10);
  const out: any = { gatheredAt: today, missing: [] as string[] };

  // Month-end report (already built in the Performance section); read only.
  await onStep?.('Reading last month\'s report', 0.05);
  let perf: any = null;
  try {
    perf = await limit(cachedPerformance(28), 5, 'Month-end report');
  } catch (e: any) {
    out.missing.push(`month-end report (${e.message})`);
  }
  const range = perf ? `${perf.ranges.current.startDate} to ${perf.ranges.current.endDate}` : 'n/a';
  const prevRange = perf ? `${perf.ranges.previous.startDate} to ${perf.ranges.previous.endDate}` : 'n/a';
  out.reportRange = range;

  const fromKpi = (block, label, name, source) => {
    const k = kpiOf(perf?.[block], label);
    return { now: metric(k?.now, source, range, name), before: metric(k?.before, source, prevRange, name), changePct: k?.changePct ?? null };
  };
  const seoClicks = fromKpi('seo', 'Google clicks', 'Google clicks', 'Google Search Console');
  const seoImpr = fromKpi('seo', 'Impressions', 'Google impressions', 'Google Search Console');
  const aeoQ = fromKpi('aeo', 'Clicks from question searches', 'question-search clicks', 'Google Search Console');
  const geoAi = fromKpi('geo', 'Visits from AI assistants', 'AI assistant visits', 'GA4');
  // SXO: how search visits behave on the page (GA4, Organic Search).
  const sxoEng = fromKpi('sxo', 'Engagement rate of search visits (%)', 'engagement rate of search visits (%)', 'GA4');
  const sxoConv = fromKpi('sxo', 'Conversion rate of search visits (%)', 'conversion rate of search visits (%)', 'GA4');
  const sxoTime = fromKpi('sxo', 'Average engagement time per search visit (seconds)', 'engagement time per search visit (seconds)', 'GA4');
  out.trendSources = {
    SEO: 'Google clicks change in the month-end report',
    AEO: 'Question-search clicks change in the month-end report',
    GEO: 'AI assistant visits change in the month-end report',
    SXO: 'Engagement rate of search visits change in the month-end report (GA4)',
  };
  out.lastMonthTrend = { SEO: seoClicks.changePct, AEO: aeoQ.changePct, GEO: geoAi.changePct, SXO: sxoEng.changePct };
  // (GEO is replaced below by SE Ranking AI data when available.)

  // SE Ranking: tracked keywords and positions.
  await onStep?.('Reading SE Ranking positions', 0.15);
  let rankings: any[] = [];
  let rankDate = today;
  try {
    const sites = await limit(listSites(), 2, 'SE Ranking projects');
    if (sites.length) {
      rankings = await limit(getSiteRankings(sites[0].id), 3, 'SE Ranking positions');
      rankDate = rankings.find((r) => r.date)?.date || today;
    }
  } catch (e: any) {
    out.missing.push(`SE Ranking positions (${e.message})`);
  }
  out.rankings = rankings.slice(0, 300);
  const ranked = rankings.filter((r) => r.position > 0);
  const top3 = rankings.length ? ranked.filter((r) => r.position <= 3).length : null;
  const top10 = rankings.length ? ranked.filter((r) => r.position <= 10).length : null;

  // SE Ranking: referring domains and backlink gap vs competitors.
  await onStep?.('Reading SE Ranking backlinks', 0.25);
  let refDomains = null;
  try {
    refDomains = await limit(getReferringDomainsCount(SITE_HOST()), 2, 'SE Ranking referring domains');
  } catch (e: any) {
    out.missing.push(`referring domains (${e.message})`);
  }
  // Backlink gap is computed after the site analysis, which also finds our competitors.
  out.backlinkGap = [];

  // Live SERP features for the top priority keywords (AEO: snippets, PAA, AI Overviews).
  await onStep?.('Checking featured snippets, People Also Ask and AI Overviews', 0.35);
  const priority = rankings
    .filter((r) => r.position > 0 && r.position <= 30)
    .sort((a, b) => (b.volume || 0) - (a.volume || 0))
    .slice(0, 15)
    .map((r) => r.keyword);
  const serp = priority.length ? await limit(serpFeatureCounts(priority), 12, 'SERPHouse checks').catch((e) => (out.missing.push(e.message), null)) : null;
  out.serpFeatures = serp;
  const serpRange = `live SERP check on ${today}, ${serp?.checked || 0} keyword-market pairs`;

  // SE Ranking AI visibility: ChatGPT, Perplexity, Gemini, AI Overviews and AI Mode.
  await onStep?.('Reading SE Ranking AI visibility (ChatGPT, Perplexity, Gemini, AI Overviews)', 0.4);
  let ai: any = null;
  try {
    ai = await limit(gatherAiVisibility(SITE_HOST(), perf ? { from: perf.ranges.current.startDate, to: perf.ranges.current.endDate } : {}), 8, 'SE Ranking AI visibility');
    for (const e of ai.errors) out.missing.push(e);
  } catch (e: any) {
    out.missing.push(`SE Ranking AI visibility (${e.message})`);
  }
  out.aiVisibility = ai;
  const aiRange = 'SE Ranking AI Search, latest monthly update';
  const chatNow = ai?.totals?.chatLinks?.current ?? null;
  const chatBefore = ai?.totals?.chatLinks?.previous ?? null;
  // GEO trend from AI answers linking to us when SE Ranking has it; else AI assistant visits (GA4).
  const geoTrend = typeof chatNow === 'number' && typeof chatBefore === 'number' && chatBefore > 0 ? Math.round(((chatNow - chatBefore) / chatBefore) * 1000) / 10 : null;

  // Zoho organic leads: signal only.
  let leads = null;
  try {
    if (await hasStoredTokens()) {
      const z = await limit(getLeadSourceBreakdown(), 2, 'Zoho CRM');
      leads = z.bySource.filter((s) => /organic|seo|google|website|blog|search/i.test(s.source)).reduce((s, r) => s + r.total, 0);
    }
  } catch (e: any) {
    out.missing.push(`Zoho leads (${e.message})`);
  }

  out.lastMonth = {
    SEO: {
      clicks: seoClicks.now,
      impressions: seoImpr.now,
      top3: metric(top3, 'SE Ranking', `positions on ${rankDate}`, 'top 3 keywords'),
      top10: metric(top10, 'SE Ranking', `positions on ${rankDate}`, 'top 10 keywords'),
      referringDomains: metric(refDomains, 'SE Ranking backlinks', `as of ${today}`, 'referring domains'),
    },
    AEO: {
      featuredSnippets: metric(serp?.featuredSnippets, 'SERPHouse', serpRange, 'featured snippets'),
      paa: metric(serp?.paaAppearances, 'SERPHouse', serpRange, 'PAA appearances'),
      // SE Ranking AI Search (AI Overviews + AI Mode) when available, else the live SERPHouse check.
      aiOverview:
        typeof ai?.totals?.googleAiLinks?.current === 'number'
          ? metric(ai.totals.googleAiLinks.current, 'SE Ranking AI Search (AI Overviews and AI Mode, US and India)', aiRange, 'AI Overview citations')
          : metric(serp?.aiOverviewCitations, 'SERPHouse', serpRange, 'AI Overview citations'),
    },
    // No connected tool counts unclicked mentions inside ChatGPT, Perplexity or Gemini answers.
    GEO: {
      aiMentions: metric(ai?.totals?.chatMentions, 'SE Ranking AI Results Tracker (tracked prompts)', range, 'AI chat mentions'),
      aiLinks: metric(chatNow, 'SE Ranking AI Search (ChatGPT, Perplexity, Gemini, US and India)', aiRange, 'AI chat answers linking to us'),
      aiVisits: geoAi.now,
    },
    SXO: {
      engagementRate: sxoEng.now,
      conversionRate: sxoConv.now,
      engagementTime: sxoTime.now,
    },
    Signal: { organicLeads: metric(leads, 'Zoho CRM', 'all leads returned by Zoho (up to 1000)', 'organic leads') },
  };

  if (geoTrend !== null) {
    out.lastMonthTrend.GEO = geoTrend;
    out.trendSources.GEO = 'Change in AI chat answers linking to us (SE Ranking AI Search)';
  }

  // Latest Screaming Frog crawl (Section 8).
  const crawl = await prisma.technical_crawls.findFirst({ orderBy: { id: 'desc' } });
  out.crawl = crawl
    ? {
        id: crawl.id,
        uploadedAt: crawl.created_at,
        uploadedBy: crawl.uploaded_by,
        totalUrls: crawl.total_urls,
        broken: crawl.broken_count,
        missingTitle: crawl.missing_title_count,
        duplicateTitle: crawl.duplicate_title_count,
        missingMeta: crawl.missing_meta_count,
        thin: crawl.thin_content_count,
        problems: JSON.parse(crawl.problem_urls || '[]').slice(0, 60),
        linkIssues: JSON.parse(crawl.link_issues || '[]').slice(0, 60),
        maxAgeDays: CRAWL_MAX_AGE_DAYS,
      }
    : null;
  if (!crawl) out.missing.push('Screaming Frog crawl (none uploaded)');

  // The deeper analysis (striking distance, decay, cannibalization, AI visibility) from Search
  // Console, GA4, SERPHouse, the website, PageSpeed and Clarity.
  await onStep?.('Running the full site analysis', 0.45);
  try {
    out.snapshot = await limit(gatherSnapshot({ onStep: (l, f) => onStep?.(l, 0.45 + 0.4 * f) }), 20, 'Site analysis');
  } catch (e: any) {
    out.missing.push(`site analysis (${e.message})`);
  }

  // Competitors: typed in Settings, otherwise detected from who ranks next to us in Google.
  await onStep?.('Finding competitors and the backlink gap', 0.86);
  let comp = await competitorList();
  if (comp.source !== 'Settings' && out.snapshot?.analysis?.searchCompetitors?.length) {
    try {
      // LAB: the same filter as production's detectCompetitors, without the Claude API check and without saving to Settings.
      const found = candidateDomains(out.snapshot.analysis.searchCompetitors, SITE_HOST()).map((c) => c.domain).slice(0, 8);
      if (found.length) comp = { domains: found, source: 'detected automatically from Google results for our keywords (SEO Lab: clone results, filtered in code)' };
    } catch (e: any) {
      out.missing.push(`competitor detection (${e.message})`);
    }
  }
  out.competitors = comp.domains;
  out.competitorSource = comp.source;
  if (comp.domains.length) {
    try {
      out.backlinkGap = await limit(getBacklinkGap(SITE_HOST(), comp.domains, 40), 6, 'SE Ranking backlink gap');
    } catch (e: any) {
      out.missing.push(`backlink gap (${e.message})`);
    }
  } else {
    out.missing.push('backlink gap (no competitors found: the site analysis returned no Google competitors, and none are typed in Settings)');
  }

  // What the admin and managers changed in the last 35 days (strategy edits, schedule decisions,
  // settings, keywords, blog edits on the dashboard and the live site), so the strategy can judge each
  // change, say what it changes and learn from it. People only (actor_email set), never automatic work.
  await onStep?.("Reading the team's changes", 0.9);
  try {
    const since = new Date(Date.now() - 35 * 86400000).toISOString().slice(0, 19).replace('T', ' ');
    const WANTED = /^(strategy\.|schedule\.|settings\.|skill\.edited|keywords\.|draft\.(edited|creative_uploaded)|site\.(live_edit|author_changed)|assistant\.site_change|manual\.|fact\.status_changed)/;
    const acts = await prisma.activity_log.findMany({ where: { created_at: { gte: since }, actor_email: { not: null } }, orderBy: { id: 'desc' }, take: 400, select: { action: true, details: true, actor: true, created_at: true } });
    out.teamChanges = acts
      .filter((a) => WANTED.test(a.action))
      .slice(0, 60)
      .map((a) => ({ when: a.created_at, who: a.actor, action: a.action, details: String(a.details || '').slice(0, 300) }));
    const edits = await prisma.content_changes.findMany({ where: { created_at: { gte: since }, changed_pct: { gte: 2 } }, orderBy: { id: 'desc' }, take: 30, select: { kind: true, actor: true, title: true, summary: true, changed_pct: true, created_at: true } });
    out.teamContentEdits = edits.map((e) => ({ when: e.created_at, who: e.actor || 'someone', kind: e.kind, blog: e.title || '', changedPct: e.changed_pct, summary: String(e.summary || '').slice(0, 300) }));
  } catch (e: any) {
    out.missing.push(`team changes (${e.message})`);
  }
  // Last month's approved plan, so the new strategy can say what changed and why.
  try {
    const prev = await prisma.seo_strategies.findFirst({ where: { status: 'approved', plan_json: { not: null } }, orderBy: { id: 'desc' }, select: { period: true, plan_json: true } });
    if (prev) {
      const pj = JSON.parse(prev.plan_json ?? "{}");
      out.previousPlan = {
        period: prev.period,
        focus: pj.summary?.focus || '',
        strategyType: pj.summary?.strategyType || '',
        whyThisType: pj.summary?.whyThisType || '',
        pillars: pj.summary?.pillars || {},
        blogs: (pj.blogPlan?.calendar || []).map((b) => ({ title: b.title, keyword: b.mainKeyword, status: b.status || '' })).slice(0, 40),
        targets: pj.targets || [],
      };
    } else out.previousPlan = null;
  } catch (e: any) {
    out.missing.push(`previous plan (${e.message})`);
  }

  out.usedKeywords = (await prisma.strategy_keywords.findMany({ select: { keyword: true, period: true } })).map((k) => `${k.keyword} (${k.period})`);
  out.focusServices = String((await settings.get('focus_services')) || '').split(/\n|;/).map((s) => s.trim()).filter(Boolean);
  out.reportErrors = perf?.errors || {};
  return out;
}
