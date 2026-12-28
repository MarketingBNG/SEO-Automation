// SEO Lab, Test B (28 Dec 2026): a refresh prompt carries the live post's sections ("must keep"), the ranking pages'
// headings, and coverage terms without filler words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { outlineFromHtml, pageHeadings, competitorSections } from '../lib/seolab/refreshOutline';
import { selectTerms } from '../lib/seolab/termSelect';

// The shape of a published post on our site (theme furniture around the article), trimmed.
const LIVE = `<html><body><nav><h2>Menu</h2></nav>
<h2 class="sr-only">Search the site</h2>
<article><h1>FBAR and FATCA Filing for NRIs: Deadlines and Penalties</h1>
<p>An NRI who holds an NRE account is not automatically exempt.</p>
<h2 id="a">FBAR: FinCEN Form 114</h2><p>Filing your FBAR is mandatory if the aggregate value exceeds $10,000 at any time. More text.</p>
<h3>FBAR Deadline</h3><p>Due April 15.</p><h3>FBAR Penalties</h3><p>Up to $16,536 per report.</p>
<div class="post-midcta"><p>Working through this?</p></div><h2 id="pfic">The PFIC Trap in Indian Mutual Funds</h2><p>NRIs who are US persons and invest in Indian mutual funds face a third filing obligation. Form 8621 is required every year.</p>
<h2>Frequently Asked Questions</h2><h3>Do NRIs need to file FBAR?</h3><p>Only US persons.</p><h3>When is Form 8938 due?</h3><p>With the return.</p>
</article>
<div class="post-author">Written by Someone</div>
<h2 class="post-related__h">Related insights</h2></body></html>`;

test('refresh: every live section is kept with its first point and the forms it names; FAQ questions listed; furniture left out', () => {
  const o = outlineFromHtml(LIVE);
  assert.equal(o.title, 'FBAR and FATCA Filing for NRIs: Deadlines and Penalties');
  assert.deepEqual(o.sections.map((s) => s.heading), ['FBAR: FinCEN Form 114 (with: FBAR Deadline; FBAR Penalties)', 'The PFIC Trap in Indian Mutual Funds']);
  assert.match(o.sections[0].point, /^Filing your FBAR is mandatory .*\$10,000 at any time\.$/);
  assert.ok(o.sections[1].items.includes('Form 8621'));
  assert.ok(o.sections[1].items.includes('PFIC'));
  assert.ok(o.sections[0].items.includes('$16,536'));
  assert.deepEqual(o.faq, ['Do NRIs need to file FBAR?', 'When is Form 8938 due?']);
});

test('competitor sections: headings without nav or FAQ furniture; topics on 2+ pages are starred', () => {
  const a = pageHeadings('<nav><h2>Services</h2></nav><h2>What is FBAR?</h2><h2>PFIC rules for Indian mutual funds</h2><h3>Table of contents</h3><h2>FAQs</h2>');
  assert.deepEqual(a, ['What is FBAR?', 'PFIC rules for Indian mutual funds']);
  const text = competitorSections([
    { url: 'https://www.one.com/x', headings: a },
    { url: 'https://two.com/y', headings: ['Indian mutual funds and PFIC reporting', 'Penalties'] },
    { url: 'https://three.com/z', headings: [] },
  ]);
  assert.match(text, /of 2 sites/);
  assert.match(text, /- one\.com: "What is FBAR\?"; "PFIC rules for Indian mutual funds"\*/);
  assert.match(text, /- two\.com: "Indian mutual funds and PFIC reporting"\*; "Penalties"$/m);
  assert.equal(competitorSections([]), '');
});

test('terms: filler words and disclaimer phrases never take a slot; a keyword word stays', () => {
  const raw = ['goes', 'year', 'time', 'information not tax', 'not tax advice', 'fbar', 'form 8938', 'pfic', 'company'].map((term) => ({ term, pages: 3, avg: 2 }));
  const kept = selectTerms(raw, { keyword: 'company registration', totalPages: 3 }).terms.map((t) => t.term).sort();
  assert.deepEqual(kept, ['company', 'fbar', 'form 8938', 'pfic']);
});

test('internal links: a post needs the keyword\'s distinctive word; "irs" alone is not on topic', async () => {
  const { pickLinkCandidates } = await import('../lib/seolab/linkPick');
  const posts = [
    { title: 'IRS non-discrimination testing for the 401(k) plan', url: 'https://usaindiacfo.com/insights/401k/' },
    { title: 'Why India-based AIF needs to register with IRS', url: 'https://usaindiacfo.com/insights/aif/' },
    { title: 'What is an EIN and How to Apply for it', url: 'https://usaindiacfo.com/insights/what-is-an-ein/' },
    { title: 'EIN Number for Indian Founders', url: 'https://usaindiacfo.com/insights/ein-number-india/' },
  ];
  assert.deepEqual(pickLinkCandidates('irs ein application', posts).map((c) => c.url.split('/')[4]), ['what-is-an-ein', 'ein-number-india']);
  // All common words: two of them in the title.
  const reg = [
    { title: 'US company registration from India: a guide', url: 'https://usaindiacfo.com/insights/a/' },
    { title: 'GST registration in India', url: 'https://usaindiacfo.com/insights/b/' },
  ];
  assert.deepEqual(pickLinkCandidates('company registration in usa from india', reg).map((c) => c.url.split('/')[4]), ['a']);
});

test('terms: more filler words from the EIN prompt are dropped', () => {
  const raw = ['must', 'assigned', 'purposes', 'entities', 'address', 'tax', 'form ss-4', 'responsible party', 'ein'].map((term) => ({ term, pages: 3, avg: 2 }));
  const kept = selectTerms(raw, { keyword: 'irs ein application', totalPages: 3 }).terms.map((t) => t.term).sort();
  assert.deepEqual(kept, ['ein', 'form ss-4', 'responsible party']);
});

test('general fixes (28 Dec): widgets, site menus, state lists, glued terms and off-topic searches stay out', async () => {
  const o = outlineFromHtml(`<h1>ITIN services</h1><h2>What is an ITIN?</h2><p>An ITIN is issued by the IRS.</p>
<h2>From our Insights</h2><ul><li><a href="/a">ITIN guide</a></li><li><a href="/b">EIN guide</a></li></ul>
<h2>Schedule a call</h2><p>Let us discuss your requirements.</p>
<h2>Latest reading</h2><p><a href="/x">One long linked title here</a> <a href="/y">Another long linked title</a></p>`);
  assert.deepEqual(o.sections.map((s) => s.heading), ['What is an ITIN?']);
  const irsPage = (extra: string) => `<header><h2>File</h2></header><h2>Refunds</h2><main><h2>Apply in person</h2>${extra}<h2>Alabama</h2><h2>District of Columbia</h2><h3>FBAR</h3></main>`;
  assert.deepEqual(pageHeadings(irsPage('<h2>Supporting documents list</h2>')), ['Apply in person', 'Supporting documents list', 'FBAR']);
  const text = competitorSections([
    { url: 'https://www.irs.gov/a', headings: ['Credits & Deductions', 'Apply by mail'] },
    { url: 'https://www.irs.gov/b', headings: ['Credits & Deductions', 'Compare options in person'] },
  ]);
  assert.doesNotMatch(text, /Credits & Deductions/);
  assert.match(text, /of 1 site /);
  const { onTopic } = await import('../lib/seolab/linkPick');
  assert.deepEqual(['its', 'its number', 'itn number', 'etin', 'itin number', 'irs itin'].filter((k) => onTopic('itin services', k)), ['itin number', 'irs itin']);
});
