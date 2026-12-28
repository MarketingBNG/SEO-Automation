// @ts-nocheck -- mirrors the prompt assembly in lib/anthropic.ts researchAndWriteBlog (untyped).
// SEO Lab: builds the SAME writer prompt production builds before a draft, but from the lab brief
// (SE Ranking real + SERPHouse/Surfer clones). Nothing is written and no AI is called: the result
// is text to paste into the writer by hand. Production files are imported, never modified.
import { gatherLabBrief } from './brief';
import { formatBrief, aiOverviewSummary } from '@/lib/researchBrief';
import { buildKeywordPlan } from '@/lib/blogKeywords';
import { chooseKeywords, planForPrompt } from './keywordPlanner';
import { topResultsLength, visibleWords } from '@/lib/topLength';
import { lengthTarget } from '@/lib/strategy/core';
import { ctaFor, approvedFactsFor } from '@/lib/anthropic';
import { refreshUrlFrom, dropRefreshTarget, refreshBlock } from './refreshContext';
import { buildLabSystemPrompt } from './writerSystem';
import { refreshMustKeep, pageHeadings, competitorSections } from './refreshOutline';
import { isEngineLink } from '@/lib/openserp/terms';
import { buildLabCompactSystemPrompt, formatLabBriefCompact, overviewOf } from './writerCompact';

// Short prompt by default (same rules and data, about a third of the length); LAB_WRITER_PROMPT=full gives
// the word-for-word copy of production's writer instructions and brief.
const FULL = () => String(process.env.LAB_WRITER_PROMPT || '').toLowerCase() === 'full';
import * as settings from '@/lib/settings';

// Same default the production writer uses for its search budget line.
const WRITER_SEARCHES = () => Number(process.env.WRITER_MAX_SEARCHES) || 40;

const decodeHtml = (s) =>
  String(s || '')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ').trim();

// Blog headline: which words the titles ranking now share. A word or two-word phrase counts when at
// least 2 (and a quarter) of the top titles use it; the site name after " | " or " - " is dropped,
// and so is each result's own brand word. Built from the titles already fetched: no extra search.
const TITLE_STOP = new Set(['a', 'an', 'the', 'and', 'or', 'for', 'to', 'of', 'in', 'on', 'with', 'from', 'your', 'is', 'are', 'vs', 'do', 'does', 'can', 'i', 'my', 'it', 'be', 'by', 'at', 'as', 'that', 'this', 'you', 'we', 'will', 'have', 'has', 'what', 'how', 'why', 'when', 'which', 'who', 'all', 'about', 'our', 'its', 'more', 'than', 'into', 'up', 'out', 'com', 'www']);
function headlineTerms(organic, keyword, surferTerms) {
  const seen = new Set();
  const titles = [];
  for (const r of organic) {
    const link = String(r.link || '');
    if (!r.title || seen.has(link)) continue;
    seen.add(link);
    let host = '';
    try { host = new URL(link).hostname.replace(/^www\./, ''); } catch {}
    const brand = host.split('.').slice(0, -1).join(' ').toLowerCase();
    const clean = decodeHtml(r.title).replace(/\s+[|\u2013\u2014-]\s+[^|\u2013\u2014-]*$/, '');
    const words = clean.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w && !(brand && brand.split(' ').includes(w)));
    titles.push({ title: decodeHtml(r.title), words });
  }
  if (titles.length < 2) return { titles: titles.map((t) => t.title), terms: [] };
  const has = (t, phrase) => ` ${t.words.join(' ')} `.includes(` ${phrase} `);
  const cands = new Set();
  for (const t of titles) {
    t.words.forEach((w, i) => {
      if (w.length >= 2 && !TITLE_STOP.has(w)) cands.add(w);
      const n = t.words[i + 1];
      if (n && !TITLE_STOP.has(w) && !TITLE_STOP.has(n)) cands.add(`${w} ${n}`);
    });
  }
  for (const st of surferTerms || []) if (st?.term) cands.add(String(st.term).toLowerCase());
  const need = Math.max(2, Math.ceil(titles.length * 0.25));
  let list = [...cands].map((term) => ({ term, titles: titles.filter((t) => has(t, term)).length })).filter((x) => x.titles >= need);
  // A single word is dropped when a kept two-word phrase holding it is used by as many titles.
  list = list.filter((x) => x.term.includes(' ') || !list.some((y) => y.term.includes(' ') && y.term.split(' ').includes(x.term) && y.titles >= x.titles));
  const kw = ` ${String(keyword).toLowerCase()} `;
  list.sort((a, b) => b.titles - a.titles || b.term.split(' ').length - a.term.split(' ').length);
  return {
    titles: titles.map((t) => t.title).slice(0, 8),
    terms: list.slice(0, 12).map((x) => ({ term: x.term, titles: x.titles, of: titles.length, inKeyword: kw.includes(` ${x.term} `) })),
  };
}

// The same research the prompt carries, grouped by pillar (SEO / AEO / GEO / SXO) so the Lab view
// can show it in boxes. Built from data already fetched for the prompt: no extra search or quota.
function pillarSections(brief, chosen, keyword, length, cta, known) {
  const organicUS = brief.serp?.results?.results?.organic || [];
  const organicIN = brief.serpIndia?.results?.results?.organic || [];
  const main = organicUS.length ? organicUS : organicIN;
  const ours = (list) => list.find((r) => String(r.link || '').includes('usaindiacfo.com') || String(r.domain || '').endsWith('usaindiacfo.com'));
  const rankOf = (list) => (list.length ? (ours(list)?.position ?? 0) : null);
  const googleRelated = [
    ...new Set(
      [...(brief.serp?.results?.results?.related_search || []), ...(brief.serpIndia?.results?.results?.related_search || [])]
        .map((r) => decodeHtml(r.title)).filter(Boolean)
    ),
  ].slice(0, 10);
  const overview = overviewOf(brief, aiOverviewSummary);
  const head = headlineTerms([...organicUS.slice(0, 10), ...organicIN.slice(0, 10)], keyword, brief.surfer?.terms);
  return {
    headline: {
      primary: keyword,
      rule: 'The primary keyword in the first 5 words of the title; keep the title under about 60 characters so Google shows it whole.',
      mustUse: head.terms,
      topTitles: head.titles,
    },
    seo: {
      primary: keyword,
      placement: chosen.placement.find((p) => p.type === 'primary')?.place || '',
      secondary: chosen.secondary.map((s) => ({ keyword: s.keyword, volume: s.volume, variants: (s.variants || []).slice(0, 3) })),
      related: [...chosen.related.map((r) => r.keyword), ...googleRelated.filter((g) => !chosen.related.some((r) => r.keyword === g))].slice(0, 10),
      tracked: (chosen.tracked || []).map((t) => ({ keyword: t.keyword, position: t.position ?? null })),
      terms: (brief.surfer?.terms || []).slice(0, 30).map((t) => ({ term: t.term, min: t.target_range?.min ?? null, max: t.target_range?.max ?? null })),
      market: organicUS.length ? 'US' : organicIN.length ? 'India' : '',
      top: main.slice(0, 8).map((r) => ({ position: r.position, title: decodeHtml(r.title), link: r.link })),
      ourRank: { us: rankOf(organicUS), india: rankOf(organicIN) },
    },
    aeo: {
      faq: chosen.questions.map((q) => ({ question: q.keyword, source: q.source || '' })),
      paa: (brief.peopleAlsoAsk || []).slice(0, 10).map((q) => ({ question: q.question, markets: q.markets || [] })),
      searched: (brief.keywordData?.questions || []).slice(0, 12).map((k) => ({ question: k.keyword, volume: k.volume ?? null })),
    },
    geo: {
      overview: overview ? { points: overview.points, cited: overview.cited.slice(0, 8), citesUs: overview.citesUs } : null,
      facts: known.map((f) => ({ claim: f.claim, source: f.source_url })),
    },
    sxo: {
      length: length?.median ? { min: length.min, median: length.median, max: length.max, basedOn: length.basedOn } : null,
      cta: { service: cta.service, text: cta.text, url: cta.url },
      internalLinks: (brief.internalLinks || []).slice(0, 12).map((l) => ({ title: l.title, url: l.url })),
      ownPages: (brief.ownRankings || []).slice(0, 10).map((r) => ({ query: r.keys?.[0] || "", url: r.keys?.[1] || "", position: Math.round((Number(r.position) || 0) * 10) / 10, impressions: r.impressions ?? 0 })),
    },
  };
}

// The length target from the pages ranking now. Google's links often come back wrapped (a redirect the lab never
// opens), which leaves bare site names and too few readable pages; the pages the terms step already read (real
// addresses) are measured as well, so a target can still be set. No search is made for it.
const OWN = /usaindiacfo\.com/i;
const SKIP = /(youtube|reddit|quora|facebook|linkedin|instagram|twitter|x)\.com|\.pdf($|\?)/i;
async function labLength(brief, cap) {
  const first = await topResultsLength(brief, cap).catch(() => null);
  if (first?.median) return first;
  const pageUrls = (list) => (Array.isArray(list) ? list : []).map((r) => String(typeof r === 'string' ? r : r?.link || r?.url || '')).filter((u) => /^https?:\/\//.test(u));
  const urls = [...new Set([
    ...pageUrls(brief.serp?.results?.results?.organic).slice(0, 5),
    ...pageUrls(brief.serpIndia?.results?.results?.organic).slice(0, 5),
    ...pageUrls(brief.surfer?.pages),
  ])].filter((u) => !OWN.test(u) && !SKIP.test(u)).slice(0, 10);
  if (!urls.length) return first;
  const counts = (await Promise.all(urls.map(async (u) => {
    try {
      const res = await fetch(u, { signal: AbortSignal.timeout(12000), headers: { 'User-Agent': 'Mozilla/5.0 (compatible; USAIndiaCFO-SEO/1.0)' } });
      if (!res.ok || !/text\/html/i.test(res.headers.get('content-type') || '')) return null;
      return visibleWords(await res.text());
    } catch {
      return null;
    }
  }))).filter((n) => typeof n === 'number');
  const t = lengthTarget(counts, cap);
  return t.median ? { ...t, urls: urls.length } : first;
}

// The sections the ranking pages use (their H2/H3 headings), read directly from the pages (not through the proxy):
// first the pages the terms step read, then the US and India top results. Google redirect links are never opened.
async function labCompetitorSections(brief) {
  const pageUrls = (list) => (Array.isArray(list) ? list : []).map((r) => String(typeof r === 'string' ? r : r?.link || r?.url || '')).filter((u) => /^https?:\/\//.test(u));
  const urls = [...new Set([
    ...pageUrls(brief.surfer?.pages),
    ...pageUrls(brief.serp?.results?.results?.organic).slice(0, 6),
    ...pageUrls(brief.serpIndia?.results?.results?.organic).slice(0, 6),
  ])].filter((u) => !OWN.test(u) && !SKIP.test(u) && !isEngineLink(u)).slice(0, 8);
  const pages = await Promise.all(urls.map(async (url) => {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(12000), headers: { 'User-Agent': 'Mozilla/5.0 (compatible; USAIndiaCFO-SEO/1.0)' } });
      if (!res.ok || !/text\/html/i.test(res.headers.get('content-type') || '')) return null;
      return { url, headings: pageHeadings(await res.text()) };
    } catch {
      return null;
    }
  }));
  const read = pages.filter((p) => p && p.headings.length >= 2);
  return { text: competitorSections(read), pages: read.length };
}

export async function buildLabWriterPrompt(keyword, notes = '', { from = 'lab' } = {}) {
  const brief = await gatherLabBrief(keyword, { includeSurfer: true });
  // A refresh of a live post: that post leaves the internal-link and "our pages" lists, and its current state goes in.
  const refreshUrl = refreshUrlFrom(notes);
  const refreshRow = refreshUrl ? dropRefreshTarget(brief, refreshUrl) : null;
  const refreshBase = refreshUrl ? await refreshBlock(refreshUrl, refreshRow).catch(() => '') : '';
  // The live post's sections, key points and FAQ as a "must keep" list, so the refresh does not depend on the writer
  // opening the page (Test B: every draft lost a live section when it could not).
  const mustKeep = refreshUrl ? await refreshMustKeep(refreshUrl) : null;
  const refresh = [refreshBase, mustKeep?.text].filter(Boolean).join('\n');
  const sectionsBlock = await labCompetitorSections(brief).catch(() => ({ text: '', pages: 0 }));

  // Keyword plan first, exactly as production: decide the plan from the research, then write to it.
  const keywordPlan = buildKeywordPlan(brief, keyword);
  const chosen = chooseKeywords(keywordPlan, keyword);

  const maxWordsCap = parseInt(await settings.get('max_words'), 10) || 1600;
  const measured = await labLength(brief, maxWordsCap);
  const length = measured
    ? { ...measured, max: Math.min(measured.max, maxWordsCap), median: Math.min(measured.median, maxWordsCap), min: Math.min(measured.min, Math.round(maxWordsCap * 0.8)) }
    : null;
  const cta = await ctaFor(keyword, '', notes);
  const known = await approvedFactsFor(keyword).catch(() => []);

  // Gaps the writer must know about, printed in the brief's "Unavailable this run" line (a source that failed is
  // already there): Google gave no People also ask, or too few ranking pages could be read for a length target.
  brief.notes = brief.notes || [];
  const googleOk = (brief.serp?.results?.results?.organic || []).length || (brief.serpIndia?.results?.results?.organic || []).length;
  if (googleOk && !(brief.peopleAlsoAsk || []).length) brief.notes.push('paa: Google showed no People also ask');
  if (!length?.median) brief.notes.push('length: too few ranking pages could be read');
  if (refreshUrl && !mustKeep?.text) brief.notes.push(`refresh unavailable: the live post could not be read (${mustKeep?.error || 'unknown'})`);

  // The same lines, in the same order, as production's userPrompt (lib/anthropic.ts).
  const prompt = [
    `Target keyword: "${keyword}"`,
    `SEARCH BUDGET: up to ${WRITER_SEARCHES()} web searches for the research.`,
    notes ? `Additional context from the content team: ${notes}` : '',
    refresh,
    length?.median
      ? `LENGTH TARGET: ${length.min}-${length.max} words. The ${length.basedOn} pages ranking now that we could read use about ${length.median} words (median). Cover what they cover and what they miss, without padding.`
      : '',
    `CALL TO ACTION: service "${cta.service}". Idea: ${cta.text} Link (use exactly): ${cta.url}`,
    known.length
      ? `FACTS REGISTER (already verified from official sources; reuse them with the same source link when relevant, and still check that each is current):\n${known.map((f) => `- ${f.claim} | ${f.source_url} | checked ${f.last_checked_at || f.created_at}`).join('\n')}`
      : '',
    planForPrompt(chosen),
    sectionsBlock.text,
    FULL() ? formatBrief(brief) : formatLabBriefCompact(brief, chosen, aiOverviewSummary),
  ]
    .filter(Boolean)
    .join('\n\n');

  // One self-contained prompt for Claude.ai: the lab's copy of production's writer instructions (house
  // voice, SEO/AEO/GEO playbook, checks, output format) followed by this article's request.
  const system = FULL() ? await buildLabSystemPrompt({ from, keyword }) : await buildLabCompactSystemPrompt({ from, keyword });
  const finalPrompt = [
    `Write one complete blog article for USAIndiaCFO. Use web search for the research (turn web search on if it is off). PART 1 is your standing instructions as the USAIndiaCFO blog writer; PART 2 is the request for this article. Follow both and reply in EXACTLY the output format at the end of PART 1, with nothing before or after it.`,
    `REPLY FORMAT: plain text in the ===TITLE=== ... ===END=== sections only, as one message. Do NOT make a web page, an artifact, a document, a styled preview or a canvas, and add no CSS, scripts, buttons or design: the article HTML goes inside ===CONTENT=== using only the tags listed there, and the dashboard reads the sections as they are.`,
    '===== PART 1: WRITER INSTRUCTIONS =====',
    system,
    '===== PART 2: THE REQUEST FOR THIS ARTICLE =====',
    prompt,
  ].join('\n\n');

  return {
    keyword,
    prompt,
    finalPrompt,
    sections: pillarSections(brief, chosen, keyword, length, cta, known),
    // The keyword plan the writer was given, as production saves it with the draft (drafts.keyword_plan).
    keywordPlan,
    suppliers: brief.suppliers,
    notes: brief.notes,
    // Where the Google India SERP came from when the live search could not run (the rank check's saved copy).
    serpIndiaSavedAt: brief.serpIndia?.savedAt || null,
    serpSavedAt: brief.serp?.savedAt || null,
    summary: {
      secondaryKeywords: chosen.secondary?.length || 0,
      questions: chosen.questions?.length || 0,
      lengthTarget: length?.median ? { min: length.min, median: length.median, max: length.max, basedOn: length.basedOn } : null,
      cta: { service: cta.service, url: cta.url },
      factsReused: known.length,
      organicUS: brief.serp?.results?.results?.organic?.length || 0,
      organicIndia: brief.serpIndia?.results?.results?.organic?.length || 0,
      paa: brief.peopleAlsoAsk?.length || 0,
      surferTerms: brief.surfer?.terms?.length || 0,
      internalLinks: brief.internalLinks?.length || 0,
      ownPages: brief.ownRankings?.length || 0,
      liveSections: mustKeep?.sections || 0,
      competitorPages: sectionsBlock.pages,
      promptChars: prompt.length,
      finalChars: finalPrompt.length,
    },
  };
}
