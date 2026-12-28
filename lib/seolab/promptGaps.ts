// SEO Lab prompt job: what a brief or a built prompt lacks, and the line the page shows (no database, no network).
export type Part = 'serp' | 'serpIndia' | 'surfer' | 'ownRankings' | 'internalLinks' | 'refresh';
export const PARTS: Record<Part, string> = {
  serp: 'US Google results',
  serpIndia: 'India Google results',
  surfer: 'coverage terms',
  ownRankings: 'our pages in Search Console',
  internalLinks: 'internal link candidates (website connection)',
  refresh: 'the live post being refreshed',
};
// The searched parts: a missing one is searched again after a wait.
export const SEARCHED: Part[] = ['serp', 'serpIndia', 'surfer'];
// Every part a prompt needs. Search Console, the website connection and the live post are needed too (Test B: without
// them the writer got no internal links and none of the live post's sections). LAB_PROMPT_NEEDS narrows the list (a
// laptop copy without those connections: LAB_PROMPT_NEEDS=serp,serpIndia,surfer). An EMPTY Search Console or link
// list is not a gap (a new topic can have none); only a source that failed is.
const KNOWN: Part[] = ['serp', 'serpIndia', 'surfer', 'ownRankings', 'internalLinks', 'refresh'];
export const needed = (): Part[] => {
  const env = String(process.env.LAB_PROMPT_NEEDS || '').split(',').map((x) => x.trim()).filter((x): x is Part => (KNOWN as string[]).includes(x));
  return env.length ? env : KNOWN;
};
/** The brief parts gatherLabBrief can collect (the live post is read while the prompt is built). */
export const ALL: Part[] = KNOWN.filter((p) => p !== 'refresh');

export type PromptJob = {
  keyword: string;
  notes: string;
  status: 'collecting' | 'ready' | 'incomplete';
  startedAt: number;
  updatedAt: number;
  deadline: number;
  attempts: number;
  missing: Part[];
  why: Partial<Record<Part, string>>;
  nextTryAt?: number;
  result?: any;
};

/** The parts a brief lacks, with the reason the brief gave ("serpIndia unavailable: ..."). */
export function briefGaps(brief: any, want: Part[] = ALL): { part: Part; why: string }[] {
  const note = (p: Part) => (brief?.notes || []).find((n: string) => n.startsWith(`${p} unavailable`)) as string | undefined;
  const has = (p: Part) => {
    if (p === 'ownRankings' || p === 'internalLinks' || p === 'refresh') return !note(p);
    if (p === 'surfer') return Array.isArray(brief?.surfer?.terms) ? brief.surfer.terms.length > 0 : !!brief?.surfer && !note(p);
    return (brief?.[p]?.results?.results?.organic?.length ?? 0) > 0;
  };
  return want.filter((p) => note(p) || !has(p)).map((part) => ({ part, why: (note(part) || `${part} unavailable: no results came back`).replace(/^\w+ unavailable:\s*/, '') }));
}

/** The parts a built prompt lacks, from its summary and notes. */
export function promptGaps(out: any, want: Part[] = needed()): { part: Part; why: string }[] {
  const s = out?.summary || {};
  const count: Partial<Record<Part, number>> = { serp: s.organicUS ?? 0, serpIndia: s.organicIndia ?? 0, surfer: s.surferTerms ?? 0 };
  const note = (p: Part) => (out?.notes || []).find((n: string) => n.startsWith(`${p} unavailable`)) as string | undefined;
  return want.filter((p) => (SEARCHED.includes(p) && !count[p]) || note(p)).map((part) => ({ part, why: (note(part) || 'no results came back').replace(/^\w+ unavailable:\s*/, '') }));
}

// Waiting cannot fix these today: the data budget or the daily Google cap is used up, Google is switched off.
export const hopeless = (why: string) => /BUDGET_EXCEEDED|cap of|daily cap|Only Google is searched|is paused until|PROXY_REQUIRED|not set up|SITE_CONNECTOR|GOOGLE_SERVICE_ACCOUNT|answered 404|answered 410/i.test(why);

const ist = (t: number) => new Date(t).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }) + ' IST';

/** One line for the page about a job that is not ready. */
export function jobMessage(job: PromptJob): string {
  const parts = job.missing.map((p) => PARTS[p]);
  if (job.status === 'collecting') {
    if (!job.attempts || !parts.length) return 'Collecting the data for this prompt: US and India Google results and coverage terms…';
    return `Still collecting: ${parts.join(', ')} (${job.missing.map((p) => job.why[p]).filter(Boolean)[0] || 'not in yet'}). Next try about ${job.nextTryAt ? ist(job.nextTryAt) : 'soon'}; the prompt is built as soon as all data is in (gives up at ${ist(job.deadline)}).`;
  }
  if (job.status === 'incomplete') {
    return `No prompt built: ${parts.join(', ') || 'some data'} could not be collected after ${job.attempts} tries (${job.missing.map((p) => `${PARTS[p]}: ${job.why[p]}`).join('; ')}). Press Build prompt again later.`;
  }
  return '';
}
