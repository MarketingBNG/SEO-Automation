// SEO Lab adapter: the lab's own copy of lib/keywordPlanner.ts, with the lab's prompt fixes (Test B, Dec 2026). Production's
// blog flow keeps using lib/keywordPlanner.ts unchanged; only lib/seolab imports this copy.
// Decides the keyword plan BEFORE the blog is written, and checks it AFTER.
//
//   research (SE Ranking, Google PAA/related, Surfer)  ->  chooseKeywords()  ->  writer follows the
//   placement map  ->  coverage() checks each planned keyword actually made it into the article.
//
// Near-identical searches ("nri tax india", "nri taxes in india", "tax for nri indians") are grouped
// into one cluster: Google treats them as one intent, so one representative is planned and the rest
// count as covered when the article uses any of them. A variant whose words are all inside the
// primary keyword is already covered by the primary and is not asked for again.

const STOP = new Set(['a', 'an', 'the', 'and', 'or', 'for', 'to', 'of', 'in', 'on', 'with', 'from', 'your', 'how', 'what', 'is', 'are', 'vs', 'do', 'does', 'can', 'i', 'my', 'it', 'be', 'by', 'at', 'as', 'that', 'this', 'you', 'we', 'will', 'have', 'has', 'get', 'need', 'should']);
const SAME = { taxation: 'tax', taxes: 'tax', taxed: 'tax', indian: 'india', indians: 'india', nris: 'nri', returns: 'return', filing: 'file', filed: 'file', files: 'file', companies: 'company', llcs: 'llc', usa: 'us', us: 'us', america: 'us', american: 'us', registry: 'register', registration: 'register', registered: 'register', registering: 'register', expat: 'abroad', expats: 'abroad', expatriate: 'abroad', expatriates: 'abroad', overseas: 'abroad' };
// Search tools return some keywords run together ("u.s.citizen living abroad taxes"): spaced as a reader writes them.
const tidy = (k) => String(k || '').replace(/\b([uU])\.([sS])\.(?=[A-Za-z])/g, '$1.$2. ').replace(/\s+/g, ' ').trim();

const stripHtml = (h) => String(h || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const norm = (s) => ` ${String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
const stem = (w) => SAME[w] || w.replace(/(ies)$/, 'y').replace(/(es|s)$/, '');
const coreTerms = (s) => new Set(String(s || '').toLowerCase().replace(/\bunited states( of america)?\b/g, 'us').replace(/\bu\.s\.(a\.)?/g, 'us ').replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length >= 2 && !STOP.has(w)).map(stem));
const overlap = (a, b) => [...a].filter((t) => b.has(t)).length;
const isSubset = (a, b) => a.size > 0 && [...a].every((t) => b.has(t));

// Words most keywords on our topics share (compared as stems, the way coreTerms gives them: "services" is "servic"):
// one of them in common does not make two keywords the same subject. Years too ("fast ds 2026" is not about relocating
// because both say 2026).
const GENERIC_TERMS = new Set(['tax', 'us', 'india', 'file', 'return', 'company', 'number', 'form', 'online', 'service', 'services', 'registration', 'register', 'guide', 'process', 'income', 'business', 'cost', 'fee', 'cross', 'border', 'filing'].map(stem));
const distinct = (terms) => new Set([...terms].filter((t) => !GENERIC_TERMS.has(t) && !/^(19|20)\d\d$/.test(t)));
// Shares the subject with the primary: a distinctive word in common, or, when the primary is all common words
// ("company registration in usa from india"), three of its words (or all, if it has fewer).
const sameSubject = (terms, primaryTerms) => {
  const d = distinct(primaryTerms);
  return d.size ? overlap(distinct(terms), d) >= 1 : overlap(terms, primaryTerms) >= Math.min(3, primaryTerms.size);
};
// Searches for the computer file of the same name ("open apr file", "apr file format"): another meaning, never planned.
const FILE_SENSE = new Set(['format', 'extension', 'type', 'open', 'opener', 'viewer', 'converter', 'convert', 'reader', 'software', 'app', 'download'].map(stem));
const fileSense = (terms, primaryTerms) => {
  const extra = [...terms].filter((t) => !primaryTerms.has(t));
  return extra.length > 0 && extra.every((t) => FILE_SENSE.has(t)) && (terms.has('file') || terms.has(stem('files')));
};
const clusterKey = (s) => [...coreTerms(s)].sort().join(' ');

function clusterList(items, getText) {
  const map = new Map();
  for (const it of items) {
    const key = clusterKey(getText(it));
    if (!key) continue;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(it);
  }
  return [...map.entries()].map(([key, members]) => ({ key, terms: new Set(key.split(' ')), members }));
}

// Searches that use a wrong name for the subject, and the official name. Readers search them, so they stay in the
// plan, but an article for CAs and CPAs must not put the wrong name in a heading.
const MISNOMERS: [RegExp, string][] = [
  [/\bemployee\s+(identification|id)\b/i, 'Employer Identification Number (EIN)'],
  [/\bemployees?\s+tax\s+id(entification)?\b/i, 'Employer Identification Number (EIN)'],
];
function misnomer(phrase) {
  const hit = MISNOMERS.find(([re]) => re.test(String(phrase || '')));
  return hit ? hit[1] : '';
}

// The keywords chosen for one blog, and where each goes.
function chooseKeywords(plan, keyword) {
  const primaryTerms = coreTerms(keyword);
  const secClusters = clusterList(plan?.secondary || [], (k) => k.keyword);
  const coveredByPrimary: any[] = [];
  const candidates: any[] = [];
  for (const c of secClusters) {
    const rep = [...c.members].sort((a, b) => (b.volume || 0) - (a.volume || 0) || (a.difficulty ?? 99) - (b.difficulty ?? 99))[0];
    const group = { keyword: tidy(rep.keyword), volume: rep.volume ?? null, difficulty: rep.difficulty ?? null, variants: c.members.map((m) => m.keyword).filter((k) => k !== rep.keyword).map(tidy), terms: [...c.terms] };
    if (fileSense(c.terms, primaryTerms)) continue;
    if (isSubset(c.terms, primaryTerms)) coveredByPrimary.push(group);
    // On the subject: a distinctive word of the primary in common when it has one ("non mi apre i file pdf" shares only
    // "file" with "apr filing"), else two of its words ("find a business in us" shares only "us").
    else if (distinct(primaryTerms).size ? overlap(distinct(c.terms), distinct(primaryTerms)) >= 1 : overlap(c.terms, primaryTerms) >= Math.min(2, primaryTerms.size)) candidates.push(group);
  }
  candidates.sort((a, b) => (b.volume || 0) - (a.volume || 0) || (a.difficulty ?? 99) - (b.difficulty ?? 99));
  const secondary = candidates.slice(0, 5);

  const qClusters = clusterList(plan?.questions || [], (q) => q.keyword);
  const relevantQ = qClusters
    .map((c) => ({ ...c.members[0], variants: c.members.slice(1).map((m) => m.keyword), terms: [...c.terms] }))
    .filter((q) => overlap(new Set(q.terms), primaryTerms) >= 1)
    // On the article's subject first: Google's "People also ask" for "apr filing services india" also has "Which tax
    // filing service is best in India?", which shares only common words. Those fill in only when fewer than 2
    // questions are on the subject, and then only with two words in common.
    .map((q) => ({ q, on: sameSubject(new Set(q.terms), primaryTerms), n: overlap(new Set(q.terms), primaryTerms) }))
    .filter((x, _i, all) => x.on || (all.filter((y) => y.on).length < 2 && x.n >= 2))
    .sort((a, b) => Number(b.on) - Number(a.on))
    .map((x) => x.q);
  const paa = relevantQ.filter((q) => /^Google/i.test(q.source || ''));
  const other = relevantQ.filter((q) => !/^Google/i.test(q.source || '')).sort((a, b) => (b.volume || 0) - (a.volume || 0));
  const questions = [...paa, ...other].slice(0, 4);

  const chosenKeys = new Set(secondary.map((s) => s.terms.join(' ')));
  const related = (plan?.relatedSearches || [])
    .map((k) => ({ keyword: k, terms: coreTerms(k) }))
    .filter((r) => overlap(r.terms, primaryTerms) >= 1 && !isSubset(r.terms, primaryTerms) && !chosenKeys.has([...r.terms].sort().join(' ')))
    .slice(0, 4)
    .map((r) => ({ keyword: r.keyword }));

  const surfer = (plan?.surferTerms || []).slice(0, 12);

  // Keywords tracked in SE Ranking on this topic that the plan does not already use: up to 4,
  // keywords we rank 4-30 for first (closest to moving up), then by search volume.
  const usedKeys = new Set([...secondary.flatMap((s) => [s.keyword, ...s.variants]), ...questions.map((q) => q.keyword), ...related.map((r) => r.keyword), keyword].map((k) => String(k).toLowerCase()));
  const tracked = (plan?.tracked || [])
    // On the article's subject, not just sharing a word every keyword has: "ein number india" is not tracked into a
    // post on filing US taxes from India because both contain "india".
    .filter((t) => !usedKeys.has(String(t.keyword).toLowerCase()) && !isSubset(coreTerms(t.keyword), primaryTerms) && sameSubject(coreTerms(t.keyword), primaryTerms))
    .sort((a, b) => Number(b.position >= 4 && b.position <= 30) - Number(a.position >= 4 && a.position <= 30) || (b.volume || 0) - (a.volume || 0))
    .slice(0, 4);

  const placement: any[] = [];
  if (keyword) placement.push({ type: 'primary', keyword, place: 'Title (in the first 5 words), the opening answer (first 100 words), one H2, the meta description once, and the URL slug' });
  // Headings are the reader's questions (reviewer feedback): a secondary keyword goes inside a question or claim in
  // natural wording, never as a bare label ("US companies registration: LLC or C corporation"). A search that
  // misnames the subject ("employee identification number" for the Employer Identification Number) is used once
  // in the text as the way people search, never in a heading, so the post does not repeat the wrong name.
  // Up to 3 heading keywords, each a different theme: three wordings of one idea ("taxes living abroad us citizen",
  // "tax expat us", "taxes for expats") as three headings pull the article off its subject. A keyword that shares
  // its theme (a distinctive word beyond the primary keyword's) with a heading keyword already chosen goes in the body
  // text instead. Words every keyword on the topic has ("tax", "us", "india") do not make a theme.
  let headingSlots = 3;
  const headingThemes: Set<string>[] = [];
  const theme = (terms) => new Set([...distinct(terms)].filter((t) => !primaryTerms.has(t)));
  secondary.forEach((s) => {
    const wrong = misnomer(s.keyword);
    const own = theme(s.terms);
    const heading = !wrong && headingSlots > 0 && !headingThemes.some((h) => overlap(h, own) >= 1);
    if (heading) { headingSlots--; headingThemes.push(own); }
    placement.push({
      type: 'secondary',
      keyword: s.keyword,
      volume: s.volume,
      place: wrong
        ? `Common search wording, not the official name (the official term is "${wrong}"): once in the body text only, for example "often searched as ${s.keyword}"; never in a heading, the title or the meta description`
        : heading
          ? `One H2 or H3 written as the reader's question or a claim, with this keyword inside it in natural wording (never a bare keyword label), plus once in the text under it`
          : 'Once or twice in the body text',
      alsoCounts: wrong ? [] : s.variants,
    });
  });
  questions.forEach((q, i) =>
    placement.push({ type: 'question', keyword: q.keyword, source: q.source, place: i === 0 ? 'A FAQ question (keep the wording); also answer it in the body if it is central' : 'A FAQ question (keep the wording), answered in 40 to 60 words' })
  );
  related.forEach((r) => placement.push({ type: 'related', keyword: r.keyword, place: 'Natural wording in a heading or the body text' }));
  tracked.forEach((t) => placement.push({ type: 'tracked', keyword: t.keyword, position: t.position, place: misnomer(t.keyword) ? 'The body text, once, as the way people search' : 'The body text or inside a reader-question heading, once, where it reads naturally' }));

  return { primary: keyword, secondary, coveredByPrimary, questions, related, surfer, tracked, placement };
}

// Text block for the writer's prompt.
function planForPrompt(chosen) {
  const lines = [
    'KEYWORD PLAN (decided from the research BEFORE writing; place each keyword where it says, in natural sentences; never repeat a phrase just to hit a count):',
    `- PRIMARY: "${chosen.primary}". ${chosen.placement.find((p) => p.type === 'primary')?.place || ''}.`,
  ];
  if (chosen.secondary.length) {
    lines.push('- SECONDARY (same search intent; use each as planned, in your own natural wording if needed):');
    chosen.placement.filter((p) => p.type === 'secondary').forEach((p) => lines.push(`  * "${p.keyword}"${p.volume ? ` (${p.volume}/month)` : ''}: ${p.place}.${p.alsoCounts?.length ? ` Close variants that also count: ${p.alsoCounts.slice(0, 3).map((v) => `"${v}"`).join(', ')}.` : ''}`));
  }
  if (chosen.coveredByPrimary.length) lines.push(`- Already covered by the primary keyword (do not force these): ${chosen.coveredByPrimary.slice(0, 6).map((c) => `"${c.keyword}"`).join(', ')}.`);
  if (chosen.questions.length) {
    lines.push('- QUESTIONS (real searches; these make the FAQ and answer-engine sections):');
    chosen.placement.filter((p) => p.type === 'question').forEach((p) => lines.push(`  * "${p.keyword}" (${p.source}): ${p.place}.`));
  }
  if (chosen.related.length) lines.push(`- RELATED SEARCHES (long-tail wording that fits): ${chosen.related.map((r) => `"${r.keyword}"`).join(', ')}.`);
  if (chosen.tracked?.length) lines.push(`- TRACKED IN SE RANKING (the strategy measures our rankings on these; use each once in the text or inside a reader-question heading, naturally, never as a bare label): ${chosen.tracked.map((t) => `"${t.keyword}"${t.position ? ` (we rank ${t.position})` : ''}`).join(', ')}.`);
  if (chosen.surfer.length) lines.push(`- COVERAGE TERMS from the top-ranking pages (cover the ones that fit; never exceed a maximum): ${chosen.surfer.map((t) => `${t.term}${t.min !== null ? ` (${t.min}${t.max ? `-${t.max}` : '+'})` : ''}`).join('; ')}.`);
  return lines.join('\n');
}

// ---------- checking an article against words/phrases ----------

function splitParts({ title, meta, content }) {
  const html = String(content || '');
  const faqAt = html.search(/<h[23][^>]*>(?:\s|<[^>]+>)*(FAQ|Frequently Asked Questions)/i);
  const faqHtml = faqAt === -1 ? '' : html.slice(faqAt);
  const headings = (html.match(/<h[2-4][^>]*>[\s\S]*?<\/h[2-4]>/gi) || []).map(stripHtml);
  const text = stripHtml(html);
  const units = [title, ...headings, ...text.split(/(?<=[.!?])\s+/)].filter(Boolean);
  return {
    titleN: norm(title),
    metaN: norm(meta),
    textN: norm(`${title} ${text}`),
    headings,
    headingsN: headings.map(norm),
    faqN: norm(stripHtml(faqHtml)),
    openingN: norm(text.split(' ').slice(0, 100).join(' ')),
    unitTerms: units.map((u) => new Set([...coreTerms(u)])),
    text,
  };
}

const count = (h, p) => (p.trim().length < 3 ? 0 : h.split(p).length - 1);

// used: the exact phrase appears. variant: all of its words appear together in one sentence or
// heading (a natural rewording). missing: neither.
function usage(phrase, parts) {
  const p = norm(phrase);
  const total = count(parts.textN, p);
  const terms = coreTerms(phrase);
  const variant = total === 0 && terms.size > 0 && parts.unitTerms.some((u) => [...terms].every((t) => u.has(t)));
  const where: any[] = [];
  if (count(parts.titleN, p)) where.push('title');
  if (count(parts.metaN, p)) where.push('meta description');
  if (parts.headingsN.some((h) => count(h, p))) where.push('heading');
  if (count(parts.faqN, p)) where.push('FAQ');
  if (count(parts.openingN, p)) where.push('first 100 words');
  return { count: total, status: total > 0 ? 'used' : variant ? 'variant' : 'missing', where };
}

function questionUsage(question, headings) {
  const ts = [...coreTerms(question)].filter((t) => !['much', 'many', 'long', 'when', 'where', 'why', 'who'].includes(t));
  if (!ts.length) return false;
  return headings.some((h) => {
    const hn = norm(h);
    return ts.filter((t) => hn.includes(` ${t}`) || hn.includes(` ${t}s `)).length / ts.length >= 0.6;
  });
}

// Did the article carry out the plan? A secondary cluster is covered when the article uses its
// representative or any close variant.
function coverage(chosen, article) {
  const parts = splitParts(article);
  const secondary = chosen.secondary.map((s) => {
    const all = [s.keyword, ...s.variants].map((k) => ({ k, ...usage(k, parts) }));
    const best = all.find((a) => a.status === 'used') || all.find((a) => a.status === 'variant');
    return { ...s, status: best ? best.status : 'missing', count: all.reduce((n, a) => n + a.count, 0), where: [...new Set(all.flatMap((a) => a.where))], matched: best ? best.k : null };
  });
  const questions = chosen.questions.map((q) => ({ ...q, status: questionUsage(q.keyword, parts.headings) ? 'used' : 'missing' }));
  const related = chosen.related.map((r) => ({ ...r, ...usage(r.keyword, parts) }));
  const tracked = (chosen.tracked || []).map((t) => ({ ...t, ...usage(t.keyword, parts) }));
  const covered = secondary.filter((s) => s.status !== 'missing').length;
  return { secondary, questions, related, tracked, coveredSecondary: covered, parts };
}

export { chooseKeywords, planForPrompt, coverage, usage, splitParts, questionUsage, coreTerms, clusterList, norm };
