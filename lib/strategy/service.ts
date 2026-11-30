// @ts-nocheck -- database-facing helpers around the pure rules in ./core.
// Strategy actions: read, edit (with audit log), approve (one approval starts the month), log a
// mid-month change, and the Screaming Frog upload that regenerates Section 8.
import * as XLSX from 'xlsx';
import prisma from '../prisma';
import * as activity from '../activity';
import { sqlNow } from '../time';
import { saveFile } from '../storage';
import { parseScreamingFrogCsv } from '../technicalAudit';
import { validatePlan, approvalBlockers, keywordKey, EDITABLE_SECTIONS, crawlIsFresh, priorityScore, STRATEGY_DAYS } from './core';
import { technicalFixesFromCrawl, calendarSlots } from './generate';
import { fixKind } from './fixer';
import { stopReplacedRows } from './replaced';
import * as settings from '../settings';

// SE Ranking tracks what the strategy targets: its keywords are added in the background right after
// approval or an edit (no credits used; a missing SE Ranking key just skips it).
const g = globalThis as unknown as { __trackingSync?: boolean; __trackingAttemptAt?: number };
export function trackStrategyKeywords(strategyId?: number) {
  if (!process.env.SERANKING_API_KEY || g.__trackingSync) return;
  g.__trackingSync = true;
  g.__trackingAttemptAt = Date.now();
  void import('../keywordTracking')
    .then(async ({ syncStrategyKeywords, strategyTrackingStatus }) => {
      await syncStrategyKeywords();
      const s = strategyId ?? (await prisma.seo_strategies.findFirst({ where: { status: 'approved' }, orderBy: { id: 'desc' }, select: { id: true } }))?.id;
      if (s) await strategyTrackingStatus(s);
    })
    .catch((e) => console.error('Strategy keyword tracking failed:', e.message))
    .finally(() => (g.__trackingSync = false));
}

// The saved SE Ranking status of an approved strategy; when it is missing or over 6 hours old the
// sync runs again in the background (so opening the page is enough to bring it up to date).
async function trackingView(row) {
  if (row.status !== 'approved') return null;
  let s = null;
  try {
    s = JSON.parse((await settings.get('strategy_tracking_status')) || 'null');
  } catch {}
  const fresh = s && s.strategyId === row.id && Date.now() - Date.parse(s.checkedAt) < 6 * 3600000;
  // A sync that failed is tried again after half an hour, not on every page view.
  if (!fresh && Date.now() - (g.__trackingAttemptAt || 0) > 30 * 60000) trackStrategyKeywords(row.id);
  return s && s.strategyId === row.id ? { ...s, syncing: Boolean(g.__trackingSync) } : { syncing: Boolean(process.env.SERANKING_API_KEY), notConnected: !process.env.SERANKING_API_KEY };
}

export async function latestCrawl() {
  return prisma.technical_crawls.findFirst({ orderBy: { id: 'desc' } });
}

async function revalidate(plan) {
  const used = new Set(
    (await prisma.strategy_keywords.findMany({ where: { period: { not: plan.period } }, select: { keyword_key: true } })).map((k) => k.keyword_key)
  );
  // Published posts count as used topics too (K10).
  for (const d of await prisma.drafts.findMany({ where: { status: 'published' }, select: { keyword: { select: { keyword: true } } } })) if (d.keyword?.keyword) used.add(keywordKey(d.keyword.keyword));
  const focus = String((await settings.get('focus_services')) || '').split(/\n|;/).map((s) => s.trim()).filter(Boolean);
  return validatePlan(plan, { usedKeywords: used, focusServices: focus });
}

export async function strategyView(row) {
  if (!row) return null;
  const plan = row.plan_json ? JSON.parse(row.plan_json) : null;
  const validation = row.validation ? JSON.parse(row.validation) : null;
  const crawl = await latestCrawl();
  const crawlInfo = crawl ? { id: crawl.id, uploadedAt: crawl.created_at, uploadedBy: crawl.uploaded_by, filename: crawl.filename, fresh: crawlIsFresh(crawl.created_at) } : null;
  const [edits, changes] = await Promise.all([
    prisma.strategy_edits.findMany({ where: { strategy_id: row.id }, orderBy: { id: 'desc' }, take: 200 }),
    prisma.strategy_changes.findMany({ where: { strategy_id: row.id }, orderBy: { id: 'desc' } }),
  ]);
  return {
    id: row.id,
    period: row.period,
    status: row.status,
    version: row.version,
    created_at: row.created_at,
    approved_by: row.approved_by,
    approved_at: row.approved_at,
    approved_version: row.approved_version,
    plan,
    validation,
    crawl: crawlInfo,
    blockers: row.status === 'approved' ? [] : approvalBlockers(plan, validation, crawl),
    edits,
    changes,
    seRanking: await trackingView(row),
  };
}

// Recomputes the scores after an edit to the keyword table, so the formula always holds.
function rescore(plan) {
  for (const k of plan.keywords || []) {
    k.score = priorityScore({
      businessValue: k.businessValue,
      volumeUs: k.volumeUs?.value,
      volumeIndia: k.volumeIndia?.value,
      difficulty: k.difficulty?.value,
      currentPosition: k.currentPosition?.value,
    });
  }
}

// Edit any editable section, before or after approval. Every save goes to the audit log and is
// re-validated. After approval the edit needs a reason, is also logged as a "Strategy change", and
// the blog calendar and backlink tasks are updated to match (published blogs are never touched).
export async function editSection(id: number, section: string, value: any, reviewer: string, why?: string) {
  if (!EDITABLE_SECTIONS.includes(section)) throw Object.assign(new Error(`Section "${section}" cannot be edited.`), { status: 400 });
  const row = await prisma.seo_strategies.findUnique({ where: { id } });
  if (!row?.plan_json) throw Object.assign(new Error('Not found'), { status: 404 });
  const approved = row.status === 'approved';
  if (approved && !String(why || '').trim()) throw Object.assign(new Error('This strategy is approved. Say why you are changing it.'), { status: 400 });
  const plan = JSON.parse(row.plan_json);
  const oldValue = plan[section];
  // Directories: per day decides, per month follows (or per month given alone is divided by the days).
  if (section === 'directories') {
    const day = Number(value?.perDay);
    const month = Number(value?.perMonth);
    const perDay = Number.isFinite(day) && day >= 0 ? Math.round(day) : Number.isFinite(month) && month >= 0 ? Math.round(month / STRATEGY_DAYS) : NaN;
    if (!Number.isFinite(perDay) || perDay > 50) throw Object.assign(new Error('Directories per day must be a number from 0 to 50.'), { status: 400 });
    value = { perDay, perMonth: perDay * STRATEGY_DAYS };
  }
  plan[section] = value;
  if (section === 'keywords') rescore(plan);
  if (section === 'blogPlan') fillPublishDates(plan);
  const validation = await revalidate(plan);
  const version = (row.version || 1) + 1;
  let reviewAfter = 0;
  await prisma.$transaction(async (tx) => {
    await tx.seo_strategies.update({ where: { id }, data: { plan_json: JSON.stringify(plan), validation: JSON.stringify(validation), version } });
    await tx.strategy_edits.create({ data: { strategy_id: id, reviewer, section, old_value: JSON.stringify(oldValue ?? null), new_value: JSON.stringify(value ?? null), version } });
    if (approved) {
      const ch = await tx.strategy_changes.create({ data: { strategy_id: id, what: `Edited section "${section}" (version ${version})`, why: String(why).trim(), approved_by: reviewer } });
      reviewAfter = ch.id;
      if (section === 'blogPlan') await syncCalendar(tx, id, row.period, plan.blogPlan?.calendar || []);
      if (section === 'backlinks') await syncBacklinks(tx, id, plan.backlinks || []);
    }
  });
  if (approved) trackStrategyKeywords(id);
  if (reviewAfter) void reviewStrategyChange(reviewAfter).catch((e: any) => console.error('Strategy change review failed:', e.message));
  await activity.log(approved ? 'strategy.changed' : 'strategy.edited', { entityType: 'seo_strategy', entityId: id, details: `Section ${section}, version ${version}${approved ? `: ${why}` : ''}`, actor: reviewer });
  return strategyView(await prisma.seo_strategies.findUnique({ where: { id } }));
}

// A blog row added in Edit Strategy gets the next free posting slot of the month.
function fillPublishDates(plan) {
  const cal = plan.blogPlan?.calendar || [];
  const taken = new Set(cal.map((b) => b.publishDate).filter(Boolean));
  const days = plan.blogPlan?.postingDays?.length ? plan.blogPlan.postingDays : ['Tue', 'Thu'];
  const time = String(plan.blogPlan?.postingTime || '10:00').slice(0, 5);
  const free = calendarSlots(plan, days, time, 31).filter((t) => !taken.has(t));
  for (const b of cal) {
    if (b.publishDate) continue;
    const slot = free.shift();
    if (!slot) break;
    b.publishDate = slot;
    b.reviewDeadline = slot;
    b.reviewOpens = new Date(Date.parse(slot.replace(' ', 'T') + 'Z') - 24 * 3600000).toISOString().slice(0, 19).replace('T', ' ');
    b.status = b.status || 'planned';
  }
  cal.sort((a, b) => String(a.publishDate).localeCompare(String(b.publishDate)));
}

// Approved strategy calendar edit: blogs not yet drafted are replaced by the edited calendar;
// blogs already drafted, in review or published stay as they are.
async function syncCalendar(tx, id, period, calendar) {
  const started = await tx.blog_schedule.findMany({ where: { strategy_id: id, NOT: { status: 'planned', draft_id: null } } });
  const keep = new Set(started.map((r) => keywordKey(r.main_keyword)));
  // A blog dropped before it was written gives its keyword back, so a later month can plan it.
  const dropped = (await tx.blog_schedule.findMany({ where: { strategy_id: id, status: 'planned', draft_id: null }, select: { main_keyword: true } }))
    .map((r) => keywordKey(r.main_keyword))
    .filter((k) => !keep.has(k) && !calendar.some((b) => b.mainKeyword && keywordKey(b.mainKeyword) === k));
  if (dropped.length) await tx.strategy_keywords.deleteMany({ where: { strategy_id: id, keyword_key: { in: dropped } } });
  await tx.blog_schedule.deleteMany({ where: { strategy_id: id, status: 'planned', draft_id: null } });
  for (const b of calendar) {
    if (!b.mainKeyword || !b.publishDate || keep.has(keywordKey(b.mainKeyword))) continue;
    await tx.strategy_keywords.upsert({
      where: { keyword_key: keywordKey(b.mainKeyword) },
      create: { keyword_key: keywordKey(b.mainKeyword), keyword: b.mainKeyword, period, strategy_id: id },
      update: {},
    });
    await tx.blog_schedule.create({
      data: { strategy_id: id, publish_at: b.publishDate, title: b.title, main_keyword: b.mainKeyword, cluster: b.cluster || null, tags: JSON.stringify(b.tags || []), pillar: b.pillar || null, refresh_url: b.refreshUrl || null },
    });
  }
}

async function syncBacklinks(tx, id, backlinks) {
  await tx.backlink_tasks.deleteMany({ where: { strategy_id: id, status: 'planned' } });
  const done = new Set((await tx.backlink_tasks.findMany({ where: { strategy_id: id } })).map((t) => `${t.target_site}|${t.method}`));
  for (const l of backlinks) {
    if (done.has(`${l.targetSite}|${l.method}`)) continue;
    await tx.backlink_tasks.create({ data: { strategy_id: id, target_site: l.targetSite, method: l.method, our_page: l.ourPage || '', send_date: l.sendDate || '', tags: JSON.stringify(l.tags || []) } });
  }
}

// ONE approval approves everything: keywords are reserved, the blog calendar, backlink tasks and
// fixes are scheduled, and the cron jobs run the month from here.
export async function approveStrategy(id: number, approver: string) {
  const row = await prisma.seo_strategies.findUnique({ where: { id } });
  if (!row?.plan_json) throw Object.assign(new Error('Not found'), { status: 404 });
  if (row.status === 'approved') throw Object.assign(new Error('Already approved.'), { status: 409 });
  // Only a strategy waiting for review can be approved: a superseded, stopped or failed one would
  // schedule its whole calendar a second time.
  if (row.status !== 'pending_review') throw Object.assign(new Error(`This strategy is ${String(row.status).replace('_', ' ')}, so it cannot be approved.`), { status: 409 });
  const plan = JSON.parse(row.plan_json);
  const validation = await revalidate(plan);
  const blockers = approvalBlockers(plan, validation, await latestCrawl());
  if (blockers.length) {
    await prisma.seo_strategies.update({ where: { id }, data: { validation: JSON.stringify(validation) } });
    throw Object.assign(new Error(blockers.join(' ')), { status: 409, blockers });
  }

  const now = sqlNow();
  await prisma.$transaction(async (tx) => {
    // Claimed first, so two approvals at the same time cannot both schedule the calendar.
    const claimed = await tx.seo_strategies.updateMany({
      where: { id, status: 'pending_review' },
      data: { status: 'approved', approved_by: approver, approved_at: now, approved_version: row.version, decided_at: now, validation: JSON.stringify(validation) },
    });
    if (claimed.count !== 1) throw Object.assign(new Error('Already approved.'), { status: 409 });
    // Only one approved strategy per month. The replaced plan's work stops: a started blog whose
    // keyword is also in the new calendar moves to the new version (its draft, review and status are
    // kept, so it is not written and paid for twice); other blogs not written yet are removed (their
    // keywords freed), other started ones are paused for a person to decide, and its planned backlink
    // and fix tasks are skipped.
    const old = await tx.seo_strategies.findMany({ where: { period: row.period, status: 'approved', id: { not: id } }, select: { id: true } });
    const moved = new Set<string>();
    if (old.length) {
      const oldIds = old.map((o) => o.id);
      await tx.seo_strategies.updateMany({ where: { id: { in: oldIds } }, data: { status: 'superseded' } });
      const startedOld = await tx.blog_schedule.findMany({
        where: { strategy_id: { in: oldIds }, status: { notIn: ['published'] }, OR: [{ draft_id: { not: null } }, { status: { not: 'planned' } }] },
        orderBy: { id: 'asc' },
      });
      for (const b of plan.blogPlan?.calendar || []) {
        const key = keywordKey(b.mainKeyword);
        if (moved.has(key)) continue;
        const match = startedOld.find((r) => keywordKey(r.main_keyword) === key);
        if (!match) continue;
        moved.add(key);
        await tx.blog_schedule.update({
          where: { id: match.id },
          data: { strategy_id: id, publish_at: b.publishDate, title: b.title, cluster: b.cluster || null, tags: JSON.stringify(b.tags || []), pillar: b.pillar || null, refresh_url: b.refreshUrl || null, updated_at: now },
        });
      }
      await stopReplacedRows(tx, oldIds, `Its strategy was replaced by the newly approved ${row.period} version ${row.version}, so the autopilot no longer publishes it. To keep it, publish its draft from Drafts & Review.`, now);
      await tx.backlink_tasks.updateMany({ where: { strategy_id: { in: oldIds }, status: 'planned' }, data: { status: 'skipped', note: 'Skipped: its strategy was replaced by a newer approved version.' } });
      await tx.technical_fix_tasks.updateMany({ where: { strategy_id: { in: oldIds }, status: 'planned' }, data: { status: 'skipped', result: 'Skipped: its strategy was replaced by a newer approved version.' } });
    }
    for (const b of plan.blogPlan?.calendar || []) {
      const key = keywordKey(b.mainKeyword);
      // Reserved for this version (a reservation of the replaced version of the same month moves here).
      await tx.strategy_keywords.upsert({
        where: { keyword_key: key },
        create: { keyword_key: key, keyword: b.mainKeyword, period: row.period, strategy_id: id },
        update: old.length ? { period: row.period, strategy_id: id } : {},
      });
      if (moved.has(key)) {
        moved.delete(key); // a second calendar entry with the same keyword still gets its own row
        continue;
      }
      await tx.blog_schedule.create({
        data: {
          strategy_id: id,
          publish_at: b.publishDate,
          title: b.title,
          main_keyword: b.mainKeyword,
          cluster: b.cluster || null,
          tags: JSON.stringify(b.tags || []),
          refresh_url: b.refreshUrl || null,
        },
      });
    }
    for (const l of plan.backlinks || []) {
      await tx.backlink_tasks.create({
        data: { strategy_id: id, target_site: l.targetSite, method: l.method, our_page: l.ourPage || '', send_date: l.sendDate || '', tags: JSON.stringify(l.tags || []) },
      });
    }
    // Ticked technical fixes (all are ticked unless the reviewer unticked them) run automatically.
    for (const f of plan.technical?.fixes || []) {
      if (f.apply === false || !f.url || !f.issue) continue;
      await tx.technical_fix_tasks.create({ data: { strategy_id: id, url: f.url, issue: f.issue, fix: f.fix || '', kind: fixKind(f.issue) } });
    }
  });
  trackStrategyKeywords(id);
  await activity.log('strategy.approved', {
    entityType: 'seo_strategy',
    entityId: id,
    details: `${row.period} version ${row.version}: ${plan.blogPlan?.calendar?.length || 0} blogs and ${plan.backlinks?.length || 0} backlink tasks scheduled`,
    actor: approver,
  });
  return strategyView(await prisma.seo_strategies.findUnique({ where: { id } }));
}

export async function logStrategyChange(id: number, { what, why }: any, approvedBy: string) {
  if (!what?.trim() || !why?.trim()) throw Object.assign(new Error('Say what changed and why.'), { status: 400 });
  const row = await prisma.seo_strategies.findUnique({ where: { id } });
  if (row?.status !== 'approved') throw Object.assign(new Error('Strategy changes apply to an approved strategy.'), { status: 409 });
  const ch = await prisma.strategy_changes.create({ data: { strategy_id: id, what: what.trim(), why: why.trim(), approved_by: approvedBy } });
  await activity.log('strategy.changed', { entityType: 'seo_strategy', entityId: id, details: what.trim(), actor: approvedBy });
  void reviewStrategyChange(ch.id).catch((e: any) => console.error('Strategy change review failed:', e.message));
  return strategyView(row);
}

// An honest second opinion on a change the admin or a manager made to an approved strategy: is it
// right, why, what it will change (rankings, AI citations, the reader, the schedule), and a better
// option when it is risky. Runs in the background right after the change is logged; no web search,
// only the plan and the change. The lesson is kept in the strategy's memory for the next strategies.
export async function reviewStrategyChange(changeId: number, ask?: any) {
  const ch = await prisma.strategy_changes.findUnique({ where: { id: changeId } });
  if (!ch || ch.review) return null;
  const row = await prisma.seo_strategies.findUnique({ where: { id: ch.strategy_id } });
  const plan = (() => { try { return JSON.parse(row?.plan_json || '{}'); } catch { return {}; } })();
  const brief = {
    period: plan.period,
    focus: plan.summary?.focus,
    strategyType: plan.summary?.strategyType,
    why: plan.summary?.reasoning?.whyThisStrategy || plan.summary?.whyThisType,
    pillars: plan.summary?.pillars,
    targets: plan.targets,
    blogs: (plan.blogPlan?.calendar || []).map((b: any) => `${b.title} [${b.mainKeyword}]`).slice(0, 30),
  };
  // A section edit: show the reviewer what was there before and after.
  const ver = Number((String(ch.what).match(/\(version (\d+)\)/) || [])[1] || 0);
  const edit = ver ? await prisma.strategy_edits.findFirst({ where: { strategy_id: ch.strategy_id, version: ver }, orderBy: { id: 'desc' } }) : null;
  const detail = edit ? `\nSection: ${edit.section}\nBefore: ${String(edit.old_value || '').slice(0, 5000)}\nAfter: ${String(edit.new_value || '').slice(0, 5000)}` : '';
  const callAi = ask || (await import('../anthropic')).callClaude;
  const { text } = await callAi(
    `You review changes that the admin or a manager makes to USAIndiaCFO's approved monthly SEO, AEO, GEO and SXO strategy (US-India cross-border tax and finance, YMYL). Judge the change honestly against the plan's data and goals, search intent, accuracy and the reader's experience. Agree when it is right; say plainly when it is risky and what to do instead. Plain English, no em dashes. Reply ONLY JSON between ===JSON=== and ===END===: {"verdict": "good" | "partly right" | "risky", "why": "2-3 sentences", "effect": "what it will change in practice: which pages, which numbers, the schedule, the reader", "betterOption": "only when partly right or risky, else empty", "lesson": "one sentence starting with a verb, for future strategies"}`,
    [{ role: 'user', content: `PLAN\n${JSON.stringify(brief).slice(0, 12000)}\n\nCHANGE\nWhat: ${ch.what}\nWhy (as given): ${ch.why}\nBy: ${ch.approved_by}${detail}` }],
    undefined,
    { maxUses: 0, effort: 'medium', model: process.env.STRATEGY_REVIEW_MODEL || 'claude-sonnet-5-5', feature: 'strategy' }
  );
  const m = String(text || '').match(/===JSON===([\s\S]*?)===END===/);
  let j: any = null;
  try { j = JSON.parse((m ? m[1] : text).trim()); } catch { j = null; }
  if (!j) return null;
  const review = {
    verdict: ['good', 'partly right', 'risky'].includes(String(j.verdict)) ? String(j.verdict) : 'partly right',
    why: String(j.why || '').slice(0, 800),
    effect: String(j.effect || '').slice(0, 800),
    betterOption: String(j.betterOption || '').slice(0, 600),
    lesson: String(j.lesson || '').slice(0, 300),
  };
  await prisma.strategy_changes.update({ where: { id: ch.id }, data: { review: JSON.stringify(review) } });
  if (review.lesson.length > 15) {
    const { remember } = await import('../agentMemory');
    await remember({ agent: 'strategy', kind: 'lesson', title: review.lesson.slice(0, 150), body: `${review.lesson} (from a ${review.verdict} change: ${ch.what.slice(0, 200)})`, source: 'strategy-change', sourceRef: `strategy_change:${ch.id}` }).catch(() => {});
  }
  return review;
}

// Broken links from a Screaming Frog links export ("All Outlinks" / "All Inlinks": Source,
// Destination, Status Code). Returns [] for exports without those columns.
export function parseLinksExport(buf: Buffer) {
  const wb = XLSX.read(buf, { type: 'buffer' });
  const rows: any[] = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
  if (!rows.length) return { linksCount: 0, issues: [] };
  const keys = Object.keys(rows[0]);
  const find = (re) => keys.find((k) => re.test(k));
  const src = find(/^source$/i);
  const dst = find(/^destination$/i);
  const code = find(/^status code$/i);
  if (!src || !dst) return { linksCount: 0, issues: [] };
  const issues = [];
  for (const r of rows) {
    const status = parseInt(r[code], 10);
    if (status >= 400 || status === 0) issues.push({ source: String(r[src]), target: String(r[dst]), status: status || 'no response' });
  }
  return { linksCount: rows.length, issues: issues.slice(0, 500) };
}

// Upload gate. Stores the file, parses it, and rebuilds Section 8 of every unapproved strategy.
export async function uploadCrawl(file: File, uploader: string) {
  const name = file.name || 'crawl.csv';
  if (!/\.(csv|xlsx|xls)$/i.test(name)) throw Object.assign(new Error('Upload a CSV or XLSX Screaming Frog export.'), { status: 400 });
  const buf = Buffer.from(await file.arrayBuffer());
  const links = parseLinksExport(buf);
  // A links export has no page-level columns; the page parser is used when it has them.
  let pages: any = { totalUrls: 0, brokenCount: links.issues.length, missingTitleCount: 0, duplicateTitleCount: 0, missingMetaCount: 0, thinContentCount: 0, problemUrls: [] };
  try {
    const p = parseScreamingFrogCsv(buf);
    if (p.columnsFound?.titleKey || p.columnsFound?.statusCodeKey) pages = p;
  } catch {
    /* links-only export */
  }
  const key = `crawls/${Date.now()}-${name.replace(/[^a-z0-9._-]+/gi, '_')}`;
  await saveFile(key, buf, /\.csv$/i.test(name) ? 'text/csv' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  const created = await prisma.technical_crawls.create({
    data: {
      filename: name,
      total_urls: pages.totalUrls,
      broken_count: Math.max(pages.brokenCount || 0, links.issues.length),
      missing_title_count: pages.missingTitleCount,
      duplicate_title_count: pages.duplicateTitleCount,
      missing_meta_count: pages.missingMetaCount,
      thin_content_count: pages.thinContentCount,
      problem_urls: JSON.stringify(pages.problemUrls || []),
      file_key: key,
      uploaded_by: uploader,
      links_count: links.linksCount,
      link_issues: JSON.stringify(links.issues),
    },
  });

  const crawl = { uploadedAt: created.created_at, uploadedBy: uploader, totalUrls: created.total_urls, problems: pages.problemUrls || [], linkIssues: links.issues };
  const open = await prisma.seo_strategies.findMany({ where: { status: 'pending_review', plan_json: { not: null } } });
  for (const s of open) {
    const plan = JSON.parse(s.plan_json);
    const aiFixes = (plan.technical?.fixes || []).filter((f) => f.fromAi);
    plan.technical = { ...plan.technical, crawl: { uploadedAt: crawl.uploadedAt, uploadedBy: uploader, totalUrls: crawl.totalUrls }, fixes: [...technicalFixesFromCrawl(crawl), ...aiFixes] };
    const validation = await revalidate(plan);
    await prisma.seo_strategies.update({ where: { id: s.id }, data: { plan_json: JSON.stringify(plan), validation: JSON.stringify(validation) } });
  }
  await activity.log('technical.imported', { entityType: 'technical_crawl', entityId: created.id, details: `${name}: ${links.linksCount} links, ${links.issues.length} broken`, actor: uploader });
  return created;
}
