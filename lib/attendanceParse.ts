// Pure parsing of Zoho People attendance reports (no network, no database), used by lib/zohoPeople.

export type AttendanceWindow = { start: number; end: number }; // epoch ms

// A Zoho People time as epoch ms. Zoho returns the person's local (IST) time in several shapes:
// "14-Dec-2026 09:30 AM" (the one in Zoho's API docs), "14-12-2026 09:30:00", "14-12-2026 09:30 AM", "2026-12-14 09:30", or just "09:30 AM" (then `day` is used).
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
export function parseZohoTime(v: any, day: string): number | null {
  const s = String(v ?? '').trim();
  if (!s || s === '-' || /^0+:0+(:0+)?$/.test(s)) return null;
  let y: number, mo: number, d: number;
  let rest = s;
  const dmy = s.match(/^(\d{2})[-/](\d{2})[-/](\d{4})\s*(.*)$/);
  const dMy = s.match(/^(\d{1,2})[-/ ]([A-Za-z]{3,9})[-/ ](\d{4})\s*(.*)$/); // 15-Dec-2026 09:20 AM
  const ymd = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T]?(.*)$/);
  if (dmy) { d = +dmy[1]; mo = +dmy[2]; y = +dmy[3]; rest = dmy[4]; }
  else if (dMy) {
    mo = MONTHS.indexOf(dMy[2].slice(0, 3).toLowerCase()) + 1;
    if (!mo) return null;
    d = +dMy[1]; y = +dMy[3]; rest = dMy[4];
  }
  else if (ymd) { y = +ymd[1]; mo = +ymd[2]; d = +ymd[3]; rest = ymd[4]; }
  else { const [a, b, c] = day.split('-').map(Number); y = a; mo = b; d = c; }
  const t = rest.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);
  if (!t) return null;
  let h = +t[1];
  const ap = (t[4] || '').toUpperCase();
  if (ap === 'PM' && h < 12) h += 12;
  if (ap === 'AM' && h === 12) h = 0;
  const ms = Date.UTC(y, mo - 1, d, h, +t[2], +(t[3] || 0)) - 5.5 * 3600000; // IST -> UTC
  return Number.isFinite(ms) ? ms : null;
}

// "08:15" / "8.25" / 8.25 -> hours.
const parseHours = (v: any): number | null => {
  const s = String(v ?? '').trim();
  const hm = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (hm) return +hm[1] + +hm[2] / 60;
  const n = Number(s);
  return s && Number.isFinite(n) ? n : null;
};

// Pick the day's first check-in and last check-out out of a getUserReport response. Tolerant of the
// response shapes Zoho uses ({ result: { "<date>": {...} } }, { result: [...] }, { response: { result } })
// and of field-name casing (firstIn / FirstIn / first_in, lastOut / LastOut, totalHrs / TotalHours).
// Null when the day has no check-in AND check-out (not checked out yet, absent, leave, holiday).
export function windowFromReport(j: any, day: string): AttendanceWindow | null {
  const res = j?.result ?? j?.response?.result ?? j;
  let rows: any[] = [];
  if (Array.isArray(res)) rows = res;
  else if (res && typeof res === 'object') {
    const [y, m, d] = day.split('-');
    const keyed = res[day] ?? res[`${d}-${m}-${y}`] ?? res[`${m}-${d}-${y}`];
    rows = keyed ? [keyed] : Object.values(res).filter((v) => v && typeof v === 'object');
  }
  const pick = (row: any, re: RegExp) => { const k = Object.keys(row || {}).find((key) => re.test(key)); return k ? row[k] : undefined; };
  for (const row of rows) {
    const rawIn = pick(row, /^first[_ ]?in$|^checkin(time)?$/i);
    const rawOut = pick(row, /^last[_ ]?out$|^checkout(time)?$/i);
    const start = parseZohoTime(rawIn, day);
    const end = parseZohoTime(rawOut, day);
    // A time that is there but not understood is an error to show, never "not checked out yet".
    for (const [raw, ms] of [[rawIn, start], [rawOut, end]] as const) {
      if (ms === null && /[1-9]/.test(String(raw ?? ''))) throw new Error(`Zoho People time not understood: "${String(raw).slice(0, 40)}"`);
    }
    if (start !== null && end !== null && end > start) return { start, end };
    const total = parseHours(pick(row, /^total[_ ]?(hrs|hours)$|^worked[_ ]?hours$/i));
    if (start !== null && total && total > 0) return { start, end: start + total * 3600000 };
  }
  return null;
}

