'use client';

// SEO Lab: the monthly strategy, built like production's (lib/seolab/strategy/prompt.ts): the same data (SE Ranking,
// Search Console, GA4 real; Google results and terms from the SERPHouse and Surfer clones) and the same Claude call,
// which turns it into the plan, checked with production's checks. The plan is kept in data/seolab/strategy/, never in
// production's strategy tables. The lab's blog prompts can then use this plan's keywords instead of the approved one's.
import { useEffect, useRef, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { StatusDot, StatusTag, type Tone } from '@/components/shared/status-dot';
import { useRole } from '@/hooks/use-role';

type Job = { running: boolean; stage: string; pct: number; startedAt: string | null; finishedAt: string | null; error: string | null };
type Latest = {
  builtAt: string;
  period: string;
  costUsd?: number;
  model?: string;
  missing: string[];
  sources: {
    seRanking: { rankings: number; aiVisibility: boolean; backlinkGap: number };
    searchConsole: { ok: boolean; error: string | null };
    ga4: { ok: boolean; error: string | null };
    serpClone: { fromSaved: number; searched: number; failed: number; errors: string[] };
    competitors: string[];
  };
  plan?: { keywords?: { keyword: string }[]; blogPlan?: { calendar?: { title: string; mainKeyword: string; publishDate?: string }[] }; summary?: { focus?: string } };
  validation?: { errors: string[]; warnings: string[] };
};

async function call(url: string, init?: RequestInit) {
  const res = await fetch(url, { cache: 'no-store', ...init });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body?.error) throw new Error(typeof body?.error === 'string' ? body.error : `Request failed (HTTP ${res.status}).`);
  return body;
}

// Status of each data source, read from what the build saved (never set by hand).
type SourceView = { key: string; name: string; kind: string; tone: Tone; label: string; line: string; detail?: string };

// A short, plain reason for a source that could not be read; the full message goes under Details.
function shortReason(error: string | null) {
  const e = String(error || '');
  if (/GOOGLE_SERVICE_ACCOUNT_KEY/i.test(e)) return 'Not connected: Google service account key is missing';
  if (/GA4_PROPERTY_ID/i.test(e)) return 'Not connected: GA4 property ID is missing';
  if (/GSC_SITE_URL/i.test(e)) return 'Not connected: Search Console site is missing';
  if (/is not set|not set up|not configured|missing/i.test(e)) return 'Not connected: a setting is missing';
  return e ? 'Could not be read' : 'Not read';
}

export function sourceViews(s: Latest['sources']): SourceView[] {
  const se = s.seRanking;
  const seParts = [se.rankings > 0, se.aiVisibility, se.backlinkGap > 0];
  const seOk = seParts.filter(Boolean).length;
  const g = s.serpClone;
  const got = g.fromSaved + g.searched;
  const capped = g.errors.some((e) => /BUDGET_EXCEEDED|cap of|cap reached|daily data cap/i.test(e));
  const gTone: Tone = got === 0 ? 'red' : g.failed > 0 ? 'yellow' : 'green';
  const real = (key: string, name: string, r: { ok: boolean; error: string | null }): SourceView => ({
    key,
    name,
    kind: 'real',
    tone: r.ok ? 'green' : 'red',
    label: r.ok ? 'Available' : 'Not available',
    line: r.ok ? 'Read' : shortReason(r.error),
    detail: r.ok ? undefined : r.error || undefined,
  });
  return [
    {
      key: 'se',
      name: 'SE Ranking',
      kind: 'real',
      tone: seOk === 3 ? 'green' : seOk === 0 ? 'red' : 'yellow',
      label: seOk === 3 ? 'Available' : seOk === 0 ? 'Not available' : 'Partial',
      line: `${se.rankings} tracked keywords · AI visibility ${se.aiVisibility ? 'read' : 'missing'} · backlink gap ${se.backlinkGap > 0 ? se.backlinkGap : 'missing'}`,
    },
    {
      key: 'serp',
      name: 'Google results',
      kind: 'SERPHouse clone',
      tone: gTone,
      label: gTone === 'green' ? 'Available' : gTone === 'red' ? 'Not available' : 'Partial',
      line: `${g.fromSaved} from saved checks · ${g.searched} searched via Webshare · ${g.failed} missing${capped ? ' · daily cap reached' : ''}`,
      detail: g.errors.length ? g.errors.join('\n') : undefined,
    },
    real('gsc', 'Search Console', s.searchConsole),
    real('ga4', 'GA4', s.ga4),
  ];
}

const when = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) + ' IST' : '');

export function LabStrategyCard({ source, onSource }: { source: 'approved' | 'lab'; onSource: (s: 'approved' | 'lab') => void }) {
  const [job, setJob] = useState<Job | null>(null);
  const [latest, setLatest] = useState<Latest | null>(null);
  const who = useRole();
  const isAdmin = who.role === 'admin';
  const [note, setNote] = useState('');
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const load = async () => {
    try {
      const j = await call('/api/seolab/strategy');
      setJob(j.job);
      setLatest(j.latest);
      return j.job as Job;
    } catch (e: any) {
      setNote(String(e?.message || e));
      return null;
    }
  };

  const poll = () => {
    if (timer.current) return;
    timer.current = setInterval(async () => {
      const j = await load();
      if (j && !j.running && timer.current) {
        clearInterval(timer.current);
        timer.current = null;
        if (j.error) setNote(j.error === 'Stopped' ? 'Stopped.' : `Build failed: ${j.error}`);
      }
    }, 3000);
  };

  useEffect(() => {
    load().then((j) => j?.running && poll());
    return () => { if (timer.current) clearInterval(timer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const build = async () => {
    setNote('');
    try {
      const j = await call('/api/seolab/strategy', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      setJob(j.job);
      poll();
    } catch (e: any) {
      setNote(String(e?.message || e));
    }
  };

  const stopBuild = async () => {
    try {
      await call('/api/seolab/strategy', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stop: true }) });
    } catch (e: any) {
      setNote(String(e?.message || e));
    }
  };

  const running = !!job?.running;
  const s = latest?.sources;
  const views = s ? sourceViews(s) : [];
  const cal = latest?.plan?.blogPlan?.calendar || [];
  const kws = latest?.plan?.keywords || [];

  return (
    <Card>
      <CardHeader className="space-y-1">
        <CardTitle className="text-base">Monthly strategy (lab)</CardTitle>
        <CardDescription>
          Built the way production builds its strategy, in parallel and without touching it: the same data and the same Claude call.
          Only Google results and terms come from the SERPHouse and Surfer clones instead of SERPHouse and Surfer.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && <Button disabled={running} onClick={build}>{running ? 'Building…' : latest?.plan ? 'Build again' : 'Build strategy'}</Button>}
          {isAdmin && running && <Button variant="outline" onClick={stopBuild}>Stop</Button>}
          {running ? (
            <StatusTag tone="yellow" pulse>Building</StatusTag>
          ) : latest?.plan ? (
            <StatusTag tone="green">Strategy ready</StatusTag>
          ) : (
            <span className="text-xs text-muted-foreground">Not built yet</span>
          )}
        </div>

        {running && (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium">{job?.stage}</span>
              <span className="text-muted-foreground">{job?.pct}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={job?.pct || 0} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full rounded-full bg-amber-500 transition-all" style={{ width: `${job?.pct || 0}%` }} />
            </div>
            <p className="text-xs text-muted-foreground">A long run, like production&apos;s: the data step, then Claude&apos;s research with web search. You can leave this page; the build carries on.</p>
          </div>
        )}
        {note && <p className="text-muted-foreground" role="status">{note}</p>}

        {latest && s && (
          <>
            <p className="text-xs text-muted-foreground">
              {latest.period} · built {when(latest.builtAt)}{isAdmin && typeof latest.costUsd === 'number' ? ` · API cost $${latest.costUsd.toFixed(2)}` : ''}
            </p>
            {/* Source status boxes: for the admin only */}
            {isAdmin && <div className="grid gap-3 md:grid-cols-2">
              {views.map((v) => (
                <div key={v.key} className="min-w-0 space-y-1 rounded-lg border p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-baseline gap-2">
                      <span className="font-semibold">{v.name}</span>
                      <span className="text-xs text-muted-foreground">{v.kind}</span>
                    </div>
                    <StatusTag tone={v.tone}>{v.label}</StatusTag>
                  </div>
                  <p className="text-muted-foreground [overflow-wrap:anywhere]">{v.line}</p>
                  {v.detail && (
                    <details className="text-xs text-muted-foreground">
                      <summary className="cursor-pointer">Details</summary>
                      <p className="mt-1 whitespace-pre-line [overflow-wrap:anywhere]">{v.detail}</p>
                    </details>
                  )}
                </div>
              ))}
            </div>}
            {/* What the build could not get: for the admin only */}
            {!isAdmin ? null : latest.missing.length > 0 ? (
              <details className="text-xs text-muted-foreground">
                <summary className="cursor-pointer font-medium text-foreground">
                  <span className="inline-flex items-center gap-1.5 align-middle"><StatusDot tone="red" />Data missing in this build ({latest.missing.length})</span>
                </summary>
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  {latest.missing.map((m) => (
                    <li key={m} className="[overflow-wrap:anywhere]">{m}</li>
                  ))}
                </ul>
              </details>
            ) : (
              <StatusTag tone="green">Nothing missing in this build</StatusTag>
            )}
          </>
        )}

        {isAdmin && latest && !latest.plan && !running && (
          <p className="text-xs text-muted-foreground">The saved build is from the earlier prompt-only version and has no plan. Press Build strategy to make the plan.</p>
        )}

        {latest?.plan && (
          <div className="space-y-3 rounded-lg border p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="font-medium">Lab plan: {kws.length} keywords, {cal.length} blogs</p>
              <span className="text-xs text-muted-foreground">built {when(latest.builtAt)}</span>
            </div>
            {latest.plan.summary?.focus && <p className="text-muted-foreground">{latest.plan.summary.focus}</p>}
            {latest.validation && (latest.validation.errors.length > 0 || latest.validation.warnings.length > 0) && (
              <details className="text-xs">
                <summary className="cursor-pointer font-medium">
                  Checks: {latest.validation.errors.length} error(s), {latest.validation.warnings.length} warning(s)
                </summary>
                <ul className="mt-1 list-disc space-y-0.5 pl-4">
                  {latest.validation.errors.map((e) => <li key={e} className="text-destructive">{e}</li>)}
                  {latest.validation.warnings.map((w) => <li key={w} className="text-muted-foreground">{w}</li>)}
                </ul>
              </details>
            )}
            {cal.length > 0 && (
              <details className="text-xs">
                <summary className="cursor-pointer font-medium">Blog calendar ({cal.length})</summary>
                <ul className="mt-1 space-y-0.5">
                  {cal.map((b, i) => (
                    <li key={`${b.mainKeyword}-${i}`}>
                      <span className="text-muted-foreground">{b.publishDate ? b.publishDate.slice(0, 10) : '—'}</span> · {b.title} <span className="text-muted-foreground">({b.mainKeyword})</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {isAdmin && <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium">Blog prompts use keywords from:</span>
              <Button size="sm" variant={source === 'approved' ? 'default' : 'outline'} onClick={() => onSource('approved')}>Approved strategy</Button>
              <Button size="sm" variant={source === 'lab' ? 'default' : 'outline'} onClick={() => onSource('lab')}>Lab strategy</Button>
            </div>}
          </div>
        )}

        {isAdmin && <LabRefreshCheck />}
      </CardContent>
    </Card>
  );
}

// ---------- Admin only: production's "Update strategy", as a check (lib/seolab/strategy/refresh.ts) ----------
type Refresh = {
  checkedAt: string;
  strategy: { id: number; period: string; version: number } | null;
  changes: string[];
  notes: string[];
  competitors: { domains: string[]; source: string; fromGoogle?: { domain: string; top5Appearances: number }[] };
  newBacklinkSites: string[];
  google: { saved: number; live: number; missing: number; errors: string[] };
};

function LabRefreshCheck() {
  const [job, setJob] = useState<Job | null>(null);
  const [r, setR] = useState<Refresh | null>(null);
  const [note, setNote] = useState('');
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const load = async () => {
    try {
      const j = await call('/api/seolab/strategy/refresh');
      setJob(j.job);
      setR(j.latest);
      return j.job as Job;
    } catch (e: any) {
      setNote(String(e?.message || e));
      return null;
    }
  };
  const poll = () => {
    if (timer.current) return;
    timer.current = setInterval(async () => {
      const j = await load();
      if (j && !j.running && timer.current) {
        clearInterval(timer.current);
        timer.current = null;
        if (j.error) setNote(`Check failed: ${j.error}`);
      }
    }, 3000);
  };
  useEffect(() => {
    call('/api/seolab/strategy/refresh')
      .then((j) => {
        setJob(j.job);
        setR(j.latest);
        if (j.job?.running) poll();
      })
      .catch((e) => setNote(String(e?.message || e)));
    return () => { if (timer.current) clearInterval(timer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const start = async () => {
    setNote('');
    try {
      const j = await call('/api/seolab/strategy/refresh', { method: 'POST' });
      setJob(j.job);
      poll();
    } catch (e: any) {
      setNote(String(e?.message || e));
    }
  };

  const running = !!job?.running;
  return (
    <div className="space-y-2 border-t pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-medium">Update strategy check</p>
          <p className="text-xs text-muted-foreground">
            What production&apos;s Update strategy would change in the approved strategy: new competitors and backlink sites,
            automation, safeguards and a newer crawl. Nothing is changed and no AI is used.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {running && <StatusTag tone="yellow" pulse>{job?.stage || 'Checking'}</StatusTag>}
          <Button size="sm" variant="outline" disabled={running} onClick={start}>{running ? 'Checking…' : r ? 'Check again' : 'Run check'}</Button>
        </div>
      </div>
      {note && <p className="text-xs text-red-700 [overflow-wrap:anywhere] dark:text-red-400">{note}</p>}
      {r && (
        <div className="space-y-2 text-xs">
          <p className="text-muted-foreground">
            {r.strategy ? `Strategy #${r.strategy.id} (${r.strategy.period}, version ${r.strategy.version})` : 'No approved strategy'} · checked {when(r.checkedAt)}
            {r.google.saved + r.google.live + r.google.missing > 0 && ` · Google: ${r.google.saved} saved, ${r.google.live} searched, ${r.google.missing} missing`}
          </p>
          {r.changes.length > 0 ? (
            <ul className="list-disc space-y-1 pl-5">
              {r.changes.map((c) => <li key={c} className="[overflow-wrap:anywhere]">{c}</li>)}
            </ul>
          ) : (
            <StatusTag tone="green">Nothing to update</StatusTag>
          )}
          {r.newBacklinkSites.length > 0 && (
            <details>
              <summary className="cursor-pointer">New backlink sites ({r.newBacklinkSites.length})</summary>
              <p className="mt-1 text-muted-foreground [overflow-wrap:anywhere]">{r.newBacklinkSites.join(', ')}</p>
            </details>
          )}
          {r.competitors.domains.length > 0 && (
            <p className="text-muted-foreground [overflow-wrap:anywhere]">Competitors ({r.competitors.source}): {r.competitors.domains.join(', ')}</p>
          )}
          {r.notes.length > 0 && (
            <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
              {r.notes.map((n) => <li key={n} className="[overflow-wrap:anywhere]">{n}</li>)}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
