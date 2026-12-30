// SEO Lab: pre-writing brief for one keyword, built from SE Ranking (real) + the OpenSerp
// SERPHouse/Surfer clones. Manual, one keyword per call: each run costs about 3 Google searches
// through the clone (US SERP + India SERP + Surfer-clone terms), all under guard caps and the
// 24h cache. Read-only against production: nothing is written to drafts, schedules or the
// question bank.
import { NextResponse } from 'next/server';
import { gatherLabBrief, formatLabBrief } from '@/lib/seolab/brief';
import { methodNotAllowed } from '../../_lib/http';
import { PROMPT_TERMS } from '@/lib/seolab/termSelect';

export const runtime = 'nodejs';
export const maxDuration = 300;

export async function GET(req: Request) {
  const url = new URL(req.url);
  const keyword = (url.searchParams.get('keyword') || '').trim();
  if (!keyword) return NextResponse.json({ error: 'keyword is required' }, { status: 400 });
  const includeSurfer = url.searchParams.get('surfer') !== '0';
  try {
    const brief = await gatherLabBrief(keyword, { includeSurfer });
    return NextResponse.json({
      keyword,
      suppliers: brief.suppliers,
      notes: brief.notes,
      peopleAlsoAsk: brief.peopleAlsoAsk,
      counts: {
        related: brief.keywordData?.related?.length || 0,
        questions: brief.keywordData?.questions?.length || 0,
        similar: brief.keywordData?.similar?.length || 0,
        longtail: brief.keywordData?.longtail?.length || 0,
        organicUS: brief.serp?.results?.results?.organic?.length || 0,
        organicIndia: brief.serpIndia?.results?.results?.organic?.length || 0,
        paa: brief.peopleAlsoAsk?.length || 0,
        tracked: brief.tracked?.length || 0,
        ownRankings: brief.ownRankings?.length || 0,
        internalLinks: brief.internalLinks?.length || 0,
        surferTerms: Math.min(PROMPT_TERMS, brief.surfer?.terms?.length || 0),
        surferShortlist: brief.surfer?.terms?.length || 0,
      },
      text: formatLabBrief(brief),
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
export { methodNotAllowed as POST, methodNotAllowed as PUT, methodNotAllowed as PATCH, methodNotAllowed as DELETE };
