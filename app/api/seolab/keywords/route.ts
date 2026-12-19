// SEO Lab: the keywords the regular blog pipeline actually works on - the approved Monthly
// Strategy's keyword table plus the blog calendar's main keywords (the ~15-30 "snapshot"
// keywords SerpHouse serves today), not the full SE Ranking tracked list.
import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { methodNotAllowed } from '../../_lib/http';

export const runtime = 'nodejs';

export async function GET() {
  try {
    const s = await prisma.seo_strategies.findFirst({ where: { status: 'approved', plan_json: { not: null } }, orderBy: { id: 'desc' } });
    if (!s?.plan_json) return NextResponse.json({ error: 'No approved Monthly Strategy found; approve one first (its priority keywords feed this page)' }, { status: 404 });
    const plan = JSON.parse(s.plan_json);
    const names = [
      ...(plan.keywords || []).map((k: any) => String(k?.keyword || '')),
      ...(plan.blogPlan?.calendar || []).map((b: any) => String(b?.mainKeyword || '')),
    ].map((k) => k.toLowerCase().trim()).filter(Boolean);
    if (!names.length) return NextResponse.json({ error: 'The approved strategy has no priority keywords' }, { status: 404 });
    return NextResponse.json({ keywords: [...new Set(names)], source: `approved strategy${s.period ? ` (${s.period})` : ''}` });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
export { methodNotAllowed as POST, methodNotAllowed as PUT, methodNotAllowed as PATCH, methodNotAllowed as DELETE };
