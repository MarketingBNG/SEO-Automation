// @ts-nocheck -- reads untyped term, plan and SERP JSON, like production.
// SEO Lab: the checks production runs on a blog after writing it, for a blog written in Claude.ai from a lab
// prompt and pasted back. Parallel to production, which runs them on its own drafts:
//  - content score: lib/strategy/autopilot.ts surferScore (share of the recommended terms the text uses, 75 or
//    more to publish); the terms are the clone's (the same 40 the lab prompt's keyword plan was given) instead of
//    Surfer's Content Editor;
//  - writing rules: production's writingRuleIssues (lib/strategy/core.ts), imported read-only;
//  - keyword panel: production's analyzeKeywords (lib/blogKeywords.ts, the Keywords panel in Drafts & Review);
//  - plagiarism: a copy of lib/originality.ts checkOriginality with Google results from lib/seolab/labSerp.ts
//    (saved snapshot, else the OpenSerp clone through Webshare IPs) instead of SERPHouse, plus the pages the clone's
//    terms were read from, and Bing / DuckDuckGo's top 10 when too few Google links are readable. Copyscape (paid)
//    is not called.
// Nothing is written to the database and no AI is called.
import prisma from '@/lib/prisma';
import { writingRuleIssues } from '@/lib/strategy/core';
import { analyzeKeywords } from '@/lib/blogKeywords';
import { plainText, compare, failed, MAX_SHARE, MAX_RUN, type Match } from '@/lib/originality';
import { publicSite } from '@/lib/siteConnector';
import { getTermsForKeyword } from '@/lib/openserp/adapters';
import { narrowCloneTerms } from '@/lib/seolab/termSelect';
import { labSerp, serpStats, resetSerpStats } from '@/lib/seolab/labSerp';
import { searchFirst } from '@/lib/openserp/client';
import { unwrapRedirect, isEngineLink } from '@/lib/openserp/terms';

const HOST = () => new URL(publicSite()).hostname.replace(/^www\./, '');
const SKIP = /(youtube|reddit|quora|facebook|linkedin|instagram|twitter|x)\.com|\.pdf($|\?)/i;
export const SCORE_MIN = 75; // writingRuleIssues: "Surfer score is N; it must be 75 or more."

// ---- The pasted blog: Claude.ai's ===TITLE=== / ===META=== / ===CONTENT=== answer, or plain HTML / Markdown.
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function inline(s: string) {
  return esc(s)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+|\/[^)\s]*)\)/g, '<a href="$2">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
}
export function markdownToHtml(md: string): string {
  const out: string[] = [];
  let list: string[] | null = null;
  const flush = () => {
    if (list) out.push(`<ul>${list.map((li) => `<li>${li}</li>`).join('')}</ul>`);
    list = null;
  };
  for (const block of md.replace(/\r/g, '').split(/\n{2,}/)) {
    for (const line of block.split('\n')) {
      const t = line.trim();
      if (!t) continue;
      const h = t.match(/^(#{1,4})\s+(.*)$/);
      const li = t.match(/^[-*]\s+(.*)$/) || t.match(/^\d+[.)]\s+(.*)$/);
      if (h) {
        flush();
        out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`);
      } else if (li) {
        (list ||= []).push(inline(li[1]));
      } else {
        flush();
        out.push(`<p>${inline(t)}</p>`);
      }
    }
    flush();
  }
  return out.join('\n');
}

const section = (text: string, name: string) => text.match(new RegExp(`===${name}===\\s*([\\s\\S]*?)(?====[A-Z_]+===|$)`))?.[1]?.trim() || '';

export function parsePastedBlog(text: string): { title: string; meta: string; html: string } {
  const raw = String(text || '');
  if (/===CONTENT===/.test(raw)) {
    const content = section(raw, 'CONTENT');
    return { title: section(raw, 'TITLE'), meta: section(raw, 'META'), html: /<(p|h[1-6]|ul|ol|div)\b/i.test(content) ? content : markdownToHtml(content) };
  }
  if (/<(p|h[1-6]|ul|ol|div)\b/i.test(raw)) {
    const title = raw.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1]?.replace(/<[^>]+>/g, '').trim() || '';
    return { title, meta: '', html: raw };
  }
  const html = markdownToHtml(raw);
  const title = html.match(/<h1>([\s\S]*?)<\/h1>/)?.[1]?.replace(/<[^>]+>/g, '').trim() || '';
  return { title, meta: '', html };
}

// ---- Content score: autopilot.ts surferScore, same formula, on the clone's terms.
export function termScore(terms: string[], html: string) {
  const text = String(html).replace(/<[^>]+>/g, ' ').toLowerCase();
  const used = terms.filter((t) => text.includes(t));
  return { score: terms.length ? Math.round((used.length / terms.length) * 100) : null, used, missing: terms.filter((t) => !text.includes(t)) };
}

// ---- Plagiarism: lib/originality.ts checkOriginality, with lab Google results.
async function pageText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { 'User-Agent': 'Mozilla/5.0 (compatible; USAIndiaCFO-SEO/1.0)' } });
    if (!res.ok || !/text\/html/i.test(res.headers.get('content-type') || '')) return null;
    const html = (await res.text()).slice(0, 2_000_000);
    const main = html.match(/<(article|main)\b[\s\S]*?<\/\1>/i)?.[0] || html;
    return plainText(main);
  } catch {
    return null;
  }
}
function organic(serp: any): string[] {
  const list = serp?.results?.results?.organic || serp?.results?.organic || [];
  return (Array.isArray(list) ? list : []).map((r: any) => String(r.link || r.url || '')).filter((u: string) => /^https?:\/\//.test(u));
}

export async function labOriginality({ html, keyword, extraPages = [] }: { html: string; keyword: string; extraPages?: string[] }) {
  const text = plainText(html);
  const own = HOST();
  const urls = new Set<string>();
  // Only real pages: Google's unresolved /goto links are never opened from this network (search-engine traffic
  // leaves through Webshare only), and the clone shows those as bare domains, so both are skipped.
  const add = (raw: string) => {
    const u = unwrapRedirect(String(raw || '').trim());
    try {
      if (/^https?:\/\//.test(u) && !isEngineLink(u) && !SKIP.test(u) && new URL(u).hostname.replace(/^www\./, '') !== own) urls.add(u);
    } catch {}
  };
  if (keyword) {
    const [us, india] = await Promise.all([labSerp({ q: keyword, loc: 'United States' }).catch(() => null), labSerp({ q: keyword, loc: 'India' }).catch(() => null)]);
    for (const u of [...organic(us).slice(0, 10), ...organic(india).slice(0, 10)]) add(u);
    // The top pages the clone's terms were read from (the same ranking pages, already resolved when they could be).
    for (const u of extraPages) add(u);
    // Too few readable Google links: Bing / DuckDuckGo's top 10 for the keyword (clone, Webshare IPs, daily cap).
    if (urls.size < 5) {
      const fb = await searchFirst(keyword, { limit: 10, region: 'US' }, ['bing', 'duckduckgo']).catch(() => null);
      for (const r of fb?.error ? [] : fb?.results || []) add(r.url);
    }
  }
  const matches: Match[] = [];
  const pages = await Promise.all([...urls].slice(0, 15).map(async (u) => ({ u, t: await pageText(u) })));
  for (const p of pages) if (p.t) matches.push(compare(text, p.t, p.u));
  // Our own published blogs (read only): two posts saying the same thing compete with each other in Google.
  const ownPosts = await prisma.drafts.findMany({ where: { status: 'published' }, select: { content_html: true, wp_post_url: true, title: true }, orderBy: { id: 'desc' }, take: 200 }).catch(() => []);
  for (const d of ownPosts) matches.push(compare(text, plainText(d.content_html || ''), d.wp_post_url || `our draft "${d.title}"`));
  const ranked = matches.filter((m) => m.share > 0 || m.longestRun > 0).sort((a, b) => b.longestRun - a.longestRun || b.share - a.share);
  const bad = ranked.filter(failed);
  const read = pages.filter((p) => p.t).length;
  const note = read ? undefined : 'No top-ranking pages could be read today (Google links unresolved, daily search cap reached or pages blocked), so only our own blogs were compared.';
  return { ok: bad.length === 0, checkedAt: new Date().toISOString(), sources: read + ownPosts.length, googlePages: read, ownPosts: ownPosts.length, matches: (bad.length ? bad : ranked).slice(0, 5), worst: ranked[0] || null, note, limits: { maxShare: MAX_SHARE, maxRun: MAX_RUN } };
}

// ---- Everything production checks after writing, on one pasted blog.
export async function checkLabBlog({ keyword, text, keywordPlan }: { keyword: string; text: string; keywordPlan?: any }) {
  const blog = parsePastedBlog(text);
  if (plainText(blog.html).trim().split(/\s+/).length < 50) throw new Error('Paste the whole blog (Claude.ai\'s answer, or its HTML or text): fewer than 50 words came through.');
  resetSerpStats();
  const notes: string[] = [];

  // Recommended terms: the same narrowed clone list the lab prompt's keyword plan used.
  let terms: string[] = [];
  let termPages: string[] = [];
  try {
    const r = narrowCloneTerms(await getTermsForKeyword(keyword), { keyword });
    terms = (r?.terms || []).map((t) => String(t.term || t.phrase || t).toLowerCase()).filter(Boolean);
    termPages = Array.isArray(r?.pages) ? r.pages : [];
  } catch (e: any) {
    notes.push(`Content score not available: the recommended terms could not be read (${e.message}).`);
  }
  const score = termScore(terms, blog.html);
  if (score.score === null && !notes.length) notes.push('Content score not available: no recommended terms came back for this keyword.');

  // Production's pre-publish checks (lib/strategy/autopilot.ts): a reviewer placeholder left in the text, then the writing rules.
  const rules = [
    ...(/\[(PRACTITIONER NOTE NEEDED|VERIFY|AUTHOR NAME|REVIEWER NAME|VISUAL SUGGESTION)/i.test(blog.html) ? ['Draft still has a reviewer placeholder.'] : []),
    ...writingRuleIssues({ title: blog.title, meta: blog.meta, html: blog.html, surferScore: score.score, siteHost: HOST() }),
  ];
  const keywords = analyzeKeywords({ keyword, title: blog.title, meta: blog.meta, content: blog.html, plan: keywordPlan || null });
  if (!keywordPlan) notes.push('Keyword panel without the keyword plan: build (or rebuild) the prompt for this keyword first, then check again.');
  const plagiarism = await labOriginality({ html: blog.html, keyword, extraPages: termPages });

  return {
    keyword,
    checkedAt: new Date().toISOString(),
    blog: { title: blog.title, metaLength: blog.meta.length, words: keywords.words },
    score: { ...score, min: SCORE_MIN, terms: terms.length },
    rules,
    keywords,
    plagiarism,
    google: { ...serpStats, errors: [...serpStats.errors] },
    notes,
    ok: rules.length === 0 && plagiarism.ok,
  };
}
