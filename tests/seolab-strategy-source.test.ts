// SEO Lab: which production strategy the lab uses (lib/seolab/strategySource.ts): this month's, approved or pending.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ||= 'postgresql://test@127.0.0.1:1/test';
let pickLabStrategy: any, istToday: any, labStrategyLabel: any, planMarks: any, planMetrics: any;
before(async () => {
  ({ pickLabStrategy, istToday, labStrategyLabel, planMarks, planMetrics } = await import('../lib/seolab/strategySource'));
});

const row = (id: number, status: string, start: string, end: string, period = `${start} to ${end}`) => ({ id, status, period, plan_json: '{}', start_date: start, end_date: end });
// The real state on 29 Dec 2026: October approved, November, December and January waiting for review.
const rows = [
  row(6, 'approved', '2026-10-06', '2026-11-04', '6 Oct 2026 to 4 Nov 2026'),
  row(7, 'pending_review', '2026-11-02', '2026-12-01'),
  row(8, 'pending_review', '2026-11-29', '2026-12-28'),
  row(9, 'pending_review', '2026-12-29', '2027-01-27', '29 Dec 2026 to 27 Jan 2027'),
];

test("this month's strategy is used while it waits for review, with the pending tag", () => {
  const p = pickLabStrategy(rows, '2026-12-29');
  assert.equal(p.row.id, 9);
  assert.equal(p.pending, true);
  assert.equal(labStrategyLabel(p), '29 Dec 2026 to 27 Jan 2027 (pending review, not approved yet)');
});

test('once approved, the same strategy is used and the pending tag is gone', () => {
  const approved = rows.map((r) => (r.id === 9 ? { ...r, status: 'approved' } : r));
  const p = pickLabStrategy(approved, '2026-12-29');
  assert.equal(p.row.id, 9);
  assert.equal(p.pending, false);
  assert.match(labStrategyLabel(p), /\(approved\)$/);
});

test("an approved strategy covering today wins over a newer pending one; a past month's pending plan is never used", () => {
  const mixed = [row(10, 'approved', '2026-12-29', '2027-01-27'), row(11, 'pending_review', '2026-12-29', '2027-01-27')];
  assert.equal(pickLabStrategy(mixed, '2027-01-05').row.id, 10);
  // 28 Dec: the December plan (pending) covers it; 1 Feb: none covers it, so the newest approved (October) is used.
  assert.equal(pickLabStrategy(rows, '2026-12-28').row.id, 8);
  const feb = pickLabStrategy(rows, '2027-02-01');
  assert.equal(feb.row.id, 6);
  assert.equal(feb.pending, false);
});

test('LAB_PENDING_STRATEGY=off: approved strategies only, as before', () => {
  const p = pickLabStrategy(rows, '2026-12-29', false);
  assert.equal(p.row.id, 6);
  assert.equal(p.pending, false);
});

test('failed, stopped or superseded strategies and ones without a plan are never used', () => {
  const bad = [{ ...row(12, 'failed', '2026-12-29', '2027-01-27') }, { ...row(13, 'pending_review', '2026-12-29', '2027-01-27'), plan_json: null }, row(14, 'superseded', '2026-12-29', '2027-01-27')];
  assert.equal(pickLabStrategy(bad, '2026-12-29'), null);
});

test('today is the India date: 7 pm UTC on 28 Dec is already 29 Dec in India', () => {
  assert.equal(istToday(new Date('2026-12-28T19:00:00Z')), '2026-12-29');
  assert.equal(istToday(new Date('2026-12-28T18:00:00Z')), '2026-12-28');
});

test('planMarks: the strategy\'s own New / Refresh for each keyword, as a path', () => {
  const plan = {
    keywords: [
      { keyword: 'EIN number', newOrRefresh: 'refresh', refreshUrl: 'https://usaindiacfo.com/insights/ein-number-india/' },
      { keyword: 'cfo companies', newOrRefresh: 'new', refreshUrl: '' },
      { keyword: 'pfic tax', newOrRefresh: 'refresh', refreshUrl: '' },
    ],
    blogPlan: { calendar: [
      { mainKeyword: 'APR filing', refreshUrl: 'https://usaindiacfo.com/insights/apr-filing/' },
      { mainKeyword: 'cfo companies', refreshUrl: '' },
      { mainKeyword: 'ein number', refreshUrl: '' },
    ] },
  };
  const m = planMarks(plan, ['apr filing', 'ein number', 'cfo companies', 'pfic tax', 'form d']);
  assert.deepEqual(m['apr filing'], { decision: 'refresh', url: '/insights/apr-filing/' });
  assert.deepEqual(m['ein number'], { decision: 'refresh', url: '/insights/ein-number-india/' });
  assert.deepEqual(m['cfo companies'], { decision: 'new', url: '' });
  assert.deepEqual(m['pfic tax'], { decision: 'new', url: '' }, 'refresh without an address counts as new');
  assert.equal(m['form d'], undefined, 'a keyword the strategy does not list gets no mark');
});

test('planMetrics: SE Ranking volume and difficulty as the strategy saved them, no new call', () => {
  const plan = { keywords: [
    { keyword: 'APR filing', volumeUs: { value: 90, source: 'SE Ranking' }, volumeIndia: { value: 1300, source: 'SE Ranking' }, difficulty: { value: 12 } },
    { keyword: 'us gst rate', volumeUs: { value: 320 }, volumeIndia: { value: null, missing: 'no data' }, difficulty: { value: null } },
    { keyword: 'itin', volumeUs: { value: null }, volumeIndia: { value: null }, difficulty: { value: null } },
    { keyword: 'ein number', volumeUs: 5400 },
  ] };
  const m = planMetrics(plan, ['apr filing', 'us gst rate', 'itin', 'ein number', 'form d']);
  assert.deepEqual(m['apr filing'], { us: 90, india: 1300, kd: 12 });
  assert.deepEqual(m['us gst rate'], { us: 320, india: null, kd: null }, 'missing values stay empty, never 0');
  assert.equal(m.itin, undefined, 'no number at all: no entry');
  assert.deepEqual(m['ein number'], { us: 5400, india: null, kd: null }, 'a plain number is read too');
  assert.equal(m['form d'], undefined);
  assert.deepEqual(planMetrics({ keywords: [{ keyword: 'apr filing' }] }, ['apr filing']), {}, 'a trimmed plan gives nothing');
});
