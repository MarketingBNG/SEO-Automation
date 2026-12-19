'use client';

// SEO Lab: run the approved strategy's priority keywords (the same ~15-30 the blog pipeline works
// on) through the in-house SERPHouse clone (rank + SERP) and Surfer clone (terms), then build a
// blog prompt per keyword.
// The clones are called as-is through /api/seolab/*; their caps and pacing are never touched.
// The Google guard allows 40 searches a day, so big lists stop when the budget runs out and can
// be continued the next day (already-fetched rows are kept on screen).
import { useRef, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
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

const capHit = (e?: string) => !!e && /cap of|paused/i.test(e);

export default function SeoLabTab() {
  const [keywords, setKeywords] = useState<string[]>([]);
  const [ranks, setRanks] = useState<Record<string, RankRow>>({});
  const [serps, setSerps] = useState<Record<string, SerpDetail | null>>({});
  const [terms, setTerms] = useState<Record<string, TermsRow>>({});
  const [running, setRunning] = useState<'' | 'rank' | 'terms'>('');
  const [progress, setProgress] = useState('');
  const [guard, setGuard] = useState<GuardUsage | null>(null);
  const [prompts, setPrompts] = useState<{ keyword: string; text: string }[]>([]);
  const [view, setView] = useState<Record<string, '' | 'coverage' | 'serp'>>({});
  const [showTable, setShowTable] = useState(false);
  const stop = useRef(false);

  // One click does everything: load the approved strategy's priority keywords (no credits),
  // then SERPHouse clone (rank + SERP) -> Surfer clone (terms) -> one prompt per keyword.
  // Local maps are kept alongside React state so the later phases see the fresh data.
  async function runAll() {
    stop.current = false;
    const rankMap: Record<string, RankRow> = { ...ranks };
    const termsMap: Record<string, TermsRow> = { ...terms };

    setRunning('rank');
    setProgress('Loading the approved strategy priority keywords…');
    let list = keywords;
    try {
      const r = await fetch('/api/seolab/keywords');
      const j = await r.json();
      if (!r.ok || j.error) { setProgress(`Keywords: ${j.error || r.statusText}`); setRunning(''); return; }
      list = j.keywords || [];
      setKeywords(list);
      setPrompts([]);
      setProgress(`${list.length} priority keyword(s) loaded from the approved strategy.`);
    } catch (e: any) {
      setProgress(`Keywords: ${String(e?.message || e)}`);
      setRunning('');
      return;
    }

    let done = 0;
    for (const kw of list) {
      if (stop.current) break;
      if (rankMap[kw] && !rankMap[kw].error) { done++; continue; } // already fetched, never pay twice
      setProgress(`Step 1/3 SERPHouse clone: "${kw}" (${done + 1}/${list.length})… Google gap is 45-120s, so this is slow by design.`);
      try {
        const r = await fetch(`/api/seolab/rank?keyword=${encodeURIComponent(kw)}`);
        const j = await r.json();
        if (j.usage) setGuard(j.usage);
        if (j.serp) setSerps((p) => ({ ...p, [kw]: j.serp }));
        const row: RankRow = j.row ?? { keyword: kw, engine: 'google', position: null, url: null, checked: 0, error: j.error || 'no row' };
        rankMap[kw] = row;
        setRanks((p) => ({ ...p, [kw]: row }));
        if (capHit(row.error) || capHit(j.error)) { setProgress(`Google budget used up during rank; moving on with what is fetched (${done}/${list.length} ranked).`); break; }
      } catch (e: any) {
        const row: RankRow = { keyword: kw, engine: 'google', position: null, url: null, checked: 0, error: String(e?.message || e) };
        rankMap[kw] = row;
        setRanks((p) => ({ ...p, [kw]: row }));
      }
      done++;
    }

    if (!stop.current) {
      setRunning('terms');
      let tDone = 0;
      for (const kw of list) {
        if (stop.current) break;
        if (termsMap[kw] && !termsMap[kw].error) { tDone++; continue; }
        setProgress(`Step 2/3 Surfer clone: "${kw}" (${tDone + 1}/${list.length})… reads the top ranking pages, takes a minute per keyword.`);
        try {
          const r = await fetch(`/api/seolab/terms?keyword=${encodeURIComponent(kw)}`);
          const j = await r.json();
          if (j.usage) setGuard(j.usage);
          const row: TermsRow = { keyword: kw, terms: j.terms, pages: j.pages, error: j.error };
          termsMap[kw] = row;
          setTerms((p) => ({ ...p, [kw]: row }));
          if (capHit(j.error)) { setProgress(`Search budget used up during terms; moving on with what is fetched (${tDone}/${list.length} done).`); break; }
        } catch (e: any) {
          const row: TermsRow = { keyword: kw, error: String(e?.message || e) };
          termsMap[kw] = row;
          setTerms((p) => ({ ...p, [kw]: row }));
        }
        tDone++;
      }
    }

    setProgress('Step 3/3: building one prompt per keyword…');
    buildPromptFrom(rankMap, termsMap, list);
    setProgress(stop.current ? 'Stopped. Prompts built from the data fetched so far; keywords with missing data are marked incomplete.' : 'Done: rank, terms and prompts. Keywords the budget could not cover are marked incomplete and finish on the next run.');
    setRunning('');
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

  const g = guard?.google;
  const rankDone = Object.values(ranks).filter((r) => !r.error).length;
  const termsDone = Object.values(terms).filter((t) => !t.error).length;

  return (
    <div className="space-y-4 p-4 md:p-6">
      <Card>
        <CardHeader>
          <CardTitle>SEO Lab</CardTitle>
          <CardDescription>
            One click: the approved Monthly Strategy&apos;s priority keywords (the same ones the blog pipeline works on) go through the
            in-house SERPHouse clone (Google rank + full SERP, top 30, India) and Surfer clone (terms from the top-ranking pages),
            and end as one copy-ready blog prompt per keyword. No paid API is called here.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {keywords.length > 0 && <Badge variant="secondary">{keywords.length} keywords</Badge>}
            {g && <Badge variant={g.usedToday >= g.cap ? 'destructive' : 'outline'}>Google today: {g.usedToday}/{g.cap}</Badge>}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button disabled={!!running} onClick={runAll}>
              {running === 'rank' ? 'Step 1/3: SE Ranking keywords + rank…' : running === 'terms' ? 'Step 2/3: terms from top pages…' : 'Build prompts'}
            </Button>
            {running && <Button variant="outline" onClick={() => { stop.current = true; }}>Stop</Button>}
            {(rankDone > 0 || termsDone > 0) && (
              <Button variant="outline" onClick={() => setShowTable((v) => !v)}>
                {showTable ? 'Hide SERP data' : 'SERP data'}
              </Button>
            )}
          </div>
          {progress && <p className="text-sm text-muted-foreground">{progress}</p>}
          <p className="text-xs text-muted-foreground">
            The Google guard allows 40 searches a day with 45-120s gaps; a long list pauses at the cap and continues tomorrow
            (finished keywords are kept and never re-fetched). A &quot;not found&quot; is confirmed with a second fresh fetch, which also costs budget.
          </p>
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
                      <TableCell className="font-medium">{kw}</TableCell>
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
          <CardHeader>
            <CardTitle className="text-base">Blog prompts ({prompts.length})</CardTitle>
            <CardDescription>One prompt per keyword, ready to paste into the writer. Built only from the clone data above; no AI credits were used to make them.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <Button variant="outline" onClick={() => navigator.clipboard.writeText(prompts.map((p) => p.text).join('\n\n---\n\n'))}>Copy all</Button>
            {prompts.map((p) => {
              const r = ranks[p.keyword];
              const t = terms[p.keyword];
              const v = view[p.keyword] || '';
              // AI priority: the terms the top pages lean on hardest first (highest minimum mentions, then widest allowed use).
              const prioritized = [...(t?.terms || [])].sort((a, b) => (b.target_range?.min ?? 0) - (a.target_range?.min ?? 0) || (b.target_range?.max ?? 0) - (a.target_range?.max ?? 0));
              return (
                <details key={p.keyword} className="rounded border p-2">
                  <summary className="cursor-pointer text-sm font-medium">{p.keyword}</summary>
                  <div className="mt-2 space-y-2">
                    <Textarea value={p.text} readOnly rows={10} className="font-mono text-xs" />
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="outline" onClick={() => navigator.clipboard.writeText(p.text)}>Copy prompt</Button>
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
