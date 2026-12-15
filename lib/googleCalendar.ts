// Per-employee Google Calendar connection, used only to count meeting time for the timesheet. Each person
// connects their own calendar once from the dashboard (OAuth, token under "google_calendar:<email>"),
// the same way Zoho People and Zoho Projects are connected.
//
// Privacy: the only calendar scope asked for is calendar.freebusy, so Google returns busy time blocks
// (start and end) and nothing else: no titles, attendees, links or descriptions ever reach this app.
// Nothing from the calendar is stored or shown; the dashboard only says Connected or Not connected.
//
// Setup (one time, Google Cloud console, same OAuth client as the dashboard sign-in):
//   - enable the Google Calendar API
//   - add the scope https://www.googleapis.com/auth/calendar.freebusy to the OAuth consent screen
//   - add GOOGLE_CALENDAR_REDIRECT_URI (default <NEXTAUTH_URL>/api/google-calendar/oauth-callback)
//     as an authorised redirect URI
import { google } from 'googleapis';
import { readTokens, writeTokens, hasTokens } from './tokenStore';
import { ALLOWED_DOMAIN } from './auth';

const SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/calendar.freebusy'];
const provider = (email: string) => `google_calendar:${email.toLowerCase()}`;

function client() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const home = (process.env.NEXTAUTH_URL || '').replace(/\/+$/, '');
  const redirectUri = process.env.GOOGLE_CALENDAR_REDIRECT_URI || (home ? `${home}/api/google-calendar/oauth-callback` : '');
  if (!clientId || !clientSecret || !redirectUri) throw new Error('GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET or GOOGLE_CALENDAR_REDIRECT_URI (or NEXTAUTH_URL) is not set.');
  return new google.auth.OAuth2(clientId, clientSecret, redirectUri);
}

// The consent URL for the signed-in person. `state` is added by the CSRF wrapper (app/api/_lib/oauthState).
export function authUrl(email: string) {
  return client().generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent', // always returns a refresh token
    scope: SCOPES,
    hd: ALLOWED_DOMAIN,
    login_hint: email.toLowerCase(),
    include_granted_scopes: false,
  });
}

// Store the token for the dashboard user, but only if the Google account that granted it is the same
// person: a calendar can never be connected under someone else's name.
export async function exchangeCode(code: string, email: string) {
  const c = client();
  const { tokens } = await c.getToken(code);
  if (!tokens.refresh_token) throw new Error('Google did not return a refresh token. Click Connect again.');
  if (!String(tokens.scope || '').includes('calendar.freebusy')) throw new Error('Calendar access was not allowed. Click Connect again and tick the calendar box.');
  const ticket = tokens.id_token ? await c.verifyIdToken({ idToken: tokens.id_token, audience: process.env.GOOGLE_CLIENT_ID }) : null;
  const granted = String(ticket?.getPayload()?.email || '').toLowerCase();
  if (!granted || granted !== email.toLowerCase()) throw new Error(`Connect the calendar of ${email.toLowerCase()} (the account signed in to this dashboard).`);
  await writeTokens(provider(email), { refresh_token: tokens.refresh_token, access_token: tokens.access_token, expiry_date: tokens.expiry_date, scope: tokens.scope });
  return { ok: true };
}

export const isConnected = (email: string) => hasTokens(provider(email));

export type Interval = { start: number; end: number }; // epoch ms

// The person's busy blocks between `from` and `to` (epoch ms). Free/busy only: no event details.
// Null when the calendar is not connected (the caller treats meeting time as unknown, not zero).
export async function busyIntervals(email: string, from: number, to: number): Promise<Interval[] | null> {
  const p = provider(email);
  const tokens: any = await readTokens(p);
  if (!tokens?.refresh_token) return null;
  const c = client();
  c.setCredentials(tokens);
  c.on('tokens', (t) => { writeTokens(p, { ...tokens, ...t }).catch(() => {}); });
  const cal = google.calendar({ version: 'v3', auth: c });
  const res = await cal.freebusy.query({ requestBody: { timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString(), items: [{ id: 'primary' }] } }, { timeout: 30000 });
  const cals: any = res.data.calendars || {};
  const entry: any = cals.primary || Object.values(cals)[0] || {};
  if (entry.errors?.length) throw new Error(`Google Calendar free/busy: ${JSON.stringify(entry.errors).slice(0, 200)}`);
  return (entry.busy || [])
    .map((b: any) => ({ start: Date.parse(b.start), end: Date.parse(b.end) }))
    .filter((b: Interval) => Number.isFinite(b.start) && Number.isFinite(b.end) && b.end > b.start);
}
