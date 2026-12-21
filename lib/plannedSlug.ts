// The address a NEW blog gets on the website. Several blogs can share one main keyword ("NRI tax
// filing in India") while being different articles, so the keyword alone is not a unique address.
//
// Before an address is suggested, it is checked against every address already in use or reserved:
//  1. a post on the website (live or not) that is not this blog's own post,
//  2. any other dashboard blog already sent to the website (its wp_post_url),
//  3. any OLDER blog still in the pipeline (in progress, in review, approved): the addresses it
//     would get are reserved for it, so two unpublished blogs on one topic never show or get the
//     same address. The older blog keeps the plain keyword address; the newer one uses its title.
// The keyword address is used while it is free, then keyword + title words, then the title alone,
// and only as a last resort -2, -3. Never used for a post that is already live: it keeps its address.
import prisma from './prisma';
import { seoSlug, postBySlug } from './site';
import { slugFromUrl } from './siteConnector';

// Title words that add nothing to an address.
const FILLER = new Set(['a', 'an', 'the', 'and', 'or', 'for', 'to', 'of', 'in', 'on', 'with', 'your', 'is', 'are', 'how', 'what', 'why', 'when', 'where', 'who', 'which', 'even', 'up', 'do', 'does', 'can', 'should', 'you', 'we', 'our', 'it', 'its', 'this', 'that', 'these', 'those', 'be', 'by', 'from', 'at', 'as', 'vs', 'about', 'into', 'out', 'most', 'more', 'every', 'all', 'need', 'know', 'guide', 'complete', 'ultimate']);

// The addresses a blog may get, best first.
export function slugCandidates(keyword: string, title: string): string[] {
  const base = seoSlug(keyword || title);
  const fromTitle = seoSlug(title);
  // Every word of the title (not cut to 7), minus the keyword's words, filler and repeats.
  const seen = new Set(base.split('-'));
  const extra: string[] = [];
  for (const w of String(title || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9\s-]/g, ' ').split(/[\s-]+/)) {
    if (w && !seen.has(w) && !FILLER.has(w)) {
      seen.add(w);
      extra.push(w);
    }
  }
  const keywordPlusTitle = [...base.split('-'), ...extra].filter(Boolean).slice(0, 8).join('-');
  return [...new Set([base, keywordPlusTitle, fromTitle].filter(Boolean))];
}

const PIPELINE = ['in_progress', 'pending_review', 'approved'];

// Every address another dashboard blog holds (sent to the website) or reserves (older, in the pipeline).
async function dashboardAddresses(draftId: number | null): Promise<Set<string>> {
  const notMe = draftId != null ? { id: { not: draftId } } : {};
  const [sent, older] = await Promise.all([
    prisma.drafts.findMany({ where: { wp_post_url: { not: null }, ...notMe }, select: { wp_post_url: true } }),
    prisma.drafts.findMany({
      where: { status: { in: PIPELINE }, wp_post_url: null, kind: 'blog', ...(draftId != null ? { id: { lt: draftId } } : {}) },
      select: { id: true, title: true, keyword: { select: { keyword: true } } },
    }),
  ]);
  const used = new Set<string>();
  for (const d of sent) {
    const s = slugFromUrl(d.wp_post_url || '');
    if (s) used.add(s);
  }
  if (older.length) {
    const scheds = await prisma.blog_schedule.findMany({ where: { draft_id: { in: older.map((d) => d.id) } }, select: { draft_id: true, main_keyword: true } });
    const kwOf = new Map(scheds.map((s) => [s.draft_id, s.main_keyword]));
    for (const d of older) {
      for (const s of slugCandidates(String(kwOf.get(d.id) || d.keyword?.keyword || d.title || ''), String(d.title || ''))) used.add(s);
    }
  }
  return used;
}

export async function plannedSlug({ keyword, title, draftId = null, ownPostId = null }: { keyword?: string | null; title?: string | null; draftId?: number | null; ownPostId?: number | null }): Promise<string> {
  const used = await dashboardAddresses(draftId);
  const free = async (slug: string) => {
    if (used.has(slug)) return false;
    const onSite = await postBySlug(slug);
    return !onSite || (ownPostId != null && onSite.id === ownPostId);
  };
  const options = slugCandidates(String(keyword || ''), String(title || ''));
  for (const s of options) if (await free(s)) return s;
  const last = options[options.length - 1] || 'blog';
  for (let n = 2; n < 50; n++) if (await free(`${last}-${n}`)) return `${last}-${n}`;
  throw new Error(`No free address found for /${last}/ on the website.`);
}
