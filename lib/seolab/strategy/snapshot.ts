// @ts-nocheck -- copy of untyped production code.
// SEO LAB COPY of lib/seoStrategy.ts gatherSnapshot (copied 2026-12-22). Only difference: the site analysis is the
// lab copy (./analysis), whose Google results come from the clone. Every other tool is the same real one.
import prisma from '@/lib/prisma';
import { gatherStrategyAnalysis } from '@/lib/seolab/strategy/analysis';
import { gatherMonthlyMetrics } from '@/lib/monthlyMetrics';
import { getSiteRankings, listSites } from '@/lib/seranking';
import { getTopQueries } from '@/lib/searchConsole';
import { getSummary, getTopLandingPages } from '@/lib/ga4';
import { runPageSpeedCheck } from '@/lib/pagespeed';
import { getInsights } from '@/lib/clarity';
import { getLeadSourceBreakdown } from '@/lib/zoho';
import { hasStoredTokens } from '@/lib/zohoAuth';
import { siteOrigin } from '@/lib/siteConnector';
// Pulls a snapshot from every currently-connected tool for the monthly SEO strategy. Each
// source fails independently (a not-yet-connected or temporarily-down tool just gets skipped
// with a note) so one missing integration never blocks the whole report. New tools added later
// plug in here the same way.
async function gatherSnapshot({ onStep }: any = {}) {
  const snapshot: any = {};

  await Promise.allSettled([
    (async () => {
      snapshot.analysis = await gatherStrategyAnalysis({ onStep });
    })().catch((e: any) => {
      snapshot.analysisError = e.message;
    }),

    (async () => {
      snapshot.monthOverMonth = await gatherMonthlyMetrics(28);
    })().catch((e: any) => {
      snapshot.monthOverMonthError = e.message;
    }),

    (async () => {
      const sites = await listSites();
      if (sites.length) {
        snapshot.rankings = await getSiteRankings(sites[0].id);
      }
    })().catch((e: any) => {
      snapshot.rankingsError = e.message;
    }),

    (async () => {
      snapshot.searchConsoleTopQueries = await getTopQueries({ days: 28, rowLimit: 20 });
    })().catch((e: any) => {
      snapshot.searchConsoleError = e.message;
    }),

    (async () => {
      snapshot.ga4Summary = await getSummary(28);
      snapshot.ga4TopPages = await getTopLandingPages(28, 15);
    })().catch((e: any) => {
      snapshot.ga4Error = e.message;
    }),

    (async () => {
      // No default domain: a local or test server must not measure the live site.
      if (!siteOrigin()) throw new Error('SITE_URL is not set');
      const siteUrl = siteOrigin() + '/';
      snapshot.pageSpeed = await runPageSpeedCheck(siteUrl, 'mobile');
    })().catch((e: any) => {
      snapshot.pageSpeedError = e.message;
    }),

    (async () => {
      const raw = await getInsights({ numOfDays: 3 });
      const byName: any = {};
      for (const m of raw) byName[m.metricName] = m.information?.[0] || {};
      snapshot.clarity = byName;
    })().catch((e: any) => {
      snapshot.clarityError = e.message;
    }),

    (async () => {
      const latest = await prisma.technical_crawls.findFirst({ orderBy: { id: 'desc' } });
      if (latest) {
        snapshot.technicalCrawl = {
          importedAt: latest.created_at,
          totalUrls: latest.total_urls,
          brokenCount: latest.broken_count,
          missingTitleCount: latest.missing_title_count,
          duplicateTitleCount: latest.duplicate_title_count,
          missingMetaCount: latest.missing_meta_count,
          thinContentCount: latest.thin_content_count,
        };
      }
    })().catch((e: any) => {
      snapshot.technicalCrawlError = e.message;
    }),

    (async () => {
      if (await hasStoredTokens()) {
        snapshot.zohoLeads = await getLeadSourceBreakdown();
      }
    })().catch((e: any) => {
      snapshot.zohoError = e.message;
    }),
  ]);

  return snapshot;
}

export { gatherSnapshot };
