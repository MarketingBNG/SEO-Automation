// SEO Lab: the "Update strategy" check, parallel to production's /api/strategy/[id]/refresh
// (lib/seolab/strategy/refresh.ts). POST starts the check in the background (Google searches can take a few minutes)
// and returns at once; GET answers its progress and the latest saved result. No AI call and nothing written to the
// database: the result lists what production's update would change, kept in data/seolab/strategy/.
import { NextResponse } from 'next/server';
import { labRefreshCheck, latestLabRefresh } from '@/lib/seolab/strategy/refresh';
import { methodNotAllowed } from '../../../_lib/http';

export const runtime = 'nodejs';
export const maxDuration = 300;

type Job = { running: boolean; stage: string; pct: number; startedAt: string | null; finishedAt: string | null; error: string | null };
const g = globalThis as any;
const job = (): Job => (g.__seolabRefreshJob ||= { running: false, stage: '', pct: 0, startedAt: null, finishedAt: null, error: null });

export async function GET() {
  return NextResponse.json({ job: job(), latest: await latestLabRefresh().catch(() => null) });
}

export async function POST() {
  const j = job();
  if (j.running) return NextResponse.json({ job: j });
  Object.assign(j, { running: true, stage: 'Starting', pct: 1, startedAt: new Date().toISOString(), finishedAt: null, error: null });
  labRefreshCheck({ onProgress: (stage, pct) => Object.assign(j, { stage, pct }) })
    .catch((e: any) => Object.assign(j, { error: String(e?.message || e) }))
    .finally(() => Object.assign(j, { running: false, finishedAt: new Date().toISOString() }));
  return NextResponse.json({ job: j });
}

export { methodNotAllowed as PUT, methodNotAllowed as PATCH, methodNotAllowed as DELETE };
