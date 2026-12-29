// SEO Lab: the monthly strategy, built like production's (lib/seolab/strategy/prompt.ts): the same data and the same
// Claude call, with the SERPHouse and Surfer clones in place of SERPHouse and Surfer. POST starts a build in the
// background (data step plus Claude's research: a long run, like production's) and returns at once; POST { stop: true }
// stops it; GET answers the build's progress and the latest saved plan. The plan is kept in Postgres (seolab_store),
// never in production's strategy tables. The Claude call costs API credits like production's strategy (feature
// 'seolab-strategy' on the AI credits page); in Testing mode it waits in the queue for Claude Code instead.
import { NextResponse } from 'next/server';
import { buildLabStrategy, latestLabStrategy, labStrategyDue, labStrategyMode } from '@/lib/seolab/strategy/prompt';
import { labProductionStrategy } from '@/lib/seolab/strategySource';
import { methodNotAllowed } from '../../_lib/http';

export const runtime = 'nodejs';
export const maxDuration = 300;

type Job = { running: boolean; stage: string; pct: number; startedAt: string | null; finishedAt: string | null; error: string | null };
// Kept on globalThis so a dev-server reload of this file does not lose a build in progress.
const g = globalThis as any;
const job = (): Job => (g.__seolabStrategyJob ||= { running: false, stage: '', pct: 0, startedAt: null, finishedAt: null, error: null });

export async function GET() {
  const latest = await latestLabStrategy().catch(() => null);
  const due = await labStrategyDue().catch(() => null);
  const mode = labStrategyMode();
  // Production mode: which approved production strategy the lab's writer and keyword list use.
  // Production mode: which production strategy the lab's writer and keyword list use: this month's, approved or
  // pending review (lib/seolab/strategySource.ts).
  const pick = mode === 'production' ? await labProductionStrategy().catch(() => null) : null;
  const production = pick ? { period: pick.row.period, pending: pick.pending } : null;
  return NextResponse.json({ job: job(), latest, due, mode, production });
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const j = job();
  if (body?.stop) {
    g.__seolabStrategyAbort?.abort();
    return NextResponse.json({ job: j });
  }
  if (j.running) return NextResponse.json({ job: j });
  if (labStrategyMode() === 'production') return NextResponse.json({ error: 'The lab uses production\'s approved strategy (LAB_STRATEGY=production): no lab build, no Claude call.', job: j }, { status: 409 });
  // One build a month, as production: while a saved lab strategy covers the coming days, no new one is started, by
  // anyone (it would spend the Claude credits again). The next one is built on its due day (daily cron or this button).
  const due = await labStrategyDue();
  if (!due.due) return NextResponse.json({ error: `This month's lab strategy is already built (${due.covering}). The next one can be built from ${due.nextOn}.`, job: j, due }, { status: 409 });
  const controller = new AbortController();
  g.__seolabStrategyAbort = controller;
  Object.assign(j, { running: true, stage: 'Starting', pct: 1, startedAt: new Date().toISOString(), finishedAt: null, error: null });
  buildLabStrategy({ onProgress: (stage, pct) => Object.assign(j, { stage, pct }), signal: controller.signal })
    .catch((e: any) => {
      const msg = String(e?.message || e);
      const stopped = controller.signal.aborted || e?.name === 'AbortError' || /stopped by user/i.test(msg);
      // Testing mode / low credits: production pauses its strategy; here the build stops and says why.
      Object.assign(j, { error: stopped ? 'Stopped' : e?.name === 'TestingModeError' ? 'Testing mode is on: the Claude call waits for Claude Code (run the SEO AI queue), or switch to Live mode.' : msg });
    })
    .finally(() => Object.assign(j, { running: false, finishedAt: new Date().toISOString() }));
  return NextResponse.json({ job: j });
}

export { methodNotAllowed as PUT, methodNotAllowed as PATCH, methodNotAllowed as DELETE };
