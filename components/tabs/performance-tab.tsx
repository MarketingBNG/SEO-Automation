'use client';

import { BusinessResults } from '@/components/shared/business-results';
import { WebsiteRevenue } from '@/components/shared/website-revenue';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { CartesianGrid, Line, LineChart as ReLineChart, ReferenceLine, XAxis, YAxis } from 'recharts';
import { BookOpen, Download, Loader2, RefreshCcw } from 'lucide-react';
import { guideFor, GENERAL_RULES } from '@/lib/channelGuide';
import { useRole } from '@/hooks/use-role';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';
import { Banner, DataTable, KpiTile, NativeSelect, SectionLabel, StatusBadge, type Col } from '@/components/shared/ui-bits';

// SEO, AEO, GEO and the overall report. All numbers come from /api/performance (computed in code
// from Search Console, GA4, the website, SE Ranking and the latest strategy run), with the previous
// period beside each one.

const COLORS = ['#3b5bdb', '#D7392E', '#5BB947', '#D4AF37', '#E85A2C'];
const STATUS: Record<string, { label: string; badge: string }> = {
  good: { label: 'Doing well', badge: 'approved' },
  watch: { label: 'Needs watching', badge: 'gold' },
  bad: { label: 'Needs attention', badge: 'failed' },
  unknown: { label: 'Not enough data', badge: 'pending' },
};
const PILLARS: Record<string, { title: string; sub: string }> = {
  seo: { title: 'SEO', sub: 'Rankings and search traffic (the classic Google results)' },
  aeo: { title: 'AEO', sub: 'Answer engines: question searches, People Also Ask and FAQs' },
  geo: { title: 'GEO', sub: 'Generative AI: visits from ChatGPT, Gemini and others, and AI Overviews' },
  sxo: { title: 'SXO', sub: 'Search experience: whether visits from search engage, convert and find the page easy to use' },
};

const fmt = (n: any) => (n === null || n === undefined ? '-' : Number(n).toLocaleString('en-US'));

export function Change({ k }: { k: any }) {
  if (k.changePct === null || k.changePct === undefined || k.now === k.before) return <span className="text-muted-foreground">no change</span>;
  const good = k.lowerIsBetter ? k.changePct < 0 : k.changePct > 0;
  return (
    <span className={good ? 'font-semibold text-emerald-600 dark:text-emerald-400' : 'font-semibold text-red-600 dark:text-red-400'}>
      {k.changePct > 0 ? '+' : ''}
      {k.changePct}% vs before
    </span>
  );
}

export function Kpis({ kpis }: { kpis: any[] }) {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      {kpis.map((k) => (
        <KpiTile
          key={k.label}
          title={k.note}
          label={k.label}
          value={
            <>
              {fmt(k.now)}
              {k.unit}
            </>
          }
        >
          <Change k={k} />
          <div className="mt-0.5 text-muted-foreground">{k.note || `Before: ${fmt(k.before)}${k.unit}`}</div>
        </KpiTile>
      ))}
    </div>
  );
}

// Weekly line chart. The dashed line marks where "this period" starts, so the left part of the
// graph is the previous period for comparison.
// A week label (YYYY-MM-DD, or the older MM-DD) as a short date for the axis ('12 Sep') and the whole
// week for the tooltip ('12 Sep - 18 Sep 2026').
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function weekDate(l: any): Date | null {
  const m = /^(?:(\d{4})-)?(\d{2})-(\d{2})$/.exec(String(l || ''));
  if (!m) return null;
  return new Date(Date.UTC(m[1] ? Number(m[1]) : new Date().getUTCFullYear(), Number(m[2]) - 1, Number(m[3])));
}
const shortDay = (d: Date) => `${d.getUTCDate()} ${MON[d.getUTCMonth()]}`;
export const axisDate = (l: any) => { const d = weekDate(l); return d ? shortDay(d) : String(l); };
export const weekRange = (l: any) => {
  const d = weekDate(l);
  if (!d) return String(l);
  const e = new Date(d.getTime() + 6 * 86400000);
  return `${shortDay(d)} - ${shortDay(e)} ${e.getUTCFullYear()}`;
};

export function LineChart({ title, labels, series, splitAt }: { title: string; labels: string[]; series: { name: string; values: number[] }[]; splitAt: number }) {
  const config: ChartConfig = {};
  series.forEach((s, k) => {
    config[`s${k}`] = { label: s.name, color: COLORS[k % COLORS.length] };
  });
  const data = labels.map((l, i) => {
    const row: Record<string, any> = { label: l };
    series.forEach((s, k) => {
      row[`s${k}`] = s.values[i];
    });
    return row;
  });
  const showSplit = splitAt > 0 && splitAt < labels.length;
  return (
    <div className="mt-4 rounded-xl border bg-card p-4">
      <div className="mb-2 text-sm font-medium">{title}</div>
      {/* PORT NOTE: the old SVG drew the dashed split half a week before labels[splitAt]; a
          category axis can only mark the week itself, so the line sits on the first week of this period. */}
      <ChartContainer config={config} className="aspect-auto h-[260px] w-full" aria-label={title} role="img">
        <ReLineChart data={data} margin={{ left: 4, right: 12, top: 16 }}>
          <CartesianGrid strokeOpacity={0.5} />
          <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} interval={1} tickFormatter={axisDate} />
          <YAxis tickLine={false} axisLine={false} width={48} tickFormatter={(v) => fmt(v)} domain={[0, (max: number) => Math.max(1, max)]} />
          <ChartTooltip content={<ChartTooltipContent labelFormatter={(l) => weekRange(l)} />} />
          <ChartLegend verticalAlign="top" content={<ChartLegendContent />} />
          {showSplit && (
            <ReferenceLine
              x={labels[splitAt]}
              stroke="#D4AF37"
              strokeDasharray="4 4"
              label={{ value: 'this period', position: 'insideTopRight', fill: '#D4AF37', fontSize: 10 }}
            />
          )}
          {series.map((s, k) => (
            <Line key={s.name} dataKey={`s${k}`} name={s.name} type="monotone" stroke={`var(--color-s${k})`} strokeWidth={2.5} dot={{ r: 4.5, fill: `var(--color-s${k})`, stroke: 'var(--card)', strokeWidth: 2 }} activeDot={{ r: 6, stroke: 'var(--card)', strokeWidth: 2 }} isAnimationActive={false} />
          ))}
        </ReLineChart>
      </ChartContainer>
    </div>
  );
}

export function Table({ title, note, rows, cols, empty }: { title: ReactNode; note?: ReactNode; rows: any[] | null | undefined; cols: Col[]; empty?: ReactNode }) {
  return (
    <div className="mt-4 space-y-1.5">
      <SectionLabel>{title}</SectionLabel>
      {note && <p className="text-sm text-muted-foreground">{note}</p>}
      {rows && rows.length > 0 ? <DataTable rows={rows} cols={cols} /> : <p className="text-sm text-muted-foreground">{empty || 'None this period.'}</p>}
    </div>
  );
}

const shortUrl = (u: any) => String(u || '').replace(/^https?:\/\/(www\.)?usaindiacfo\.com/, '') || '/';
const pageLink = (r: any) => (
  <a href={r.page} target="_blank" rel="noreferrer" className="text-primary underline-offset-4 hover:underline">
    {shortUrl(r.page)}
  </a>
);

function SeoView({ p, split }: { p: any; split: number }) {
  const s = p.seo;
  return (
    <>
      <Kpis kpis={s.kpis} />
      <LineChart title="Google clicks per week" labels={s.series.labels} splitAt={split} series={[{ name: 'All clicks', values: s.series.clicks }, { name: 'Non-branded clicks', values: s.series.nonBrandedClicks }]} />
      <LineChart title="Organic visits per week (GA4)" labels={s.series.labels} splitAt={split} series={[{ name: 'Organic visits', values: s.series.organicVisits }]} />
      <LineChart title="Impressions per week" labels={s.series.labels} splitAt={split} series={[{ name: 'Impressions', values: s.series.impressions }]} />
      {s.tracked && (
        <Table
          title={`Tracked keywords (${s.tracked.total}) by Google position, today`}
          rows={[
            { band: 'Top 3', n: s.tracked.distribution.top3 },
            { band: 'Positions 4 to 10', n: s.tracked.distribution.top4to10 },
            { band: 'Positions 11 to 20', n: s.tracked.distribution.top11to20 },
            { band: 'Positions 21 to 100', n: s.tracked.distribution.top21to100 },
            { band: 'Not in the top 100', n: s.tracked.distribution.notRanked },
          ]}
          cols={[{ key: 'band', label: 'Position' }, { key: 'n', label: 'Keywords', muted: true }]}
        />
      )}
      <Table
        title="Pages losing the most clicks"
        rows={s.losers}
        cols={[
          { key: 'page', label: 'Page', render: pageLink },
          { key: 'before', label: 'Before', muted: true },
          { key: 'clicks', label: 'Now', muted: true },
          { key: 'change', label: 'Change', muted: true },
        ]}
      />
      <Table
        title="Pages gaining the most clicks"
        rows={s.gainers}
        cols={[
          { key: 'page', label: 'Page', render: pageLink },
          { key: 'before', label: 'Before', muted: true },
          { key: 'clicks', label: 'Now', muted: true },
          { key: 'change', label: 'Change', muted: true },
        ]}
      />
      {s.technical && (
        <p className="mt-3 text-sm text-muted-foreground">
          Latest site crawl ({String(s.technical.importedAt).slice(0, 10)}): {fmt(s.technical.urls)} URLs, {s.technical.broken} broken, {fmt(s.technical.missingTitles)} without a title, {fmt(s.technical.missingMeta)} without a meta description, {fmt(s.technical.thin)} thin pages.
        </p>
      )}
    </>
  );
}

function AeoView({ p, split }: { p: any; split: number }) {
  const a = p.aeo;
  return (
    <>
      <Kpis kpis={a.kpis} />
      <LineChart title="Clicks from question searches, per week" labels={a.series.labels} splitAt={split} series={[{ name: 'Clicks', values: a.series.questionClicks }]} />
      <LineChart title="Impressions on question searches, per week" labels={a.series.labels} splitAt={split} series={[{ name: 'Impressions', values: a.series.questionImpressions }]} />
      <Table
        title="Question searches we appear for"
        note="Position 1 to 3 on these is where featured snippets and AI answers usually come from."
        rows={a.topQuestions}
        cols={[
          { key: 'query', label: 'Search' },
          { key: 'impressions', label: 'Impressions', muted: true },
          { key: 'clicks', label: 'Clicks', muted: true },
          { key: 'position', label: 'Position', muted: true },
        ]}
      />
      {a.questionBank?.newQuestions?.length > 0 && (
        <Table
          title="New Google questions to answer in FAQs"
          rows={a.questionBank.newQuestions}
          cols={[{ key: 'question', label: 'Question' }, { key: 'keyword', label: 'Found for', muted: true }, { key: 'markets', label: 'Market', muted: true }]}
        />
      )}
      <p className="mt-3 text-sm text-muted-foreground">{a.notMeasurable}</p>
    </>
  );
}

function GeoView({ p, split }: { p: any; split: number }) {
  const g = p.geo;
  return (
    <>
      <Kpis kpis={g.kpis} />
      <LineChart title="Visits from AI assistants, per week" labels={g.series.labels} splitAt={split} series={[{ name: 'AI visits', values: g.series.aiVisits }, { name: 'Brand-name clicks', values: g.series.brandClicks }]} />
      <Table title="Where AI visits come from (this period)" rows={g.sources} empty="No visits from AI assistants this period." cols={[{ key: 'source', label: 'Source' }, { key: 'sessions', label: 'Visits', muted: true }]} />
      {g.overview?.rows?.length > 0 && (
        <Table
          title={`Google AI Overviews for priority keywords (checked ${String(g.overview.checkedAt).slice(0, 10)})`}
          rows={g.overview.rows}
          cols={[
            { key: 'keyword', label: 'Keyword' },
            { key: 'aiOverview', label: 'AI Overview', render: (r) => (r.aiOverview ? 'yes' : 'no') },
            { key: 'citesUs', label: 'Cites us', render: (r) => <StatusBadge kind={r.citesUs ? 'approved' : 'failed'}>{r.citesUs ? 'yes' : 'no'}</StatusBadge> },
          ]}
        />
      )}
      <p className="mt-3 text-sm text-muted-foreground">{g.notMeasurable}</p>
    </>
  );
}

function SxoView({ p, split }: { p: any; split: number }) {
  const x = p.sxo;
  if (!x) return <p className="text-sm text-muted-foreground">SXO numbers are not in this report yet. Refresh the report.</p>;
  const pageLink = (r: any) => <span className="break-all">{r.page}</span>;
  return (
    <>
      <Kpis kpis={x.kpis} />
      <LineChart title="Engagement rate of search visits (%), per week" labels={x.series.labels} splitAt={split} series={[{ name: 'Engagement rate %', values: x.series.engagementRate }]} />
      <LineChart title="Conversion rate of search visits (%), per week" labels={x.series.labels} splitAt={split} series={[{ name: 'Conversion rate %', values: x.series.conversionRate }]} />
      <Table title="Pages with search traffic but no conversions" note="At least 20 search visits this period. Check the CTA matches the reader's decision and links to the service page." rows={x.noConversions} empty="No page with 20+ search visits went without a conversion." cols={[{ key: 'page', label: 'Page', render: pageLink }, { key: 'sessions', label: 'Search visits', muted: true }, { key: 'engagementRate', label: 'Engagement %', muted: true }, { key: 'avgEngagementSec', label: 'Seconds per visit', muted: true }]} />
      <Table title="Pages with low engagement" note="Engagement rate under three quarters of the site's own rate. Check that the title matches the content and the answer comes in the first two paragraphs." rows={x.lowEngagement} empty="No page with 20+ search visits is far below the site's engagement rate." cols={[{ key: 'page', label: 'Page', render: pageLink }, { key: 'sessions', label: 'Search visits', muted: true }, { key: 'engagementRate', label: 'Engagement %', muted: true }, { key: 'avgEngagementSec', label: 'Seconds per visit', muted: true }]} />
      <Table title="Page-1 results that searchers skip" note="Position 10 or better, 200+ impressions, CTR under half the site's own. Rewrite the title and meta description around the reader's situation and the answer." rows={x.lowCtr} empty="No page-1 result has an unusually low click-through rate." cols={[{ key: 'page', label: 'Page', render: pageLink }, { key: 'impressions', label: 'Impressions', muted: true }, { key: 'clicks', label: 'Clicks', muted: true }, { key: 'ctr', label: 'CTR %', muted: true }, { key: 'position', label: 'Position', muted: true }]} />
      {x.clarity && <Table title={`Frustration signals (Microsoft Clarity, last few days${x.clarityTotal ? `, ${fmt(x.clarityTotal)} sessions` : ''})`} note="Open Clarity recordings and heatmaps for the pages concerned to see what people struggled with." rows={x.clarity} empty="Clarity returned no signals." cols={[{ key: 'signal', label: 'Signal' }, { key: 'sessionsPct', label: 'Share of sessions %', muted: true }, { key: 'sessions', label: 'Sessions', muted: true }]} />}
      {x.speed && (
        <p className="mt-3 text-sm">
          Mobile speed ({x.speed.url}, checked {x.speed.checkedAt}): performance score {x.speed.score ?? '-'}; LCP {x.speed.lab?.lcp || '-'}, CLS {x.speed.lab?.cls || '-'}
          {x.speed.field ? `; real users: LCP ${x.speed.field.lcp ?? '-'} ms, INP ${x.speed.field.inp ?? '-'} ms` : ''}. Google&apos;s good thresholds: LCP 2.5 s or less, INP 200 ms or less, CLS 0.1 or less.
        </p>
      )}
      <p className="mt-3 text-sm text-muted-foreground">{x.notMeasurable}</p>
    </>
  );
}

// "How to read this page": the house standard for reading the channel's numbers like a professional,
// what to do about them and how they enter the monthly strategy (lib/channelGuide.ts), with the whole
// standard as an Excel file.
function ReadingGuide({ view }: { view: string }) {
  const g = guideFor(view);
  if (!g) return null;
  return (
    <Card>
      <details>
        <summary className="flex cursor-pointer select-none items-center gap-2 px-6 py-4 font-semibold"><BookOpen className="size-4" />How to read this page: {g.title}</summary>
        <CardContent className="space-y-4 text-sm">
          <div><span className="font-semibold">What it is: </span>{g.what}</div>
          <div><span className="font-semibold">Why it matters: </span>{g.why}</div>
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead><tr className="border-b"><th className="p-1">Number</th><th className="p-1">Source</th><th className="p-1">What it means</th><th className="p-1">How to read it</th><th className="p-1">Good looks like</th><th className="p-1">What to do</th></tr></thead>
              <tbody>{g.metrics.map((m) => <tr key={m.metric} className="border-b align-top"><td className="p-1 font-medium">{m.metric}</td><td className="p-1">{m.source}</td><td className="p-1">{m.meaning}</td><td className="p-1">{m.howToRead}</td><td className="p-1">{m.good}</td><td className="p-1">{m.act}</td></tr>)}</tbody>
            </table>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <div><div className="font-semibold">Read it in this order</div><ol className="ml-5 list-decimal">{g.routine.map((r) => <li key={r}>{r}</li>)}</ol></div>
            <div><div className="font-semibold">What moves it</div><ul className="ml-5 list-disc">{g.improve.map((r) => <li key={r}>{r}</li>)}</ul></div>
            <div><div className="font-semibold">How it enters the monthly strategy</div><ul className="ml-5 list-disc">{g.intoStrategy.map((r) => <li key={r}>{r}</li>)}</ul></div>
            <div><div className="font-semibold">Reading mistakes to avoid</div><ul className="ml-5 list-disc">{g.pitfalls.map((r) => <li key={r}>{r}</li>)}</ul></div>
          </div>
          <div><div className="font-semibold">Rules for reading any number</div><ul className="ml-5 list-disc">{GENERAL_RULES.map((r) => <li key={r}>{r}</li>)}</ul></div>
          <a href="/api/performance/guide" className="inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm font-medium hover:bg-muted"><Download className="size-4" />Download the full standard (Excel)</a>
        </CardContent>
      </details>
    </Card>
  );
}

// The paragraph at the end of each report: what improved and why, which block, what did not and
// why, and what is causing problems. Written by Claude from the report's own numbers.
function WhyItChanged({ view, days }: { view: string; days: number }) {
  const [d, setD] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const load = useCallback(
    async (fresh = false) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/performance/explain?view=${view}&days=${days}${fresh ? '&fresh=1' : ''}`);
        const j = await res.json();
        if (!res.ok) throw new Error(j.error || `Request failed (${res.status})`);
        setD(j);
      } catch (e: any) {
        setError(e.message);
      } finally {
        setLoading(false);
      }
    },
    [view, days]
  );
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);
  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-2">
        <div className="space-y-1">
          <CardTitle>Why it changed</CardTitle>
          <CardDescription>What improved and why, which block drove it, what did not improve, and what is causing problems. Based only on the numbers in this report.</CardDescription>
        </div>
        <Button variant="outline" size="sm" onClick={() => load(true)} disabled={loading}>
          {loading ? <Loader2 className="animate-spin" /> : <RefreshCcw />}
          Rewrite
        </Button>
      </CardHeader>
      <CardContent>
        {loading && !d && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />Reading the report and writing the explanation…</p>}
        {error && <p className="text-sm text-destructive">Error: {error}</p>}
        {d && <p className="text-sm leading-relaxed whitespace-pre-wrap">{d.text}</p>}
      </CardContent>
    </Card>
  );
}

export default function PerformanceTab({ view, onOpen }: { view: string; onOpen?: (v: string) => void }) {
  const [days, setDays] = useState(28);
  const canDownload = useRole().can('reports.download');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (fresh = false) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/performance?days=${days}${fresh ? '&fresh=1' : ''}`);
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`);
        setData(json);
      } catch (err: any) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    },
    [days]
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const p = data;
  const split = p ? p.seo.series.labels.length - Math.round(p.days / 7) : 0;
  const pillar = PILLARS[view];

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
          <div className="space-y-1">
            <CardTitle>{view === 'overall' ? 'Overall report: SEO, AEO, GEO and SXO' : `${pillar.title} performance`}</CardTitle>
            <CardDescription>
              {view === 'overall'
                ? 'How the website is doing in classic search (SEO), answer engines (AEO), generative AI (GEO) and search experience (SXO), against the previous period.'
                : pillar.sub}
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <NativeSelect value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period">
              <option value={28}>Last 28 days</option>
              <option value={56}>Last 56 days</option>
              <option value={90}>Last 90 days</option>
            </NativeSelect>
            <Button variant="outline" onClick={() => load(true)} disabled={loading}>
              {loading ? <Loader2 className="animate-spin" /> : <RefreshCcw />}
              {loading ? 'Loading…' : 'Refresh'}
            </Button>
            {canDownload && (
            <a href={`/api/performance/download?days=${days}`} className={buttonVariants()}>
              <Download /> Download report (.docx)
            </a>
            )}
          </div>
        </CardHeader>
        {(p || error) && (
          <CardContent>
            {p && (
              <p className="text-sm text-muted-foreground">
                {p.ranges.current.startDate} to {p.ranges.current.endDate}, compared with {p.ranges.previous.startDate} to {p.ranges.previous.endDate}. The graph shows weeks, with the dashed line where this period starts.
              </p>
            )}
            {error && <p className="text-sm text-destructive">Error: {error}</p>}
            {p && Object.keys(p.errors || {}).length > 0 && (
              <Banner>Some sources could not be read: {Object.entries(p.errors).map(([k, v]) => `${k} (${String(v).slice(0, 100)})`).join('; ')}</Banner>
            )}
            {p && p.dataNotes.length > 0 && (
              <Banner>
                <strong>Read before reacting to a number:</strong>
                {p.dataNotes.map((n: any, i: number) => <div key={i}>{n}</div>)}
              </Banner>
            )}
          </CardContent>
        )}
      </Card>

      {!p && !error && (
        <Card>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">Loading the numbers…</p>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
              {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-24" />)}
            </div>
            <Skeleton className="h-64" />
          </CardContent>
        </Card>
      )}

      {p && view === 'overall' && (
        <>
          <WebsiteRevenue />
          <BusinessResults days={days} />
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                Overall
                <StatusBadge kind={STATUS[p.overall.status].badge}>{STATUS[p.overall.status].label}</StatusBadge>
              </CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
              {p.overall.items.map((i: any) => (
                <div key={i.pillar} className="flex flex-col justify-between gap-3 rounded-xl border bg-muted/20 p-4">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-semibold">{i.pillar}</div>
                      <StatusBadge kind={STATUS[i.status].badge}>{STATUS[i.status].label}</StatusBadge>
                    </div>
                    <div className="text-sm">{i.headline}</div>
                  </div>
                  <div>
                    <Button variant="outline" size="sm" onClick={() => onOpen?.(i.pillar.toLowerCase())}>Open {i.pillar}</Button>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Key numbers</CardTitle>
            </CardHeader>
            <CardContent>
              <Kpis kpis={[p.seo.kpis[0], p.seo.kpis[1], p.seo.kpis[5], p.seo.kpis[6], p.aeo.kpis[0], p.geo.kpis[0]]} />
              <ChartGuide labels={p.seo.series.labels} clicks={p.seo.series.clicks} ai={p.geo.series.aiVisits} questions={p.aeo.series.questionClicks} />
              <LineChart
                title="Visitors per week, by where they came from"
                labels={p.seo.series.labels}
                splitAt={split}
                series={[
                  { name: 'From Google search (SEO)', values: p.seo.series.clicks },
                  { name: 'From question searches (AEO)', values: p.aeo.series.questionClicks },
                  { name: 'From AI tools like ChatGPT (GEO)', values: p.geo.series.aiVisits },
                ]}
              />
            </CardContent>
          </Card>
        </>
      )}

      {p && view !== 'overall' && p[view] && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              {pillar.title}
              <StatusBadge kind={STATUS[p[view].status].badge}>{STATUS[p[view].status].label}</StatusBadge>
            </CardTitle>
            <CardDescription className="text-foreground">{p[view].headline}</CardDescription>
          </CardHeader>
          <CardContent>
            {view === 'seo' && <SeoView p={p} split={split} />}
            {view === 'aeo' && <AeoView p={p} split={split} />}
            {view === 'geo' && <GeoView p={p} split={split} />}
            {view === 'sxo' && <SxoView p={p} split={split} />}
          </CardContent>
        </Card>
      )}

      {p && <WhyItChanged key={`${view}-${days}`} view={view} days={days} />}
      <ReadingGuide view={view} />
    </div>
  );
}

// Plain-language reading of the weekly chart: what each line means, how the latest weeks compare with
// the weeks before, and a clear warning when Google clicks fall to zero and stay there (that is almost
// always missing data or the site not being indexed, not real visitors disappearing).
function ChartGuide({ labels, clicks, ai, questions }: { labels: string[]; clicks: number[]; ai: number[]; questions: number[] }) {
  const n = clicks?.length || 0;
  if (!n) return null;
  const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + (Number(b) || 0), 0) / xs.length) : 0);
  const last4 = avg(clicks.slice(-4));
  const before4 = avg(clicks.slice(-8, -4));
  let lastActive = -1;
  for (let i = n - 1; i >= 0; i--) if ((Number(clicks[i]) || 0) > 0) { lastActive = i; break; }
  const zeroWeeks = n - 1 - lastActive;
  const flatlined = lastActive >= 0 && zeroWeeks >= 2;
  const change = before4 ? Math.round(((last4 - before4) / before4) * 100) : null;
  return (
    <div className="my-3 space-y-2 text-sm">
      {flatlined && (
        <div className="rounded-md border border-red-500/40 bg-red-500/10 p-3">
          <div className="font-medium text-red-700 dark:text-red-400">Google clicks have been 0 since {weekRange(labels[lastActive + 1]).split(' - ')[0]} {weekDate(labels[lastActive + 1])?.getUTCFullYear() ?? ''} ({zeroWeeks} weeks). Last week with clicks: {weekRange(labels[lastActive])}.</div>
          <div className="mt-1">Real visitors rarely drop to exactly zero. This usually means one of two things: Search Console has no data for the site after that date (for example after the website was rebuilt and the property lost access), or Google cannot index the new website (a noindex tag, robots.txt blocking, or pages that changed address without redirects). Check Search Console &gt; Pages and URL inspection for the home page.</div>
        </div>
      )}
      <ul className="list-disc space-y-0.5 pl-5 text-muted-foreground">
        <li><span className="font-medium text-foreground">Blue line:</span> people who clicked your site in Google search. Last 4 weeks: about {last4} a week{change !== null ? ` (${change >= 0 ? '+' : ''}${change}% vs the 4 weeks before)` : ''}.</li>
        <li><span className="font-medium text-foreground">Green line:</span> visits that came from AI tools (ChatGPT, Perplexity, Gemini, Copilot). Last 4 weeks: about {avg(ai.slice(-4))} a week.</li>
        <li><span className="font-medium text-foreground">Red line:</span> clicks from question searches (what, how, why...). Last 4 weeks: about {avg(questions.slice(-4))} a week.</li>
        <li>The dashed line marks where the selected period starts; hover a point for that week&apos;s numbers.</li>
      </ul>
    </div>
  );
}
