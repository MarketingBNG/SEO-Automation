// SEO Lab: picks the coverage terms the writer actually needs out of the clone's raw list.
//
// Why this exists. The Surfer clone (lib/openserp/terms.ts) returns a wide pool, 80 terms by
// default, because a wide pool is the right output for a term builder. The code downstream does
// not use 80: lib/researchBrief.ts formatBrief puts 30 in the writer's prompt, and
// lib/blogKeywords.ts keeps 40 for the keyword plan. So the pool has to be narrowed somewhere,
// and today that happens with a plain .slice() on the clone's own ordering.
//
// A plain slice is the weak part. The clone sorts by (pages x word count), then average frequency.
// That ordering is fine for a dump, but off the top it crowds in page furniture ("read more",
// "privacy policy") and near duplicates ("company registration" next to "registration company"
// and "company"), so the 30 that reach the writer are worth less than 30 good terms would be.
//
// This module does the narrowing on purpose: drop furniture, drop terms contained in a phrase
// already kept, score what is left on how many of the ranking pages use it, then hand back the
// number the code asked for. The clone is not modified and not re-ordered in place; this reads
// its output and returns a new list in the same shape, so formatBrief and blogKeywords keep
// working with no change.

export type RawTerm = {
  term: string;
  target_range?: { min: number; max: number } | null;
  pages?: number;
  avg?: number;
  headings?: number; // pages using the term in a heading (lib/openserp/terms.ts buildTerms)
  background?: number; // share (0-1) of OTHER topics' pages using the term: high means a general word, not this topic's
  nounPhrase?: boolean; // the term is a noun phrase (a thing: "business bank account"), not a verb fragment ("need an ein")
  semantic?: number; // 0-1 closeness of the term's meaning to the topic (a local embedding model)
};

// What the code downstream consumes. Keep these in step with the slices they mirror.
export const PROMPT_TERMS = 30; // lib/researchBrief.ts formatBrief
export const PLAN_TERMS = 40; // lib/blogKeywords.ts

// Words and phrases that sit on almost every page without saying anything about the topic.
// They pass the clone's filters honestly (they really are on most of the ranking pages), which
// is exactly why they have to be named here rather than caught by a frequency rule.
const FURNITURE = [
  'read more', 'learn more', 'click here', 'contact us', 'about us', 'get started', 'sign up',
  'log in', 'privacy policy', 'terms of service', 'terms and conditions', 'all rights reserved',
  'rights reserved', 'cookie', 'cookies', 'newsletter', 'subscribe', 'share this', 'follow us',
  'related posts', 'related articles', 'recent posts', 'leave a comment', 'comments', 'search for',
  'skip to content', 'table of contents', 'frequently asked', 'faq', 'faqs', 'last updated',
  'published on', 'written by', 'min read', 'home page', 'back to top', 'view all', 'see more',
  'book a call', 'free consultation', 'talk to us', 'schedule a call', 'request a quote',
  // Disclaimer boilerplate ("this is information, not tax advice"), read as a phrase across the comma (Test B, FBAR).
  'information not tax', 'not tax advice', 'tax advice', 'legal advice', 'not legal', 'not intended', 'consult a',
];

// One-word terms that are on most pages of any topic and tell the writer nothing to cover (Test B, FBAR: "goes",
// "year", "time", "before", "report", "financial" took prompt slots). A one-word term is kept only when it names
// something: a form, an acronym, a domain word not in this list.
const GENERIC = new Set(('year years time times goes go going get gets make makes made need needs needed use used using ' +
  'also many much new first last next before after during within without help helps important information ' +
  'report reports reporting financial separate advice way ways day days month months people person thing things ' +
  'case cases example examples part parts number numbers type types process step steps option options detail details ' +
  'well able sure keep know even still back own however therefore usually often generally specific certain ' +
  'available required requirement requirements rules rule service services business businesses company companies ' +
  'guide team experts expert support simple easy quick complete full total amount based include includes including ' +
  // Prod, "irs ein application" (28 Dec): "must", "assigned", "purposes", "entities", "address", "tax" took slots.
  'must assigned assign purpose purposes entity entities address addresses tax taxes form forms provide provided ' +
  'following below above name names date dates apply applies applied may allow allows allowed issue issued ' +
  'receive received request requested question questions answer answers check checks free online page site ' +
  // Comparison test vs Surfer (29 Dec 2026, ITIN / EIN): these took writer slots from "certified acceptance agent".
  'no yes prepare prepared file files filed filing filings document documents processing applicant applicants ' +
  'application applications return returns responsible get gets getting').split(/\s+/));
const FURNITURE_SET = new Set(FURNITURE);

// A term is furniture when it is one of the phrases above, or is built only out of their words.
function isFurniture(term: string): boolean {
  const t = term.toLowerCase().trim();
  if (FURNITURE_SET.has(t)) return true;
  return FURNITURE.some((f) => f.includes(' ') && (t === f || t.startsWith(`${f} `) || t.endsWith(` ${f}`)));
}

const words = (t: string) => t.toLowerCase().split(/\s+/).filter(Boolean);

// True when `inner` is a whole-word run inside `outer`: "company registration" inside
// "us company registration", but not "pan" inside "company".
function containedIn(inner: string, outer: string): boolean {
  if (inner === outer) return false;
  return ` ${outer} `.includes(` ${inner} `);
}

export type SelectOptions = {
  limit?: number; // how many terms to return
  keyword?: string; // the target keyword, so terms that carry it rank higher
  totalPages?: number; // how many ranking pages the clone read, for the coverage share
  maxSingleWord?: number; // ceiling on one-word terms, so the list is not all unigrams
  keepFurniture?: boolean; // escape hatch for inspecting what was dropped
  weights?: Partial<Weights>; // scoring weights (tuning against Surfer's lists)
  dropTruncated?: boolean; // drop a phrase that is only a cut-off piece of a longer one used just as much (default true)
};

export type SelectedTerm = RawTerm & { score: number };

export type SelectResult = {
  terms: SelectedTerm[];
  considered: number;
  dropped: { furniture: number; contained: number; singleWordCap: number; overLimit: number };
};

// The score. Coverage comes first on purpose: a term on 5 of 5 ranking pages is a topic the
// writer has to cover, while a term used 20 times on one page is that page's habit. Frequency
// still counts, through a log so a single heavy page cannot dominate, and a phrase that carries
// the keyword gets a small lift because those are the ones a reader scans for.
export type Weights = { coverage: number; heading: number; len2: number; len3: number; len4: number; freq: number; freqCap: number; keyword: number; specific: number; noun: number; semantic: number; single?: number };
// single: a one-word term ranks after the phrases. Surfer's top 30 are almost all 2-4 word phrases ("ein" is 127th in its
// EIN list, "fbar" 136th); ranking single words first kept its phrases out. Tested on Surfer's own 10 pages for 5 keywords
// (29 Dec 2026): Surfer top-30 terms found 71 -> 79 of 150, our 40 in Surfer's recommended list 103 -> 119 of 200.
export const DEFAULT_WEIGHTS: Weights = { coverage: 1, heading: 0, len2: 0.18, len3: 0.26, len4: 0.26, freq: 0.25, freqCap: 0.35, keyword: 0.12, specific: 0, noun: 0, semantic: 0, single: 1 };
function scoreTerm(t: RawTerm, totalPages: number, keywordWords: string[], W: Weights = DEFAULT_WEIGHTS): number {
  const pages = t.pages ?? 1;
  const coverage = totalPages > 0 ? Math.min(1, pages / totalPages) : 0.5;
  const heading = totalPages > 0 ? Math.min(1, (t.headings ?? 0) / totalPages) : 0;
  const w = words(t.term);
  const lengthBonus = w.length === 1 ? -(W.single ?? 0) : w.length === 2 ? W.len2 : w.length === 3 ? W.len3 : W.len4;
  // Topic specificity: used on this topic's pages much more than on other topics' pages (a TF-IDF-like signal).
  const specific = t.background == null ? 0 : Math.max(0, coverage - t.background) * W.specific;
  const freq = Math.log1p(Math.max(0, t.avg ?? 0)) * W.freq; // tapers off fast
  const carriesKeyword = keywordWords.length > 0 && keywordWords.some((k) => w.includes(k)) ? W.keyword : 0;
  const noun = t.nounPhrase ? W.noun : 0;
  const semantic = (t.semantic ?? 0) * W.semantic;
  return coverage * W.coverage + heading * W.heading + lengthBonus + Math.min(W.freqCap, freq) + carriesKeyword + specific + noun + semantic;
}

// Narrows the clone's pool to the terms the code needs, in the clone's own output shape.
export function selectTerms(raw: RawTerm[] | null | undefined, options: SelectOptions = {}): SelectResult {
  const {
    limit = PLAN_TERMS,
    keyword = '',
    totalPages = 0,
    // One-word terms are at most a fifth of the list: Surfer's lists are mostly phrases, and single words crowded out
    // phrases the top pages share (comparison test, 29 Dec 2026).
    maxSingleWord = Math.max(4, Math.round(limit * 0.2)),
    keepFurniture = false,
  } = options;

  const list = (raw || []).filter((t) => t && typeof t.term === 'string' && t.term.trim());
  const considered = list.length;
  const dropped = { furniture: 0, contained: 0, singleWordCap: 0, overLimit: 0 };
  if (!considered) return { terms: [], considered, dropped };

  // When the caller does not say how many pages were read, infer it: the most widely used term
  // was on at least that many pages.
  const pagesRead = totalPages || Math.max(1, ...list.map((t) => t.pages ?? 1));
  const keywordWords = words(keyword).filter((w) => w.length > 2);

  const cleaned = list.filter((t) => {
    if (!keepFurniture && isFurniture(t.term)) { dropped.furniture++; return false; }
    if (!keepFurniture && words(t.term).length === 1 && GENERIC.has(t.term.toLowerCase().trim()) && !keywordWords.includes(t.term.toLowerCase().trim())) { dropped.furniture++; return false; }
    return true;
  });

  // A one-word term that lives inside a phrase used about as widely says nothing the phrase does
  // not already say ("ein" next to "ein number"). This runs before scoring, because the bare word
  // usually scores higher on frequency and would otherwise win the slot and keep the phrase out.
  const survivors = cleaned.filter((t) => {
    if (words(t.term).length !== 1) return true;
    const inner = t.term.toLowerCase();
    const covered = cleaned.some(
      (o) => words(o.term).length > 1
        && containedIn(inner, o.term.toLowerCase())
        && (o.pages ?? 0) >= (t.pages ?? 0) * 0.8
    );
    if (covered) { dropped.contained++; return false; }
    return true;
  });

  // A phrase that is only a cut-off piece of a longer one ("fbar and form" inside "fbar and form 8938", same pages,
  // same use) is the same term cut short: it would take a slot and tell the writer nothing more.
  const whole = options.dropTruncated === false ? survivors : survivors.filter((t) => {
    if (words(t.term).length < 2) return true;
    const inner = t.term.toLowerCase();
    const cut = survivors.some((o) => containedIn(inner, o.term.toLowerCase()) && (o.pages ?? 0) >= (t.pages ?? 0) && (o.avg ?? 0) >= (t.avg ?? 0) * 0.9);
    if (cut) dropped.contained++;
    return !cut;
  });

  const ranked = whole
    .map((t) => ({ ...t, score: scoreTerm(t, pagesRead, keywordWords, { ...DEFAULT_WEIGHTS, ...(options.weights || {}) }) }))
    .sort((a, b) => b.score - a.score || (b.pages ?? 0) - (a.pages ?? 0) || a.term.localeCompare(b.term));

  const kept: SelectedTerm[] = [];
  let singles = 0;
  for (const t of ranked) {
    if (kept.length >= limit) { dropped.overLimit++; continue; }
    const w = words(t.term);
    // A term already inside a phrase we kept adds nothing to the writer's list.
    if (kept.some((k) => containedIn(t.term.toLowerCase(), k.term.toLowerCase()))) { dropped.contained++; continue; }
    if (w.length === 1) {
      if (singles >= maxSingleWord) { dropped.singleWordCap++; continue; }
      singles++;
    }
    kept.push(t);
  }

  return { terms: kept, considered, dropped };
}

// Convenience for the brief: takes the clone's getTermsForKeyword result whole and returns it
// with the terms narrowed, everything else (editorId, source, pages) untouched.
export function narrowCloneTerms(result: any, { keyword = '', limit = PLAN_TERMS }: { keyword?: string; limit?: number } = {}) {
  if (!result || !Array.isArray(result.terms)) return result;
  // The trained model's terms (lib/seolab/termModel), already in Surfer's order, when the pool has them.
  if (Array.isArray(result.modelTerms) && result.modelTerms.length) {
    const terms = result.modelTerms.slice(0, limit);
    return { ...result, terms, termSelection: { model: result.termModel || 'model', considered: result.modelTerms.length, kept: terms.length } };
  }
  const selection = selectTerms(result.terms, {
    limit,
    keyword,
    totalPages: Array.isArray(result.pages) ? result.pages.length : 0,
  });
  return { ...result, terms: selection.terms, termSelection: { ...selection.dropped, considered: selection.considered, kept: selection.terms.length } };
}
