// SEO Lab: stored SERP snapshots for UI hydration. Read-only; no search is triggered here.
import { NextResponse } from 'next/server';
import { listSerpSnapshots } from '@/lib/seolab/serpStore';
import { methodNotAllowed } from '../../_lib/http';

export const runtime = 'nodejs';

export async function GET() {
  try {
    const snaps = await listSerpSnapshots('IN');
    const ranks: Record<string, any> = {};
    const serps: Record<string, any> = {};
    for (const s of snaps) {
      if (ranks[s.keyword]) continue; // newest first; keep the latest per keyword
      if (s.row) ranks[s.keyword] = s.row;
      // Only a whole Google page: a saved row with the rank alone (no organic list) is not a page, and the lab view
      // read it as one and stopped (30 Dec 2026).
      if (s.serp && Array.isArray(s.serp.organic)) serps[s.keyword] = s.serp;
    }
    return NextResponse.json({ ranks, serps, count: snaps.length });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
export { methodNotAllowed as POST, methodNotAllowed as PUT, methodNotAllowed as PATCH, methodNotAllowed as DELETE };
