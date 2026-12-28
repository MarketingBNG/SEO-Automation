// SEO Lab: production-style writer prompt for one keyword, built from the lab brief once all its data is in
// (SE Ranking real + SERPHouse/Surfer clones). Manual, one keyword per call; costs about
// 3 clone Google searches (guarded + 24h cached) and SE Ranking research quota. No AI call,
// nothing written: the prompt is returned as text for the person to paste into the writer.
import { NextResponse } from 'next/server';
import { promptJob, jobMessage } from '@/lib/seolab/promptJob';
import { methodNotAllowed } from '../../_lib/http';

export const runtime = 'nodejs';
export const maxDuration = 300;

export async function GET(req: Request) {
  const url = new URL(req.url);
  const keyword = (url.searchParams.get('keyword') || '').trim();
  if (!keyword) return NextResponse.json({ error: 'keyword is required' }, { status: 400 });
  const notes = (url.searchParams.get('notes') || '').trim();
  // The writer instructions name the lab strategy's month (pillars, planned topics); with no lab plan yet, the
  // approved one (lib/seolab/writerSystem.ts), the same rule as the keyword list.
  // Built only from full data (lib/seolab/promptJob.ts): the first ask starts a job that collects the US and India Google
  // results and the coverage terms, trying again after a wait for any part that cannot come this time. While it collects,
  // the answer is { collecting: true, message } (HTTP 202) and the page asks again with poll=1, which never starts a job.
  try {
    const job = await promptJob(keyword, notes, { poll: url.searchParams.get('poll') === '1', again: url.searchParams.get('again') === '1' });
    if (!job) return NextResponse.json({ error: 'No prompt job for this keyword; press Build prompt.' }, { status: 404 });
    if (job.status === 'ready') return NextResponse.json({ ...job.result, builtAt: new Date(job.updatedAt).toISOString() });
    const meta = { missing: job.missing, attempts: job.attempts, nextTryAt: job.nextTryAt ?? null, deadline: job.deadline };
    if (job.status === 'collecting') return NextResponse.json({ collecting: true, message: jobMessage(job), ...meta }, { status: 202 });
    return NextResponse.json({ error: jobMessage(job), incomplete: true, ...meta }, { status: 409 });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
export { methodNotAllowed as POST, methodNotAllowed as PUT, methodNotAllowed as PATCH, methodNotAllowed as DELETE };
