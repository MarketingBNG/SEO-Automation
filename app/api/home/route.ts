import prisma from '@/lib/prisma';
import * as settings from '@/lib/settings';
import { needsExpertReview, publishPlan, reviewOverdue } from '@/lib/strategy/core';
import { calendarRowsWhere } from '@/lib/strategy/calendarRows';
import { expertReviewers, requireExpert } from '@/lib/reviewers';
import { methodNotAllowed } from '../_lib/http';
import { jsonResponse, sharedJson } from '@/lib/sharedRead';
import { getMe } from '@/lib/auth';
import { hideVendors, seesCosts } from '@/lib/costsView';

export const runtime = 'nodejs';

// The Home page: what waits for a decision, what publishes next, what needs attention, and what
// went live recently. One call, a handful of small queries, no external services.
// The same for everyone: shared for 5 seconds unless something changes (lib/sharedRead.ts).
export async function GET() {
  const text = await sharedJson('home', 5000, homeNow);
  if (seesCosts(await getMe().catch(() => null))) return jsonResponse(text);
  // Not an admin: no balances, amounts or paid tool names (lib/costsView.ts).
  const home = JSON.parse(text);
  home.attention = (home.attention || []).map((a: { kind: string; title: string; detail: string }) =>
    a.kind === 'credits'
      ? { ...a, title: 'AI work is paused', detail: 'An admin has been told and will start it again.', href: '/' }
      : { ...a, title: hideVendors(a.title), detail: hideVendors(a.detail) });
  return jsonResponse(JSON.stringify(home));
}

async function homeNow() {
  const now = new Date();
  const [strategy, generating, failedKeywords, pendingKeywords, pendingDrafts, onCalendar, recentDrafts, aiPaused, aiPausedReason, creditStamp, creditAlert] = await Promise.all([
    prisma.seo_strategies.findFirst({ where: { status: 'approved', plan_json: { not: null } }, orderBy: { id: 'desc' }, select: { id: true, period: true, end_date: true } }),
    prisma.seo_strategies.findFirst({ where: { status: { in: ['generating', 'paused', 'stopping', 'failed', 'pending_review'] } }, orderBy: { id: 'desc' }, select: { id: true, period: true, status: true, error: true } }),
    // Calendar blogs ('Strategy #' batches) show on their calendar row; Try again would write them a second time.
    prisma.keywords.findMany({ where: { status: 'failed', OR: [{ batch_name: null }, { NOT: { batch_name: { startsWith: 'Strategy #' } } }] }, select: { id: true, keyword: true, error: true }, orderBy: { id: 'desc' }, take: 10 }),
    prisma.keywords.count({ where: { status: 'pending' } }),
    // Drafts that wait for a review; the ones on the calendar are listed with their slot instead.
    prisma.drafts.findMany({ where: { status: 'pending_review' }, select: { id: true, title: true, author: true, updated_at: true, word_count: true, keyword: { select: { keyword: true } } }, orderBy: { id: 'desc' }, take: 40 }),
    prisma.blog_schedule.findMany({ where: { draft_id: { not: null } }, select: { draft_id: true } }),
    prisma.drafts.findMany({ where: { status: 'published', wp_post_url: { not: null } }, select: { id: true, title: true, wp_post_url: true, updated_at: true, author: true }, orderBy: { updated_at: 'desc' }, take: 6 }),
    settings.get('ai_paused'),
    settings.get('ai_paused_reason'),
    Promise.all([settings.get('credit_balance_set_at'), settings.get('credit_balance_usd')]).then((v) => v.join('|')),
    settings.get('credit_alert_80_for'),
  ]);

  // A failed keyword that was tried again and is now pending, drafted or done is no longer a problem.
  const retried = failedKeywords.length
    ? await prisma.keywords.findMany({ where: { status: { not: 'failed' }, keyword: { in: [...new Set(failedKeywords.map((k) => k.keyword))], mode: 'insensitive' } }, select: { id: true, keyword: true } })
    : [];
  const stillFailed = failedKeywords.filter((k) => !retried.some((r) => r.id > k.id && r.keyword.toLowerCase() === k.keyword.toLowerCase()));
  const failedNames = [...new Set(stillFailed.map((k) => k.keyword))];

  const calendarDraftIds = new Set(onCalendar.map((r) => r.draft_id));
  const loose = pendingDrafts.filter((d) => !calendarDraftIds.has(d.id)).slice(0, 20);
  // The newest approved strategy's calendar, plus the blogs of an older approved month that are not
  // live yet (the autopilot still reviews and publishes those, so they must stay visible).
  // The publish logs, rewrite notes and reject feedback of every calendar row are not shown on Home.
  const rows = strategy ? await prisma.blog_schedule.findMany({ where: await calendarRowsWhere(strategy.id), orderBy: { publish_at: 'asc' }, omit: { post_publish_log: true, revision_note: true, reject_feedback: true } }) : [];
  const expertOn = rows.length ? await requireExpert() : false;
  const reviewers = expertOn ? await expertReviewers() : [];
  const view = (r: any) => ({
    id: r.id,
    draft_id: r.draft_id,
    title: r.title,
    author: r.author,
    status: r.status,
    publish_at: r.publish_at,
    wp_post_url: r.wp_post_url,
    cover_url: r.draft_id ? `/api/drafts/${r.draft_id}/cover` : null,
    needs_expert: expertOn && needsExpertReview(r.main_keyword, r.title),
    overdue: reviewOverdue(r, now),
    reviewed_at: r.reviewed_at,
    reviewed_by: r.reviewed_by,
    fact_check: JSON.parse(r.fact_check || 'null'),
    hold_reasons: JSON.parse(r.hold_reasons || '[]'),
    cta: JSON.parse(r.cta || 'null'),
    publish_plan: publishPlan(r, now, { requireExpert: expertOn }),
  });

  const approvals = rows.filter((r) => ['in_review', 'held'].includes(r.status) && r.draft_id && !r.reviewed_at).map(view);
  const upcoming = rows.filter((r) => ['planned', 'drafting', 'in_review', 'held', 'revising', 'rejected', 'paused'].includes(r.status) && !(['in_review', 'held'].includes(r.status) && !r.reviewed_at && r.draft_id)).slice(0, 8).map(view);

  const attention: { kind: string; title: string; detail: string; href: string; row?: unknown }[] = [];
  // The buttons on an attention item (components/shared/blog-move-controls.tsx) need only these; the
  // full row (fact-check log, publish log, CTA...) made Home several hundred KB with many failures.
  const slim = (r: any) => ({ id: r.id, title: r.title, status: r.status, draft_id: r.draft_id, publish_at: r.publish_at, paused_from: r.paused_from, paused_by: r.paused_by });
  if (aiPaused === '1') attention.push({ kind: 'credits', title: 'AI work is paused', detail: `${aiPausedReason || 'AI credits are low.'} Enter the new balance in Settings > AI credits.`, href: '/?tab=settings' });
  else if (creditAlert && creditAlert === creditStamp) attention.push({ kind: 'credits', title: 'AI credits: 80% used', detail: 'Top up at console.anthropic.com, then enter the new balance in Settings > AI credits.', href: '/?tab=settings' });
  if (!strategy) attention.push({ kind: 'strategy', title: 'No approved strategy', detail: generating ? `The ${generating.period} strategy is ${generating.status.replace('_', ' ')}${generating.error ? `: ${generating.error}` : ''}.` : 'Generate a strategy for the next 30 days and approve it; blogs, tracking and fixes start from there.', href: '/?tab=strategy' });
  else if (generating?.status === 'failed' && generating.id > strategy.id) attention.push({ kind: 'strategy', title: `Generating the ${generating.period} strategy failed`, detail: generating.error || 'See Monthly Strategy.', href: '/?tab=strategy' });
  // A held blog whose draft was fixed since (ready for review, no open issues) waits only for its
  // approval, which Home lists already; its old hold reasons are not shown as a problem.
  const heldIds = rows.filter((x) => x.status === 'held' && x.draft_id).map((x) => x.draft_id as number);
  const readyNow = new Set(
    heldIds.length ? (await prisma.drafts.findMany({ where: { id: { in: heldIds }, production_state: 'READY_FOR_REVIEW' }, select: { id: true } })).map((d) => d.id) : []
  );
  for (const r of rows.filter((x) => x.status === 'held' && !readyNow.has(x.draft_id as number))) attention.push({ kind: 'held', title: `Held: ${r.title}`, detail: JSON.parse(r.hold_reasons || '[]').join(' ') || 'See Monthly Strategy.', href: r.draft_id ? `/?tab=drafts&draft=${r.draft_id}` : '/?tab=strategy', row: slim(r) });
  // Failed or stopped-after-a-failure blogs from any month (an older month's blog is not in rows),
  // with their buttons (Resume, Publish now, Already done) right here.
  const broken = await prisma.blog_schedule.findMany({ where: { OR: [{ status: 'failed' }, { status: 'paused', paused_by: { startsWith: 'Automatic' } }] }, orderBy: { publish_at: 'asc' } });
  for (const r of broken) {
    const why = JSON.parse(r.hold_reasons || '[]').join(' ');
    if (r.status === 'failed') attention.push({ kind: 'failed', title: `Publishing failed: ${r.title}`, detail: why || 'The activity log has the error. Fix the cause, or press Already done if it is published.', href: '/?tab=strategy', row: slim(r) });
    else attention.push({ kind: 'stopped', title: `Stopped after a failure: ${r.title}`, detail: why || 'Fix the cause, then press Resume. If it is already published, press Already done.', href: '/?tab=strategy', row: slim(r) });
  }
  for (const r of approvals.filter((x) => x.overdue)) attention.push({ kind: 'overdue', title: `Review overdue: ${r.title}`, detail: 'It has waited more than 48 hours. Approve or reject it.', href: `/?tab=drafts&draft=${r.draft_id}` });
  if (failedNames.length) attention.push({ kind: 'keywords', title: `${failedNames.length} keyword blog${failedNames.length === 1 ? '' : 's'} failed`, detail: `${failedNames.slice(0, 3).join(', ')}${failedNames.length > 3 ? ' and more' : ''}. Open Keywords and press "Try again".`, href: '/?tab=keywords' });

  return {
    strategy: strategy ? { id: strategy.id, period: strategy.period, end_date: strategy.end_date } : null,
    reviewers,
    approvals,
    looseDrafts: loose.map((d) => ({ id: d.id, title: d.title, author: d.author, updated_at: d.updated_at, word_count: d.word_count, keyword: d.keyword?.keyword || null })),
    upcoming,
    attention,
    recent: recentDrafts,
    pendingKeywords,
    checkedAt: now.toISOString(),
  };
}
export { methodNotAllowed as POST, methodNotAllowed as PUT, methodNotAllowed as PATCH, methodNotAllowed as DELETE };
