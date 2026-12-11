'use client';

// Revenue from the website: Calendly bookings, phone calls, emails, WhatsApp and the website form,
// from the click (GA4) to the lead, the deal and the money (Zoho CRM), by channel and by month.
import { Fragment, useCallback, useEffect, useState } from 'react';
import { Copy, Loader2, RefreshCw } from 'lucide-react';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { DataTable, TD, TD_MUTED } from '@/components/shared/content-ui';

const money = (n: number) => (n ? `$${Math.round(n).toLocaleString('en-US')}` : '-');
const num = (n: number) => (n ? n.toLocaleString('en-US') : '-');
const day = (s: string) => (s ? new Date(s).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '');
const CLICK_NAME: Record<string, string> = { calendly: 'Bookings', phone: 'Number clicks', email: 'Email clicks', whatsapp: 'WhatsApp clicks', form: 'Form sends', check: '' };
const KIND: Record<string, string> = { won: 'Won', open: 'Open', lost: 'Lost' };
const rate = (won: number, leads: number) => (leads ? `${((won / leads) * 100).toFixed(1)}%` : '-');

export function WebsiteRevenue() {
  const [d, setD] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const load = useCallback(async (fresh = false) => {
    setBusy(true);
    try {
      const j = await fetch(`/api/zoho/website-revenue?months=3${fresh ? '&fresh=1' : ''}`).then((r) => r.json());
      setD(j);
    } catch (e: any) {
      setD({ error: e.message });
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const label = (k: string) => d?.channels?.find((c: any) => c.key === k)?.label || k;
  const channels = (d?.channels || []).filter((c: any) => c.key !== 'check' || c.leads || c.deals);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Revenue from the website (last 3 months)</CardTitle>
        <CardDescription>
          {d?.since ? `${day(d.since)} to ${day(d.until)}. ` : ''}
          Each way a visitor reaches us, from the click on the website (Google Analytics) to the lead, the deal and the money in Zoho CRM. Revenue is the amount of deals in a won stage (Project In Progress, Deal Complete, Project Completed, Commercials Accepted), in US dollars.
        </CardDescription>
        <CardAction>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => load(true)}>
            {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />} Refresh
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {!d && <div className="flex items-center gap-2 text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Reading Zoho and Google Analytics...</div>}
        {d?.error && <div className="text-muted-foreground">Zoho could not be read: {d.error}</div>}
        {d && !d.error && (
          <>
            <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
              {[
                ['Revenue (won deals)', money(d.totals.revenue)],
                ['Won deals', num(d.totals.won)],
                ['Open pipeline', money(d.totals.pipeline)],
                ['Open deals', num(d.totals.open)],
                ['Leads in Zoho', num(d.totals.leads)],
                ['Clicks and bookings', num(d.totals.clicks)],
              ].map(([k, v]) => (
                <div key={k} className="rounded-lg border p-3">
                  <div className="text-muted-foreground">{k}</div>
                  <div className="text-lg font-semibold">{v}</div>
                </div>
              ))}
            </div>

            <div className="space-y-2 rounded-lg border p-3">
              <div className="font-medium">Leads that came in and how many were won</div>
              <p className="text-xs text-muted-foreground">
                Leads created in Zoho in these 3 months from the website channels. Became a deal: the lead was converted to a deal. Won: that deal is in a won stage. Win rate: won leads out of all leads.
                Some deals are made in Zoho directly, without a lead, so the Won deals count further down can be higher than the won leads here.
              </p>
              <div className="grid gap-3 sm:grid-cols-4">
                {[
                  ['Leads that came in', num(d.totals.leads)],
                  ['Became a deal', num(d.totals.toDeal)],
                  ['Won', num(d.totals.leadWon)],
                  ['Win rate', rate(d.totals.leadWon, d.totals.leads)],
                ].map(([k, v]) => (
                  <div key={k} className="rounded-lg border p-3">
                    <div className="text-muted-foreground">{k}</div>
                    <div className="text-lg font-semibold">{v}</div>
                  </div>
                ))}
              </div>
              <DataTable head={['Channel', 'Leads', 'Became a deal', 'Won', 'Win rate']}>
                {channels.filter((c: any) => c.key !== 'check').map((c: any) => (
                  <tr key={c.key}>
                    <td className={TD}>{c.label}</td>
                    <td className={TD_MUTED}>{num(c.leads)}</td>
                    <td className={TD_MUTED}>{num(c.toDeal)}</td>
                    <td className={TD}>{num(c.leadWon)}</td>
                    <td className={TD}>{rate(c.leadWon, c.leads)}</td>
                  </tr>
                ))}
                <tr className="font-semibold">
                  <td className={TD}>Total</td><td className={TD}>{num(d.totals.leads)}</td><td className={TD}>{num(d.totals.toDeal)}</td>
                  <td className={TD}>{num(d.totals.leadWon)}</td><td className={TD}>{rate(d.totals.leadWon, d.totals.leads)}</td>
                </tr>
              </DataTable>
              <DataTable head={['Month', 'Leads', 'Became a deal', 'Won', 'Win rate']}>
                {d.months.map((m: any) => (
                  <tr key={m.month}>
                    <td className={TD}>{m.label}</td>
                    <td className={TD_MUTED}>{num(m.leads)}</td>
                    <td className={TD_MUTED}>{num(m.toDeal)}</td>
                    <td className={TD}>{num(m.leadWon)}</td>
                    <td className={TD}>{rate(m.leadWon, m.leads)}</td>
                  </tr>
                ))}
              </DataTable>
            </div>

            <div className="space-y-1">
              <div className="font-medium">By channel</div>
              <DataTable head={['Channel', 'Clicks (website)', 'Leads', 'Deals', 'Won', 'Revenue', 'Open pipeline']}>
                {channels.map((c: any) => (
                  <tr key={c.key}>
                    <td className={TD}>{c.label}</td>
                    <td className={TD_MUTED}>{c.key === 'email' && !d.emailClicksTracked ? 'not tracked yet' : c.key === 'check' ? '' : `${num(c.clicks)} ${CLICK_NAME[c.key] ? `(${CLICK_NAME[c.key].toLowerCase()})` : ''}`}</td>
                    <td className={TD_MUTED}>{num(c.leads)}</td>
                    <td className={TD_MUTED}>{num(c.deals)}</td>
                    <td className={TD}>{num(c.won)}</td>
                    <td className={TD}>{money(c.revenue)}</td>
                    <td className={TD_MUTED}>{money(c.pipeline)}</td>
                  </tr>
                ))}
                <tr className="font-semibold">
                  <td className={TD}>Total</td><td className={TD}>{num(d.totals.clicks)}</td><td className={TD}>{num(d.totals.leads)}</td><td className={TD}>{num(d.totals.deals)}</td>
                  <td className={TD}>{num(d.totals.won)}</td><td className={TD}>{money(d.totals.revenue)}</td><td className={TD}>{money(d.totals.pipeline)}</td>
                </tr>
              </DataTable>
            </div>

            {d.trafficSources?.length > 0 && (
              <div className="space-y-1">
                <div className="font-medium">Where these visitors came from (Google Analytics)</div>
                <p className="text-xs text-muted-foreground">Organic Search is SEO: people who found the website on Google or Bing. Counts are clicks and bookings, by the visit they happened in.</p>
                <DataTable head={['Came from', 'Calendly bookings', 'Number clicks', 'WhatsApp clicks', 'Form sends', 'Email clicks', 'Total']}>
                  {d.trafficSources.map((s: any) => (
                    <tr key={s.source} className={s.source === 'Organic Search' ? 'bg-emerald-500/10 font-medium' : ''}>
                      <td className={TD}>{s.source === 'Organic Search' ? 'Organic Search (SEO)' : s.source}</td>
                      <td className={TD_MUTED}>{num(s.calendly)}</td><td className={TD_MUTED}>{num(s.phone)}</td><td className={TD_MUTED}>{num(s.whatsapp)}</td>
                      <td className={TD_MUTED}>{num(s.form)}</td><td className={TD_MUTED}>{d.emailClicksTracked ? num(s.email) : 'not tracked'}</td><td className={TD}>{num(s.total)}</td>
                    </tr>
                  ))}
                </DataTable>
              </div>
            )}

            <div className="space-y-1">
              <div className="font-medium">By month</div>
              <DataTable head={['Month', 'Clicks (website)', 'Leads', 'Deals', 'Won', 'Revenue', 'Open pipeline']}>
                {d.months.map((m: any) => (
                  <tr key={m.month}>
                    <td className={TD}>{m.label}</td><td className={TD_MUTED}>{num(m.clicks)}</td><td className={TD_MUTED}>{num(m.leads)}</td><td className={TD_MUTED}>{num(m.deals)}</td>
                    <td className={TD}>{num(m.won)}</td><td className={TD}>{money(m.revenue)}</td><td className={TD_MUTED}>{money(m.pipeline)}</td>
                  </tr>
                ))}
              </DataTable>
            </div>

            <details className="rounded-lg border p-3">
              <summary className="cursor-pointer font-medium">Each channel by month</summary>
              <div className="mt-2">
                <DataTable head={['Channel', 'Month', 'Clicks', 'Leads', 'Deals', 'Won', 'Revenue']}>
                  {channels.map((c: any) => (
                    <Fragment key={c.key}>
                      {d.months.map((m: any, i: number) => {
                        const x = c.byMonth[m.month];
                        return (
                          <tr key={m.month}>
                            <td className={TD}>{i === 0 ? c.label : ''}</td><td className={TD_MUTED}>{m.label}</td><td className={TD_MUTED}>{num(x.clicks)}</td>
                            <td className={TD_MUTED}>{num(x.leads)}</td><td className={TD_MUTED}>{num(x.deals)}</td><td className={TD}>{num(x.won)}</td><td className={TD}>{money(x.revenue)}</td>
                          </tr>
                        );
                      })}
                    </Fragment>
                  ))}
                </DataTable>
              </div>
            </details>

            {Object.keys(d.topPages || {}).length > 0 && (
              <details className="rounded-lg border p-3">
                <summary className="cursor-pointer font-medium">Pages where the clicks happen</summary>
                <div className="mt-2 grid gap-3 md:grid-cols-2">
                  {Object.entries(d.topPages).map(([k, pages]: any) => (
                    <div key={k}>
                      <div className="mb-1 text-xs font-medium">{label(k)}: {CLICK_NAME[k]}</div>
                      <DataTable head={['Page', 'Count']}>
                        {pages.map((p: any) => <tr key={p.page}><td className={TD}>{p.page}</td><td className={TD_MUTED}>{p.n}</td></tr>)}
                      </DataTable>
                    </div>
                  ))}
                </div>
              </details>
            )}

            {d.names && (
              <>
                <details className="rounded-lg border p-3">
                  <summary className="cursor-pointer font-medium">Deals from the website ({d.deals.length})</summary>
                  <div className="mt-2">
                    <DataTable head={['Deal', 'Channel', 'Zoho source', 'Stage', 'Amount', 'Created']}>
                      {d.deals.map((x: any, i: number) => (
                        <tr key={i}><td className={TD}>{x.name}</td><td className={TD_MUTED}>{label(x.channel)}</td><td className={TD_MUTED}>{x.source}</td><td className={TD_MUTED}>{x.stage} ({KIND[x.kind]})</td><td className={TD}>{money(x.amount)}</td><td className={TD_MUTED}>{day(x.created)}</td></tr>
                      ))}
                    </DataTable>
                  </div>
                </details>
                <details className="rounded-lg border p-3">
                  <summary className="cursor-pointer font-medium">Leads from the website ({d.leads.length})</summary>
                  <div className="mt-2">
                    <DataTable head={['Lead', 'Channel', 'Zoho source', 'Status', 'Deal', 'Created']}>
                      {d.leads.map((x: any, i: number) => (
                        <tr key={i}><td className={TD}>{x.name}</td><td className={TD_MUTED}>{label(x.channel)}</td><td className={TD_MUTED}>{x.source}</td><td className={TD_MUTED}>{x.status}</td><td className={x.outcome === 'won' ? TD : TD_MUTED}>{x.dealStage ? `${x.dealStage} (${KIND[x.outcome] || ''})` : x.converted ? 'Converted, no deal' : ''}</td><td className={TD_MUTED}>{day(x.created)}</td></tr>
                      ))}
                    </DataTable>
                  </div>
                </details>
              </>
            )}

            <div className="space-y-1 text-xs text-muted-foreground">
              <div>Zoho sources counted: leads {d.sources.leads.join(', ') || 'none'}; deals {d.sources.deals.join(', ') || 'none'}. A deal or lead with no Lead Source cannot be traced to the website and is not counted.</div>
              <div>&quot;Landing Page&quot; is shown on its own and left out of the total: the same source is used for ad landing pages.</div>
              <div>Clicks come from Google Analytics. Visitors who decline cookies may not be counted, so the real number can be higher. Phone and WhatsApp clicks show interest; the call or chat itself counts once someone adds it to Zoho as a lead. WhatsApp leads include every chat on the company WhatsApp number, not only those started from the website.</div>
              {d.gaError && <div>Google Analytics could not be read: {d.gaError}</div>}
              {d.errors?.length > 0 && <div>Some Zoho reads failed: {d.errors.join('; ')}</div>}
            </div>

            {!d.emailClicksTracked && (
              <details className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
                <summary className="cursor-pointer font-medium">Email clicks are not tracked on the website yet (a one-line change for the website developer)</summary>
                <p className="mt-2">In <code>php-assets/analytics.js</code>, in the click handler of <code>bindConversions</code>, add this branch right after the <code>tel:</code> one. Email clicks then show here like number clicks.</p>
                <pre className="mt-2 overflow-x-auto rounded bg-background p-2">{d.emailCode}</pre>
                <Button className="mt-2" size="sm" variant="outline" onClick={() => navigator.clipboard.writeText(d.emailCode).then(() => setCopied(true)).catch(() => {})}>
                  <Copy /> {copied ? 'Copied' : 'Copy the code'}
                </Button>
              </details>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
