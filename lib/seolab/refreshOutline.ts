// SEO Lab: what the writer must keep from a live post it refreshes, and which sections the ranking pages use.
//
// Why. Test B (28 Dec 2026) had the writer refresh three live posts from the lab prompt. The prompt only said "open
// the live page", the writer could not open it, and every draft lost a section the live post had (FBAR: the PFIC /
// Form 8621 section; company registration: place of effective management and the worked example). The competitor
// pages were reduced to single-word terms, so nothing in the prompt named those topics either. This module puts
// both in the prompt as text: no search, no proxy data (the live post comes from the website connection, or from
// our own public page; competitor pages are the ones the length step already reads).
//
// Lab only: production's writer (lib/refreshContext.ts, lib/anthropic.ts) is not changed.
import { findPostByUrl } from '@/lib/site';

const strip = (h: string) =>
  String(h || '')
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#8217;|&rsquo;|&#039;|&#39;/g, "'")
    .replace(/&#8220;|&#8221;|&ldquo;|&rdquo;|&quot;/g, '"')
    .replace(/&#8211;|&#8212;|&ndash;|&mdash;/g, '-')
    .replace(/&amp;|&#038;/g, '&')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

// Headings that are page furniture, not a topic of the article.
// Also the widgets a service page carries ("From our Insights", "Schedule a call", SEO Lab ITIN prompt, 28 Dec 2026).
const JUNK = /^(search the site|search|menu|related (insights|posts|articles|reading|resources|services)|from (our|the) (insights|blog|articles|resources)|latest (insights|posts|articles|news)|more (insights|articles|posts)|read (more|next)|have a question|questions\?|table of contents|on this page|in this article|share( this)?|leave a (reply|comment)|comments?|about the author|about us|written by|next steps?|conclusion|final thoughts|get in touch|contact( us)?|let'?s talk|talk to (us|an expert)|(schedule|book|request) (a|an|your) (call|consultation|meeting|demo)|get started|subscribe|newsletter|recent posts|categories|tags|you (may|might) also like|key takeaways|our (services|offices|team|clients)|why choose us|testimonials|follow us|quick links|useful links|resources)\b/i;
const FAQ = /^(frequently asked questions|faqs?|common questions)\b/i;

// The article part of a full page: from the first H1 to the author box or related list (our theme), or the whole text.
function articlePart(html: string): string {
  const h1 = html.search(/<h1[\s>]/i);
  let body = h1 >= 0 ? html.slice(h1) : html;
  const end = body.search(/Written by|post-related|class="post-author|Related insights/i);
  if (end > 0) body = body.slice(0, end);
  return body;
}

const words = (s: string, n: number) => {
  const w = s.split(/\s+/).filter(Boolean);
  return w.length > n ? `${w.slice(0, n).join(' ')}…` : w.join(' ');
};

// Forms, sections, schemes and acronyms a section names: the details a shorter rewrite drops first.
function namedItems(text: string): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(/\b(?:Form|Schedule|Section|Rule|Regulation|Publication)\s+[A-Z0-9][A-Za-z0-9-]*(?:\(\w+\))?/g)) found.add(m[0]);
  for (const m of text.matchAll(/\b[A-Z]{2,}s?\b/g)) if (!/^(US|USA|IRS|THE|AND|FAQ|CTA|CPA|CA|NRIS?)$/i.test(m[0])) found.add(m[0]);
  for (const m of text.matchAll(/(?:US\$|\$|₹|Rs\.?\s?)\d[\d,]*(?:\.\d+)?(?:\s?(?:lakh|crore|million))?|\b\d+(?:\.\d+)?%/g)) found.add(m[0].trim());
  return [...found].slice(0, 8);
}

export type Outline = { title: string; sections: { heading: string; point: string; items: string[] }[]; faq: string[]; words: number };

/** The live post's topics: each H2 with its first sentence and the forms, acronyms and figures it names; the FAQ questions. */
export function outlineFromHtml(html: string): Outline {
  const body = articlePart(String(html || ''));
  const title = strip((body.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || '');
  const parts = body.split(/(?=<h2[\s>])/i).filter((p) => /^<h2[\s>]/i.test(p));
  const sections: Outline['sections'] = [];
  const faq: string[] = [];
  for (const part of parts) {
    const heading = strip((part.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i) || [])[1] || '');
    if (!heading || JUNK.test(heading)) continue;
    const rest = part.replace(/<h2[^>]*>[\s\S]*?<\/h2>/i, '');
    if (FAQ.test(heading)) {
      // Questions as H3/H4, or as a bold line or <summary> (older posts).
      for (const m of rest.matchAll(/<(h3|h4|strong|b|summary|dt)[^>]*>([\s\S]*?)<\/\1>/gi)) { const q = strip(m[2]); if (q.endsWith('?') && q.length < 200 && !faq.includes(q)) faq.push(q); }
      continue;
    }
    // A section that is mostly links (a related-posts list, a menu) is a widget, not a topic.
    const linkText = [...rest.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)].map((m) => strip(m[1])).join(' ').length;
    const allText = strip(rest).length;
    if (allText && linkText / allText > 0.6) continue;
    const subs = [...rest.matchAll(/<h3[^>]*>([\s\S]*?)<\/h3>/gi)].map((m) => strip(m[1])).filter((h) => h && !JUNK.test(h));
    const firstP = strip((rest.match(/<(p|li)[^>]*>([\s\S]*?)<\/\1>/i) || [])[2] || '');
    const sentence = (firstP.match(/^.*?[.!?](?=\s|$)/) || [firstP])[0];
    const text = strip(rest);
    sections.push({ heading: subs.length ? `${heading} (with: ${subs.slice(0, 4).join('; ')})` : heading, point: words(sentence, 32), items: namedItems(`${heading} ${subs.join(" ")} ${text}`) });
  }
  return { title, sections: sections.slice(0, 16), faq: faq.slice(0, 20), words: strip(body).split(/\s+/).filter(Boolean).length };
}

async function liveHtml(url: string): Promise<string> {
  try {
    const post = await findPostByUrl(url);
    if (post?.content) return `<h1>${post.title || ''}</h1>${post.content}`;
  } catch {}
  // Our own public page (not a search engine): read directly, no proxy.
  const res = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { 'User-Agent': 'Mozilla/5.0 (compatible; USAIndiaCFO-SEO/1.0)' } });
  if (!res.ok) throw new Error(`live post answered ${res.status}`);
  return res.text();
}

/** The "must keep" block for a refresh, or '' when the live post could not be read (the prompt then says so). */
export async function refreshMustKeep(url: string): Promise<{ text: string; sections: number; words?: number; faq?: number; error?: string }> {
  try {
    const o = outlineFromHtml(await liveHtml(url));
    if (!o.sections.length) return { text: '', sections: 0, error: 'no sections found on the live post' };
    const lines = [
      `MUST KEEP FROM THE LIVE POST (read from ${url} today, ${o.sections.length} sections, about ${o.words} words): every topic below stays in the refresh unless it is now wrong or off-topic; the LENGTH TARGET allows for the live post's size, so cut only repetition and outdated parts. Give these topics room before adding new ones. If you drop or merge one, name it and say why in ===RESEARCH_NOTES===. Re-check every figure; never copy the old wording.`,
      ...o.sections.map((s) => `- "${s.heading}": ${s.point}${s.items.length ? ` [names: ${s.items.join(', ')}]` : ''}`),
      o.faq.length ? `FAQ questions the live post answers now (${o.faq.length}): keep every one still asked, rewritten and re-checked, and add the KEYWORD PLAN's questions first; the 2-4 FAQ rule is for new posts only. ${o.faq.map((q) => `"${q}"`).join('; ')}.` : '',
    ];
    return { text: lines.filter(Boolean).join('\n'), sections: o.sections.length, words: o.words, faq: o.faq.length };
  } catch (e: any) {
    return { text: '', sections: 0, error: String(e?.message || e) };
  }
}

// US state names (and DC): a page that lists offices or centres by state ("Alabama", "Alaska", ...) gives no topic.
const STATES = new Set(('alabama alaska arizona arkansas california colorado connecticut delaware florida georgia hawaii idaho illinois indiana iowa kansas kentucky louisiana maine maryland massachusetts michigan minnesota mississippi missouri montana nebraska nevada ohio oklahoma oregon pennsylvania tennessee texas utah vermont virginia washington wisconsin wyoming').split(' '));
const STATE2 = /^(new (hampshire|jersey|mexico|york)|north (carolina|dakota)|south (carolina|dakota)|rhode island|west virginia|district of columbia|puerto rico)$/i;
const isPlace = (h: string) => STATES.has(h.toLowerCase()) || STATE2.test(h);

/** H2 and H3 headings of one competitor page: the main content only (the site menu left out), without furniture,
 *  FAQ questions, one-word menu items or lists of US states. */
export function pageHeadings(html: string): string[] {
  let body = String(html || '');
  // The page's main part when it marks one (irs.gov puts its menu headings, "File", "Refunds", outside <main>).
  const main = body.match(/<main\b[\s\S]*?<\/main>/i) || body.match(/<article\b[\s\S]*?<\/article>/i);
  if (main) body = main[0];
  body = body.replace(/<(nav|footer|header|aside)[\s>][\s\S]*?<\/\1>/gi, ' ');
  const out: string[] = [];
  for (const m of body.matchAll(/<h([23])[^>]*>([\s\S]*?)<\/h\1>/gi)) {
    const h = strip(m[2]);
    if (h.length < 4 || h.length > 120 || JUNK.test(h) || FAQ.test(h) || isPlace(h)) continue;
    // One word is a menu item ("Refunds", "Forms") unless it is an acronym such as "FBAR".
    if (!/\s/.test(h) && !/^[A-Z0-9-]{3,}$/.test(h)) continue;
    if (!out.includes(h)) out.push(h);
  }
  return out.slice(0, 25);
}

const STOP = new Set('a an and are as at be by can do does for from how i in is it of on or the to vs what when which who why with you your'.split(' '));
const topicWords = (h: string) => [...new Set(h.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)))];

/** The prompt block: topics two or more ranking pages give a heading of their own, then each page's other headings. */
export function competitorSections(pages: { url: string; headings: string[] }[]): string {
  // Pages of one site count as one site; a heading two pages of the same site share is its menu, not a topic.
  const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
  const bySite = new Map<string, string[][]>();
  for (const p of pages) if (p.headings.length) bySite.set(host(p.url), [...(bySite.get(host(p.url)) || []), p.headings]);
  const read = [...bySite.entries()].map(([site, lists]) => {
    const merged: string[] = [];
    for (const l of lists) for (const h of l) if (!(lists.length > 1 && lists.filter((x) => x.includes(h)).length >= 2) && !merged.includes(h)) merged.push(h);
    return { url: `https://${site}/`, headings: merged };
  }).filter((p) => p.headings.length);
  if (!read.length) return '';
  // A topic word set shared by headings on 2+ pages (e.g. "pfic mutual funds"), counted by page.
  const wordPages = new Map<string, Set<number>>();
  read.forEach((p, i) => p.headings.forEach((h) => topicWords(h).forEach((w) => { if (!wordPages.has(w)) wordPages.set(w, new Set()); wordPages.get(w)!.add(i); })));
  const shared = (h: string) => topicWords(h).filter((w) => (wordPages.get(w)?.size || 0) >= 2).length;
  const lines = read.map((p) => `- ${host(p.url)}: ${p.headings.slice(0, 14).map((h) => `"${h}"${shared(h) >= 2 ? '*' : ''}`).join('; ')}`);
  return [
    `SECTIONS THE RANKING PAGES USE (H2/H3 headings of ${read.length} site${read.length > 1 ? 's' : ''} ranking now; * = its topic words appear in headings on 2+ sites). Cover the topics a reader of this keyword needs, especially the * ones and the ones our page lacks; never copy their headings or wording:`,
    ...lines,
  ].join('\n');
}
