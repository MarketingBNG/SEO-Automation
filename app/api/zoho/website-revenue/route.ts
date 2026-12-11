import { NextRequest, NextResponse } from 'next/server';
import { EMAIL_CLICK_CODE, websiteRevenue } from '@/lib/websiteRevenue';
import { cachedCall } from '@/lib/apiCache';
import { getMe } from '@/lib/auth';
import { methodNotAllowed } from '../../_lib/http';

export const runtime = 'nodejs';
export const maxDuration = 120;

// GET /api/zoho/website-revenue?months=3[&fresh=1]: clicks, leads, deals and revenue from the website by
// channel (Calendly, phone, email, WhatsApp, form) and by month. Kept 15 minutes (some 20 Zoho calls).
// Client and deal names go to the admin and managers only; everyone else gets the numbers.
export async function GET(req: NextRequest) {
  const months = Math.min(12, Math.max(1, Number(req.nextUrl.searchParams.get('months')) || 3));
  const fresh = req.nextUrl.searchParams.get('fresh') === '1';
  try {
    const run = () => websiteRevenue({ months });
    const r: any = fresh ? await run() : await cachedCall('website-revenue', { months, day: new Date().toISOString().slice(0, 13) }, 0.25, run);
    const me = await getMe().catch(() => null);
    const names = me?.role === 'admin' || me?.role === 'manager';
    return NextResponse.json({ ...r, names, leads: names ? r.leads : [], deals: names ? r.deals : [], emailCode: EMAIL_CLICK_CODE });
  } catch (err: any) {
    return NextResponse.json({ error: err.message, emailCode: EMAIL_CLICK_CODE }, { status: 200 });
  }
}
export { methodNotAllowed as POST, methodNotAllowed as PUT, methodNotAllowed as PATCH, methodNotAllowed as DELETE };
