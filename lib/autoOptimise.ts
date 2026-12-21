// Optimise for SEO, AEO and GEO by itself: every blog waiting for review gets the same optimisation
// the "Optimise for SEO" button runs (lib/optimise.ts), so nobody has to press it. Called by the
// scheduler every 15 minutes (lib/scheduler.ts).
//  - Each blog once. A failed run is tried once more, then left for a person (the button stays).
//  - At most MAX_RUNNING at a time, oldest blog first.
//  - Waits while AI work is paused (AI credits page) or in Testing mode, like other automatic AI work.
//  - Only blogs in review (pending_review): an approved blog's text is not changed under its approval,
//    and a blog already on the website, a LinkedIn article or a draft with almost no text is skipped.
// Turned off with the setting auto_optimise = 'off'.
import prisma from './prisma';
import * as settings from './settings';
import * as activity from './activity';

export const MAX_RUNNING = 2;
const MAX_TRIES = 2;
const MIN_WORDS = 150;
export const AUTO_ACTOR = 'Automatic (Optimise for SEO)';
const words = (html: string | null) => String(html || '').replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length;

// The blogs that still need it, oldest first (only ids; the text is read for a few at a time).
export async function blogsToOptimise(limit = 20): Promise<number[]> {
  const candidates = await prisma.drafts.findMany({
    where: { status: 'pending_review', kind: 'blog', wp_post_url: null },
    orderBy: { id: 'asc' },
    select: { id: true },
    take: 200,
  });
  if (!candidates.length) return [];
  const ids = candidates.map((d) => d.id);
  const audits = await prisma.blog_audits.findMany({ where: { draft_id: { in: ids }, mode: 'optimise' }, select: { draft_id: true, audit_status: true } });
  const { isOptimising } = await import('./optimise');
  const done = new Set<number>();
  const failed = new Map<number, number>();
  for (const a of audits) {
    if (a.draft_id == null) continue;
    // "running" but not running in this server: cut off by a restart (a deploy), so it counts as a
    // failed try and is tried again, instead of the blog looking optimised forever.
    const cutOff = a.audit_status === 'running' && !isOptimising(a.draft_id);
    if (a.audit_status === 'failed' || cutOff) failed.set(a.draft_id, (failed.get(a.draft_id) || 0) + 1);
    else done.add(a.draft_id); // optimised, or running now
  }
  const out: number[] = [];
  for (const id of ids) {
    if (done.has(id) || (failed.get(id) || 0) >= MAX_TRIES) continue;
    const d = await prisma.drafts.findUnique({ where: { id }, select: { content_html: true } });
    if (words(d?.content_html || '') < MIN_WORDS) continue;
    out.push(id);
    if (out.length >= limit) break;
  }
  return out;
}

export async function autoOptimiseDrafts(): Promise<{ started: number[]; skipped?: string }> {
  if ((await settings.get('auto_optimise').catch(() => null)) === 'off') return { started: [], skipped: 'turned off' };
  if ((await settings.get('ai_paused').catch(() => null)) === '1') return { started: [], skipped: 'AI work is paused' };
  const { aiMode } = await import('./aiQueue');
  if ((await aiMode()) === 'testing') return { started: [], skipped: 'Testing mode' };
  const { startOptimise, optimisingCount, isOptimising } = await import('./optimise');
  const free = MAX_RUNNING - optimisingCount();
  if (free <= 0) return { started: [], skipped: 'optimisations already running' };
  const started: number[] = [];
  for (const id of await blogsToOptimise(free * 3)) {
    if (started.length >= free) break;
    if (isOptimising(id)) continue;
    try {
      await startOptimise(id, AUTO_ACTOR);
      started.push(id);
    } catch (e: any) {
      // Changed meanwhile (published, emptied, started by a person): the next run looks again.
      await activity.log('draft.optimise_failed', { entityType: 'draft', entityId: id, details: `Automatic optimise could not start: ${String(e?.message || e).slice(0, 200)}` }).catch(() => {});
    }
  }
  return { started };
}
