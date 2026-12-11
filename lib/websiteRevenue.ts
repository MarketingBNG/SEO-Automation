// @ts-nocheck -- reads untyped Zoho and GA4 records.
// Website revenue: what the website brought in over the last 3 months, by how the person reached us
// (a Calendly booking, a phone call, an email, WhatsApp or the website form).
//
//  · Clicks and bookings come from GA4: the website's analytics.js sends book_call (a Calendly booking
//    finished), click_to_call (a tel: link), whatsapp_click and generate_lead (the contact form). An
//    email_click event is counted too once the website sends it (a mailto: link; see EMAIL_CLICK_CODE).
//  · Leads, deals and revenue come from Zoho CRM, by the Lead Source the record carries. A deal counts
//    as revenue in a won stage (this account's own stages: Project In Progress, Deal Complete, Project
//    Completed, Commercials Accepted). A website lead converted to a deal is followed to that deal even
//    when the deal itself has no Lead Source.
//  · A deal with no Lead Source cannot be traced to the website, so it is left out (and counted).
import { zohoGet } from './zoho';

const DAY = 86400000;

// A deal's Amount is in the deal's own currency (some are in INR). Exchange_Rate is how many of that
// currency make one US dollar (the account's home currency), so Amount / Exchange_Rate is in dollars.
export const usdOf = (d: { Amount?: unknown; Exchange_Rate?: unknown } | null | undefined) => {
  const amount = Number(d?.Amount || 0);
  const rate = Number(d?.Exchange_Rate || 1);
  return rate > 0 ? amount / rate : amount;
};

// The lead's deal, when it was converted.
export const dealIdOf = (l) => {
  const id = l?.Converted_Deal?.id || l?.$converted_detail?.deal?.id || l?.$converted_detail?.deal;
  return id ? String(id) : null;
};

// Website channels, by Zoho Lead Source (matched on the picklist value, so a renamed value still fits).
export const CHANNELS = [
  { key: 'calendly', label: 'Calendly booking', source: /calendly/i, events: ['book_call'] },
  { key: 'phone', label: 'Phone call', source: /^(call|calls|phone|phone call|inbound call)$/i, events: ['click_to_call'] },
  { key: 'email', label: 'Email', source: /^(e-?mail|email enquiry|email inquiry)$/i, events: ['email_click'] },
  { key: 'whatsapp', label: 'WhatsApp', source: /whats ?app/i, events: ['whatsapp_click'] },
  { key: 'form', label: 'Website form', source: /^(website|usaindiacfo site|usaindiacfo\.com|google landing page|contact form|website form)$/i, events: ['generate_lead'] },
] as const;
export const KNOWN_SOURCES = ['Calendly', 'Call', 'Email', 'Whatsapp', 'WhatsApp - USAINDIACFO', 'WhatsApp - USAINDIACFO-+917232075551', 'Website', 'USAIndiaCFO Site', 'Google Landing Page', 'Landing Page'];
// "Landing Page" is used for ad landing pages too: shown on its own, not added to the website total.
const CHECK = /^landing page$/i;

export const WON = /project in progress|deal complete|project completed|commercials accepted|closed.?won|\bwon\b|signed|onboard|retainer|paid/i;
export const LOST = /lost|closed.?lost|dead|junk|not interested/i;

export function channelOf(source: string | null | undefined): string | null {
  const s = String(source || '').trim();
  if (!s) return null;
  for (const c of CHANNELS) if (c.source.test(s)) return c.key;
  if (CHECK.test(s)) return 'check';
  return null;
}
export function stageKind(stage: string | null | undefined): 'won' | 'lost' | 'open' {
  const s = String(stage || '');
  if (LOST.test(s)) return 'lost';
  return WON.test(s) ? 'won' : 'open';
}

const monthKey = (iso: string) => String(iso || '').slice(0, 7); // 2026-10
const monthLabel = (k: string) => new Date(`${k}-01T00:00:00Z`).toLocaleString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });

// The months the window touches, oldest first.
export function monthsOf(since: Date, until: Date) {
  const out = [];
  const d = new Date(Date.UTC(since.getUTCFullYear(), since.getUTCMonth(), 1));
  while (d <= until) {
    out.push(d.toISOString().slice(0, 7));
    d.setUTCMonth(d.getUTCMonth() + 1);
  }
  return out;
}

// Zoho's datetime for search criteria, in IST like the account.
const zohoTime = (d: Date) => new Date(d.getTime() + 5.5 * 3600000).toISOString().slice(0, 19) + '+05:30';
// Commas and brackets inside a criteria value are escaped with a backslash.
const crit = (v: string) => String(v).replace(/([(),\\])/g, '\\$1');

async function picklist(module: string) {
  const json = await zohoGet(`/crm/v2/settings/fields?module=${module}`);
  const f = (json.fields || []).find((x) => x.api_name === 'Lead_Source');
  return (f?.pick_list_values || []).map((p) => p.actual_value || p.display_value).filter(Boolean);
}

async function search(module: string, criteria: string, fields: string[], extra = '') {
  const out = [];
  for (let page = 1; page <= 10; page++) {
    const json = await zohoGet(`/crm/v2/${module}/search?criteria=${encodeURIComponent(criteria)}&fields=${encodeURIComponent(fields.join(','))}&per_page=200&page=${page}${extra}`);
    out.push(...(json.data || []));
    if (!json.info?.more_records) break;
  }
  return out;
}

async function ga4Events(since: Date) {
  const { runReport } = await import('./ga4');
  const names = CHANNELS.flatMap((c) => c.events);
  const filter = { filter: { fieldName: 'eventName', inListFilter: { values: names } } };
  const range = [{ startDate: since.toISOString().slice(0, 10), endDate: 'today' }];
  const [byMonth, byPage, bySource] = await Promise.all([
    runReport({ dateRanges: range, dimensions: [{ name: 'eventName' }, { name: 'yearMonth' }], metrics: [{ name: 'eventCount' }], dimensionFilter: filter, limit: 500 }),
    runReport({ dateRanges: range, dimensions: [{ name: 'eventName' }, { name: 'pagePath' }], metrics: [{ name: 'eventCount' }], dimensionFilter: filter, orderBys: [{ metric: { metricName: 'eventCount' }, desc: true }], limit: 100 }),
    // Where those visitors came from: Organic Search is SEO.
    runReport({ dateRanges: range, dimensions: [{ name: 'eventName' }, { name: 'sessionDefaultChannelGroup' }], metrics: [{ name: 'eventCount' }], dimensionFilter: filter, limit: 500 }),
  ]);
  const rows = (j) => (j.rows || []).map((r) => ({ a: r.dimensionValues[0].value, b: r.dimensionValues[1].value, n: Number(r.metricValues[0].value || 0) }));
  return {
    byMonth: rows(byMonth).map((r) => ({ event: r.a, month: `${r.b.slice(0, 4)}-${r.b.slice(4, 6)}`, n: r.n })),
    byPage: rows(byPage).map((r) => ({ event: r.a, page: r.b, n: r.n })),
    bySource: rows(bySource).map((r) => ({ event: r.a, source: r.b, n: r.n })),
  };
}

export async function websiteRevenue({ months = 3, now = new Date() } = {}) {
  const since = new Date(now);
  since.setUTCMonth(since.getUTCMonth() - months);
  since.setUTCHours(0, 0, 0, 0);
  const monthKeys = monthsOf(since, now);
  const sinceZ = zohoTime(since);

  // The Lead Source values on this account that are website channels.
  const [leadValues, dealValues] = await Promise.all([picklist('Leads'), picklist('Deals')]);
  // The picklist, plus the values seen on this account's records (a value no longer in the picklist
  // still sits on old records).
  const pick = (vals) => [...new Set([...vals, ...KNOWN_SOURCES])].filter((v) => channelOf(v));

  const leadFields = ['Full_Name', 'Lead_Source', 'Lead_Status', 'Created_Time', 'Converted__s', 'Converted_Deal'];
  const dealFields = ['Deal_Name', 'Lead_Source', 'Stage', 'Amount', 'Currency', 'Exchange_Rate', 'Created_Time', 'Closing_Date'];
  const leadLists = await Promise.all(pick(leadValues).map((v) =>
    search('Leads', `((Lead_Source:equals:${crit(v)})and(Created_Time:greater_equal:${sinceZ}))`, leadFields, '&converted=both').catch((e) => ({ error: `${v}: ${e.message}` }))));
  const dealLists = await Promise.all(pick(dealValues).map((v) =>
    search('Deals', `((Lead_Source:equals:${crit(v)})and(Created_Time:greater_equal:${sinceZ}))`, dealFields).catch((e) => ({ error: `${v}: ${e.message}` }))));
  const errors = [...leadLists, ...dealLists].filter((x) => x && x.error).map((x) => x.error);
  const leads = leadLists.filter(Array.isArray).flat();
  const deals = new Map(dealLists.filter(Array.isArray).flat().map((d) => [d.id, { ...d, channel: channelOf(d.Lead_Source) }]));

  // A website lead converted to a deal: follow it, even when the deal has no Lead Source of its own.
  for (const l of leads) {
    const id = dealIdOf(l);
    if (!id || deals.has(id)) continue;
    try {
      const d = (await zohoGet(`/crm/v2/Deals/${id}?fields=${dealFields.join(',')}`)).data?.[0];
      if (d) deals.set(d.id, { ...d, channel: channelOf(l.Lead_Source), viaLead: true });
    } catch {}
  }

  // GA4 clicks and bookings (the report still works without GA4).
  let ga = null, gaError = null;
  try {
    ga = await ga4Events(since);
  } catch (e) {
    gaError = e.message;
  }

  // leads: leads that came in; toDeal: of them, converted to a deal; leadWon: of them, whose deal is won.
  // deals / won / revenue count every website deal, including deals made in Zoho without a lead.
  const blank = () => ({ clicks: 0, leads: 0, toDeal: 0, leadWon: 0, deals: 0, won: 0, revenue: 0, open: 0, pipeline: 0, lost: 0 });
  const rows = new Map([...CHANNELS.map((c) => [c.key, { key: c.key, label: c.label, events: c.events, ...blank(), byMonth: Object.fromEntries(monthKeys.map((m) => [m, blank()])) }]),
    ['check', { key: 'check', label: 'Landing Page (not counted)', events: [], ...blank(), byMonth: Object.fromEntries(monthKeys.map((m) => [m, blank()])) }]]);
  const add = (ch, month, k, n = 1) => {
    const r = rows.get(ch);
    if (!r) return;
    r[k] += n;
    if (r.byMonth[month]) r.byMonth[month][k] += n;
  };

  for (const e of ga?.byMonth || []) {
    const c = CHANNELS.find((x) => x.events.includes(e.event));
    if (c) add(c.key, e.month, 'clicks', e.n);
  }
  const leadList = [];
  for (const l of leads) {
    const ch = channelOf(l.Lead_Source);
    if (!ch || new Date(l.Created_Time) < since) continue;
    const m = monthKey(l.Created_Time);
    add(ch, m, 'leads');
    const deal = deals.get(dealIdOf(l) || '');
    const outcome = deal ? stageKind(deal.Stage) : null;
    if (deal) add(ch, m, 'toDeal');
    if (outcome === 'won') add(ch, m, 'leadWon');
    leadList.push({ name: l.Full_Name || '', channel: ch, source: l.Lead_Source, status: l.Lead_Status || '', created: l.Created_Time, converted: Boolean(l.Converted__s), dealStage: deal?.Stage || '', outcome });
  }
  const dealList = [];
  for (const d of deals.values()) {
    if (!d.channel || new Date(d.Created_Time) < since) continue;
    const m = monthKey(d.Created_Time);
    const kind = stageKind(d.Stage);
    const amount = usdOf(d);
    add(d.channel, m, 'deals');
    if (kind === 'won') {
      add(d.channel, m, 'won');
      add(d.channel, m, 'revenue', amount);
    } else if (kind === 'open') {
      add(d.channel, m, 'open');
      add(d.channel, m, 'pipeline', amount);
    } else add(d.channel, m, 'lost');
    dealList.push({ name: d.Deal_Name || '', channel: d.channel, source: d.Lead_Source || '(from the lead)', stage: d.Stage || '', kind, amount, created: d.Created_Time });
  }

  const channels = [...rows.values()];
  const counted = channels.filter((c) => c.key !== 'check');
  const sum = (k) => counted.reduce((n, c) => n + c[k], 0);
  const totals = Object.fromEntries(Object.keys(blank()).map((k) => [k, sum(k)]));
  const months_ = monthKeys.map((m) => ({ month: m, label: monthLabel(m), ...Object.fromEntries(Object.keys(blank()).map((k) => [k, counted.reduce((n, c) => n + c.byMonth[m][k], 0)])) }));
  const topPages = {};
  for (const p of ga?.byPage || []) {
    const c = CHANNELS.find((x) => x.events.includes(p.event));
    if (!c) continue;
    (topPages[c.key] ||= []).push({ page: p.page, n: p.n });
  }
  for (const k of Object.keys(topPages)) topPages[k] = topPages[k].slice(0, 10);
  // Clicks and bookings by where the visitor came from (GA4 default channel group).
  const srcMap = new Map();
  for (const r of ga?.bySource || []) {
    const c = CHANNELS.find((x) => x.events.includes(r.event));
    if (!c) continue;
    const row = srcMap.get(r.source) || { source: r.source, total: 0, ...Object.fromEntries(CHANNELS.map((x) => [x.key, 0])) };
    row[c.key] += r.n;
    row.total += r.n;
    srcMap.set(r.source, row);
  }
  const trafficSources = [...srcMap.values()].sort((a, b) => b.total - a.total);

  return {
    since: since.toISOString().slice(0, 10),
    until: now.toISOString().slice(0, 10),
    currency: 'USD',
    totals,
    channels: channels.map(({ events, ...c }) => c),
    months: months_,
    topPages,
    trafficSources,
    leads: leadList.sort((a, b) => String(b.created).localeCompare(String(a.created))),
    deals: dealList.sort((a, b) => b.amount - a.amount),
    sources: { leads: pick(leadValues), deals: pick(dealValues) },
    emailClicksTracked: (ga?.byMonth || []).some((e) => e.event === 'email_click'),
    gaError,
    errors,
  };
}

// For the website developer: one line in php-assets/analytics.js (the click handler in
// bindConversions) so email clicks reach GA4 like phone clicks do.
export const EMAIL_CLICK_CODE = `} else if (/^mailto:/i.test(href)) {
  conversion('email_click', { link_location: where(a) });`;
