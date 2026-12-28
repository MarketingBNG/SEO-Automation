// SEO Lab adapter: the lab's own copy of production's refresh handling, with the lab's prompt fixes (Test B, Dec 2026). Production's
// blog flow keeps using production's refresh handling unchanged; only lib/seolab imports this copy.
// A planned blog can be a refresh of a live post ("Refresh of https://usaindiacfo.com/insights/..." in the notes).
// The writer then needs that post, not a warning against it: the brief listed it as an internal link (so the new
// version linked to itself) and under "our pages ... do not duplicate them", and gave nothing of its current
// content, so the rules' "keep the existing relevant internal links, add a What changed note" could not be met.
import { findPostByUrl } from '@/lib/site';
import { visibleWords } from '@/lib/topLength';

/** The live post address named as "Refresh of <url>" in the notes, or ''. */
export function refreshUrlFrom(notes: string): string {
  const m = String(notes || '').match(/Refresh of (https?:\/\/[^\s]+?)[.,;)]?(?:\s|$)/i);
  return m ? m[1] : '';
}

const key = (u: string) => String(u || '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
export const sameUrl = (a: string, b: string) => !!a && !!b && key(a) === key(b);

/** Takes the post being refreshed out of the brief's internal-link candidates and "our pages" list. Returns its
 *  Search Console row (position, impressions) when it had one, for the refresh note. */
export function dropRefreshTarget(brief: any, url: string): { position?: number; impressions?: number } | null {
  if (!url || !brief) return null;
  brief.internalLinks = (brief.internalLinks || []).filter((l: any) => !sameUrl(l?.url, url));
  const own = brief.ownRankings || [];
  const mine = own.find((r: any) => sameUrl(r?.keys?.[1], url)) || null;
  brief.ownRankings = own.filter((r: any) => !sameUrl(r?.keys?.[1], url));
  return mine ? { position: Number(mine.position), impressions: mine.impressions } : null;
}

const text = (h: string) => String(h || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&#8217;|&rsquo;/g, "'").replace(/&amp;|&#038;/g, '&').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim();

/** What the writer needs to refresh the post: its title, dates, length, current headings and internal links, read
 *  from the website (read-only). Without the website connection it still says what a refresh must do. */
export async function refreshBlock(url: string, ranking: { position?: number; impressions?: number } | null = null): Promise<string> {
  const sc = ranking && ranking.impressions ? `; Search Console: position ${Number(ranking.position || 0).toFixed(1)}, ${ranking.impressions} impressions in 90 days` : '';
  let about = '';
  let detail = '';
  try {
    const post = await findPostByUrl(url);
    const html = String(post.content || '');
    const headings = [...html.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/gi)].map((m) => text(m[1])).filter(Boolean).slice(0, 20);
    const links = [...new Set([...html.matchAll(/<a\s[^>]*href="([^"]+)"/gi)].map((m) => m[1]).filter((h) => /usaindiacfo\.com/i.test(h) && !sameUrl(h, url) && !/contact-us/i.test(h)))].slice(0, 12);
    const date = (d: string | null) => (d ? String(d).slice(0, 10) : '');
    about = ` ("${text(post.title)}"${post.date ? `, published ${date(post.date)}` : ''}${post.modified ? `, last updated ${date(post.modified)}` : ''}, about ${visibleWords(html)} words${sc})`;
    detail = [
      headings.length ? `Its current H2 headings: ${headings.map((h) => `"${h}"`).join('; ')}.` : '',
      links.length ? `Internal links it has now (keep the ones that still fit): ${links.join(', ')}.` : '',
    ].filter(Boolean).join('\n');
  } catch {
    about = sc ? ` (${sc.slice(2)})` : '';
  }
  return [
    `REFRESH: this article replaces the live post at ${url}${about}. It keeps that address, so never link to it from the article and do not treat it as a page to avoid duplicating. Open the live page with web search to see what it says now. Keep what is still correct, change the substance (rates, thresholds, deadlines, examples, newly answered People also ask), follow the current rules and the KEYWORD PLAN, and add a short "What changed in this update" note.`,
    detail,
  ].filter(Boolean).join('\n');
}
