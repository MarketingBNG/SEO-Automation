// The SEO Lab terms clone's page cleaning and topic check (lib/openserp/terms.ts).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

// lib/openserp/terms.ts loads the database client on import (its cache); no query is made by these pure functions, so
// a placeholder address is enough when the test machine has none.
process.env.DATABASE_URL ||= 'postgresql://test@127.0.0.1:1/test';
let cleanPageText: any, aboutKeyword: any, buildTerms: any;
before(async () => {
  ({ cleanPageText, aboutKeyword, buildTerms } = await import('../lib/openserp/terms'));
});

test('offer small print and link-only lines are removed; real content stays', () => {
  const page = [
    '# How to apply for an ITIN',
    'File Form W-7 with your federal tax return and the original identity documents.',
    'Offer valid for new clients only at participating offices. Void where prohibited.',
    'No cash value. Restrictions apply.',
    '[Home](https://x.com) [Blog](https://x.com/blog)',
    'A Certified Acceptance Agent can verify your passport so you keep it.',
    '© 2026 Example Inc. All rights reserved.',
  ].join('\n');
  const out = cleanPageText(page);
  assert.match(out, /Form W-7/);
  assert.match(out, /Certified Acceptance Agent/);
  assert.match(out, /How to apply/);
  assert.doesNotMatch(out, /void where|cash value|rights reserved|\[Home\]/i);
});

test('a page is about "itin services" without the word "services"', () => {
  assert.equal(aboutKeyword('itin services', 'ITIN | Internal Revenue Service', 'An individual taxpayer identification number (ITIN) is a tax processing number.'), true);
  assert.equal(aboutKeyword('itin services', 'Tax services', 'We prepare tax returns for everyone.'), false);
});

test('countries in the keyword still have to be on the page; plurals match', () => {
  assert.equal(aboutKeyword('company registration in usa from india', 'Register a company', 'Company registration in India under the Companies Act.'), false);
  assert.equal(aboutKeyword('company registration in usa from india', 'US company for Indians', 'Company registration in the United States for founders in India.'), true);
  assert.equal(aboutKeyword('fbar fatca filing for nris', 'FBAR for NRI', 'An NRI with US accounts files FBAR and FATCA Form 8938.'), true);
});

test('with many pages, one page\'s own phrases do not pass the 30% rule', () => {
  const common = 'Form W-7 needs a federal tax return. A certified acceptance agent verifies documents.';
  const pages = Array.from({ length: 8 }, (_, i) => `${common}\nPage ${i} unique phrase zebra${i} lion${i}.`);
  pages.push(`${common}\nemerald advance loan emerald advance loan`);
  const terms = buildTerms(pages).map((t: any) => t.term);
  assert.ok(terms.includes('certified acceptance agent'));
  assert.ok(!terms.includes('emerald advance loan'));
});

test('breadcrumb: complete slugs give the page address; cut or labelled ones go to the sitemap', async () => {
  const { parseBreadcrumb, directCandidates } = await import('../lib/openserp/breadcrumb');
  const full = parseBreadcrumb('irs.gov › forms-pubs › about-form-ss-4')!;
  assert.deepEqual(full, { host: 'irs.gov', segs: ['forms-pubs', 'about-form-ss-4'], tail: null, labelled: false });
  assert.equal(directCandidates(full)[0], 'https://irs.gov/forms-pubs/about-form-ss-4');
  const cut = parseBreadcrumb('https://www.irs.gov › newsroom › how-to-get-an-emplo...')!;
  assert.equal(cut.tail, 'how-to-get-an-emplo');
  assert.deepEqual(directCandidates(cut), []);
  assert.equal(parseBreadcrumb('indeed.com › Home › Hiring resources')!.labelled, true);
  assert.equal(parseBreadcrumb('not a host'), null);
});

test('breadcrumb: a sitemap address must keep every slug and the cut tail; Google may skip a segment', async () => {
  const { parseBreadcrumb, scoreUrl } = await import('../lib/openserp/breadcrumb');
  const b = parseBreadcrumb('irs.gov › small-businesses-self-employed › g...')!;
  const title = 'Get an employer identification number';
  const right = scoreUrl('https://www.irs.gov/businesses/small-businesses-self-employed/get-an-employer-identification-number', b, title);
  const wrong = scoreUrl('https://www.irs.gov/businesses/small-businesses-self-employed/deducting-business-expenses', b, title);
  const other = scoreUrl('https://example.com/small-businesses-self-employed/get-an-ein', b, title);
  assert.ok(right > 1);
  assert.equal(wrong, -1);
  assert.equal(other, -1);
});

test('breadcrumb: a page counts only when it carries most of the result title', async () => {
  const { matchesTitle } = await import('../lib/openserp/breadcrumb');
  assert.equal(matchesTitle('About Form SS-4, Application for Employer Identification ...', 'Form SS-4 is the application for an employer identification number (EIN).'), true);
  assert.equal(matchesTitle('About Form SS-4, Application for Employer Identification ...', 'Forms and publications index'), false);
});

test('a link with real text stays and is counted; a menu of short links goes', () => {
  const page = '[Form W-7, Application for Individual Taxpayer Identification Number](https://irs.gov/w7)\n[Home](https://x.com) [About us](https://x.com/a)';
  const out = cleanPageText(page);
  assert.match(out, /Individual Taxpayer Identification Number/);
  assert.doesNotMatch(out, /\[Home\]/);
});

test('numbers after Form/Section, single letters in a phrase, U.S. and contractions are read right', async () => {
  const { countTerms } = await import('../lib/openserp/terms');
  const m = countTerms('File Form 8938 with your return. A C corporation pays U.S. tax on profits. You\'re done in 2025 and step 1 is easy.');
  assert.ok(m.has('form 8938'));
  assert.ok(m.has('c corporation'));
  assert.ok(m.has('us tax'));
  assert.ok(!m.has('u s'));
  assert.ok(!m.has("you're"));
  assert.ok(![...m.keys()].some((k) => /\b(2025|1)\b/.test(k)), 'a number not after Form/Section is not a term');
  assert.ok(![...m.keys()].includes('c'), 'a single letter is never a term alone');
});

test('spellings of one term are counted together and shown in the most used spelling', async () => {
  const { termKey } = await import('../lib/openserp/terms');
  assert.equal(termKey('form w-7'), termKey('form w 7'));
  assert.equal(termKey('itin applications'), termKey('itin application'));
  assert.equal(termKey('needs an ein'), termKey('need an ein'));
  assert.equal(termKey('companies'), termKey('company'));
  assert.notEqual(termKey('business'), termKey('busines'));
  const pages = ['Submit the ITIN application.', 'One ITIN application per person.', 'ITIN applications are reviewed.'];
  const t = buildTerms(pages).find((x: any) => termKey(x.term) === termKey('itin application'));
  assert.equal(t.term, 'itin application');
  assert.equal(t.pages, 3);
});

test('phrases rank before single words; a cut-off piece of a longer phrase is dropped', async () => {
  const { selectTerms } = await import('../lib/seolab/termSelect');
  const raw = [
    { term: 'fatca', pages: 10, avg: 13 },
    { term: 'foreign financial assets', pages: 4, avg: 2 },
    { term: 'fbar and form', pages: 5, avg: 1.4 },
    { term: 'fbar and form 8938', pages: 5, avg: 1.4 },
  ];
  const out = selectTerms(raw, { keyword: 'fbar filing', totalPages: 10 }).terms.map((t: any) => t.term);
  assert.ok(out.indexOf('foreign financial assets') < out.indexOf('fatca') && out.includes('fatca'));
  assert.ok(out.includes('fbar and form 8938'));
  assert.ok(!out.includes('fbar and form'));
});
