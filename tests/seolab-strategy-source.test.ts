// SEO Lab: which production strategy the lab uses (lib/seolab/strategySource.ts): this month's, approved or pending.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ||= 'postgresql://test@127.0.0.1:1/test';
let pickLabStrategy: any, istToday: any, labStrategyLabel: any;
before(async () => {
  ({ pickLabStrategy, istToday, labStrategyLabel } = await import('../lib/seolab/strategySource'));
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
