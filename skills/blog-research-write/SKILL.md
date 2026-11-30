---
name: blog-research-write
description: USAIndiaCFO research-first blog method. How the reference blogs (Form 5472 for a foreign-owned LLC; FBAR vs Form 8938 for Indian accounts, November 2026) were researched, fact-checked and written, step by step, so any model (Haiku, Sonnet or Opus) produces the same result. Use for every new blog, rewrite and fact check. Works with seo-blog-playbook (voice, SEO rules) and fact-check-method (claim checking).
---

# Research-first blog method (USAIndiaCFO)

This file records exactly how the two reference blogs were made, and the thinking behind each step. It is
written for a smaller model: every decision a strong model makes on its own is written here as a rule or
a checklist. Follow the phases in order. Do not merge them. Do not skip a step to save time.

The house voice, SEO structure and banned words are in `skills/seo-blog-playbook/SKILL.md`. The
claim-by-claim checking method is in `skills/fact-check-method/SKILL.md`. This file adds the part they
do not cover: **research before writing, from full official documents, and write only from what was verified.**

<!-- RESEARCH_WRITE_METHOD:START -->

## The core idea (why the reference blogs were better)

1. **Research comes first, writing comes last.** The writer first builds a list of verified facts, each
   with an exact quote from an official page. Only then does it write. A sentence that is not backed by a
   fact on that list does not go into the article. Writing and researching at the same time is what makes
   a model "fill gaps from memory", and memory is where wrong figures come from.
2. **Read the full official document, not a search snippet.** A search result shows two lines. The rule
   that matters (an exception, a dedicated mailing address, "substantially incomplete counts as not
   filed") is on page 6 of the instructions. Fetch the whole page or PDF and read it.
3. **Every fact needs an exact quote.** If you cannot paste the sentence from the official page that says
   it, you have not verified it. "I am fairly sure" is not verified.
4. **Unconfirmed means removed.** If a claim cannot be confirmed on an official page after three tries,
   delete it from the article or write plainly that no official guidance exists. Never soften a guess
   into "generally" and keep it.
5. **Check the current version.** Form instructions have revisions (Rev. December 2024 and so on), penalty
   amounts are inflation-adjusted every year, programs get retired, rules get finalized. Confirm the
   revision and the "Recent developments" note before using any figure.
6. **The best content is in the exceptions.** "What most guides miss" is found by reading the primary
   document's conditions, exceptions and edge cases, and comparing them with what the top-ranking pages
   say. It is never invented.

## Phase 1. Understand the reader and the question (no searching yet)

Write down, in 5 lines:
- Who the reader is (for example: Indian founder living in India who owns 100% of a US LLC; H-1B holder
  in the US with savings in Indian banks).
- The exact question they typed (the keyword) and the decision they need to make.
- The 3 to 6 sub-questions they will have next (due date? penalty? how to file? what if zero income?).
- The jurisdiction in scope (US federal only, or US and India). State the scope in the article.
- The one mistake this reader is most likely to make (this becomes the hook and the example).

## Phase 2. Build the source list (official sources only)

Source order, highest first:
1. The law: US Code (uscode.house.gov, law.cornell.edu/uscode), regulations (ecfr.gov or
   law.cornell.edu/cfr), India Code, Income Tax Act.
2. The official form instructions (irs.gov/pub/irs-pdf/iXXXX.pdf) and the "About Form XXXX" page.
3. Agency notices and pages: IRS, FinCEN (fincen.gov), Treasury (fiscaldata.treasury.gov for exchange
   rates), Federal Register, CBDT, RBI.
4. Court decisions: supremecourt.gov, law.cornell.edu.

Firm blogs, news sites and competitor pages are never a source. Use them only to find which official
page to open, and to see what competitors cover.

For each topic, list the documents before fetching. Example lists used in the reference blogs:
- Form 5472 blog: About Form 5472 page; i5472 PDF (Rev. 12-2024); i1120 PDF; i7004 PDF; 26 USC 6038A;
  26 CFR 1.6038A-1; 26 CFR 301.7701-3; fincen.gov/boi.
- FBAR vs 8938 blog: IRS "Comparison of Form 8938 and FBAR requirements" page; i8938 PDF; FinCEN FBAR
  page; 31 CFR 1010.350, 1010.306, 1010.821; IRS FBAR page; Treasury Reporting Rates of Exchange for
  31 December of the tax year; Schedule B instructions; the Supreme Court opinion when penalties are
  discussed.

## Phase 3. Read each document and extract facts

For every document:
1. Fetch the full page or PDF (web_fetch, or curl + pdftotext). Do not rely on the search snippet.
2. Note the revision date, the "last reviewed" date and any "Recent developments" line.
3. Copy every sentence that states a figure, threshold, date, deadline, form number, section number,
   address, fax number, penalty, condition or exception into the facts list:

   `F# | claim in plain words | official URL | exact quote | revision/date of source`

4. While reading, write a second list called **"Conditions and exceptions"**: every "unless", "only if",
   "does not apply", "is treated as", "including", "per account", "per related party", "full value".
   These are what make the article accurate and what competitors leave out.
5. Write a third list called **"Changed or retired"**: anything the page says was changed, finalized,
   removed or replaced, with its date.

Rules while reading:
- If a page fails to load, try the PDF version, the Cornell copy of the law, or another official page.
  A blocked page is not "unverifiable".
- If two official sources disagree, use the newer, more specific one and note the conflict.
- Never supply a date, figure or address yourself. If the page does not show it, it is not a fact.
- Yearly figures (inflation-adjusted penalties, thresholds, exchange rates): search for this year's figure
  specifically, and confirm whether the published rate is final or amended.

## Phase 4. Study the competition (after the facts, not before)

1. Search the keyword and open the top 5 ranking pages.
2. For each, note: which sub-questions it answers, which of your facts it states, which of your
   "Conditions and exceptions" it misses or gets wrong, and its length.
3. Make a gap list: points the top pages miss or state wrongly. Each gap must be backed by a fact from
   Phase 3. Examples found in the reference research:
   - Form 5472: most guides say a zero-income LLC must always file. The instructions say no filing is
     needed only if there were no reportable Part IV, V or VI transactions, and that putting money in or
     taking money out counts. Most guides also miss that a substantially incomplete form counts as not
     filed, that the continuing penalty runs per related party, that the dedicated Ogden mailing
     address and fax differ from the normal Form 1120 address, and that FinCEN's final rule (effective
     14 August 2026) exempts US companies from BOI reporting.
   - FBAR vs 8938: see the case study below.
4. Set the length: cover everything the top pages cover plus the gaps, without padding. Target 1,500 to
   1,800 words unless the topic truly needs more.

## Phase 5. Plan the article

Use this structure (it follows seo-blog-playbook, sections 0, 3, 6a and 6b, which win if anything differs):
1. Title with the keyword and the reader ("... for Indian Founders"). No byline, dates or reviewer
   names in the body: the dashboard keeps those in its own fields.
2. Opening, the first two paragraphs: a situation the primary reader recognises, then the full answer
   to the headline (number, form or deadline, jurisdiction, tax year), under about 110 words.
3. The same labelled example carried through the related sections.
4. A scope line: which law, which revision, "as of" date, what is not covered.
6. **Key takeaways**: 4 to 6 bullets, each one a verified fact with its number.
7. H2 sections phrased as the reader's questions, in the order the reader will ask them. Each section
   starts with a direct 1 to 2 sentence answer, then the detail and conditions.
8. At least one table (transactions, comparison, thresholds) and one numbered checklist.
9. A worked example with real current figures (for currency, the official Treasury rate for the right
   date, with the arithmetic shown).
10. "Common mistakes" or "What most guides miss" built from the gap list.
11. FAQ: 4 to 6 questions taken from People Also Ask or real client questions, 40 to 60 word answers.
12. A records checklist, then one primary call to action: the service, what the team will review,
    what to have ready, and the approved link from the dashboard request.
13. FACTS REGISTER (internal): `claim | official URL | exact supporting quote | VERIFIED`.

## Phase 6. Write (only from the facts list)

- Every sentence that states a fact must map to an F# from Phase 3. If it does not, remove it or go back
  to Phase 3 and verify it.
- State rules in full: the rule plus its condition plus its exception, in the same paragraph.
- Use the reader's terms ("putting money into the LLC") next to the legal term ("contribution").
- Numbers exactly as the source gives them (US$25,000; 855-887-7737; ₹ with Indian grouping where the
  reader thinks in lakh).
- Voice: plain, expert, calm. Short sentences. No em dashes. No AI filler ("in today's world",
  "navigating", "crucial", "delve"). No hype, no fear marketing, no guarantees.
- Say "consult a professional" only where the law is truly unsettled (and say why it is unsettled).

## Phase 7. Verify the draft (separate pass)

1. List every checkable claim in the draft (a 1,800-word tax article holds 30 to 50).
2. For each, find its F# and re-read the quote: does the sentence say exactly what the quote says, with
   the same conditions? Watch for: "always" or "never" that the law does not say; a per-account rule
   written as a total; a dropped "only if"; a date one year off; an old revision's address or figure.
3. Run fact-check-method on any claim without an F# or whose wording drifted.
4. Remove or correct every failure. Re-check the corrected sentence.
5. Final gates: no em dashes; one CTA; every table row and FAQ answer backed by an F#; facts register
   complete with exact quotes; the scope line names the source revision and the as-of date.

## Rules for a smaller or faster model (Haiku, low effort)

A smaller model can match the top model's result if the work is split and nothing is left to judgment:
- Run one phase per call. Pass the previous phase's output (the facts list, the gap list, the plan) as
  input. Never ask one call to research, write and check together.
- Give it the fetch tool and the list of official domains; tell it to fetch full documents.
- Ask for the facts list in the exact `F# | claim | URL | quote | date` format and reject any row
  without a quote.
- In the writing call, give only the facts list, gap list, plan and voice rules, and the instruction:
  "Use only these facts. If you need a fact that is not on the list, write [NEED FACT: ...] instead."
  Then send each [NEED FACT] back to Phase 3.
- Use the strongest affordable model for Phase 7 (the check), because a missed wrong figure costs more
  than the check.

<!-- RESEARCH_WRITE_METHOD:END -->

## Case study 1: Form 5472 for a foreign-owned LLC (Indian founder)

What the first draft (written from search snippets) got wrong or left weak, and what reading the full
documents fixed:
- It left out the filing address and fax because the snippet only showed a 2023 fax number. The current
  instructions (Rev. 12-2024) give fax 855-887-7737 and a dedicated mailing address: Internal Revenue
  Service, 1973 Rulon White Blvd, M/S 6112, Attn: PIN Unit, Ogden, UT 84201, and say not to use the
  normal Form 1120 or Form 7004 addresses.
- It marked "Foreign-owned U.S. DE" on Form 1120 as unconfirmed. The instructions say it should be
  written across the top of both Form 1120 and Form 7004.
- It guessed a "Rev. December 2026" might exist. The About Form 5472 page shows Rev. December 2024 and
  "Recent developments: None at this time".
- It cited only the March 2025 BOI interim rule. fincen.gov now shows a final rule (11 August 2026,
  effective 14 August 2026) that exempts US companies from BOI reporting.
- It stated "zero income still files" without the real condition. The instructions only excuse the
  filing when there were no reportable transactions, and contributions and distributions are reportable.
- The 2017 start date was confirmed in 26 CFR 1.6038A-1, effective-date paragraph (n): tax years
  beginning after 31 December 2016 and ending on or after 13 December 2017.
- Claims removed because no official page confirmed them: India-side FEMA and Schedule FA reporting,
  a Form 1040-NR/ITIN note, "reasonable cause is decided case by case", "the FTIN is usually the PAN".
- Result: 22 facts from 7 official documents, every one with a quote.

## Case study 2: FBAR vs Form 8938 for Indian accounts

What the snippet-based draft got wrong, and what the full documents showed:
- **A plain error:** the draft said "do not use your bank statement's exchange rate". True for the FBAR
  (Treasury year-end rate), wrong for Form 8938: its instructions say "You may rely on the foreign
  currency conversion rate reflected in a financial account statement issued at least annually". A rule
  that is true for one form was written as true for both. Always check each form's own rule.
- **Old penalty amounts:** the draft gave only the statutory base. 31 CFR 1010.821 gives the
  inflation-adjusted amounts for penalties assessed on or after 17 January 2025 (US$16,536 non-willful).
  Penalty figures must always come from the current adjustment table.
- **An unverifiable "news" claim:** "Delinquent FBAR procedures removed around 1 July 2026" came from a
  firm's newsletter. irs.gov did not give that date, so it was removed. What was verifiable was written
  instead: the old procedure URL returns 404, and the IRS FBAR page says to file late FBARs as soon as
  possible with a reason.
- **A dead notice:** a FinCEN extension notice URL returned 404 and was not on the FinCEN FBAR page, so
  it was removed. A source that no longer loads is not a source.
- **Joint accounts:** confirmed in IRS Publication 5569 that each joint owner reports the full account
  value on the FBAR. This produced a better worked example: a joint NRO account with a parent at full
  value (₹40.5 lakh = US$45,073.12 at ₹89.8540) needs an FBAR but not Form 8938.
- **PPF and EPF:** no official page names them. The article says so, states what the rules do cover
  (the FBAR retirement exception covers US plans; Form 8938 reports foreign pension plans), and leaves
  classification to the adviser. This is how to handle an unsettled point: say what is confirmed and
  that the rest has no official answer.
- **A conflict between official sources:** eCFR 1010.306(c) still says the FBAR is due 30 June, while
  the IRS and FinCEN pages give 15 April with an automatic extension to 15 October. The newer, more
  specific agency guidance was used and the conflict noted for the reviewer.
- **The exchange rate:** the Treasury rate for 31 December 2025 (₹89.8540 per US$1) came from the
  Treasury PDF, which says amendments are published online only. Always check for an amended rate.
- Gaps found in the top-ranking pages (taxesforexpats, dineshaarjav, visaverge and others): none gave the
  2025 adjusted penalties, the Form 8938 statement-rate option, full-value joint reporting with a parent,
  or the current late-filing route. The article covers all four.
- Result: 27 facts from 14 official sources, every one with a quote.

## How this differs from the dashboard's current blog pipeline (November 2026)

| Step | Dashboard today (lib/anthropic.ts) | Reference method (this file) |
|---|---|---|
| Tools | `web_search` only: the model sees search snippets, never the full page | `web_search` to find pages, then full fetch of each official page or PDF |
| Order | One call researches and writes at the same time (up to 40 searches), then a separate fact check, then repair rounds | Facts list with quotes first, competitor gaps second, plan third, writing last, check last |
| Fact evidence | Facts register with claim and source URL | Claim, URL **and the exact quote** from the page, plus the source revision |
| Unconfirmed claims | Fact checker marks them; repair tries to fix them | Never written in the first place; removed if they cannot be confirmed |
| Competitor study | Brief data (SE Ranking, Surfer, measured length of ranking pages) | Read the top 5 pages and list the specific facts and exceptions they miss |
| Version check | Asked for in the fact-check method | A required step: revision, "Recent developments", final vs amended rates |
| Fact-check model | Haiku at low effort, alternating with Sonnet | Strongest affordable model for the final check |

To give the dashboard the same quality:
1. Add the web fetch tool to the writer and fact-check calls (`web_fetch_20260209` on Opus/Sonnet,
   `web_fetch_20250910` on Haiku), limited to official domains (irs.gov, fincen.gov, ecfr.gov,
   law.cornell.edu, uscode.house.gov, treasury.gov, federalregister.gov, supremecourt.gov,
   incometaxindia.gov.in, indiacode.nic.in, rbi.org.in).
2. Split the writer call into the phases above (research facts list, then write from it).
3. Require the exact quote column in the facts register and reject drafts with a fact that has no quote.
4. Inject the RESEARCH_WRITE_METHOD section of this file into the writer prompt, as WRITER_PLAYBOOK is today.
