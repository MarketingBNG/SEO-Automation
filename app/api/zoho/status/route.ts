import { NextResponse } from 'next/server';
import { hasStoredTokens } from '@/lib/zohoAuth';
import { testConnection } from '@/lib/zoho';
import { methodNotAllowed } from '../../_lib/http';

export const runtime = 'nodejs';

// GET: is Zoho CRM connected and answering? For the Website Revenue page (anyone who sees reports).
export async function GET() {
  if (!(await hasStoredTokens())) return NextResponse.json({ connected: false, ok: false });
  try {
    const org: any = await testConnection();
    return NextResponse.json({ connected: true, ok: true, orgName: org?.company_name || null });
  } catch (err: any) {
    return NextResponse.json({ connected: true, ok: false, error: String(err.message || err).slice(0, 300) });
  }
}
export { methodNotAllowed as POST, methodNotAllowed as PUT, methodNotAllowed as PATCH, methodNotAllowed as DELETE };
