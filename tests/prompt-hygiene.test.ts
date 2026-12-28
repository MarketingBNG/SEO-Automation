// The writer prompt stays on topic and clean: facts and client questions that fit the keyword, no repeated
// lessons, reader-question headings in the keyword plan, and the lab's Google AI Overview without page chrome.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { topicScore, factsFor, relevantTo, dropRepeats, insightLines } from '../lib/promptHygiene';
import { chooseKeywords, planForPrompt } from '../lib/keywordPlanner';

test('facts: an EIN post gets EIN facts, not ITIN facts that only share "number"', () => {
  const rows = [
    { claim: 'If an ITIN is lost, do not apply for a new number: call the IRS to look it up' },
    { claim: 'Form W-7 line 6b asks for a foreign tax I.D. number' },
    { claim: 'An EIN is free directly from the IRS' },
    { claim: 'A foreign applicant without an SSN or ITIN can get an EIN by fax or mail with Form SS-4' },
  ];
  const got = factsFor('identification number ein', rows).map((r) => r.claim);
  assert.deepEqual(got.length, 2);
  assert.ok(got.every((c) => /\bEIN\b/.test(c)));
});

test('facts: a keyword of common words needs two of them, so "from" or "india" alone is not enough', () => {
  const rows = [
    { claim: 'Treaty withholding at 15% is US$11,850, so the Indian company receives US$67,150.' },
    { claim: 'For Indian tax, income for FY 2025-26 is still returned under the Income-tax Act, 1961.' },
    { claim: 'Company registration in a US state from India needs Form FC to the AD bank first.' },
  ];
  const got = factsFor('company registration in usa from india', rows).map((r) => r.claim);
  assert.deepEqual(got, ['Company registration in a US state from India needs Form FC to the AD bank first.']);
});

test('facts: near-duplicate claims are given once', () => {
  const rows = [
    { claim: 'Article 10 of the India-US tax treaty caps dividend withholding at 15% for a company owning at least 10% of the voting stock, 25% otherwise.' },
    { claim: 'India-US treaty Article 10: dividend withholding not to exceed 15% where the company owns at least 10% of voting stock; 25% otherwise' },
  ];
  assert.equal(factsFor('india us treaty dividend withholding', rows).length, 1);
});

test('client questions: only the ones about the keyword', () => {
  const rows = [
    { overview: '- A scheduled call was missed, and the client accepted the apology.' },
    { overview: '- The client asked how to get an EIN for a new Delaware company without an SSN.' },
  ];
  const got = relevantTo('identification number ein', rows, (r) => r.overview, 5);
  assert.equal(got.length, 1);
  assert.match(got[0].overview, /EIN/);
  assert.equal(insightLines('- - First question'), '- First question');
});

test('topicScore: a short topic word matches as a whole word only', () => {
  assert.equal(topicScore('ein', 'Being a protein'), 0);
  assert.ok(topicScore('ein', 'Apply for an EIN') > 0);
});

test('memory: lines that repeat a lesson or an earlier line are dropped', () => {
  const lessons = '- Cite regulation 10(4) of the Overseas Investment Regulations, 2022 for Form APR, not regulation 9, in every US entity setup post.';
  const memory = [
    'MEMORY (what this team has learned):',
    '- [lesson, seen 7x] Cite regulation 10(4) of the Overseas Investment Regulations, 2022 for Form APR, not regulation 9, in every US entity setup post for Indian founders.',
    '- [lesson, seen 4x] Quote the 1040-NR due date with both triggers, April 15 and June 15.',
    '- [lesson, seen 3x] Give the 1040-NR due date with both triggers: April 15 and June 15.',
  ].join('\n');
  const out = dropRepeats(memory, lessons);
  assert.equal(out.split('\n').filter((l) => l.startsWith('- ')).length, 1);
  assert.match(out, /^MEMORY/);
  assert.equal(dropRepeats('MEMORY:\n- [lesson] ' + lessons.slice(2), lessons), '');
  assert.equal(dropRepeats('No bullets here, just one rule.'), 'No bullets here, just one rule.');
});

test('keyword plan: headings are reader questions, and a misnamed search stays out of headings', () => {
  const plan = {
    secondary: [
      { keyword: 'employee identification number', volume: 60500 },
      { keyword: 'irs ein', volume: 60500 },
      { keyword: 'ein lookup', volume: 47500 },
      { keyword: 'ein number lookup', volume: 40500 },
    ],
  };
  const chosen = chooseKeywords(plan, 'identification number ein');
  const place = (k: string) => chosen.placement.find((p: any) => p.keyword === k)?.place || '';
  assert.match(place('employee identification number'), /never in a heading/);
  assert.match(place('employee identification number'), /Employer Identification Number/);
  assert.match(place('irs ein'), /reader's question/);
  assert.match(place('irs ein'), /never a bare keyword label/);
  assert.doesNotMatch(planForPrompt(chosen), /\(as a natural section title\)/);
});
