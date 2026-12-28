// SEO Lab: which of our posts are internal-link candidates for a keyword.
//
// Why. The brief searched the site for each keyword word on its own and scored a post by how many keyword words its
// title holds, as plain substrings. For "irs ein application" that put "IRS non-discrimination testing for the 401(k)
// plan" and "Why India-based AIF needs to register with IRS" at the top of the list (prod, 28 Dec 2026): "irs" is in
// half our titles and says nothing about the topic, while the EIN posts scored the same 1 and fell lower.
// Now a word counts as a whole word (with plain variants: apply / application / applying), common words of our
// topics ("irs", "tax", "india", "application", "form") never qualify a post on their own, and a post needs the
// keyword's distinctive word ("ein") when the keyword has one.

// Words most of our titles share: alone they never make a post on topic.
const COMMON = new Set([
  'irs', 'tax', 'taxes', 'india', 'indian', 'us', 'usa', 'america', 'american', 'united', 'states', 'application', 'apply',
  'form', 'forms', 'number', 'online', 'file', 'filing', 'return', 'returns', 'guide', 'service', 'services', 'company',
  'companies', 'business', 'registration', 'register', 'process', 'cost', 'fee', 'fees', 'rules', 'requirements',
  'step', 'steps', 'complete', 'need', 'know', 'new', 'get', 'how', 'what', 'why', 'when', 'from', 'for', 'and', 'the',
]);

// One stem per word family: "applying" / "application" / "apply" -> "appl", "filing" -> "fil", "taxes" -> "tax".
export function stem(w: string): string {
  const x = w.toLowerCase();
  if (/^appl(y|ies|ied|ying|ication|ications|icant|icants)$/.test(x)) return 'appl';
  return x.length > 4 ? x.replace(/(ations?|ings?|ers?|es|s)$/, '') : x;
}
const words = (s: string) => String(s || '').toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/[\s-]+/).filter((w) => w.length >= 2);

export type LinkCandidate = { title: string; url: string; score: number };

/** The posts that are on the keyword's topic, best first. */
export function pickLinkCandidates(keyword: string, posts: { title: string; url: string }[], limit = 12): LinkCandidate[] {
  const kw = [...new Set(words(keyword).filter((w) => w.length >= 3))];
  const common = (w: string) => COMMON.has(w) || COMMON.has(stem(w)) || /^(19|20)\d\d$/.test(w);
  const distinct = kw.filter((w) => !common(w)).map(stem);
  const all = kw.map(stem);
  const seen = new Set<string>();
  const out: LinkCandidate[] = [];
  for (const p of posts) {
    if (!p?.url || seen.has(p.url)) continue;
    seen.add(p.url);
    const t = new Set(words(p.title).map(stem));
    const d = distinct.filter((w) => t.has(w)).length;
    const a = all.filter((w) => t.has(w)).length;
    // With a distinctive word ("ein"): it must be in the title. Without one ("company registration in usa from
    // india"): three of the keyword's words (or all, if it has fewer), as the keyword plan does.
    const on = distinct.length ? d >= 1 : a >= Math.min(3, all.length);
    if (on) out.push({ title: p.title, url: p.url, score: d * 2 + a });
  }
  return out.sort((x, y) => y.score - x.score).slice(0, limit);
}

/** A search or question on the keyword's topic, by the same rule as a link candidate: SE Ranking's related list for
 *  "itin services" also had "its" (90,500), "itn number", "it number" and "etin" (SEO Lab, 28 Dec 2026). */
export function onTopic(keyword: string, text: string): boolean {
  return pickLinkCandidates(keyword, [{ title: text, url: 'x' }], 1).length > 0;
}
