import test from 'node:test';
import assert from 'node:assert/strict';
import { volumesDue, applyExport, keptMetrics, mergeMetrics, fetchMissingVolumes, istMonth } from '../lib/seolab/volume';

const DAY = 24 * 3600000;
const NOW = Date.UTC(2026, 11, 30, 6);

test('volumesDue: only keywords with no answer or one older than 30 days, cleaned and once', () => {
  const map = { itin: { us: 990, india: 1800, kd: 44, at: NOW - 5 * DAY }, 'apr filing': { us: null, india: null, kd: null, at: NOW - 31 * DAY } };
  assert.deepEqual(volumesDue(map, ['ITIN', 'apr filing', ' ein number ', 'ein number'], NOW), ['apr filing', 'ein number']);
});

test('applyExport: volume per market, no-data answers kept as nulls, KD from US then India', () => {
  const m = applyExport({}, ['itin', 'apr filing', 'register a company in us'], [
    { keyword: 'itin', volume: 990, difficulty: 44, is_data_found: true },
    { keyword: 'apr filing', volume: 0, difficulty: 0, is_data_found: false },
    { keyword: 'register a company in us', volume: 210, difficulty: 44 },
  ], [
    { keyword: 'ITIN', volume: 1800, difficulty: 40 },
    { keyword: 'register a company in us', is_data_found: false },
  ], NOW);
  assert.deepEqual(m.itin, { us: 990, india: 1800, kd: 44, at: NOW });
  assert.deepEqual(m['apr filing'], { us: null, india: null, kd: null, at: NOW });
  assert.deepEqual(m['register a company in us'], { us: 210, india: null, kd: 44, at: NOW });
});

test('keptMetrics: within 30 days and with a number only', () => {
  const map = { itin: { us: 990, india: 1800, kd: 44, at: NOW - DAY }, old: { us: 5, india: 5, kd: 5, at: NOW - 40 * DAY }, none: { us: null, india: null, kd: null, at: NOW } };
  assert.deepEqual(keptMetrics(map, ['itin', 'old', 'none'], NOW), { itin: { us: 990, india: 1800, kd: 44 } });
});

test('mergeMetrics: the strategy first, the lab fills what it lacks', () => {
  assert.deepEqual(mergeMetrics({ itin: { us: 1000, india: null, kd: null } }, { itin: { us: 990, india: 1800, kd: 44 }, ein: { us: 96200, india: 2400, kd: 87 } }), {
    itin: { us: 1000, india: 1800, kd: 44 },
    ein: { us: 96200, india: 2400, kd: 87 },
  });
});

function fakeDeps(start: { map?: any; spent?: number; cap?: number } = {}) {
  let map = start.map || {};
  const spent: Record<string, number> = { [`lab-volume-spend:${istMonth(NOW)}`]: start.spent || 0 };
  const calls: string[] = [];
  return {
    calls,
    get map() { return map; },
    deps: {
      readMap: async () => map,
      writeMap: async (f: any) => { map = f(map); },
      readSpent: async (k: string) => spent[k] || 0,
      addSpent: async (k: string, c: number) => { spent[k] = (spent[k] || 0) + c; },
      cap: async () => start.cap ?? 1000,
      exportMetrics: async (kws: string[], source: string) => { calls.push(`${source}:${kws.join(',')}`); return kws.map((k) => ({ keyword: k, volume: source === 'us' ? 10 : 20, difficulty: 3 })); },
    },
  };
}

test('fetchMissingVolumes: one request per market for all due keywords, 200 credits, nothing when all are kept', async () => {
  const f = fakeDeps({ map: { itin: { us: 1, india: 1, kd: 1, at: NOW - DAY } } });
  const r = await fetchMissingVolumes(['itin', 'ein number', 'apr filing'], { now: NOW, deps: f.deps });
  assert.deepEqual(f.calls, ['us:ein number,apr filing', 'in:ein number,apr filing']);
  assert.equal(r.credits, 200);
  assert.equal(r.spentThisMonth, 200);
  assert.deepEqual(f.map['ein number'], { us: 10, india: 20, kd: 3, at: NOW });
  const again = await fetchMissingVolumes(['itin', 'ein number', 'apr filing'], { now: NOW + DAY, deps: f.deps });
  assert.equal(again.credits, 0);
  assert.equal(f.calls.length, 2);
});

test('fetchMissingVolumes: stops at the monthly cap without a request', async () => {
  const f = fakeDeps({ spent: 900, cap: 1000 });
  const r = await fetchMissingVolumes(['itin'], { now: NOW, deps: f.deps });
  assert.equal(f.calls.length, 0);
  assert.equal(r.credits, 0);
  assert.match(r.stopped || '', /monthly cap/);
});
