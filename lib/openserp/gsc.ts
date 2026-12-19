// Google Search Console reader: READ-ONLY, free, Google India average position for our own site.
// This is the compliant Google comparator: no search-engine scraping, no proxy. Auth is a service account JSON
// that the user keeps OUTSIDE the repo; its path is in GSC_SERVICE_ACCOUNT_FILE. The service account's email must be
// added as a (restricted) user on the Search Console property. Scope is webmasters.readonly only.
import fs from 'node:fs';
import crypto from 'node:crypto';

const SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
const b64u = (b: Buffer | string) => Buffer.from(b).toString('base64url');

export async function accessToken(keyFile = process.env.GSC_SERVICE_ACCOUNT_FILE || ''): Promise<string> {
  if (!keyFile || !fs.existsSync(keyFile)) throw new Error('GSC_SERVICE_ACCOUNT_FILE is not set or the file is missing');
  const k = JSON.parse(fs.readFileSync(keyFile, 'utf8'));
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64u(JSON.stringify({ iss: k.client_email, scope: SCOPE, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
  const sig = crypto.createSign('RSA-SHA256').update(`${head}.${claim}`).sign(k.private_key).toString('base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claim}.${sig}` }),
  });
  const j: any = await r.json();
  if (!j.access_token) throw new Error('GSC auth failed: ' + (j.error_description || j.error || r.status));
  return j.access_token;
}

export type GscRow = { date: string; query: string; position: number; clicks: number; impressions: number };

/** Daily rows per query for one country (ISO alpha-3, India = "ind"). */
export async function fetchGsc(o: { property?: string; days?: number; country?: string; rowLimit?: number; token?: string } = {}): Promise<GscRow[]> {
  const property = o.property || process.env.GSC_SITE_URL || '';
  if (!property) throw new Error('GSC_SITE_URL is not set (e.g. sc-domain:usaindiacfo.com)');
  const token = o.token || (await accessToken());
  const end = new Date(Date.now() - 2 * 86400000), start = new Date(end.getTime() - ((o.days ?? 28) - 1) * 86400000); // GSC data lags ~2 days
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const out: GscRow[] = [];
  for (let startRow = 0; ; startRow += 25000) {
    const r = await fetch(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(property)}/searchAnalytics/query`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ startDate: iso(start), endDate: iso(end), dimensions: ['date', 'query'], dimensionFilterGroups: [{ filters: [{ dimension: 'country', operator: 'equals', expression: (o.country || 'ind').toLowerCase() }] }], rowLimit: 25000, startRow }),
    });
    const j: any = await r.json();
    if (j.error) throw new Error('GSC query failed: ' + (j.error.message || JSON.stringify(j.error)));
    const rows = j.rows || [];
    for (const x of rows) out.push({ date: x.keys[0], query: x.keys[1], position: x.position, clicks: x.clicks, impressions: x.impressions });
    if (rows.length < 25000 || out.length >= (o.rowLimit ?? 200000)) break;
  }
  return out;
}

export const median = (v: number[]) => { if (!v.length) return NaN; const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export type Bucket = 'core' | 'mid' | 'deep' | 'unstable';
export type Summary = { keyword: string; days: number; median7: number; min: number; max: number; impressions: number; clicks: number; bucket: Bucket };

/** Per keyword: median of the last 7 days that have data. Buckets keep deep/volatile terms out of the headline average:
 *  core = median 1-10, mid = 11-30, deep = above 30, unstable = fewer than 3 days of data or a range wider than 15 positions. */
export function summarise(rows: GscRow[], windowDays = 7): Summary[] {
  const by = new Map<string, GscRow[]>();
  for (const r of rows) (by.get(r.query.toLowerCase()) ?? by.set(r.query.toLowerCase(), []).get(r.query.toLowerCase())!).push(r);
  const out: Summary[] = [];
  for (const [keyword, list] of by) {
    const recent = list.sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, windowDays);
    const pos = recent.map((r) => r.position), med = median(pos), min = Math.min(...pos), max = Math.max(...pos);
    const bucket: Bucket = pos.length < 3 || max - min > 15 ? 'unstable' : med <= 10 ? 'core' : med <= 30 ? 'mid' : 'deep';
    out.push({ keyword, days: pos.length, median7: Math.round(med * 10) / 10, min: Math.round(min * 10) / 10, max: Math.round(max * 10) / 10, impressions: recent.reduce((s, r) => s + r.impressions, 0), clicks: recent.reduce((s, r) => s + r.clicks, 0), bucket });
  }
  return out.sort((a, b) => a.median7 - b.median7);
}

export function averages(s: Summary[]) {
  const core = s.filter((x) => x.bucket === 'core');
  return { keywords: s.length, core: core.length, coreAvgPosition: core.length ? Math.round((core.reduce((t, x) => t + x.median7, 0) / core.length) * 10) / 10 : null, byBucket: Object.fromEntries((['core', 'mid', 'deep', 'unstable'] as Bucket[]).map((b) => [b, s.filter((x) => x.bucket === b).length])) };
}
