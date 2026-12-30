// SEO Lab: questions, facts and pages that use the keyword's acronym in another sense (lib/seolab/promptHygiene.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { offSense, onSubject, offSensePage } from '../lib/seolab/promptHygiene';

test('APR: other senses are off topic, the RBI sense is kept', () => {
  assert.equal(offSense('apr filing', 'how to open apr file'), true);
  assert.equal(offSense('apr filing', 'What is APR report in BPO?'), true);
  assert.equal(offSense('apr filing', 'Form W-7 processing takes 7 weeks, or 9 to 11 weeks from Jan 15 - Apr 30 or from overseas'), true);
  assert.equal(offSense('apr filing', 'What is APR filing?'), false);
  assert.equal(offSense('apr filing', 'What is the last date to file the APR?'), false);
  assert.equal(offSense('apr filing', 'APR is due by 31 December through the AD bank'), false);
  assert.equal(offSense('apr filing', 'Late APR: RBI late submission fee for an overseas loan to the JV'), false, 'a right-sense word wins over "loan"');
});

test('other keywords are never touched', () => {
  assert.equal(offSense('itin number', 'Form W-7 processing peaks Jan 15 - Apr 30'), false);
  assert.equal(offSense('ein number', 'open a bank account with an EIN'), false);
});

test('onSubject: a page about annual performance reports counts for APR, a tax blog index does not', () => {
  assert.equal(onSubject('apr filing', 'Annual Performance Reporting Under FEMA'), true);
  assert.equal(onSubject('apr filing', 'TaxGuru: latest income tax articles, GST news, company law'), false);
  assert.equal(onSubject('apr filing', 'APR calculator: loan interest rate'), false);
});

test('offSensePage: a loan APR page is not a source of coverage terms for "apr filing"', () => {
  const loan = 'APR stands for Annual Percentage Rate. The APR on a gold loan includes the interest rate and fees. Compare loan offers: a lower APR means a cheaper loan. Credit card APR works the same way. The RBI regulates gold loan lenders.';
  assert.equal(offSensePage('apr filing', 'What is APR? Full Form, Meaning & How it Works', 'https://www.iifl.com/blogs/gold-loan/what-is-APR-full-form-meaning-how-it-works', loan), true, 'loan page by its address');
  assert.equal(offSensePage('apr filing', 'What is APR? Full Form and Meaning', 'https://example.com/blog/apr-meaning', loan), true, 'loan page by its text');
  const odi = 'The Annual Performance Report (APR) is filed with the RBI through the AD bank for each foreign entity under ODI rules, based on audited financial statements. Late submission fee applies under FEMA.';
  assert.equal(offSensePage('apr filing', 'APR Filing Guide for Indian Companies', 'https://ledgerscfo.com/blog/apr-filing-guide', odi), false);
  assert.equal(offSensePage('apr filing', 'Annual performance reporting', 'https://fintracadvisors.com/annual-performance-reporting/', odi + ' Loans from the JV are reported too.'), false, 'one loan word on an ODI page is fine');
  assert.equal(offSensePage('itin services', 'Gold loan APR', 'https://x.com/gold-loan', loan), false, 'keywords without an ambiguous acronym are never filtered');
});
