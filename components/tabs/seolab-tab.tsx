'use client';

// SEO Lab: run the approved strategy's priority keywords (the same ~15-30 the blog pipeline works
// on) through the in-house SERPHouse clone (rank + SERP) and Surfer clone (terms), then build a
// blog prompt per keyword.
// The clones are called as-is through /api/seolab/*; their caps and pacing are never touched.
// The Google guard allows 40 searches a day, so big lists stop when the budget runs out and can
// be continued the next day (already-fetched rows are kept on screen).
import { useEffect, useRef, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

type RankRow = { keyword: string; engine: string; position: number | null; url: string | null; checked: number; error?: string };
type SerpDetail = {
  organic: { position: number; title: string; url: string; domain: string; snippet: string }[];
  peopleAlsoAsk: { question: string; answer: string }[];
  relatedSearches: string[];
  aiOverview: { text: string; sources: { title: string; url: string }[] } | null;
};
type TermsRow = { keyword: string; terms?: { term: string; target_range?: { min?: number | null; max?: number | null } }[]; pages?: string[]; error?: string };
type GuardUsage = Record<string, { usedToday: number; cap: number; pausedUntil: string | null }>;
type Status = 'idle' | 'running' | 'paused' | 'stopped' | 'done' | 'error';

const capHit = (e?: string) => !!e && /cap of|paused/i.test(e);

export default function SeoLabTab() {
  const [keywords, setKeywords] = useState<string[]>([]);
  const [ranks, setRanks] = useState<Record<string, RankRow>>({});
  const [serps, setSerps] = useState<Record<string, SerpDetail | null>>({});
  const [terms, setTerms] = useState<Record<string, TermsRow>>({});
  const [running, setRunning] = useState<'' | 'rank' | 'terms'>('');
  const [status, setStatus] = useState<Status>('idle');
  const [currentKw, setCurrentKw] = useState('');
  const [stamp, setStamp] = useState('');
  const [progress, setProgress] = useState('');
  const [guard, setGuard] = useState<GuardUsage | null>(null);
  const [prompts, setPrompts] = useState<{ keyword: string; text: string }[]>([]);
  const [view, setView] = useState<Record<string, '' | 'coverage' | 'serp'>>({});
  const [showTable, setShowTable] = useState(false);
  const [query, setQuery] = useState('');
  const [incompleteFirst, setIncompleteFirst] = useState(false);
  const [copied, setCopied] = useState('');
  const stop = useRef(false);

  // Hydration: on mount, repaint instantly from localStorage, then overlay the DB snapshots
  // (authoritative, survive deploys). Fresh in-memory data always wins over hydrated data.
  const SEOLAB_CACHE_KEY = 'seolab_ui_cache_v1';
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const raw = localStorage.getItem(SEOLAB_CACHE_KEY);
        if (raw) {
          const s = JSON.parse(raw);
          if (s.keywords?.length) setKeywords(s.keywords);
          if (s.ranks) setRanks((prev) => ({ ...s.ranks, ...prev }));
          if (s.serps) setSerps((prev) => ({ ...s.serps, ...prev }));
          if (s.terms) setTerms((prev) => ({ ...s.terms, ...prev }));
          if (s.prompts?.length) setPrompts((prev) => (prev.length ? prev : s.prompts));
        }
      } catch {}
      try {
        const r = await fetch('/api/seolab/snapshots', { cache: 'no-store' });
        if (!r.ok || cancelled) return;
        const j = await r.json();
        if (j.ranks) setRanks((prev) => ({ ...j.ranks, ...prev }));
        if (j.serps) setSerps((prev) => ({ ...j.serps, ...prev }));
      } catch {}
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(SEOLAB_CACHE_KEY, JSON.stringify({ keywords, ranks, serps, terms, prompts }));
    } catch {}
  }, [keywords, ranks, serps, terms, prompts]);

  function toast(msg: string) {
    setCopied(msg);
    window.setTimeout(() => setCopied(''), 3000);
  }

  // One click does everything: load the approved strategy's priority keywords (no credits),
  // then SERPHouse clone (rank + SERP) -> Surfer clone (terms) -> one prompt per keyword.
  // Local maps are kept alongside React state so the later phases see the fresh data.
  async function runAll() {
    stop.current = false;
    let capped = false;
    const rankMap: Record<string, RankRow> = { ...ranks };
    const termsMap: Record<string, TermsRow> = { ...terms };

    setStatus('running');
    setStamp(new Date().toLocaleTimeString());
    setRunning('rank');
    setProgress('Loading the approved strategy priority keywords…');
    let list = keywords;
    try {
      const r = await fetch('/api/seolab/keywords');
      const j = await r.json();
      if (!r.ok || j.error) { setProgress(`Keywords: ${j.error || r.statusText}`); setRunning(''); setStatus('error'); setStamp(new Date().toLocaleTimeString()); return; }
      list = j.keywords || [];
      setKeywords(list);
      setPrompts([]);
      setProgress(`${list.length} priority keyword(s) loaded from the approved strategy.`);
    } catch (e: any) {
      setProgress(`Keywords: ${String(e?.message || e)}`);
      setRunning('');
      setStatus('error');
      setStamp(new Date().toLocaleTimeString());
      return;
    }

    // One rank fetch; returns 'cap' when the daily budget is gone (no point retrying today).
    const fetchRank = async (kw: string): Promise<'ok' | 'cap' | 'err'> => {
      try {
        const r = await fetch(`/api/seolab/rank?keyword=${encodeURIComponent(kw)}`);
        const j = await r.json();
        if (j.usage) setGuard(j.usage);
        if (j.serp) setSerps((p) => ({ ...p, [kw]: j.serp }));
        const row: RankRow = j.row ?? { keyword: kw, engine: 'google', position: null, url: null, checked: 0, error: j.error || 'no row' };
        rankMap[kw] = row;
        setRanks((p) => ({ ...p, [kw]: row }));
        if (capHit(row.error) || capHit(j.error)) return 'cap';
        return row.error ? 'err' : 'ok';
      } catch (e: any) {
        const row: RankRow = { keyword: kw, engine: 'google', position: null, url: null, checked: 0, error: String(e?.message || e) };
        rankMap[kw] = row;
        setRanks((p) => ({ ...p, [kw]: row }));
        return 'err';
      }
    };
    // A wait that the Stop button can interrupt.
    const wait = async (ms: number) => {
      const end = Date.now() + ms;
      while (Date.now() < end && !stop.current) await new Promise((r) => setTimeout(r, 1000));
    };

    let done = 0;
    for (const kw of list) {
      if (stop.current) break;
      if (rankMap[kw] && !rankMap[kw].error) { done++; continue; } // already fetched, never pay twice
      setCurrentKw(kw);
      setProgress(`Step 2/4 SERPHouse clone: "${kw}" (${done + 1}/${list.length})… Google gap is 45-120s, so this is slow by design.`);
      const res = await fetchRank(kw);
      if (res === 'cap') { capped = true; setProgress(`Google budget used up during rank; moving on with what is fetched (${done}/${list.length} ranked).`); break; }
      done++;
    }

    // Recovery passes: a keyword that failed mid-run (engine paused / breaker open) is retried in
    // the SAME run, after a wait that lets the engine's own recovery window pass. Same caps, same
    // pacing, same IP - this is patience, not evasion. Two extra passes at most.
    for (let pass = 1; pass <= 2 && !stop.current && !capped; pass++) {
      const missing = list.filter((kw) => !rankMap[kw] || rankMap[kw].error);
      if (!missing.length) break;
      setCurrentKw('');
      setProgress(`Recovery pass ${pass}/2: ${missing.length} keyword(s) failed mid-run; waiting 90s for the engine to recover, then retrying them…`);
      await wait(90_000);
      if (stop.current) break;
      for (const kw of missing) {
        if (stop.current) break;
        setCurrentKw(kw);
        setProgress(`Recovery pass ${pass}/2 SERPHouse clone: "${kw}"…`);
        const res = await fetchRank(kw);
        if (res === 'cap') { capped = true; setProgress('Google budget used up during the recovery pass; the rest finishes on the next run.'); break; }
      }
    }

    if (!stop.current) {
      setRunning('terms');
      let tDone = 0;
      for (const kw of list) {
        if (stop.current) break;
        if (termsMap[kw] && !termsMap[kw].error) { tDone++; continue; }
        setCurrentKw(kw);
        setProgress(`Step 3/4 Surfer clone: "${kw}" (${tDone + 1}/${list.length})… reads the top ranking pages, takes a minute per keyword.`);
        try {
          const r = await fetch(`/api/seolab/terms?keyword=${encodeURIComponent(kw)}`);
          const j = await r.json();
          if (j.usage) setGuard(j.usage);
          const row: TermsRow = { keyword: kw, terms: j.terms, pages: j.pages, error: j.error };
          termsMap[kw] = row;
          setTerms((p) => ({ ...p, [kw]: row }));
          if (capHit(j.error)) { capped = true; setProgress(`Search budget used up during terms; moving on with what is fetched (${tDone}/${list.length} done).`); break; }
        } catch (e: any) {
          const row: TermsRow = { keyword: kw, error: String(e?.message || e) };
          termsMap[kw] = row;
          setTerms((p) => ({ ...p, [kw]: row }));
        }
        tDone++;
      }
    }

    setProgress('Step 4/4: building one prompt per keyword…');
    buildPromptFrom(rankMap, termsMap, list);
    setProgress(stop.current ? 'Stopped. Prompts built from the data fetched so far; keywords with missing data are marked incomplete.' : 'Done: rank, terms and prompts. Keywords the budget could not cover are marked incomplete and finish on the next run.');
    setCurrentKw('');
    setRunning('');
    setStatus(stop.current ? 'stopped' : capped ? 'paused' : 'done');
    setStamp(new Date().toLocaleTimeString());
  }

  function buildPromptFrom(rankMap: Record<string, RankRow>, termsMap: Record<string, TermsRow>, kwList: string[] = keywords) {
    const site = 'usaindiacfo.com';
    const head = [
      `Write one SEO blog post for the keyword below for ${site} (US-India cross-border CFO, tax and compliance services).`,
      `Answer-first opening, clear H2/H3 structure, accurate and specific; never invent a figure, rate, deadline or section number; no em dashes, no AI filler.`,
      `Use the coverage terms naturally; match the search intent the current top pages show, then beat them on accuracy and usefulness.`,
    ].join('\n');
    const list = kwList.map((kw) => {
      const r = rankMap[kw];
      const t = termsMap[kw];
      const lines = [`KEYWORD: ${kw}`];
      if (r && !r.error) lines.push(`- Current Google (India) position for ${site}: ${r.position ?? `not in top ${r.checked || 30}`}${r.url ? ` (${r.url})` : ''}`);
      if (t?.terms?.length) {
        lines.push(`- COVERAGE TERMS from the top-ranking pages (use the ones that fit naturally; a range is min-max mentions, never exceed the max): ${t.terms.slice(0, 40).map((x) => `${x.term}${x.target_range?.min != null ? ` (${x.target_range.min}${x.target_range.max ? `-${x.target_range.max}` : '+'})` : ''}`).join('; ')}`);
      }
      if (t?.pages?.length) lines.push(`- Top-ranking pages to beat on usefulness and specificity: ${t.pages.slice(0, 5).join(' | ')}`);
      const incomplete = !r || !!r.error || !t || !!t.error || !t.terms?.length;
      if (incomplete) lines.push('- NOTE: the SERP data for this keyword is incomplete right now; the automation is still working to improve it. Treat missing rank or coverage terms as unknown, not as zero.');
      return { keyword: kw, text: `${head}\n\n${lines.join('\n')}` };
    });
    setPrompts(list);
  }

  // Per-keyword completeness, reused by the stepper, the list rows and the sort.
  function rowState(kw: string): { complete: boolean; reason: string } {
    const r = ranks[kw];
    const t = terms[kw];
    if (!r || r.error) return { complete: false, reason: 'no SERP' };
    if (!t || t.error || !t.terms?.length) return { complete: false, reason: 'no terms' };
    return { complete: true, reason: '' };
  }

  const g = guard?.google;
  const rankDone = Object.values(ranks).filter((r) => !r.error).length;
  const termsDone = Object.values(terms).filter((t) => !t.error && t.terms?.length).length;
  const noStrategy = status === 'error' && /no approved/i.test(progress);
  const budgetPct = g ? Math.min(100, Math.round((g.usedToday / g.cap) * 100)) : 0;
  const atCap = !!g && g.usedToday >= g.cap;

  const steps = [
    { label: 'Strategy keywords', count: keywords.length ? `${keywords.length}` : '—', active: running === 'rank' && !currentKw },
    { label: 'SERP clone (rank)', count: keywords.length ? `${rankDone}/${keywords.length}` : '—', active: running === 'rank' && !!currentKw },
    { label: 'Surfer clone (terms)', count: keywords.length ? `${termsDone}/${keywords.length}` : '—', active: running === 'terms' },
    { label: 'Blog prompts', count: prompts.length ? `${prompts.length}` : '—', active: false },
  ];

  const statusMeta: Record<Status, { label: string; cls: string; icon: string }> = {
    idle: { label: 'Idle', cls: 'text-muted-foreground', icon: '○' },
    running: { label: currentKw ? `Running: "${currentKw}"` : 'Running', cls: 'text-foreground', icon: '◌' },
    paused: { label: 'Paused at the daily cap', cls: 'text-amber-700 dark:text-amber-400', icon: '‖' },
    stopped: { label: 'Stopped', cls: 'text-muted-foreground', icon: '■' },
    done: { label: 'Done', cls: 'text-green-700 dark:text-green-400', icon: '✓' },
    error: { label: 'Error', cls: 'text-destructive', icon: '!' },
  };
  const sm = statusMeta[status];

  const visiblePrompts = prompts
    .filter((p) => !query || p.keyword.toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => {
      if (!incompleteFirst) return 0;
      return Number(rowState(a.keyword).complete) - Number(rowState(b.keyword).complete);
    });

  return (
    <div className="mx-auto max-w-[960px] space-y-4 p-4 md:p-6">
      <Card>
        <CardHeader className="space-y-1">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <CardTitle>SEO Lab</CardTitle>
              <CardDescription>
                The approved Monthly Strategy&apos;s priority keywords, turned into one copy-ready blog prompt each. No paid API.
              </CardDescription>
            </div>
            {copied && <Badge variant="secondary" aria-live="polite">{copied}</Badge>}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Pipeline stepper */}
          <ol className="grid grid-cols-2 gap-2 md:grid-cols-4" aria-label="Pipeline">
            {steps.map((s, i) => (
              <li key={s.label} className={`rounded-md border p-2 ${s.active ? 'border-primary bg-primary/5' : 'bg-muted/30'}`}>
                <div className="text-[11px] uppercase tracking-wide text-muted-foreground">Step {i + 1}</div>
                <div className="text-sm font-medium">{s.label}</div>
                <div className={`text-lg font-semibold ${s.active ? 'text-primary' : ''}`}>{s.count}</div>
              </li>
            ))}
          </ol>

          {/* Google budget */}
          {g && (
            <div
              className="space-y-1"
              title="The Google guard allows 40 searches a day with 45-120s gaps; a long list pauses at the cap and continues tomorrow (finished keywords are kept and never re-fetched). A 'not found' is confirmed with a second fresh fetch, which also costs budget."
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium">Google searches today: {g.usedToday} / {g.cap}</span>
                <span className="text-muted-foreground">{g.pausedUntil ? `paused until ${new Date(g.pausedUntil).toLocaleString()}` : 'resets daily ⓘ'}</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded bg-muted" role="progressbar" aria-valuenow={g.usedToday} aria-valuemin={0} aria-valuemax={g.cap}>
                <div className={`h-full ${atCap ? 'bg-amber-500' : 'bg-primary'}`} style={{ width: `${budgetPct}%` }} />
              </div>
            </div>
          )}
          {(atCap || status === 'paused') && (
            <div className="rounded-md border border-amber-300 bg-amber-500/10 p-2 text-sm text-amber-800 dark:border-amber-700 dark:text-amber-300">
              Daily Google budget used up. Finished keywords are kept; the run continues tomorrow from where it stopped.
            </div>
          )}

          {/* Actions + status */}
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={!!running} onClick={runAll}>
              {running === 'rank' ? 'Step 2/4: rank + SERP…' : running === 'terms' ? 'Step 3/4: terms from top pages…' : 'Build prompts'}
            </Button>
            {running && <Button variant="outline" onClick={() => { stop.current = true; }}>Stop</Button>}
            {(rankDone > 0 || termsDone > 0) && (
              <Button variant="ghost" onClick={() => setShowTable((v) => !v)}>
                {showTable ? 'Hide SERP data' : 'View SERP data'}
              </Button>
            )}
          </div>
          <div className={`flex items-center gap-2 text-sm ${sm.cls}`} role="status">
            <span aria-hidden className={status === 'running' ? 'animate-spin inline-block' : ''}>{sm.icon}</span>
            <span className="font-medium">{sm.label}</span>
            {stamp && <span className="text-xs text-muted-foreground">({stamp})</span>}
          </div>
          {progress && !noStrategy && <p className="text-sm text-muted-foreground">{progress}</p>}

          {/* Empty state: no approved strategy */}
          {noStrategy && (
            <div className="rounded-md border border-dashed p-4 text-center text-sm">
              <p className="font-medium">No approved Monthly Strategy yet</p>
              <p className="mt-1 text-muted-foreground">This page runs the strategy&apos;s priority keywords. Approve a Monthly Strategy first, then come back and retry.</p>
              <Button size="sm" variant="outline" className="mt-2" onClick={runAll}>Retry</Button>
            </div>
          )}
          {status === 'error' && !noStrategy && (
            <div className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-2 text-sm">
              <span className="text-destructive">{progress}</span>
              <Button size="sm" variant="outline" onClick={runAll}>Retry</Button>
            </div>
          )}

          {/* Skeleton while the keyword list loads */}
          {status === 'running' && keywords.length === 0 && (
            <div className="space-y-2" aria-hidden>
              <div className="h-4 w-2/3 animate-pulse rounded bg-muted" />
              <div className="h-4 w-1/2 animate-pulse rounded bg-muted" />
              <div className="h-4 w-3/5 animate-pulse rounded bg-muted" />
            </div>
          )}

          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer font-medium text-foreground">How it works</summary>
            <p className="mt-1">
              One click: the priority keywords go through the in-house SERPHouse clone (Google rank + full SERP, top 30, India)
              and Surfer clone (coverage terms from the top-ranking pages), and end as one blog prompt per keyword.
              The Google guard allows 40 searches a day with 45-120s gaps; a long list pauses at the cap and continues tomorrow
              (finished keywords are kept and never re-fetched). A &quot;not found&quot; is confirmed with a second fresh fetch, which also costs budget.
            </p>
          </details>
        </CardContent>
      </Card>

      {keywords.length > 0 && showTable && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">SERP data (full table)</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Keyword</TableHead>
                  <TableHead>Rank (Google IN)</TableHead>
                  <TableHead>Terms</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {keywords.map((kw) => {
                  const r = ranks[kw];
                  const t = terms[kw];
                  return (
                    <TableRow key={kw}>
                      <TableCell className="font-mono text-xs font-medium">{kw}</TableCell>
                      <TableCell>
                        {!r ? '—' : r.error ? <span className="text-destructive text-xs">{r.error}</span> : r.position ? `#${r.position}` : `not in top ${r.checked || 30}`}
                      </TableCell>
                      <TableCell>
                        {!t ? '—' : t.error ? <span className="text-destructive text-xs">{t.error}</span> : `${t.terms?.length ?? 0} terms from ${t.pages?.length ?? 0} pages`}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {prompts.length > 0 && (
        <Card>
          <CardHeader className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base">Blog prompts ({prompts.length})</CardTitle>
                <CardDescription>One prompt per keyword, ready to paste into the writer. Built only from the clone data above; no AI credits used.</CardDescription>
              </div>
              <Button
                variant="outline"
                onClick={() => {
                  navigator.clipboard.writeText(prompts.map((p) => p.text).join('\n\n---\n\n'));
                  toast(`Copied all ${prompts.length} prompts`);
                }}
              >
                Copy all
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter keywords…"
                className="h-8 max-w-[260px] text-sm"
                aria-label="Filter keywords"
              />
              <Button size="sm" variant={incompleteFirst ? 'default' : 'ghost'} onClick={() => setIncompleteFirst((v) => !v)}>
                Incomplete first
              </Button>
              {query && <span className="text-xs text-muted-foreground">{visiblePrompts.length} of {prompts.length} shown</span>}
            </div>
          </CardHeader>
          <CardContent className="space-y-2">
            {visiblePrompts.map((p) => {
              const r = ranks[p.keyword];
              const t = terms[p.keyword];
              const v = view[p.keyword] || '';
              const st = rowState(p.keyword);
              // AI priority: the terms the top pages lean on hardest first (highest minimum mentions, then widest allowed use).
              const prioritized = [...(t?.terms || [])].sort((a, b) => (b.target_range?.min ?? 0) - (a.target_range?.min ?? 0) || (b.target_range?.max ?? 0) - (a.target_range?.max ?? 0));
              return (
                <details key={p.keyword} className="group rounded-md border">
                  <summary className="flex cursor-pointer flex-wrap items-center gap-2 p-2 text-sm [&::-webkit-details-marker]:hidden">
                    <span aria-hidden className="text-muted-foreground transition-transform group-open:rotate-90">▸</span>
                    <span className="font-mono font-medium">{p.keyword}</span>
                    <Badge variant={st.complete ? 'secondary' : 'outline'} className={st.complete ? '' : 'border-amber-400 text-amber-700 dark:text-amber-400'}>
                      {st.complete ? 'Complete' : `Incomplete · ${st.reason}`}
                    </Badge>
                    <span className="text-xs text-muted-foreground">
                      {!r || r.error ? 'rank —' : r.position ? `rank #${r.position}` : `not in top ${r.checked || 30}`}
                    </span>
                    <span className="text-xs text-muted-foreground">{p.text.length.toLocaleString()} chars</span>
                    <span className="ml-auto">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={(e) => { e.preventDefault(); navigator.clipboard.writeText(p.text); toast(`Copied "${p.keyword}"`); }}
                      >
                        Copy
                      </Button>
                    </span>
                  </summary>
                  <div className="space-y-2 border-t p-2">
                    <Textarea value={p.text} readOnly rows={10} className="font-mono text-xs" />
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant={v === 'coverage' ? 'default' : 'secondary'} disabled={!t?.terms?.length} onClick={() => setView((s) => ({ ...s, [p.keyword]: v === 'coverage' ? '' : 'coverage' }))}>
                        AI priority (coverage)
                      </Button>
                      <Button size="sm" variant={v === 'serp' ? 'default' : 'secondary'} onClick={() => setView((s) => ({ ...s, [p.keyword]: v === 'serp' ? '' : 'serp' }))}>
                        Keyword &amp; SERP
                      </Button>
                    </div>
                    {v === 'coverage' && (
                      <div className="rounded border bg-muted/40 p-2 text-xs space-y-1">
                        <p className="font-medium">Coverage priority (what the top-ranking pages use most, highest first):</p>
                        <ol className="list-decimal pl-5 space-y-0.5">
                          {prioritized.slice(0, 40).map((x, i) => (
                            <li key={x.term}>
                              {x.term}
                              {x.target_range?.min != null && <span className="text-muted-foreground"> ({x.target_range.min}{x.target_range.max ? `-${x.target_range.max}` : '+'} mentions)</span>}
                              {i < 10 && <Badge variant="outline" className="ml-2">high</Badge>}
                            </li>
                          ))}
                        </ol>
                      </div>
                    )}
                    {v === 'serp' && (() => {
                      const s = serps[p.keyword];
                      return (
                        <div className="rounded border bg-muted/40 p-2 text-xs space-y-2">
                          <p>
                            <span className="font-medium">{p.keyword}</span>
                            {' — Google (India) rank: '}
                            {!r ? 'not checked yet' : r.error ? r.error : r.position ? `#${r.position}` : `not in top ${r.checked || 30}`}
                            {r?.url ? <span className="text-muted-foreground break-all"> ({r.url})</span> : null}
                          </p>
                          {!s && <p className="text-muted-foreground">SERP detail not fetched yet; it arrives with the next rank check of this keyword.</p>}
                          {s && (
                            <>
                              <details className="rounded border bg-background p-2">
                                <summary className="cursor-pointer font-medium">Top pages ({s.organic.length})</summary>
                                <ol className="mt-1 list-decimal pl-5 space-y-1">
                                  {s.organic.map((o) => (
                                    <li key={o.position}>
                                      <span className="font-medium">{o.title || o.domain}</span>
                                      <span className="text-muted-foreground"> — {o.domain}</span>
                                      <div className="break-all text-muted-foreground">{o.url}</div>
                                      {o.snippet && <div>{o.snippet}</div>}
                                    </li>
                                  ))}
                                </ol>
                              </details>
                              <details className="rounded border bg-background p-2">
                                <summary className="cursor-pointer font-medium">People also ask ({s.peopleAlsoAsk.length})</summary>
                                {s.peopleAlsoAsk.length ? (
                                  <ul className="mt-1 list-disc pl-5 space-y-1">
                                    {s.peopleAlsoAsk.map((q) => (
                                      <li key={q.question}>
                                        <span className="font-medium">{q.question}</span>
                                        {q.answer && <div className="text-muted-foreground">{q.answer}</div>}
                                      </li>
                                    ))}
                                  </ul>
                                ) : (
                                  <p className="mt-1 text-muted-foreground">No PAA box on this SERP.</p>
                                )}
                              </details>
                              <details className="rounded border bg-background p-2">
                                <summary className="cursor-pointer font-medium">AI Overview {s.aiOverview ? '' : '(none on this SERP)'}</summary>
                                {s.aiOverview ? (
                                  <div className="mt-1 space-y-1">
                                    {s.aiOverview.text && <p>{s.aiOverview.text}</p>}
                                    {s.aiOverview.sources.length > 0 && (
                                      <div>
                                        <p className="font-medium">Cited sources:</p>
                                        <ul className="list-disc pl-5">
                                          {s.aiOverview.sources.map((src) => (
                                            <li key={src.url} className="break-all">{src.title || src.url} <span className="text-muted-foreground">{src.url}</span></li>
                                          ))}
                                        </ul>
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <p className="mt-1 text-muted-foreground">Google showed no AI Overview for this keyword.</p>
                                )}
                              </details>
                              <details className="rounded border bg-background p-2">
                                <summary className="cursor-pointer font-medium">Related searches ({s.relatedSearches.length})</summary>
                                {s.relatedSearches.length ? (
                                  <ul className="mt-1 list-disc pl-5 space-y-0.5">
                                    {s.relatedSearches.map((q) => <li key={q}>{q}</li>)}
                                  </ul>
                                ) : (
                                  <p className="mt-1 text-muted-foreground">None returned.</p>
                                )}
                              </details>
                            </>
                          )}
                          {t?.pages?.length ? (
                            <details className="rounded border bg-background p-2">
                              <summary className="cursor-pointer font-medium">Pages the coverage terms came from ({Math.min(t.pages.length, 5)})</summary>
                              <ol className="mt-1 list-decimal pl-5 space-y-0.5">
                                {t.pages.slice(0, 5).map((u) => (
                                  <li key={u} className="break-all">{u}</li>
                                ))}
                              </ol>
                            </details>
                          ) : null}
                        </div>
                      );
                    })()}
                  </div>
                </details>
              );
            })}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
