import { NextResponse } from 'next/server';
import * as XLSX from 'xlsx';
import { getMe } from '@/lib/auth';
import { CHANNEL_GUIDES, GENERAL_RULES } from '@/lib/channelGuide';
import { methodNotAllowed } from '../../_lib/http';

export const runtime = 'nodejs';

// GET /api/performance/guide: the reading standard for SEO, AEO, GEO and SXO as an Excel workbook
// (lib/channelGuide.ts): one sheet with the rules for reading any number, one per channel.
export async function GET() {
  const me = await getMe();
  if (!me) return NextResponse.json({ error: 'Sign in first' }, { status: 401 });
  const wb = XLSX.utils.book_new();
  const rules = XLSX.utils.aoa_to_sheet([['Rules for reading any number'], ...GENERAL_RULES.map((r, i) => [`${i + 1}. ${r}`])]);
  rules['!cols'] = [{ wch: 140 }];
  XLSX.utils.book_append_sheet(wb, rules, 'How to read data');
  for (const g of CHANNEL_GUIDES) {
    const rows: any[][] = [
      [g.title],
      ['What it is', g.what],
      ['Why it matters', g.why],
      [],
      ['Number', 'Source', 'What it means', 'How to read it', 'Good looks like', 'What to do'],
      ...g.metrics.map((m) => [m.metric, m.source, m.meaning, m.howToRead, m.good, m.act]),
      [],
      ['Read it in this order'],
      ...g.routine.map((r, i) => [`${i + 1}. ${r}`]),
      [],
      ['What moves it'],
      ...g.improve.map((r) => [`- ${r}`]),
      [],
      ['How it enters the monthly strategy'],
      ...g.intoStrategy.map((r) => [`- ${r}`]),
      [],
      ['Reading mistakes to avoid'],
      ...g.pitfalls.map((r) => [`- ${r}`]),
    ];
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = [{ wch: 34 }, { wch: 30 }, { wch: 45 }, { wch: 55 }, { wch: 35 }, { wch: 55 }];
    XLSX.utils.book_append_sheet(wb, ws, g.key === 'overall' ? 'Overall' : g.key.toUpperCase());
  }
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  return new NextResponse(buf, { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="usaindiacfo-seo-aeo-geo-sxo-reading-standard.xlsx"' } });
}
export { methodNotAllowed as POST, methodNotAllowed as PUT, methodNotAllowed as PATCH, methodNotAllowed as DELETE };
