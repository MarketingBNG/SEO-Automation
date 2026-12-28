// The SEO Lab builds a writer prompt only from full data (US and India Google results, coverage terms), and a
// residential search may fall back to other countries only when that is switched on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { briefGaps, promptGaps, jobMessage, hopeless, needed, type PromptJob } from '../lib/seolab/promptGaps';
import { fallbackCountries, proxyCountry, proxyLane, buildOpenSerpHeaders } from '../lib/openserp/webshareProxy';

const serp = (n: number) => ({ results: { results: { organic: Array.from({ length: n }, (_, i) => ({ position: i + 1 })) } } });

test('prompt job: a brief with both markets and terms has no gaps', () => {
  assert.deepEqual(briefGaps({ notes: [], serp: serp(8), serpIndia: serp(9), surfer: { terms: [{ term: 'llc' }] } }), []);
});

test('prompt job: a missing India SERP is a gap with its reason, and "serp" does not match "serpIndia" notes', () => {
  const gaps = briefGaps({ notes: ['serpIndia unavailable: PROXY_ROTATION_EXHAUSTED: rests until 4 pm'], serp: serp(8), surfer: { terms: [{ term: 'x' }] } });
  assert.deepEqual(gaps.map((g) => g.part), ['serpIndia']);
  assert.match(gaps[0].why, /^PROXY_ROTATION_EXHAUSTED/);
});

test('prompt job: only the parts asked for are checked', () => {
  assert.deepEqual(briefGaps({ notes: [], serpIndia: serp(0) }, ['serpIndia']).map((g) => g.part), ['serpIndia']);
  assert.deepEqual(briefGaps({ notes: [], serpIndia: serp(3) }, ['serpIndia']), []);
});

test('prompt job: a built prompt with no India results or no terms is not ready', () => {
  assert.deepEqual(promptGaps({ summary: { organicUS: 9, organicIndia: 0, surferTerms: 40 }, notes: [] }).map((g) => g.part), ['serpIndia']);
  assert.deepEqual(promptGaps({ summary: { organicUS: 9, organicIndia: 7, surferTerms: 0 }, notes: ['surfer unavailable: timed out'] }).map((g) => g.part), ['surfer']);
  // Search Console, the website connection and the live post count too (Test B), unless LAB_PROMPT_NEEDS narrows them.
  assert.deepEqual(promptGaps({ summary: { organicUS: 9, organicIndia: 7, surferTerms: 26 }, notes: ['ownRankings unavailable: no key'] }).map((g) => g.part), ['ownRankings']);
  assert.deepEqual(promptGaps({ summary: { organicUS: 9, organicIndia: 7, surferTerms: 26 }, notes: ['ownRankings unavailable: no key'] }, ['serp', 'serpIndia', 'surfer']), []);
  assert.deepEqual(promptGaps({ summary: { organicUS: 9, organicIndia: 7, surferTerms: 26 }, notes: ['refresh unavailable: the live post could not be read (answered 404)'] }).map((g) => g.part), ['refresh']);
  // An empty Search Console or link list is not a gap (a new topic can have none).
  assert.deepEqual(promptGaps({ summary: { organicUS: 9, organicIndia: 7, surferTerms: 26, internalLinks: 0, ownPages: 0 }, notes: [] }), []);
});

test('prompt job: a missing connection cannot be waited out', () => {
  assert.equal(hopeless('Set GOOGLE_SERVICE_ACCOUNT_KEY_JSON or GOOGLE_SERVICE_ACCOUNT_KEY_PATH in .env'), true);
  assert.equal(hopeless('The website connection is not set up. Add SITE_CONNECTOR_URL and SITE_CONNECTOR_SECRET in Coolify.'), true);
  assert.equal(hopeless('the live post could not be read (answered 404)'), true);
  assert.equal(hopeless('internalLinks timed out after 45s'), false);
});

test('prompt job: LAB_PROMPT_NEEDS narrows the parts a prompt needs', () => {
  const old = process.env.LAB_PROMPT_NEEDS;
  try {
    delete process.env.LAB_PROMPT_NEEDS;
    assert.deepEqual(needed(), ['serp', 'serpIndia', 'surfer', 'ownRankings', 'internalLinks', 'refresh']);
    process.env.LAB_PROMPT_NEEDS = 'serp, serpIndia,surfer,nonsense';
    assert.deepEqual(needed(), ['serp', 'serpIndia', 'surfer']);
  } finally {
    if (old === undefined) delete process.env.LAB_PROMPT_NEEDS; else process.env.LAB_PROMPT_NEEDS = old;
  }
});

test('prompt job: waiting cannot fix a used-up budget or a switched-off Google', () => {
  assert.equal(hopeless('BUDGET_EXCEEDED: today is used up'), true);
  assert.equal(hopeless('PROXY_ROTATION_EXHAUSTED: rests until 4 pm'), false);
});

test('prompt job: the page line names what is missing and that no prompt was built', () => {
  const job: PromptJob = { keyword: 'apr filing', notes: '', status: 'incomplete', startedAt: 0, updatedAt: 0, deadline: 0, attempts: 4, missing: ['serpIndia'], why: { serpIndia: 'captchas' } };
  assert.match(jobMessage(job), /^No prompt built: India Google results .*4 tries/);
  assert.match(jobMessage({ ...job, status: 'collecting', nextTryAt: Date.now() }), /^Still collecting: India Google results \(captchas\)/);
});

test('residential: no fallback country unless switched on, and never the region\'s own country', () => {
  const was = process.env.WEBSHARE_FALLBACK_COUNTRIES;
  try {
    delete process.env.WEBSHARE_FALLBACK_COUNTRIES;
    assert.deepEqual(fallbackCountries('IN'), []);
    process.env.WEBSHARE_FALLBACK_COUNTRIES = 'IN:us|in|ca,US:ca';
    assert.deepEqual(fallbackCountries('IN'), ['us', 'ca']);
    assert.deepEqual(fallbackCountries('US'), ['ca']);
    process.env.WEBSHARE_FALLBACK_COUNTRIES = 'off';
    assert.deepEqual(fallbackCountries('IN'), []);
  } finally {
    if (was === undefined) delete process.env.WEBSHARE_FALLBACK_COUNTRIES; else process.env.WEBSHARE_FALLBACK_COUNTRIES = was;
  }
});

test('residential: each country is its own lane, read from the session username', () => {
  const u = 'http://user-in-123:pw@p.webshare.io:80';
  assert.equal(proxyLane(u), 'res:p.webshare.io:80:in');
  assert.equal(proxyCountry(u), 'in');
  assert.equal(proxyCountry('http://a:b@1.2.3.4:8080'), '');
});

test('residential: OpenSerp is told the home IP\'s country (for the browser timezone), never in the cache header', () => {
  const h = buildOpenSerpHeaders('http://user-in-123:pw@p.webshare.io:80');
  assert.equal(h['X-Proxy-Exit-Country'], 'IN');
  assert.equal(h['X-Proxy-Country'], undefined);
  assert.equal(buildOpenSerpHeaders('http://a:b@1.2.3.4:8080')['X-Proxy-Exit-Country'], undefined);
});

import { rankDrop } from '../lib/seolab/rankDrop';
test('lab rank check: a fall of 5+ positions, or out of the top 30, is an alert; a failed check never is', () => {
  assert.equal(rankDrop(12, { position: 18, isComplete: true }), 6);
  assert.equal(rankDrop(12, { position: 15, isComplete: true }), null);
  assert.equal(rankDrop(27, { position: null, isComplete: true }), null); // 31 - 27 = 4
  assert.equal(rankDrop(20, { position: null, isComplete: true }), 11);
  assert.equal(rankDrop(12, { position: null, isComplete: false }), null);
  assert.equal(rankDrop(12, { position: null, error: 'captcha' }), null);
  assert.equal(rankDrop(null, { position: 40, isComplete: true }), null);
});
