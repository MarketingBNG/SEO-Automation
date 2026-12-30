// SEO Lab adapter: the lab's own copy of lib/promptHygiene.ts, with the lab's prompt fixes (Test B, Dec 2026). Production's
// blog flow keeps using lib/promptHygiene.ts unchanged; only lib/seolab imports this copy.
// Keeps the writer's prompt on topic and free of repeats: which client questions and verified facts fit
// the keyword, and which memory lines only say again what the lessons (or an earlier line) already say.
// Pure functions, shared by the dashboard writer (lib/anthropic.ts) and the SEO Lab copies.

// Words too common in our topics to tie a fact or a client question to one keyword on their own
// ("company registration in usa from india" shares "from" and "india" with almost every fact).
const GENERIC = new Set([
  'from', 'with', 'what', 'when', 'where', 'which', 'your', 'about', 'into', 'over', 'under', 'after', 'before', 'between',
  'guide', 'number', 'numbers', 'india', 'indian', 'indians', 'usa', 'united', 'states', 'america', 'american', 'us',
  'company', 'companies', 'business', 'businesses', 'registration', 'register', 'registered', 'form', 'forms', 'filing',
  'file', 'files', 'filed', 'tax', 'taxes', 'online', 'service', 'services', 'how', 'the', 'for', 'and', 'who', 'get',
  'need', 'rule', 'rules', 'apply', 'application', 'identification', 'process', 'step', 'steps', 'year', 'years', 'new',
  'does', 'can', 'are', 'not', 'one', 'all', 'any', 'its', 'this', 'that', 'their', 'have', 'has', 'must',
]);
// Short words that are real topics (EIN, LLC, GST), so a 3-letter word is kept when it is one of these.
const SHORT_TOPICS = new Set(['ein', 'llc', 'odi', 'tds', 'tcs', 'gst', 'roc', 'nri', 'lrs', 'apr', 'boi', 'fdi', 'irs', 'ssn', 'pan', 'sec', 'cfo', 'rbi', 'w-7', 'w-8', 'aif', 'ira', 'ppf']);

const words = (s: string) => String(s || '').toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/).filter(Boolean);

/** The words of a keyword that can tie something to it: distinctive ones first, generic ones as a fallback. */
export function topicWords(keyword: string): { distinctive: string[]; generic: string[] } {
  const all = [...new Set(words(keyword))].filter((w) => w.length > 3 || SHORT_TOPICS.has(w));
  return { distinctive: all.filter((w) => !GENERIC.has(w)), generic: all.filter((w) => GENERIC.has(w) && !['from', 'with', 'how', 'the', 'for', 'and', 'what', 'when', 'where', 'which', 'your', 'who', 'get', 'does', 'can', 'are'].includes(w)) };
}

// A word and its plain variants: "taxes" also matches "tax", "filing" also "file"/"filed".
const variants = (w: string) => {
  const base = w.length > 4 ? w.replace(/(ing|es|s)$/, '') : w;
  return [...new Set([w, base, base.endsWith('e') ? base : `${base}e`])].map((x) => x.replace(/[-]/g, '\\-'));
};
const hasWord = (text: string, w: string) => new RegExp(`(^|[^a-z0-9])(${variants(w).join('|')})(s|es|d|ed|ing)?([^a-z0-9]|$)`, 'i').test(text);

/** How well a piece of text fits a keyword: 0 means it does not. A distinctive word counts double; with no
 *  distinctive word in the keyword, at least two of its generic words must appear (one shared word is chance). */
export function topicScore(keyword: string, text: string): number {
  const { distinctive, generic } = topicWords(keyword);
  const t = String(text || '');
  const d = distinctive.filter((w) => hasWord(t, w)).length;
  const g = generic.filter((w) => hasWord(t, w)).length;
  if (distinctive.length) return d ? d * 2 + g : 0;
  return g >= Math.min(2, generic.length) && g > 0 ? g : 0;
}

/** Up to `limit` items that fit the keyword, best fit first (ties keep their order, newest first). */
export function relevantTo<T>(keyword: string, items: T[], text: (x: T) => string, limit: number): T[] {
  return items
    .map((x, i) => ({ x, i, s: topicScore(keyword, text(x)) }))
    .filter((r) => r.s > 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, limit)
    .map((r) => r.x);
}

const STOP = new Set(['a', 'an', 'the', 'and', 'or', 'of', 'in', 'on', 'to', 'for', 'with', 'by', 'at', 'as', 'is', 'are', 'be', 'it', 'its', 'that', 'this', 'since', 'which', 'every', 'each', 'any', 'not', 'from', 'than', 'then', 'also', 'such', 'their']);
const bag = (s: string) => new Set(words(s).filter((w) => w.length > 1 && !STOP.has(w)));
export function similarity(a: string, b: string): number {
  const x = bag(a), y = bag(b);
  if (!x.size || !y.size) return 0;
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  // Overlap over the shorter text: a line that is a shorter copy of another counts as a repeat.
  return both / Math.min(x.size, y.size);
}

const body = (line: string) => line.replace(/^\s*[-*]\s*/, '').replace(/^\[[^\]]*\]\s*/, '').trim();

/** Drops the "- " lines of `text` that repeat a line of `against` or an earlier line of `text` (same rule told
 *  again in other words). Header lines (not starting with "-") are kept. */
export function dropRepeats(text: string, against = '', threshold = 0.75): string {
  const seen = String(against || '').split('\n').map(body).filter((l) => l.length > 20);
  const out: string[] = [];
  let bullets = 0;
  for (const line of String(text || '').split('\n')) {
    if (!/^\s*[-*]\s/.test(line)) { out.push(line); continue; }
    bullets++;
    const b = body(line);
    if (b.length > 20 && seen.some((s) => similarity(s, b) >= threshold)) continue;
    seen.push(b);
    out.push(line);
  }
  // A block that had lines and lost every one as a repeat is dropped whole, header included.
  return bullets && !out.some((l) => /^\s*[-*]\s/.test(l)) ? '' : out.join('\n');
}

/** Verified facts that fit the keyword, best first, without near-duplicate claims. */
export function factsFor<T extends { claim: string }>(keyword: string, rows: T[], limit = 15): T[] {
  const ranked = relevantTo(keyword, rows, (r) => r.claim, rows.length);
  const out: T[] = [];
  for (const r of ranked) {
    if (out.some((o) => similarity(o.claim, r.claim) >= 0.8)) continue;
    out.push(r);
    if (out.length >= limit) break;
  }
  return out;
}

/** An approved client insight's overview, as one clean bullet list (the stored text often starts with "- "). */
export const insightLines = (overview: string) => String(overview || '').trim().replace(/^[-*]\s+/, '');

/** The client-question lines that fit the keyword, at most `limit`, best fit first. An approved insight is a
 *  meeting's whole list of themes (often 8-10 lines on different subjects), so it is filtered line by line:
 *  an IRA or property question does not ride along because one line of the same meeting was on topic. */
export function clientQuestionLines(keyword: string, insights: { overview?: string | null }[], limit = 10): string[] {
  const lines = insights.flatMap((i) => insightLines(i.overview || '').split('\n'))
    .map((l) => l.replace(/^\s*[-*]\s*/, '').trim())
    .filter((l) => l.length > 15);
  const unique = lines.filter((l, i) => lines.findIndex((m) => similarity(m, l) >= 0.8) === i);
  return keyword ? relevantTo(keyword, unique, (l) => l, limit) : unique.slice(0, limit);
}

// Acronyms with more than one meaning. When a keyword's only distinctive word is one of these, a text that uses the
// acronym in another sense is off topic, even though the word matches (29 Dec 2026, "apr filing": an ITIN fact with
// "Apr 30" in it, "how to open apr file", "What is APR report in BPO?"). `other` = words of the other senses;
// a text naming one of them is kept only when it also names a word of the right sense.
const AMBIGUOUS: Record<string, { sense: RegExp; other: RegExp }> = {
  apr: {
    sense: /\b(annual performance|rbi|reserve bank|odi|overseas (direct )?investment|fema|jv|wos|joint venture|wholly[- ]owned|authori[sz]ed dealer|ad bank|uin|foreign entity|step[- ]down)\b/i,
    other: /\b(bpo|loan|loans|credit|card|cards|interest|percentage|mortgage|apy|open|opener|extension|format of the file|\.apr|auto ?cad|arcgis|software)\b/i,
  },
};
const MONTH = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s*[-–]?\s*\d{1,2}\b|\b\d{1,2}\s*(apr|april)\b|\b(jan|feb|mar)[a-z]*\.?\s*\d{0,2}\s*(-|–|to|through)\s*apr/i;

/** True when `text` uses the keyword's ambiguous acronym in another sense (a month, a file type, a loan rate, BPO). */
export function offSense(keyword: string, text: string): boolean {
  const { distinctive } = topicWords(keyword);
  const amb = distinctive.filter((w) => AMBIGUOUS[w]);
  if (!amb.length || amb.length < distinctive.length) return false; // another distinctive word carries the topic
  const t = String(text || '');
  return amb.every((w) => {
    const a = AMBIGUOUS[w];
    if (a.sense.test(t)) return false;
    if (a.other.test(t)) return true;
    // The acronym only as a month ("Jan 15 - Apr 30", "30 Apr"): no use of it as the topic is left.
    const left = t.replace(new RegExp(MONTH.source, 'gi'), ' ');
    return !new RegExp(`(^|[^a-z0-9])${w}([^a-z0-9]|$)`, 'i').test(left);
  });
}

/** A page or text on the keyword's subject: a word of the keyword (or, for an ambiguous acronym, a word of its right
 *  sense such as "annual performance" for APR) and no sign of another sense. */
/** True when a whole ranking PAGE is about the acronym's other sense, so its words must not become coverage terms:
 *  IIFL's gold-loan "What is APR" page passed the topic check for "apr filing" because it says "APR" throughout (lab,
 *  30 Dec 2026). The title and address decide first; a long page body can mention both senses ("RBI" on a loan page),
 *  so there the other sense must clearly outweigh the keyword's sense. */
export function offSensePage(keyword: string, title: string, url: string, text: string): boolean {
  const { distinctive } = topicWords(keyword);
  const amb = distinctive.filter((w) => AMBIGUOUS[w]);
  if (!amb.length || amb.length < distinctive.length) return false;
  const head = `${title || ''} ${String(url || '').replace(/^https?:\/\/[^/]+/i, '').replace(/[-_/.]+/g, ' ')}`;
  if (amb.every((w) => AMBIGUOUS[w].sense.test(head))) return false;
  if (amb.every((w) => AMBIGUOUS[w].other.test(head))) return true;
  const body = String(text || '').slice(0, 20000);
  const count = (re: RegExp) => (body.match(new RegExp(re.source, 'gi')) || []).length;
  return amb.every((w) => { const sense = count(AMBIGUOUS[w].sense), other = count(AMBIGUOUS[w].other); return sense < 3 && other >= Math.max(3, 2 * sense); });
}

export function onSubject(keyword: string, text: string): boolean {
  const t = String(text || '');
  if (offSense(keyword, t)) return false;
  if (topicScore(keyword, t) > 0) return true;
  return topicWords(keyword).distinctive.some((w) => AMBIGUOUS[w]?.sense.test(t));
}
