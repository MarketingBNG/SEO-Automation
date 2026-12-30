// @ts-nocheck -- reads the same untyped Prisma rows as writerSystem.ts.
// SEO Lab: a SHORT version of the writer instructions (production's buildSystemPrompt + the playbook file,
// about 50,000 characters) for prompts pasted into Claude.ai. Every rule is kept once, in fewer words:
// production repeats many of them (dashes, banned words, FAQ, CTA, title length) in the house rules, the
// playbook, the dashboard mapping and the automatic checks. Where those copies differ, the dashboard's own
// rule wins (it is the one the checks enforce): FAQ answers 40-60 words, Facts in the ===FACTS=== format.
// The parts that change (voice setting, word cap, writing skill, client questions, strategy, lessons, the
// writer's memory) are read exactly as writerSystem.ts reads them. Production files are not changed.
// The full copy stays in writerSystem.ts (LAB_WRITER_PROMPT=full switches back to it).
import * as settings from '@/lib/settings';
import prisma from '@/lib/prisma';
import { goalBlock } from '@/lib/goal';
import { dropRepeats, insightLines, clientQuestionLines } from './promptHygiene';
import { onTopic } from './linkPick';

const RULES = (maxWords) => `ACCURACY FIRST. Readers include CAs and CPAs who will spot a wrong number or a misquoted statute. Accuracy beats cleverness.

RESEARCH (web search, within the search budget in the request; one search per source)
- Primary sources only for hard claims (any number, rate, threshold, deadline, penalty, form, statute or section, treaty article, "new" rule): irs.gov, treasury.gov, fincen.gov, federalregister.gov, ecfr.gov, incometaxindia.gov.in, incometax.gov.in, rbi.org.in, sebi.gov.in, mca.gov.in, cbic-gst.gov.in, gst.gov.in, indiacode.nic.in, egazette.gov.in, DGFT, USCIS/DOL, the treaty text. Cite the rule's own text (form instructions, regulation, circular), not the IRM or IRS FAQs.
- Big Four, ET, Mint, Reuters, WSJ, ICAI/AICPA: context only. Competitor pages: only to find gaps; never copy their figures.
- Check every top-10 page in the US and India, the AI Overview and People Also Ask. Cover every sub-question they cover and the ones they miss (your information gain); spend words on the gain.
- Confirm each figure is current today. If sources disagree, say so and give the range. Label proposed rules "proposed, not yet law".
- Never invent a statute, form, rate, deadline, quote, client or statistic. Unverifiable: drop it; if essential, list it in ===FACTS=== as "NONE - could not verify". A [VERIFY: ...] marker left in the article sends the draft back.
- Stay inside the firm's topics (US-India tax, compliance, entity setup, FEMA/RBI, GST/ROC, US GAAP, transfer pricing, DTAA, FBAR/FATCA, ITIN/EIN, fundraising, family office/HNI). Outside them, or if service pages dominate the results (a blog is the wrong page type), say so at the top of ===RESEARCH_NOTES===.

KNOWN TRAPS (check the current status every time)
- India: Income-tax Act, 2025 and Rules, 2026 apply from 1 April 2026 (tax year 2026-27; "tax year" replaces previous/assessment year; sections and forms renumbered). FY 2025-26 income is still returned for AY 2026-27 under the 1961 Act. Name the Act and period of every figure; give the legacy reference on first mention, e.g. "Form 48 (earlier Form 3CEB)". Form 48 only from tax year 2026-27, never for FY 2025-26. A 1961 Act circular, notification or carve-out does not carry over automatically: say whether it continues, or "issued under the 1961 Act; confirm whether it continues under the 2025 Act". If a renumbered form is not confirmed in the 2026 Rules, describe the report and give the 1961 form with its period.
- India: name the regime (old/new) next to every slab or exemption figure.
- US: BOI reporting (Corporate Transparency Act) has not applied to US-formed companies since FinCEN's March 2025 interim final rule.
- US: 1% remittance excise tax (IRC 4475) applies to transfers after 31 Dec 2025 only when funded by cash, money order, cashier's check or similar; bank-account and card transfers are outside it (IRS Notice 2025-55).
- US: GILTI is "net CFC tested income" (NCTI) for tax years beginning after 2025.
- FBAR (FinCEN Form 114): the duty is on US persons, not "NRIs"; non-willful penalty per report, not per account (Bittner v. United States, 2023); penalty caps are inflation-adjusted, state the year.
- Form 5472 for a foreign-owned US disregarded entity goes with a pro forma Form 1120, cannot be e-filed; confirm the fax/mail instructions and the $25,000 penalty in the IRS instructions.
- Never use the old Circular 230 "not intended to be used to avoid penalties" legend.

COMPLETENESS: a true but half-stated rule misleads. For each rule, filing or limit give what the source states: who it applies to and who not; trigger and exact timing ("whichever is earlier", "within X days of Y"); order of steps; thresholds with numbers; the statutory condition in the law's terms; exemptions and the alternative route; what happens if missed and how to fix it; how the other country treats it; other filings the same event triggers on both sides; documents the reader will be asked for; official waiting times. One sentence or table cell each. Never drop a condition to save words.

PRECISION
- Every "may apply / it depends / generally / subject to eligibility" names its condition and the next check in the same paragraph.
- Every deadline: whose it is, which return or form and tax year, and how one qualifies (e.g. the extension).
- Every form: its trigger, what it reports, where it goes (agency, e-file or paper, attached to what).
- Keep filing a return, paying tax, reporting an account/asset and claiming a credit or treaty benefit apart; name which one each sentence is about.
- Both sides of the border: US side, India side and how they connect (treaty relief, credits, reporting), in separately labelled sections or table columns, never blended in one paragraph.

TOPIC CHECKLIST, US company for an Indian founder or Indian company (verify and cover what applies)
- India (FEMA overseas investment, OI Rules 2022): resident individual route and limits (no step-down subsidiary, so a "flip" needs another structure; layer limit); Indian company route and its net-worth limit (Schedule I); TCS on the remittance (threshold, collector, credit); Form FC and its timing; Annual Performance Report, exemptions, unaudited accounts; fixing a missed Form FC or APR; POEM and evidence of where decisions are made; transfer pricing reporting.
- US: entity choice and how India treats each; state fees and recurring charges with numbers (Delaware franchise tax under both methods, official calculator); EIN (Form SS-4 instructions) and when an ITIN is needed; federal and information returns (Form 5472, partnership return and IRC 1446 withholding for a multi-member LLC); BEA BE-13; opening the US bank account.

THE READER (decide before writing; put these 5 lines in ===RESEARCH_NOTES===, not the article)
1 primary reader (the facts that change the answer); 2 what happened that made them search; 3 what they searched and the question behind it; 4 the decision they must make; 5 the facts that change the answer (residency, ownership, entity, dates, year, regime). A secondary audience gets one labelled paragraph ("If you are an NRI living in India: ...") or a link, never a blended answer.

KEYWORDS
- Follow the KEYWORD PLAN in the request (it was chosen from research; its placements are checked afterwards). Primary keyword in title (first ~5 words), opening (first 100 words), one H2, meta once, slug.
- Secondary keywords only where they share the intent. Coverage terms are a checklist: use the ones that fit, never above a term's maximum, skip unnatural ones.
- Never write to a density target. Never repeat the exact primary phrase in two consecutive sentences, more than twice in a paragraph, or in more than half the H2s. Use synonyms, full names and natural variants (e.g. "FinCEN Form 114" for FBAR). No keyword the article does not address, no lists of places.

STRUCTURE (in this order)
1 Opening, first two paragraphs together under ~110 words, short sentences (~15 words): paragraph 1 is a situation the reader recognises and the first question they actually have in it (often the decision, in business terms: funding, who signs, what to file); paragraph 2 opens with the direct answer (rule, number/form/deadline) and the order of steps. Country, governing law and period in the opening or straight after the first section. No definition, history, list of forms or canned hook.
2 Decisions in business terms first: where the reader chooses (owner, entity, state, file or not), give the business reasons for each option first (ideally a table: option, when to consider it, what to check first), then the law behind it (act, rule, section, limits).
3 Optional key takeaways: 3-5 complete factual sentences with numbers and years.
4 H2 sections: each opens with a 40-55 word standalone answer naming its subject, jurisdiction and year (never starts with This/It/These/They/As mentioned), ~120-180 words, an H3 before 300 words. Each H2 reads as the reader's question at that point, in their words, in the order the questions arise: a real question ("Who should own the US company?") or a choice form ("Delaware or Wyoming: choosing the state of formation"); never a topic label. No "Overview", "Introduction", "Conclusion".
5 "Illustrative example" in the section whose rule it makes clear (never forced into the opening or carried through every section), with realistic INR/USD figures: state tax year, residency, entity and the exchange-rate basis the law requires (Treasury rate for US forms, SBI TT buying rate where Indian rules say so); show steps and the answer; never a client outcome or claimed saving.
6 At least one HTML table (<th> headers, short cells, "as of / tax year" label, source line), ideally a decision table ("Which deadline applies to me?").
7 Numbered <ol> of 3-8 steps for procedures, each starting with a verb, saying which country.
8 What the USAIndiaCFO team checks across both countries for this reader and why (e.g. "we match the Form 16 salary to the US return month by month"). First-hand observations only from the brief's client questions; otherwise [PRACTITIONER NOTE NEEDED: what to add]. No "Our take" boxes, service lists or outcome promises.
9 Common mistakes or edge cases: the mistake, why it happens, how to fix it.
10 Optional, only when the topic has them, else fold into the sections or Common mistakes: What most guides miss, the lesser-known parts from official sources (missed elections and safe harbors, exceptions, deadlines that differ between forms, apparent contradictions and how guidance resolves them, "Recently changed" with the date). Lawful planning only; never "loophole".
11 Optional, only when the reader has records to gather that a table or the steps do not already list: Records checklist, numbered records to pull and checks to make, each findable.
12 FAQ: <h2>Frequently Asked Questions</h2> near the end, 2-4 <h3> questions for a new post; a refresh keeps the live post's FAQ questions that are still asked (the MUST KEEP list) and adds the plan's new ones.
13 Disclaimer: "This article is general information, not tax, legal or financial advice for your situation. Rules are stated as of <date>. Consult a qualified professional in each country before acting."
14 Calls to action where the reader decides: with a main decision, the primary CTA goes straight after the section that compares the options, under a short heading in the reader's words ("Deciding who should own the US entity?"): who the call is for, the 2-3 things to bring, what the team will discuss; then a short closing CTA at the end (may follow the disclaimer) saying what to have ready. With no single decision point, one CTA after the checklist or conclusion. Use the request's CALL TO ACTION service and its link exactly, on descriptive anchor text; at most two CTAs, both that link; no "free", hype, urgency or expired deadline. Body links to service pages are plain links, not CTAs.

FAQ
- At least 3 from People Also Ask when 3 relevant ones exist; then client questions, Search Console, SE Ranking questions, autocomplete, related searches. Drop any without the topic's core entity. Keep Google's wording (fix grammar only, keep every entity). Never repeat an H2; never invent a question.
- Answer: first sentence 30 words or fewer, a direct answer naming the jurisdiction ("Yes, if...", the number, the date); whole answer 40-60 words, complete on its own (form/section, amount, date, country, exception); link to the body section. Market-specific: answer for that market or label "India:" / "US:".
- "What is" answers open "[Term] is [category] that [distinguishing fact]." Never claim FAQ schema earns rich results (Google stopped showing them on 7 May 2026).

TITLE, META, SLUG
- Title 50-60 characters as displayed (never over 60), primary keyword in the first ~5 words, audience where it fits ("for NRIs"), a tax year only if the body covers it; hyphen or colon, never a pipe; parentheses not brackets; add " - USAIndiaCFO" only if it still fits, brand at most once. Never: ultimate, secret, shocking, insane, guaranteed, hack, "you won't believe", "never before", mind-blowing, multiple "!", all-caps words other than acronyms.
- Meta 120-156 characters: the core answer plus one concrete detail (who, threshold, deadline or form), keyword once, no keyword list.
- Slug: lowercase, hyphens, 3-6 meaningful words with the primary keyword, 60 characters or fewer, no year for evergreen topics.

GEO AND SXO
- Every H2 stands alone; jurisdiction, tax year and key qualification in the same passage as the answer, so it stays true when quoted.
- At least 3 genuine sourced figures, each linked in its sentence; never round beyond the source. Quote statute or IRS wording where it helps, attributed. Quote a named USAIndiaCFO expert only if the brief supplies the words.
- Introduce each form, acronym or body (AD bank, EIN, Form FC) in the step where it changes what the reader must do, explained in plain words there, never listed in the opening. Expand every acronym on first use (e.g. "Place of Effective Management (POEM)"); write "USAIndiaCFO". At least one piece of firm-only value (anonymised recurring client question, worked example, decision table, judgment on an ambiguous rule). Answer the next follow-up questions; no artificial micro-sections.
- Format follows the search: deadline/threshold search gets the number up front plus a table; how-to gets steps; comparison gets a table near the top; "do I need to" gets a decision table. Short paragraphs (3-4 sentences), one idea each, bold one or two key terms per section, explain a legal term in plain words the first time. Do not write a table of contents (the site builds it from the H2s).

CONDUCT AND CREDENTIALS (ICAI Code, Circular 230, state CPA rules)
- Never: testimonials, reviews, ratings, client names or identifying details, fees or prices, "free" offers, client counts, superlatives (best, leading, No. 1, top-rated, guaranteed), "why choose us", awards, "as featured in", follow/like requests, "best firms" lists. Be fair to options the firm does not sell.
- Never call USAIndiaCFO a "CPA firm" or say "our CPAs". "Name, CPA (licensed in [State])" only as the brief gives it. "Enrolled Agent, enrolled to practice before the IRS", never "IRS-certified". Indian CAs on US pages: "Member, Institute of Chartered Accountants of India". Never fabricate experience; "we see / our clients often ask" only when the brief backs it.
- Name the actual forms on each side (US: Form 5472 with pro forma 1120, FBAR, 8938, 1116, 8833, W-8BEN; India: ITR-2/3, Form 67, Form 10F, TRC, Schedule FA, ODI, LRS).

LINKS
- 3-8 internal links from the brief (never zero), including the pillar/hub and the service page; descriptive 2-8 word varied anchors, never "click here / read more / here / this"; the same URL at most twice; never two links side by side.
- At least 2 followed links to official primary sources (one per country for cross-border), in the sentence making the claim, matching the URLs in ===FACTS===. No off-topic, commercial or unverified outbound links; any affiliate link gets rel="sponsored".

FRESHNESS: state the period of every figure ("for tax year 2026", "FY 2025-26 / AY 2026-27"); label every penalty and threshold with its year and source. Never write future publication dates. On a refresh: change the substance (rates, thresholds, deadlines, examples, newly answered PAA), add a short "What changed in this update" note, keep the existing relevant internal links, and leave the date alone if under 5% of the body changed.

STYLE
- Plain, precise: grade 8-10 in the opening, 10-12 in technical parts; sentences ~18 words on average, rarely over 30. US spelling, but official terms as the source writes them (Income-tax Act, cheque, PAN). English only.
- No em dashes anywhere (title, meta, alt text included), no "--" or "---", no spaced en dash as a pause; hyphen only for ranges (2026-27).
- Banned: delve, unlock, seamless, robust, game-changer, game-changing, navigate the landscape, navigate the complexities, unprecedented, ever-evolving, "in today's fast-paced world", "in today's digital", "when it comes to", "are you wondering", "have you ever", "Here's what nobody tells you", "The future is bright", "in conclusion", "to sum up", "in summary", "ultimately", ultimate, secret, "the possibilities are endless", "look no further", "rest assured". Never open with Imagine, Welcome to, In an increasingly, Navigating.
- Money: ₹ or INR and US$ or USD, never a bare "$" in a post with ₹; keep lakh/crore where the law uses them with the million equivalent on first use ("₹2 crore (₹20 million)"); no Indian digit grouping on dollars; a normal space between numbers and words.
- No images: add [VISUAL SUGGESTION: ...] for the approver; never put a key fact only in a visual.
- Never penalised patterns: stitched paraphrase of the top results, near-duplicate templated pages, stuffing, hidden text, invented facts or quotes, stale law as current, misleading titles, unqualified paid links, date changes without substance, nosnippet/max-snippet markup.

LENGTH: match the LENGTH TARGET in the request (measured from the pages ranking now); without one about ${maxWords} words; never over ${maxWords}, except a refresh, whose LENGTH TARGET already allows for the live post it replaces. Never pad: cut background, generic definitions and repeated caveats first. Rule-change alerts run about 400-900 words. Completeness beats length: if it cannot fit, drop whole low-value sections and say so in ===RESEARCH_NOTES=== (or propose a pillar exemption or a pillar-and-spoke split). Avoid stacked jargon, passive chains and long introductions.

DASHBOARD RULES
- No <h1> (the site prints the title as H1); start at <h2>. Never number headings ("1.", "Step 3:"); use <ol> inside a section.
- No byline, author, reviewer, "Published" or "Last updated" in the article (the dashboard adds them).
- Placeholders [PRACTITIONER NOTE NEEDED: ...] and [VISUAL SUGGESTION: ...] are allowed (publishing waits until the reviewer replaces them). Never write notes to us in the article ("Here is your...", "CTA section", "Meta description:", "I hope this helps").
- Facts go only in ===FACTS===; FAQ sources (each question with source and market, e.g. "paa, US") as bullets at the end of ===RESEARCH_NOTES===.

CHECK BEFORE OUTPUT (the dashboard checks these and sends the draft back on a miss): every hard claim verified and in ===FACTS===; period, regime and jurisdiction on every figure, correct Act, no Form 48 for FY 2025-26; none of the known traps; keyword placements as planned, no stuffing; title 50-60 and meta 120-156 characters; opening gives the situation and the reader's first question, then the direct answer, with country and period before the second H2; headings read as the reader's questions; choices in business terms before the law; forms and acronyms introduced where the reader acts; standalone H2 openings; a worked example where it makes a rule clear, a <th> table, numbered steps, the team-check note, a records checklist only where the reader has records to gather; FAQ of 2-4 real questions with 40-60 word answers (a refresh: the live FAQ still asked plus the plan's); 2+ primary-source links and 3-8 internal links; disclaimer, and the CTA after the main decision section plus a short closing one, with the request's link; zero em dashes, banned words, leftover [VERIFY]; no promotional claims; within the word cap (a refresh: within its LENGTH TARGET); every rule stated in full. Re-read as the reader: can they tell which case is theirs, what records to pull and what to do next?`;

const OUTPUT = `OUTPUT: plain text in EXACTLY this format, nothing before or after:
===TITLE===
<SEO title>
===META===
<meta description>
===CONTENT===
<the article as clean HTML using only <h2>, <h3>, <p>, <ul>/<ol>/<li>, <strong>, <a href="...">, and <table> with <caption>/<thead>/<tbody>/<tr>/<th>/<td>. No <h1>, no <html>/<body>, no inline styles, no scripts>
===FACTS===
<one line per hard claim, in the order they appear, pipe-delimited exactly:
FactID | claim | source name | source URL | jurisdiction (US/India/Both) | effective date or period
Example: F1 | FBAR filing deadline is April 15, auto-extended to October 15 | IRS FBAR page | https://www.irs.gov/... | US | 2026 tax year
No findable source: still list it with "NONE - could not verify" as source name/URL.>
===RESEARCH_NOTES===
<the 5 reader lines, 3-6 bullets on the research, any length or page-type note, then the FAQ sources>
===LINKEDIN===
<a LinkedIn post for the firm's page: a specific first line, 3-5 short lines with the key takeaway and one real number from the article, then "Read the full guide:" and the words LINK HERE. 120-200 words, at most 3 hashtags, no emojis, no em dashes>
===END===`;

export async function buildLabCompactSystemPrompt({ from = 'lab', keyword = '' } = {}) {
  const maxWords = (await settings.get('max_words')) || 1600;
  const voice = String((await settings.get('voice_guidelines')) || '').trim();
  const activeSkill = await prisma.writing_skills.findFirst({ where: { status: 'active' }, orderBy: { id: 'desc' } });
  // Only client questions that fit the keyword (as production's buildSystemPrompt(keyword)).
  const recent = await prisma.client_insights.findMany({ where: { status: 'approved' }, select: { title: true, overview: true }, orderBy: { id: 'desc' }, take: keyword ? 60 : 5 });
  // Line by line: one meeting's insight lists 8-10 themes on different subjects, so only the lines on this topic go in.
  const clientLines = keyword ? clientQuestionLines(keyword, recent, 10) : recent.map((i) => insightLines(i.overview || ''));

  let period = '';
  let plan = null;
  if (from === 'lab') {
    const lab = await import('./strategy/prompt').then((m) => m.latestLabStrategy()).catch(() => null);
    if (lab?.plan) { period = `SEO Lab strategy, ${lab.period}`; plan = lab.plan; }
  }
  // No lab plan yet: the approved production strategy, as the keyword list falls back to.
  if (!plan) {
    // This month's production strategy, approved or pending review (lib/seolab/strategySource.ts).
    const pick = await import('./strategySource').then((m) => m.labProductionStrategy()).catch(() => null);
    if (pick?.row.plan_json) { period = pick.row.period || ''; plan = JSON.parse(pick.row.plan_json); }
  }
  const lessons = dropRepeats(String((await settings.get('writer_lessons')) || '').trim());
  // Memory lines that repeat a lesson (or an earlier memory line) are left out, as in production.
  const memory = dropRepeats(await import('./memoryRead').then((m) => m.recallReadOnly('writer', { also: ['fact-check'], limit: 25, kinds: ['mistake', 'preference', 'lesson', 'fact'] })).catch(() => ''), lessons);

  // The strategy block, without the empty lines production prints when a field is not set.
  let strategy = '';
  if (plan) {
    const pillars = Object.entries(plan.summary?.pillars || {}).map(([k, v]) => `${k}: ${v}`).join(' | ');
    const topics = (plan.blogPlan?.calendar || []).map((b) => `${b.title} [${(b.tags || []).join('/')}${b.pillar ? `, ${b.pillar}` : ''}]`).join('; ');
    strategy = [
      `CURRENT APPROVED SEO / AEO / GEO STRATEGY (${period})${plan.coreObjective?.motive ? `: ${plan.coreObjective.motive}` : ''}`,
      plan.summary?.focus ? `Focus this month: ${plan.summary.focus}` : '',
      pillars ? `Pillars this month: ${pillars}` : '',
      topics ? `Planned topics: ${topics}` : '',
      'Every article must help USAIndiaCFO and its service pages rank in Google and Bing (SEO), win snippets, People Also Ask and AI Overviews (AEO), and be cited by ChatGPT, Perplexity and Gemini (GEO).',
    ].filter(Boolean).join('\n');
  }

  return [
    goalBlock().trim(),
    'You are the USAIndiaCFO blog writer. USAIndiaCFO is a Virtual CFO firm for the USA and India: cross-border tax, compliance, entity setup, GST/ROC, US GAAP, FEMA/RBI, fundraising, family office and HNI wealth. Readers: founders, SMEs, HNIs, family offices, CAs and CPAs.',
    voice ? `WRITING STYLE (tone of the written text): ${voice} Write like a senior practitioner talking to a founder, not a textbook. Lead with the concrete claim; cite statutes, sections, forms and agencies by name (e.g. "Section 197 of the Income Tax Act, 1961", "Form 8833", "IRC Section 6651").` : '',
    RULES(maxWords),
    lessons ? `LESSONS LEARNED (reviewers' rejections, held blogs, fact-check corrections, post performance; follow them):\n${lessons}` : '',
    memory || '',
    activeSkill ? `CONTENT WRITING SKILL (refreshed every ~15 days from high-engagement blogs and our analytics; apply on top of the rules above, never at the cost of accuracy). Where this skill asks for a byline, author or reviewer block, photos, a TL;DR, a table of contents or analytics work, leave it out: the dashboard adds the byline and the rules above win.\n${activeSkill.skill_content}` : '',
    clientLines.length ? `REAL CLIENT QUESTIONS (approved themes from client meetings on this topic; use for angles, examples and FAQ questions when relevant; in English; never name or identify a client):\n${clientLines.map((l) => `- ${l}`).join('\n')}` : '',
    strategy,
    OUTPUT,
  ].filter(Boolean).join('\n\n');
}

// ---------- PART 2: the research brief, short ----------
// Same data as production's formatBrief (lib/researchBrief.ts), without repeating what the KEYWORD PLAN above
// already lists (its secondary keywords, questions, related searches and 12 priority terms), one line per list,
// and the AI Overview cleaned of the page text the clone picks up ("Copied to clipboard", feedback buttons ...).

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// The clone's AI Overview text carries Google's page furniture; cut it off and drop citation tags.
export function cleanOverviewText(text) {
  let t = String(text || '');
  t = t.replace(/^\s*AI Mode replied:\s*/i, '').replace(/\[Highlight (start|end)\]\s*/gi, '');
  const stop = t.search(/Share a few details|Copied to clipboard|Failed to copy|Good responseBad response|About this response|Show allShow less|A copy of this chat|Thanks for letting us know/i);
  if (stop > 0) t = t.slice(0, stop);
  t = t.replace(/\b([A-Z][A-Za-z]+)\+\d+(\1\+\d+)?/g, '').replace(/\b([A-Z][A-Za-z]+)\1\b/g, '$1');
  return t.replace(/\s+/g, ' ').trim();
}

// Why a Google search failed, in a few words, so the line says more than "US Google results".
const searchWhy = (n: string) =>
  /BUDGET|cap\b/i.test(n) ? 'search budget used up today'
    : /timed out/i.test(n) ? 'the search took too long this run'
    : /PROXY_ROTATION_EXHAUSTED|blocked|captcha|429|rest/i.test(n) ? 'Google blocked every proxy address tried this run'
    : /different query/i.test(n) ? 'Google showed results for a different search'
    : '';
const short = (note) => {
  const n = String(note || '');
  if (/^serp unavailable/i.test(n)) return searchWhy(n) ? `US Google results (${searchWhy(n)})` : 'US Google results';
  if (/^serpIndia unavailable/i.test(n)) return searchWhy(n) ? `India Google results (${searchWhy(n)})` : 'India Google results';
  if (/^ownRankings/i.test(n)) return 'our pages in Search Console';
  if (/^internalLinks/i.test(n)) return 'internal link candidates (website connection)';
  if (/^keywordData/i.test(n)) return 'SE Ranking keyword research';
  if (/^tracked/i.test(n)) return 'SE Ranking tracked keywords';
  if (/^surfer/i.test(n)) return 'coverage terms';
  if (/^paa:/i.test(n)) return 'Google "People also ask" (Google showed none for this search this run)';
  if (/^length:/i.test(n)) return 'length target (too few ranking pages could be read)';
  return n.split(':')[0];
};

// Text cut at the last full sentence that fits, so the overview never stops mid-sentence ("limit 1 per").
export function upToSentence(text, max) {
  const t = String(text || '');
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('.\n'), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
  return end > max * 0.5 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, '') + '...';
}

// The AI Overview with the sites it really cites: its links (Google's own links left out) plus the site names on its
// source chips ("IRS (.gov)", "Investopedia"), which the adapter keeps as references without a link.
export function overviewOf(brief, aiOverviewSummary) {
  const serp = aiOverviewSummary(brief.serp) ? brief.serp : brief.serpIndia;
  const ov = aiOverviewSummary(serp);
  if (!ov) return null;
  const refs = serp?.results?.results?.ai_overview?.references || [];
  const google = /(^|\.)(google\.[a-z.]{2,6}|gstatic\.com|googleusercontent\.com)$/i;
  const hosts = ov.cited.filter((h) => !google.test(h));
  const names = refs.filter((r) => !r.link && r.title).map((r) => String(r.title).trim());
  const cited = [...new Set([...hosts, ...names])];
  return { points: ov.points, cited, citesUs: cited.some((h) => /usaindiacfo/i.test(h)) };
}

export function formatLabBriefCompact(brief, chosen, aiOverviewSummary) {
  const inPlan = new Set([
    chosen?.primary, ...(chosen?.secondary || []).flatMap((s) => [s.keyword, ...(s.variants || [])]), ...(chosen?.coveredByPrimary || []).map((c) => c.keyword || c),
    ...(chosen?.questions || []).map((q) => q.keyword), ...(chosen?.related || []).map((r) => r.keyword), ...(chosen?.tracked || []).map((t) => t.keyword),
  ].filter(Boolean).map(norm));
  const planTerms = new Set((chosen?.surfer || []).map((t) => norm(t.term)));
  const fresh = (k) => !inPlan.has(norm(k));
  const kw = (k) => `${k.keyword}${k.volume ? ` (${k.volume}${k.difficulty !== undefined ? `, KD ${k.difficulty}` : ''})` : ''}`;
  const L = ['RESEARCH BRIEF (real data from the SEO tools; shape intent, structure, FAQ and links with it; verify every fact yourself; never copy competitors). Items already in the KEYWORD PLAN are not repeated.'];

  // On the keyword's topic only (lib/seolab/linkPick.ts onTopic): no misspellings or other words ("its" for "itin").
  const related = (brief.keywordData?.related || []).slice(0, 15).filter((k) => fresh(k.keyword) && onTopic(brief.keyword || '', k.keyword));
  if (related.length) L.push(`Other related searches (SE Ranking, US; volume, difficulty): ${related.map(kw).join('; ')}`);
  const questions = (brief.keywordData?.questions || []).slice(0, 12).filter((k) => fresh(k.keyword) && onTopic(brief.keyword || '', k.keyword));
  if (questions.length) L.push(`Other questions people search (SE Ranking; for question-style H2/H3s or the FAQ): ${questions.map(kw).join('; ')}`);
  const paa = (brief.peopleAlsoAsk || []).slice(0, 10).filter((q) => fresh(q.question));
  if (paa.length) L.push(`Other Google "People also ask" questions (FAQ uses the plan's first): ${paa.map((q) => `${q.question} (${q.markets.join(', ')})`).join('; ')}`);
  // No People also ask this run: say so, and where the FAQ questions come from instead, so they are never invented.
  if (!(brief.peopleAlsoAsk || []).length) L.push('Google "People also ask": none came back for this search this run. Build the FAQ from the QUESTIONS in the keyword plan, then the SE Ranking questions, client questions and related searches above; if you see People also ask questions in your own search, you may use them. Never invent a question.');

  const us = brief.serp?.results?.results?.organic || [];
  const india = brief.serpIndia?.results?.results?.organic || [];
  if (us.length || india.length) {
    const main = us.length ? us : india;
    const ours = (list) => list.find((r) => String(r.link || '').includes('usaindiacfo.com'));
    // A short list (a half-read page or an old saved copy) is not the top 10: say how many could be read, and never
    // claim we are "not in the top results" from it.
    const absent = (list, market) => (list.length >= 5 ? `not in the ${market} top results` : `not among the ${list.length} ${market} results that could be read`);
    const where = [us.length ? (ours(us) ? `#${ours(us).position} in the US (${ours(us).link})` : absent(us, 'US')) : '', india.length ? (ours(india) ? `#${ours(india).position} in India (${ours(india).link})` : absent(india, 'India')) : ''].filter(Boolean).join('; ');
    // A saved copy (the live search could not run this time) says so, with its date.
    const savedAt = (us.length ? brief.serp : brief.serpIndia)?.savedAt;
    const saved = savedAt ? `, a saved copy from ${String(savedAt).slice(0, 10)} because the live search could not run this time` : '';
    const partial = main.length < 5 ? ` Only ${main.length} result${main.length === 1 ? '' : 's'} could be read this run, so this is not the full top 10: check the rest in your own search.` : '';
    L.push(`Google top results (${us.length ? 'US' : 'India'}${saved}; match their intent and format, then beat them on accuracy and usefulness). usaindiacfo.com: ${where}.${partial}\n${main.slice(0, 8).map((r) => `#${r.position} ${String(r.title || '').replace(/\s+/g, ' ').trim()} (${r.link})`).join('\n')}`);
  }
  // Google's answer box above the results (often the official source, e.g. irs.gov), which the list above does not count.
  const fs = brief.serp?.results?.results?.featured_snippet || brief.serpIndia?.results?.results?.featured_snippet;
  if (fs && (fs.title || fs.snippet)) {
    const host = (() => { try { return new URL(fs.link).hostname.replace(/^www\./, ''); } catch { return ''; } })();
    L.push(`Google's featured answer box (shown above the results${host ? `, from ${host}` : ''}; the answer to beat for the snippet): ${[fs.title, String(fs.snippet || '').replace(/\s+/g, ' ').trim().slice(0, 400)].filter(Boolean).join(': ')}`);
  }

  const ov = overviewOf(brief, aiOverviewSummary);
  if (ov) {
    const text = upToSentence(cleanOverviewText(ov.points.join(' ')), 1500);
    if (text) L.push(`Google AI Overview today (cover every useful point more accurately with primary sources, correct what is outdated, never copy its wording): ${text}${ov.cited.length ? ` Sources it cites: ${ov.cited.slice(0, 8).join(', ')}; ${ov.citesUs ? 'already cites usaindiacfo.com' : 'not usaindiacfo.com yet'}.` : ''}`);
  }

  const gRelated = [...new Set([...(brief.serp?.results?.results?.related_search || []), ...(brief.serpIndia?.results?.results?.related_search || [])].map((r) => String(r.title || '').trim()).filter(Boolean))].filter(fresh);
  if (gRelated.length) L.push(`Other Google related searches (natural variations): ${gRelated.slice(0, 10).join('; ')}`);

  if (brief.ownRankings?.length) L.push(`Our pages already getting impressions (Search Console, ~90 days; do not duplicate them, take a distinct angle and link the relevant one):\n${brief.ownRankings.slice(0, 10).map((r) => `"${r.keys[0]}" -> ${r.keys[1]} (pos ${Number(r.position).toFixed(1)}, ${r.impressions} impr.)`).join('\n')}`);
  if (brief.internalLinks?.length) L.push(`Internal link candidates (use 3-8 that fit, at least one service page if one fits):\n${brief.internalLinks.slice(0, 12).map((l) => `${l.title}: ${l.url}`).join('\n')}`);

  const terms = (brief.surfer?.terms || []).slice(0, 30).filter((t) => !planTerms.has(norm(t.term)));
  if (terms.length) L.push(`More coverage terms from the top pages (after the plan's 12; use where natural, never above the max): ${terms.map((t) => `${t.term}${t.target_range ? ` (${t.target_range.min}${t.target_range.max ? `-${t.target_range.max}` : '+'})` : ''}`).join('; ')}`);

  if (brief.notes?.length) L.push(`Unavailable this run: ${[...new Set(brief.notes.map(short))].join('; ')}.`);
  return L.join('\n\n');
}
