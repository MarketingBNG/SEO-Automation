// SEO Lab site check (lib/seolab/siteMatch.ts): site outline, closest pages, and the checks on the model's answer.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ||= 'postgresql://test@127.0.0.1:1/test';
let m: any;
before(async () => { m = await import('../lib/seolab/siteMatch'); });

const page = (path: string, title: string, extra: any = {}) => ({ url: `https://usaindiacfo.com${path}`, path, kind: 'post', title, meta: '', updated: '2026-10-23', published: '2026-01-01', words: 1500, headings: [], faq: [], intro: '', ...extra });

test('outline: H2s and H3s in order, FAQ questions apart, opening text and length', () => {
  const html = '<p>ITIN &amp; you.</p><h2>What is an ITIN?</h2><h3>Who needs one</h3><h2>Frequently Asked Questions</h2><h3>How long does it take?</h3><h3>Can I renew?</h3>';
  const o = m.outlineOf(html);
  assert.deepEqual(o.headings, ['What is an ITIN?', '- Who needs one', 'Frequently Asked Questions']);
  assert.deepEqual(o.faq, ['How long does it take?', 'Can I renew?']);
  assert.match(o.intro, /^ITIN & you\./);
  assert.ok(o.words > 5);
});

test('closest pages: the same topic first, the page Google ranks on top, unrelated posts left out', () => {
  const all = [
    page('/insights/itin-number/', 'ITIN for NRIs and Non-Residents: How to Apply from India (2026)'),
    page('/insights/what-is-an-itin-number-and-how-to-obtain-an-itin-number/', 'What is an ITIN number'),
    page('/insights/ein-number-india/', 'EIN Number India'),
    page('/insights/gst-usa/', 'GST in USA: How US Sales Tax Differs'),
  ];
  const c = m.candidatesFor('itin', all);
  assert.deepEqual(c.map((p: any) => p.path), ['/insights/itin-number/', '/insights/what-is-an-itin-number-and-how-to-obtain-an-itin-number/']);
  const ranked = m.candidatesFor('itin', all, ['/insights/what-is-an-itin-number-and-how-to-obtain-an-itin-number/']);
  assert.equal(ranked[0].path, '/insights/what-is-an-itin-number-and-how-to-obtain-an-itin-number/');
  assert.equal(m.candidatesFor('us gst rate', all)[0].path, '/insights/gst-usa/');
  assert.deepEqual(m.topicWords('U.S. tax companies'), ['us', 'tax', 'company']);
});

test("the model's answer: only site addresses, a made-up refresh address goes to a person, dashes removed", () => {
  const addresses = new Set(['/insights/itin-number/', '/insights/gst-usa/', '/insights/us-tax-filing-india/']);
  const updated = new Map([['/insights/itin-number/', '2026-10-23'], ['/insights/gst-usa/', '2026-12-17']]);
  const text = 'Here it is: ' + JSON.stringify({ keywords: [
    { keyword: 'ITIN', decision: 'refresh', url: 'https://usaindiacfo.com/insights/itin-number', related: [{ url: '/insights/made-up/', why: 'x' }], reason: 'Same intent \u2014 same page.', confidence: 'high' },
    { keyword: 'us gst rate', decision: 'refresh', url: '/insights/gst-usa/', related: [], reason: 'Covered.', confidence: 'medium' },
    { keyword: 'us tax companies in india', decision: 'angle', url: '', related: [{ url: '/insights/us-tax-filing-india/', why: 'guide, link to it' }], angle: 'A services page for firms.', reason: 'Guide only.', confidence: 'medium' },
    { keyword: 'register a company in us', decision: 'refresh', url: '/insights/not-on-site/', reason: 'r', confidence: 'high' },
    { keyword: 'not asked', decision: 'new' },
  ] });
  const v = m.parseVerdicts(text, ['itin', 'us gst rate', 'us tax companies in india', 'register a company in us'], addresses, updated, Date.parse('2026-12-29'));
  assert.equal(v.itin.decision, 'refresh');
  assert.equal(v.itin.url, '/insights/itin-number/');
  assert.deepEqual(v.itin.related, []);
  assert.equal(v.itin.reason, 'Same intent, same page.');
  assert.equal(v.itin.recentlyUpdated, false); // 23 Oct is more than 60 days before 29 Dec
  assert.equal(v['us gst rate'].recentlyUpdated, true);
  assert.equal(v['us tax companies in india'].decision, 'angle');
  assert.equal(v['us tax companies in india'].related[0].url, '/insights/us-tax-filing-india/');
  assert.equal(v['register a company in us'].decision, 'angle');
  assert.equal(v['register a company in us'].confidence, 'low');
  assert.equal(Object.keys(v).length, 4);
  assert.throws(() => m.parseVerdicts('no json here', ['itin'], addresses, updated));
});

test('one check per keyword list: the same list in any order is the same check; a new note or month is a new one', () => {
  const a = m.siteCheckKey(['itin', 'ein number'], {}, 'Dec');
  assert.equal(a, m.siteCheckKey(['ein number', 'itin'], {}, 'Dec'));
  assert.notEqual(a, m.siteCheckKey(['itin', 'ein number'], { itin: 'Refresh of /insights/itin-number/' }, 'Dec'));
  assert.notEqual(a, m.siteCheckKey(['itin', 'ein number'], {}, 'Jan'));
});

test('a rank Google showed with only our domain names no page (the home page is not taken for it)', () => {
  assert.deepEqual(m.rankLine('IN', { position: 16, url: 'https://usaindiacfo.com', checked: 22 }), { text: 'Google IN: one of our pages at #16 (Google did not show which page)', path: '' });
  assert.deepEqual(m.rankLine('IN', { position: 9, url: 'https://usaindiacfo.com/usacfo/income-tax' }), { text: 'Google IN: our /usacfo/income-tax/ at #9', path: '/usacfo/income-tax/' });
  assert.equal(m.rankLine('IN', { position: null, url: '', checked: 24 }).text, 'Google IN: we are not in the top 24');
});

test('a failed site check starts again by itself: half an hour after the failure, at most 3 failures in a row', () => {
  const now = Date.parse('2026-12-30T12:00:00Z');
  const failed = (minsAgo: number, attempts?: number) => ({ key: 'k', status: 'failed' as const, startedAt: new Date(now - (minsAgo + 5) * 60_000).toISOString(), finishedAt: new Date(now - minsAgo * 60_000).toISOString(), keywords: ['itin'], ...(attempts ? { attempts } : {}) });
  assert.equal(m.autoRetryDue(failed(31), now), true); // a record from before attempts were counted is one failure
  assert.equal(m.autoRetryDue(failed(10), now), false);
  assert.equal(m.autoRetryDue(failed(31, 2), now), true);
  assert.equal(m.autoRetryDue(failed(300, 3), now), false);
  assert.equal(m.autoRetryDue({ ...failed(31), status: 'done' }, now), false);
  assert.equal(m.autoRetryDue(null, now), false);
});
