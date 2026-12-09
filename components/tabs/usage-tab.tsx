'use client';

// Time on dashboard (admin only, at the bottom of the Activity Log): how long each tracked person used the dashboard today, this week,
// this month and in the chosen dates; how long it was open but not in use; clicks, scrolls, pages
// opened and switches to other tabs or apps. Click a person for each month, week, day, page and
// visit, and a day for its timeline. The admin chooses who is tracked (Who is tracked). The rules are
// in lib/timeTracking.ts.
import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { describeEvent, fmtDuration, IDLE_MS, istDayOf, periods, type PeriodRow, type PersonTime } from '@/lib/timeTracking';

const toDate = (s: string) => new Date(String(s).replace(' ', 'T') + 'Z');
const when = (s: string | null | undefined) =>
  s ? toDate(s).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : '';
const clock = (s: string | null | undefined, seconds = false) =>
  s ? toDate(s).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}), timeZone: 'Asia/Kolkata' }) : '';
const dayText = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const n = (v: number | undefined) => (v || 0).toLocaleString('en-IN');

function presets() {
  const now = Date.now();
  const p = periods(now);
  return [
    { label: 'Today', from: p.today, to: p.today },
    { label: 'This week', from: p.weekStart, to: p.today },
    { label: 'This month', from: p.monthStart, to: p.today },
    { label: 'Last 30 days', from: istDayOf(now - 29 * 86400_000), to: p.today },
    { label: 'This year', from: p.today.slice(0, 4) + '-01-01', to: p.today },
  ];
}

type Report = { today: string; weekStart: string; monthStart: string; from: string; to: string; people: (PersonTime & { tracked?: boolean })[] };
type Counts = { clicks: number; scrolls: number; views: number; switches: number };
type DayDetail = Counts & { day: string; active_ms: number; open_ms: number; away_ms: number; first_at: string | null; last_at: string | null; sessions: number };
type Visit = Counts & { id: number; day: string; device: string | null; started_at: string; last_at: string; span_ms: number; active_ms: number; idle_ms: number; background_ms: number };
type Detail = {
  email: string;
  days: DayDetail[];
  weeks: PeriodRow[];
  months: PeriodRow[];
  pages: { page: string; active_ms: number; views: number; clicks: number; scrolls: number }[];
  sessions: Visit[];
};
type Member = { email: string; name: string; role: string | null };
type Tracking = { people: (Member & { added_by: string | null; added_at: string })[]; others: Member[] };
type Timeline = { day: string; events: { kind: string; page: string | null; via: string | null; at: string; ms: number; session_id: number | null }[] };

const KIND_STYLE: Record<string, string> = {
  open: 'bg-green-500',
  page: 'bg-primary',
  away: 'bg-amber-500',
  idle: 'bg-slate-400',
  close: 'bg-red-500',
};

// Each week or each month of one person: time spent first, then the rest.
function PeriodTable({ rows, empty }: { rows: PeriodRow[]; empty: string }) {
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Period</TableHead>
            <TableHead className="text-right">Time spent</TableHead>
            <TableHead className="text-right">Open</TableHead>
            <TableHead className="text-right">Not in use</TableHead>
            <TableHead className="text-right">Days used</TableHead>
            <TableHead className="text-right">Visits</TableHead>
            <TableHead className="text-right">Switches</TableHead>
            <TableHead className="text-right">Clicks</TableHead>
            <TableHead className="text-right">Scrolls</TableHead>
            <TableHead className="text-right">Pages</TableHead>
            <TableHead>First / last activity</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.key}>
              <TableCell className="whitespace-nowrap">{r.label}</TableCell>
              <TableCell className="text-right font-semibold tabular-nums">{fmtDuration(r.active_ms)}</TableCell>
              <TableCell className="text-right tabular-nums">{fmtDuration(r.open_ms)}</TableCell>
              <TableCell className="text-right tabular-nums text-amber-700 dark:text-amber-400">{fmtDuration(r.away_ms)}</TableCell>
              <TableCell className="text-right tabular-nums">{r.days_active}</TableCell>
              <TableCell className="text-right tabular-nums">{n(r.sessions)}</TableCell>
              <TableCell className="text-right tabular-nums">{n(r.switches)}</TableCell>
              <TableCell className="text-right tabular-nums">{n(r.clicks)}</TableCell>
              <TableCell className="text-right tabular-nums">{n(r.scrolls)}</TableCell>
              <TableCell className="text-right tabular-nums">{n(r.views)}</TableCell>
              <TableCell className="whitespace-nowrap text-xs">{r.first_at ? `${when(r.first_at)} – ${when(r.last_at)}` : '—'}</TableCell>
            </TableRow>
          ))}
          {!rows.length && (
            <TableRow>
              <TableCell colSpan={11} className="text-sm text-muted-foreground">{empty}</TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </div>
  );
}

// Who is tracked: the admin types an enrolled employee's email (suggestions come from the team list)
// to start tracking them, and can stop tracking anyone.
function WhoIsTracked({ onChange }: { onChange: () => void }) {
  const [list, setList] = useState<Tracking | null>(null);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [removing, setRemoving] = useState<Member | null>(null); // asked "stop tracking?" in the card, not a browser pop-up

  const call = useCallback(async (init?: RequestInit, query = '') => {
    setBusy(true);
    setError('');
    setNote('');
    try {
      const r = await fetch(`/api/time-tracking/people${query}`, init);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Could not save.');
      setList(j);
      return j;
    } catch (e: any) {
      setError(e.message || 'Could not save.');
      return null;
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    call();
  }, [call]);

  const add = async () => {
    const email = pick.trim().toLowerCase();
    if (!email) return;
    const j = await call({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }) });
    if (j) {
      const who = j.people?.find((p: Member) => p.email === email)?.name || email;
      setNote(j.already ? `${who} was already tracked.` : `${who} is now tracked, from their next dashboard visit.`);
      setPick('');
      onChange();
    }
  };
  const remove = async (m: Member) => {
    if (await call({ method: 'DELETE' }, `?email=${encodeURIComponent(m.email)}`)) {
      setRemoving(null);
      setNote(`${m.name} is no longer tracked. The time already recorded stays in the report.`);
      onChange();
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Who is tracked</CardTitle>
        <CardDescription>
          Only the people here are tracked. Tracking starts the next time they open or refresh the dashboard. Nobody else&apos;s time is recorded, and the
          admin is never tracked.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-2">
          {list?.people.map((p) => (
            <span key={p.email} className="inline-flex items-center gap-1.5 rounded-full border bg-muted/50 py-1 pl-3 pr-1 text-sm">
              <span className="font-medium">{p.name}</span>
              <span className="text-xs text-muted-foreground">{p.email}</span>
              <Button variant="ghost" size="icon" className="size-6" disabled={busy} onClick={() => setRemoving(p)} aria-label={`Stop tracking ${p.name}`}>
                <X className="size-3.5" />
              </Button>
            </span>
          ))}
          {list && !list.people.length && <span className="text-sm text-muted-foreground">No one is tracked yet.</span>}
          {!list && !error && <span className="text-sm text-muted-foreground">Loading…</span>}
        </div>
        {removing && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
            <span className="mr-auto">
              Stop tracking <b>{removing.name}</b>? The time already recorded stays in the report.
            </span>
            <Button size="sm" variant="destructive" disabled={busy} onClick={() => remove(removing)}>
              Stop tracking
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setRemoving(null)}>
              Keep tracking
            </Button>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="track-email" className="text-sm font-medium">
            Employee email
          </label>
          <Input
            id="track-email"
            type="email"
            list="track-email-options"
            value={pick}
            onChange={(e) => setPick(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') add();
            }}
            disabled={busy}
            placeholder="name@usaindiacfo.com"
            autoComplete="off"
            className="h-8 w-72"
          />
          <datalist id="track-email-options">
            {list?.others.map((m) => (
              <option key={m.email} value={m.email}>
                {m.name}
                {m.role ? ` (${m.role})` : ''}
              </option>
            ))}
          </datalist>
          <Button size="sm" onClick={add} disabled={busy || !pick.trim()}>
            Track this employee
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Type the email of anyone enrolled on the dashboard (added on the Team page). Suggestions show as you type.{' '}
          {list && !list.others.length ? 'Everyone enrolled is already tracked.' : ''}
        </p>
        {note && <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm">{note}</div>}
        {error && <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm">{error}</div>}
      </CardContent>
    </Card>
  );
}

export default function UsageTab({ labels = {} }: { labels?: Record<string, string> }) {
  const label = (p: string) => labels[p] || p;
  const [range, setRange] = useState(() => {
    const m = presets()[0];
    return { from: m.from, to: m.to };
  });
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [timeline, setTimeline] = useState<Timeline | null>(null);
  const [tick, setTick] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const r = await fetch(`/api/time-tracking?from=${range.from}&to=${range.to}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Could not load the report.');
      setReport(j);
    } catch (e: any) {
      setError(e.message || 'Could not load the report.');
      setReport(null);
    } finally {
      setLoading(false);
    }
  }, [range]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load, tick]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    fetch(`/api/time-tracking?email=${encodeURIComponent(open)}&from=${range.from}&to=${range.to}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!alive) return;
        setDetail(j);
        // The newest day with time opens its timeline.
        setDay((d) => d || j?.days?.[0]?.day || null);
      })
      .catch(() => alive && setDetail(null));
    return () => {
      alive = false;
    };
  }, [open, range, tick]);

  useEffect(() => {
    if (!open || !day) return;
    let alive = true;
    fetch(`/api/time-tracking?email=${encodeURIComponent(open)}&day=${day}&timeline=1`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => alive && setTimeline(j))
      .catch(() => alive && setTimeline(null));
    return () => {
      alive = false;
    };
  }, [open, day, tick]);

  const people = report?.people || [];
  const sum = (k: keyof PersonTime) => people.reduce((a, p) => a + (Number(p[k]) || 0), 0);
  const person = people.find((p) => p.email === open);
  const pageMax = Math.max(1, ...(detail?.pages || []).map((p) => p.active_ms));
  const pick = (email: string) => {
    setDetail(null);
    setTimeline(null);
    setDay(null);
    setOpen(open === email ? null : email);
  };
  const rangeLabel = report ? (report.from === report.to ? dayText(report.from) : `${dayText(report.from)} to ${dayText(report.to)}`) : 'Chosen dates';

  return (
    // A box of fixed height: the report scrolls inside it (mouse wheel over it), so the page below stays in reach.
    <div className="max-h-[75vh] space-y-4 overflow-y-auto overscroll-contain rounded-xl border bg-muted/20 p-3">
      <Card>
        <CardHeader>
          <CardTitle>Time on dashboard</CardTitle>
          <CardDescription>
            India time. <b>Time spent</b>: the dashboard tab on screen and in front, with a click, scroll or mouse move in the last {Math.round(IDLE_MS / 60000)} minutes.{' '}
            <b>Open</b>: any dashboard tab open. <b>Not in use</b>: open, but the person was in another tab or app, or nothing was touched. Two open tabs are not
            counted twice. The keyboard is not recorded. Only you (admin) can see this section.
          </CardDescription>
          <CardAction>
            <Button variant="outline" size="sm" onClick={() => setTick((t) => t + 1)} disabled={loading}>
              <RefreshCw className={`size-4 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-2">
            {presets().map((p) => (
              <Button key={p.label} size="sm" variant={range.from === p.from && range.to === p.to ? 'default' : 'outline'} onClick={() => setRange({ from: p.from, to: p.to })}>
                {p.label}
              </Button>
            ))}
            <label className="ml-2 text-xs text-muted-foreground">
              From
              <Input type="date" value={range.from} max={range.to} onChange={(e) => e.target.value && setRange((r) => ({ ...r, from: e.target.value }))} className="h-8 w-40" />
            </label>
            <label className="text-xs text-muted-foreground">
              To
              <Input type="date" value={range.to} min={range.from} onChange={(e) => e.target.value && setRange((r) => ({ ...r, to: e.target.value }))} className="h-8 w-40" />
            </label>
          </div>

          {error && <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm">{error}</div>}

          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead rowSpan={2}>Person</TableHead>
                  <TableHead colSpan={3} className="text-center">Time spent</TableHead>
                  <TableHead colSpan={8} className="text-center">{rangeLabel}</TableHead>
                </TableRow>
                <TableRow>
                  <TableHead className="text-right">Today</TableHead>
                  <TableHead className="text-right">This week</TableHead>
                  <TableHead className="text-right">This month</TableHead>
                  <TableHead className="text-right">Time spent</TableHead>
                  <TableHead className="text-right">Open</TableHead>
                  <TableHead className="text-right">Not in use</TableHead>
                  <TableHead className="text-right">Tab / app switches</TableHead>
                  <TableHead className="text-right">Clicks</TableHead>
                  <TableHead className="text-right">Scrolls</TableHead>
                  <TableHead className="text-right">Pages opened</TableHead>
                  <TableHead>First / last activity</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {people.map((p) => (
                  <TableRow key={p.email} className={`cursor-pointer ${open === p.email ? 'bg-muted' : ''}`} onClick={() => pick(p.email)}>
                    <TableCell>
                      <div className="font-medium">{p.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {p.email}
                        {p.role ? ` · ${p.role}` : ' · not on the team'}
                        {p.tracked === false ? ' · tracking stopped' : ''}
                      </div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{fmtDuration(p.today_ms)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtDuration(p.week_ms)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtDuration(p.month_ms)}</TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">{fmtDuration(p.range_ms)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtDuration(p.open_ms)}</TableCell>
                    <TableCell className="text-right tabular-nums text-amber-700 dark:text-amber-400">{fmtDuration(p.away_ms)}</TableCell>
                    <TableCell className="text-right tabular-nums">{n(p.switches)}</TableCell>
                    <TableCell className="text-right tabular-nums">{n(p.clicks)}</TableCell>
                    <TableCell className="text-right tabular-nums">{n(p.scrolls)}</TableCell>
                    <TableCell className="text-right tabular-nums">{n(p.views)}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs">
                      {p.first_at ? (
                        <>
                          {when(p.first_at)}
                          <br />
                          {when(p.last_at)}
                        </>
                      ) : (
                        '—'
                      )}
                    </TableCell>
                  </TableRow>
                ))}
                {!!people.length && (
                  <TableRow className="font-semibold">
                    <TableCell>Total</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtDuration(sum('today_ms'))}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtDuration(sum('week_ms'))}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtDuration(sum('month_ms'))}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtDuration(sum('range_ms'))}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtDuration(sum('open_ms'))}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtDuration(sum('away_ms'))}</TableCell>
                    <TableCell className="text-right tabular-nums">{n(sum('switches'))}</TableCell>
                    <TableCell className="text-right tabular-nums">{n(sum('clicks'))}</TableCell>
                    <TableCell className="text-right tabular-nums">{n(sum('scrolls'))}</TableCell>
                    <TableCell className="text-right tabular-nums">{n(sum('views'))}</TableCell>
                    <TableCell />
                  </TableRow>
                )}
                {!people.length && !loading && !error && (
                  <TableRow>
                    <TableCell colSpan={12} className="text-sm text-muted-foreground">No one is tracked yet: add people below.</TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
          <p className="text-xs text-muted-foreground">Click a person to see each month, week and day, each page, each visit and the timeline of a day.</p>
        </CardContent>
      </Card>

      <WhoIsTracked onChange={() => setTick((t) => t + 1)} />

      {open && (
        <Card>
          <CardHeader>
            <CardTitle>{person?.name || open}</CardTitle>
            <CardDescription>
              {fmtDuration(person?.range_ms || 0)} spent and {fmtDuration(person?.away_ms || 0)} open but not in use, {rangeLabel}. Weeks (Monday to Sunday) and
              months cover the chosen dates: choose This year to see all of them. A visit is one browser tab, from opening until it closes or sends nothing for 30
              minutes.
            </CardDescription>
            <CardAction>
              <Button variant="ghost" size="sm" onClick={() => setOpen(null)}>Close</Button>
            </CardAction>
          </CardHeader>
          <CardContent className="space-y-6">
            {!detail && <div className="text-sm text-muted-foreground">Loading…</div>}
            {detail && (
              <>
                <div>
                  <div className="mb-2 text-sm font-semibold">Each month</div>
                  <PeriodTable rows={detail.months} empty="No time in these dates." />
                </div>

                <div>
                  <div className="mb-2 text-sm font-semibold">Each week</div>
                  <PeriodTable rows={detail.weeks} empty="No time in these dates." />
                </div>

                <div>
                  <div className="mb-2 text-sm font-semibold">Each day (click a day for its timeline)</div>
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Day</TableHead>
                          <TableHead className="text-right">Time spent</TableHead>
                          <TableHead className="text-right">Open</TableHead>
                          <TableHead className="text-right">Not in use</TableHead>
                          <TableHead className="text-right">Switches</TableHead>
                          <TableHead className="text-right">Clicks</TableHead>
                          <TableHead className="text-right">Scrolls</TableHead>
                          <TableHead className="text-right">Pages</TableHead>
                          <TableHead>First</TableHead>
                          <TableHead>Last</TableHead>
                          <TableHead className="text-right">Visits</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {detail.days.map((d) => (
                          <TableRow key={d.day} className={`cursor-pointer ${day === d.day ? 'bg-muted' : ''}`} onClick={() => { setTimeline(null); setDay(d.day); }}>
                            <TableCell className="whitespace-nowrap">{dayText(d.day)}</TableCell>
                            <TableCell className="text-right font-semibold tabular-nums">{fmtDuration(d.active_ms)}</TableCell>
                            <TableCell className="text-right tabular-nums">{fmtDuration(d.open_ms)}</TableCell>
                            <TableCell className="text-right tabular-nums text-amber-700 dark:text-amber-400">{fmtDuration(d.away_ms)}</TableCell>
                            <TableCell className="text-right tabular-nums">{n(d.switches)}</TableCell>
                            <TableCell className="text-right tabular-nums">{n(d.clicks)}</TableCell>
                            <TableCell className="text-right tabular-nums">{n(d.scrolls)}</TableCell>
                            <TableCell className="text-right tabular-nums">{n(d.views)}</TableCell>
                            <TableCell className="tabular-nums">{clock(d.first_at)}</TableCell>
                            <TableCell className="tabular-nums">{clock(d.last_at)}</TableCell>
                            <TableCell className="text-right tabular-nums">{d.sessions}</TableCell>
                          </TableRow>
                        ))}
                        {!detail.days.length && (
                          <TableRow>
                            <TableCell colSpan={11} className="text-sm text-muted-foreground">No time in these dates.</TableCell>
                          </TableRow>
                        )}
                      </TableBody>
                    </Table>
                  </div>
                </div>

                <div className="grid gap-6 lg:grid-cols-2">
                  <div>
                    <div className="mb-2 text-sm font-semibold">Timeline{day ? `: ${dayText(day)}` : ''}</div>
                    {!day && <div className="text-sm text-muted-foreground">Pick a day above.</div>}
                    {day && !timeline && <div className="text-sm text-muted-foreground">Loading…</div>}
                    {timeline && (
                      <ol className="max-h-[32rem] space-y-1.5 overflow-y-auto pr-2 text-sm">
                        {timeline.events.map((e, i) => (
                          <li key={i} className="flex gap-2">
                            <span className="w-24 shrink-0 whitespace-nowrap tabular-nums text-muted-foreground">{clock(e.at, true)}</span>
                            <span className={`mt-1.5 size-2 shrink-0 rounded-full ${KIND_STYLE[e.kind] || 'bg-muted-foreground'}`} />
                            <span>{describeEvent(e, label)}</span>
                          </li>
                        ))}
                        {!timeline.events.length && <li className="text-muted-foreground">Nothing that day.</li>}
                      </ol>
                    )}
                  </div>
                  <div>
                    <div className="mb-2 text-sm font-semibold">By page</div>
                    <div className="space-y-2">
                      {detail.pages.map((p) => (
                        <div key={p.page} className="text-sm">
                          <div className="flex justify-between gap-2">
                            <span>{label(p.page)}</span>
                            <span className="tabular-nums text-muted-foreground">{fmtDuration(p.active_ms)}</span>
                          </div>
                          <div className="h-1.5 rounded bg-muted">
                            <div className="h-1.5 rounded bg-primary" style={{ width: `${(p.active_ms / pageMax) * 100}%` }} />
                          </div>
                          <div className="text-xs text-muted-foreground">
                            opened {n(p.views)}× · {n(p.clicks)} clicks · {n(p.scrolls)} scrolls
                          </div>
                        </div>
                      ))}
                      {!detail.pages.length && <div className="text-sm text-muted-foreground">No pages yet.</div>}
                    </div>
                  </div>
                </div>

                <div>
                  <div className="mb-2 text-sm font-semibold">Visits{detail.sessions.length >= 500 ? ' (latest 500)' : ''}</div>
                  <div className="max-h-96 overflow-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Started</TableHead>
                          <TableHead>Last seen</TableHead>
                          <TableHead>Device</TableHead>
                          <TableHead className="text-right">Time spent</TableHead>
                          <TableHead className="text-right">Idle on screen</TableHead>
                          <TableHead className="text-right">In another tab / app</TableHead>
                          <TableHead className="text-right">Switches</TableHead>
                          <TableHead className="text-right">Clicks</TableHead>
                          <TableHead className="text-right">Scrolls</TableHead>
                          <TableHead className="text-right">Pages</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {detail.sessions.map((s) => (
                            <TableRow key={s.id}>
                              <TableCell className="whitespace-nowrap text-xs">{when(s.started_at)}</TableCell>
                              <TableCell className="whitespace-nowrap text-xs" title={`Open for ${fmtDuration(s.span_ms)}`}>{clock(s.last_at)}</TableCell>
                              <TableCell className="whitespace-nowrap text-xs">{s.device || '—'}</TableCell>
                              <TableCell className="text-right font-semibold tabular-nums">{fmtDuration(s.active_ms)}</TableCell>
                              <TableCell className="text-right tabular-nums">{fmtDuration(s.idle_ms)}</TableCell>
                              <TableCell className="text-right tabular-nums text-amber-700 dark:text-amber-400">{fmtDuration(s.background_ms)}</TableCell>
                              <TableCell className="text-right tabular-nums">{n(s.switches)}</TableCell>
                              <TableCell className="text-right tabular-nums">{n(s.clicks)}</TableCell>
                              <TableCell className="text-right tabular-nums">{n(s.scrolls)}</TableCell>
                              <TableCell className="text-right tabular-nums">{n(s.views)}</TableCell>
                            </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
