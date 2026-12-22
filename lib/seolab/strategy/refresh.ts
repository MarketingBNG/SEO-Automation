// @ts-nocheck -- reads untyped plan JSON and SE Ranking rows, like production.
// SEO LAB COPY of lib/strategy/refresh.ts refreshStrategy ("Update with latest changes"), copied 2026-12-22 and
// not imported, so production's strategy is never changed. Production updates the approved strategy in the
// database (sections 6, 7, 8 and 10), queues tasks and makes one small Claude call. The lab writes nothing to the
// database and makes no AI call: it runs the same checks and lists what that update would change, so the two can
// be compared. Differences:
//  - Google results come from lib/seolab/labSerp.ts (saved snapshot, else the OpenSerp clone through Webshare IPs);
//  - competitors are filtered in code (candidateDomains), without production's Claude check, and not saved;
//  - the page for each new backlink site is left to the person (production asks Claude for it);
//  - the result is kept in data/seolab/strategy/refresh-<date>.json.
import fs from 'node:fs/promises';
import path from 'node:path';
import prisma from '@/lib/prisma';
import { getBacklinkGap } from '@/lib/seranking';
import { competitorList, candidateDomains, searchCompetitorsFromSerp } from '@/lib/competitors';
import { SAFEGUARDS } from '@/lib/strategy/core';
import { AUTOMATION } from '@/lib/strategy/generate';
import { publicSite } from '@/lib/siteConnector';
import { labSerp, serpStats, resetSerpStats } from '@/lib/seolab/labSerp';
import { STRATEGY_DIR } from '@/lib/seolab/strategy/prompt';

const HOST = () => publicSite().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
const dom = (s: string) => String(s || '').replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0].toLowerCase();

export type LabRefresh = {
  checkedAt: string;
  strategy: { id: number; period: string; version: number } | null;
  changes: string[];
  notes: string[];
  competitors: { domains: string[]; source: string; fromGoogle?: { domain: string; top5Appearances: number }[] };
  newBacklinkSites: string[];
  google: { saved: number; live: number; missing: number; errors: string[] };
};

export async function latestLabRefresh(): Promise<LabRefresh | null> {
  const files = (await fs.readdir(STRATEGY_DIR).catch(() => [])).filter((f) => /^refresh-.*\.json$/.test(f)).sort();
  if (!files.length) return null;
  return JSON.parse(await fs.readFile(path.join(STRATEGY_DIR, files[files.length - 1]), 'utf8'));
}

export async function labRefreshCheck({ onProgress }: { onProgress?: (stage: string, pct: number) => void } = {}): Promise<LabRefresh> {
  const row = await prisma.seo_strategies.findFirst({ where: { status: 'approved', plan_json: { not: null } }, orderBy: { id: 'desc' } });
  const changes: string[] = [];
  const notes: string[] = [];
  resetSerpStats();
  const out: LabRefresh = { checkedAt: new Date().toISOString(), strategy: null, changes, notes, competitors: { domains: [], source: 'none' }, newBacklinkSites: [], google: serpStats };
  if (!row) {
    notes.push('No approved strategy in production, so there is nothing to update.');
    return save(out);
  }
  const plan = JSON.parse(row.plan_json);
  out.strategy = { id: row.id, period: row.period || '', version: row.version || 1 };

  // Sections 7 and 10: current automation and safeguards (same comparison as production).
  onProgress?.('Checking sections 7 and 10', 10);
  if (JSON.stringify(plan.automation) !== JSON.stringify(AUTOMATION)) {
    const before = new Set((plan.automation || []).map((a) => a.what));
    const added = AUTOMATION.filter((a) => !before.has(a.what)).length;
    changes.push(`Section 7: ${added} new automation step(s) would be added`);
  }
  if (JSON.stringify(plan.safeguards) !== JSON.stringify(SAFEGUARDS)) changes.push('Section 10: safeguards would be updated');

  // Section 6: competitors, then the SE Ranking backlink gap.
  onProgress?.('Finding competitors', 25);
  let comp = await competitorList();
  if (comp.domains.length) {
    notes.push(`Competitor list found (${comp.source}): ${comp.domains.join(', ')}`);
  } else {
    const kws = [...(plan.keywords || [])].sort((a, b) => (b.score || 0) - (a.score || 0)).map((k) => k.keyword || k.mainKeyword).filter(Boolean);
    const fromCalendar = (plan.blogPlan?.calendar || []).map((b) => b.mainKeyword).filter(Boolean);
    const keywords = [...new Set([...kws, ...fromCalendar])];
    if (keywords.length) {
      try {
        // Production: up to 8 keywords, Google US top 5 (SERPHouse), then Claude keeps real competitors.
        const serp = await searchCompetitorsFromSerp(keywords, HOST(), { search: labSerp });
        out.competitors.fromGoogle = serp;
        const found = candidateDomains(serp, HOST()).map((c) => c.domain).slice(0, 8);
        if (found.length) {
          comp = { domains: found, source: 'built now from Google results for this strategy keywords (SEO Lab: clone results, filtered in code, not saved)' };
          notes.push(`No competitor list in Settings, so one was built from Google results: ${found.join(', ')}`);
        }
      } catch (e: any) {
        notes.push(`Could not build the competitor list: ${e.message}`);
      }
    }
  }
  out.competitors = { ...out.competitors, domains: comp.domains, source: comp.source };
  if (!comp.domains.length) {
    notes.push('No competitor list yet and none could be built (Google results were not available). Backlink targets would not change.');
  } else {
    onProgress?.('SE Ranking backlink gap', 55);
    let gapRows = [];
    try {
      gapRows = await getBacklinkGap(HOST(), comp.domains, 40);
    } catch (e: any) {
      notes.push(`SE Ranking backlink gap failed: ${e.message}`);
    }
    const have = new Set((plan.backlinks || []).map((b) => dom(b.targetSite)));
    const fresh = [...new Set(gapRows.map((g) => dom(g.domain || g.refdomain || g.targetSite || g)).filter((d) => d && !have.has(d)))].slice(0, 20);
    out.newBacklinkSites = fresh;
    if (fresh.length) changes.push(`Section 6: ${fresh.length} new backlink target(s) from the SE Ranking gap (competitors ${comp.source})`);
    else if (gapRows.length) notes.push('Backlink gap checked: no new sites beyond the ones already planned.');
  }

  // Section 8: a crawl newer than the one the strategy used (production rebuilds the fixes from it).
  onProgress?.('Checking the latest crawl', 85);
  const crawl = await prisma.technical_crawls.findFirst({ orderBy: { id: 'desc' } });
  if (crawl && crawl.created_at !== plan.technical?.crawl?.uploadedAt) {
    changes.push(`Section 8: would be rebuilt from the crawl uploaded ${crawl.created_at} (${crawl.total_urls ?? '?'} URLs)`);
  }
  if (!changes.length) notes.push('Already up to date. Production\'s update would change nothing.');
  out.google = { ...serpStats, errors: [...serpStats.errors] };
  return save(out);
}

async function save(r: LabRefresh) {
  await fs.mkdir(STRATEGY_DIR, { recursive: true });
  await fs.writeFile(path.join(STRATEGY_DIR, `refresh-${r.checkedAt.slice(0, 10)}.json`), JSON.stringify(r, null, 2));
  return r;
}
