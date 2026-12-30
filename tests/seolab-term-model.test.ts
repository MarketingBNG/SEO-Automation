import test from 'node:test';
import assert from 'node:assert/strict';
import { modelTermsFor, termModelOn, MODEL_TERMS } from '../lib/seolab/termModel';
import { narrowCloneTerms } from '../lib/seolab/termSelect';

// Three short ranking pages for one keyword (real-world wording, made up for the test).
const PAGES = [
  {
    url: 'https://example.com/itin-guide',
    text: `# How to apply for an ITIN\n\nAn individual taxpayer identification number (ITIN) is issued by the IRS to people who need a US tax number but cannot get a social security number. You apply with Form W-7 and a federal income tax return.\n\n## ITIN documents\n\nSend your passport or two other identity documents with Form W-7. A certifying acceptance agent can check your documents so you keep your passport.\n\n## ITIN processing time\n\nThe IRS takes about 7 weeks to process an ITIN application. Expired ITIN numbers must be renewed before you file a tax return.`,
  },
  {
    url: 'https://example.org/itin-for-nri',
    text: `# ITIN for NRIs and foreign nationals\n\nNon-resident Indians with US income need an individual taxpayer identification number to file a federal income tax return. The ITIN application uses Form W-7.\n\n## Who needs an ITIN\n\nForeign nationals, a spouse or dependent of a US citizen, and investors with US rental income. A certifying acceptance agent in India can verify your passport.\n\n## Renewal of an expired ITIN\n\nAn ITIN that was not used on a tax return for three years expires. Renew it with Form W-7 before filing.`,
  },
  {
    url: 'https://example.net/w7',
    text: `# Form W-7 instructions\n\nForm W-7 is the IRS application for an individual taxpayer identification number. Attach your federal income tax return and identity documents such as a passport.\n\n## Certifying acceptance agent\n\nA certifying acceptance agent can certify passport copies, so original documents stay with you. The IRS mails your ITIN in about 7 weeks.\n\n## ITIN renewal\n\nExpired ITIN numbers are renewed with the same Form W-7.`,
  },
];

test('modelTermsFor: up to 40 terms in the model order, each with a range taken from the pages', () => {
  const terms = modelTermsFor('itin', PAGES);
  assert.ok(terms.length > 10 && terms.length <= MODEL_TERMS, `got ${terms.length}`);
  for (const t of terms) {
    assert.ok(t.term && t.pages >= 1 && t.pages <= 3, JSON.stringify(t));
    assert.ok(t.target_range.min >= 1 && t.target_range.max >= t.target_range.min, JSON.stringify(t));
  }
  for (let i = 1; i < terms.length; i++) assert.ok(terms[i - 1].score >= terms[i].score);
  const all = terms.map((t) => t.term.toLowerCase());
  assert.ok(all.some((t) => t.includes('form w')), all.join(', '));
  assert.ok(all.some((t) => t.includes('acceptance agent')), all.join(', '));
});

test('modelTermsFor: no pages, no terms', () => {
  assert.deepEqual(modelTermsFor('itin', []), []);
});

test('termModelOn: LAB_TERM_MODEL=off turns the model off', () => {
  const before = process.env.LAB_TERM_MODEL;
  try {
    delete process.env.LAB_TERM_MODEL;
    assert.equal(termModelOn(), true);
    process.env.LAB_TERM_MODEL = 'off';
    assert.equal(termModelOn(), false);
  } finally {
    if (before === undefined) delete process.env.LAB_TERM_MODEL; else process.env.LAB_TERM_MODEL = before;
  }
});

test('narrowCloneTerms: the model terms when the pool has them, the rule-based pick otherwise', () => {
  const pool = { pages: ['a', 'b'], terms: [{ term: 'itin number', pages: 2, avg: 3, target_range: { min: 1, max: 4 } }, { term: 'irs', pages: 2, avg: 2, target_range: { min: 1, max: 2 } }] };
  const model = [{ term: 'form w-7', pages: 2, avg: 2, headings: 1, score: 3, target_range: { min: 1, max: 3 } }, { term: 'acceptance agent', pages: 2, avg: 1, headings: 0, score: 2, target_range: { min: 1, max: 1 } }];
  const withModel = narrowCloneTerms({ ...pool, modelTerms: model, termModel: 'surfer-clone-45' }, { keyword: 'itin', limit: 1 });
  assert.deepEqual(withModel.terms.map((t: any) => t.term), ['form w-7']);
  assert.equal(withModel.termSelection.model, 'surfer-clone-45');
  const without = narrowCloneTerms(pool, { keyword: 'itin' });
  assert.ok(without.terms.length >= 1 && !without.termSelection.model);
});
