// SEO Lab: which production strategy the lab's keyword list and blog prompts use.
//
// The lab follows the main blog flow's keywords month by month, whether or not the month's strategy has been
// approved yet (user, 29 Dec 2026). Production only works from an approved strategy, and approval can wait on an
// outside step (a fresh Screaming Frog upload), so for two months the lab kept showing October's keywords while
// the November, December and January strategies sat in "pending review".
//
// The rule, for today's date (India time):
//  1. the approved strategy whose 30 days cover today;
//  2. otherwise the newest strategy waiting for review (pending_review) whose 30 days cover today;
//  3. otherwise the newest approved strategy (what the lab used before).
// Only reading: production's strategies are never changed, so approving stays production's step and its autopilot
// starts nothing because of the lab. LAB_PENDING_STRATEGY=off keeps the lab on approved strategies only.
import prisma from '@/lib/prisma';

export type StrategyRow = { id: number; status: string; period: string | null; plan_json: string | null; start_date: string | null; end_date: string | null };
export type LabStrategyPick = { row: StrategyRow; pending: boolean } | null;

export const pendingAllowed = () => (process.env.LAB_PENDING_STRATEGY || 'on').trim().toLowerCase() !== 'off';

// Today's date in India (YYYY-MM-DD): start_date and end_date are India-time dates.
export const istToday = (now = new Date()) => new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);

const covers = (r: StrategyRow, day: string) => !!r.start_date && !!r.end_date && r.start_date <= day && day <= r.end_date;
const newest = (rows: StrategyRow[]) => rows.reduce<StrategyRow | null>((a, r) => (!a || r.id > a.id ? r : a), null);

// Pure, for tests: picks from the rows the rule above allows.
export function pickLabStrategy(rows: StrategyRow[], day: string, allowPending = true): LabStrategyPick {
  const usable = rows.filter((r) => r.plan_json && (r.status === 'approved' || r.status === 'pending_review'));
  const approved = usable.filter((r) => r.status === 'approved');
  const current = newest(approved.filter((r) => covers(r, day)));
  if (current) return { row: current, pending: false };
  if (allowPending) {
    const waiting = newest(usable.filter((r) => r.status === 'pending_review' && covers(r, day)));
    if (waiting) return { row: waiting, pending: true };
  }
  const last = newest(approved);
  return last ? { row: last, pending: false } : null;
}

export async function labProductionStrategy(now = new Date()): Promise<LabStrategyPick> {
  const rows = await prisma.seo_strategies.findMany({
    where: { status: { in: ['approved', 'pending_review'] }, plan_json: { not: null } },
    select: { id: true, status: true, period: true, plan_json: true, start_date: true, end_date: true },
    orderBy: { id: 'desc' },
    take: 24,
  });
  return pickLabStrategy(rows as StrategyRow[], istToday(now), pendingAllowed());
}

// How the lab names the plan it uses, on its pages and in the writer prompt.
export const labStrategyLabel = (p: LabStrategyPick) => (p ? `${p.row.period || 'strategy'}${p.pending ? ' (pending review, not approved yet)' : ' (approved)'}` : '');

// What the strategy itself decided for each keyword: a new post, or a refresh of a page already on the site (the
// calendar's refreshUrl, else the keyword table's newOrRefresh and refreshUrl). Shown next to each keyword in the
// lab (user, 29 Dec 2026). The address is kept as a path (/insights/apr-filing/). A keyword the strategy does not
// list gets no mark. Pure, for tests.
export type PlanMark = { decision: 'refresh' | 'new'; url: string };
const pathOf = (u: unknown) => {
  const s = String(u || '').trim();
  if (!s) return '';
  try { return new URL(s, 'https://usaindiacfo.com').pathname; } catch { return s; }
};
export function planMarks(plan: any, keywords: string[]): Record<string, PlanMark> {
  const clean = (k: unknown) => String(k || '').toLowerCase().trim();
  const out: Record<string, PlanMark> = {};
  const want = new Set(keywords.map(clean));
  for (const b of plan?.blogPlan?.calendar || []) {
    const k = clean(b?.mainKeyword);
    if (!want.has(k) || out[k]?.decision === 'refresh') continue;
    const url = pathOf(b?.refreshUrl);
    out[k] = url ? { decision: 'refresh', url } : { decision: 'new', url: '' };
  }
  for (const r of plan?.keywords || []) {
    const k = clean(r?.keyword);
    if (!want.has(k) || out[k]?.decision === 'refresh') continue;
    const url = pathOf(r?.refreshUrl);
    if (r?.newOrRefresh === 'refresh' && url) out[k] = { decision: 'refresh', url };
    else if (!out[k]) out[k] = { decision: 'new', url: '' };
  }
  return out;
}

// The search data the strategy already holds for each keyword: SE Ranking's US and India monthly volume and its
// difficulty, saved in the keyword table when the strategy was built (lib/strategy/generate.ts buildPlan). The lab
// showed none of it (user, 30 Dec 2026). No new SE Ranking call: read from the plan. A value is a number, or null
// when SE Ranking had none (the strategy leaves India volume and difficulty empty for keywords the site already
// ranks for). Keywords without any number get no entry. Pure, for tests.
// cpc: SE Ranking's average cost per click in the US database (the lab's own fetch; the strategy has none).
export type PlanMetric = { us: number | null; india: number | null; kd: number | null; cpc?: number | null };
export function planMetrics(plan: any, keywords: string[]): Record<string, PlanMetric> {
  const clean = (k: unknown) => String(k || '').toLowerCase().trim();
  const num = (m: any): number | null => {
    const v = m && typeof m === 'object' ? m.value : m;
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  };
  const want = new Set(keywords.map(clean));
  const out: Record<string, PlanMetric> = {};
  for (const r of plan?.keywords || []) {
    const k = clean(r?.keyword);
    if (!want.has(k) || out[k]) continue;
    const m = { us: num(r?.volumeUs), india: num(r?.volumeIndia), kd: num(r?.difficulty) };
    if (m.us !== null || m.india !== null || m.kd !== null) out[k] = m;
  }
  return out;
}
