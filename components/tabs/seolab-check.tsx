'use client';

// SEO Lab: check a blog written in Claude.ai from a lab prompt (POST /api/seolab/check). The same checks production
// runs on its own drafts after writing: content score (Surfer score in production, the clone's terms here), the
// writing rules, the Keywords panel and the plagiarism check. Nothing is saved.
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { StatusTag } from '@/components/shared/status-dot';

type Match = { source: string; share: number; longestRun: number; sample: string };
type KwRow = { keyword?: string; term?: string; status?: string; volume?: number | null; count?: number; note?: string };
type Result = {
  blog: { title: string; metaLength: number; words: number };
  score: { score: number | null; used: string[]; missing: string[]; min: number; terms: number };
  rules: string[];
  keywords: {
    words: number;
    primary: { keyword: string; count: number; densityPct: number; inTitle: boolean; inMeta: boolean; inOpening: boolean; inHeading: boolean; advice: string[] } | null;
    secondary: KwRow[];
    questions: KwRow[];
    related: KwRow[];
    suggestions: string[];
    hasPlan: boolean;
  };
  plagiarism: { ok: boolean; sources: number; googlePages: number; ownPosts: number; matches: Match[]; note?: string; limits: { maxShare: number; maxRun: number } };
  notes: string[];
  ok: boolean;
};

const pct = (n: number) => `${Math.round(n * 100)}%`;

export function BlogCheck({ keyword, keywordPlan }: { keyword: string; keywordPlan?: unknown }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [r, setR] = useState<Result | null>(null);

  async function run() {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/seolab/check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ keyword, text, keywordPlan: keywordPlan ?? null }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error || `HTTP ${res.status}`);
      setR(body);
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setBusy(false);
    }
  }

  const issues = r ? r.rules.length + (r.plagiarism.ok ? 0 : 1) : 0;
  return (
    <div className="space-y-3 rounded-lg border p-3 text-sm">
      <div className="space-y-1">
        <p className="font-medium">Check the written blog</p>
        <p className="text-xs text-muted-foreground">
          Paste Claude.ai&apos;s whole answer (from ===TITLE=== to ===END===), or the blog&apos;s HTML or text. It gets the checks
          production runs before a blog can publish: content score, writing rules, keywords and plagiarism.
        </p>
      </div>
      <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={8} className="text-xs" placeholder="Paste the blog here" aria-label={`Written blog for ${keyword}`} />
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" disabled={busy || !text.trim()} onClick={() => void run()}>
          {busy ? 'Checking…' : r ? 'Check again' : 'Check blog'}
        </Button>
        {busy && <span className="text-xs text-muted-foreground">Reading the top Google pages for the plagiarism check: up to a minute.</span>}
        {r && !busy && (r.ok ? <StatusTag tone="green">Passes the checks</StatusTag> : <StatusTag tone="red">{issues} {issues === 1 ? 'issue' : 'issues'} to fix</StatusTag>)}
      </div>
      {error && <p className="text-sm text-red-700 [overflow-wrap:anywhere] dark:text-red-400">{error}</p>}

      {r && (
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
            {r.blog.title ? `"${r.blog.title}" · ` : 'No title found · '}
            {r.blog.words.toLocaleString()} words · meta {r.blog.metaLength} characters
          </p>

          <Section title="Content score" tag={r.score.score === null ? <span className="text-xs text-muted-foreground">not available</span> : <StatusTag tone={r.score.score >= r.score.min ? 'green' : 'red'}>{r.score.score} / 100</StatusTag>}>
            {r.score.score !== null && (
              <>
                <p className="text-xs text-muted-foreground">
                  Uses {r.score.used.length} of the {r.score.terms} recommended terms; production needs {r.score.min} or more (its Surfer score).
                </p>
                {r.score.missing.length > 0 && <Fold label={`Terms not used (${r.score.missing.length})`} items={r.score.missing} />}
              </>
            )}
          </Section>

          <Section title="Writing rules" tag={r.rules.length ? <StatusTag tone="red">{r.rules.length} to fix</StatusTag> : <StatusTag tone="green">All pass</StatusTag>}>
            {r.rules.length > 0 && (
              <ul className="list-disc space-y-1 pl-5 text-xs">
                {r.rules.map((x) => <li key={x} className="[overflow-wrap:anywhere]">{x}</li>)}
              </ul>
            )}
          </Section>

          <Section title="Plagiarism" tag={r.plagiarism.ok ? <StatusTag tone="green">Original</StatusTag> : <StatusTag tone="red">Copied text found</StatusTag>}>
            <p className="text-xs text-muted-foreground">
              Compared with {r.plagiarism.googlePages} Google result pages and {r.plagiarism.ownPosts} of our published blogs. Fails at {r.plagiarism.limits.maxRun}+ words in a row,
              or over {pct(r.plagiarism.limits.maxShare)} of the blog shared with one page.
            </p>
            {r.plagiarism.note && <p className="text-xs text-muted-foreground">{r.plagiarism.note}</p>}
            {r.plagiarism.matches.length > 0 && (
              <ul className="space-y-1.5 text-xs">
                {r.plagiarism.matches.map((m) => (
                  <li key={m.source} className="[overflow-wrap:anywhere]">
                    <span className="font-medium">{m.longestRun} words in a row · {pct(m.share)}</span> <span className="text-muted-foreground">{m.source}</span>
                    {m.sample && <span className="block text-muted-foreground">&ldquo;{m.sample}&rdquo;</span>}
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section title="Keywords" tag={<span className="text-xs text-muted-foreground">{r.keywords.hasPlan ? 'against the prompt\u2019s keyword plan' : 'no keyword plan'}</span>}>
            {r.keywords.primary && (
              <p className="text-xs [overflow-wrap:anywhere]">
                <span className="font-medium">{r.keywords.primary.keyword}</span>: {r.keywords.primary.count} times, {r.keywords.primary.densityPct}% ·
                {' '}title {r.keywords.primary.inTitle ? 'yes' : 'no'} · meta {r.keywords.primary.inMeta ? 'yes' : 'no'} · first 100 words {r.keywords.primary.inOpening ? 'yes' : 'no'} · H2 {r.keywords.primary.inHeading ? 'yes' : 'no'}
              </p>
            )}
            <KwList label="Secondary" rows={r.keywords.secondary} />
            <KwList label="Questions" rows={r.keywords.questions} />
            <KwList label="Related" rows={r.keywords.related} />
            {[...(r.keywords.primary?.advice || []), ...(r.keywords.suggestions || [])].length > 0 && (
              <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
                {[...(r.keywords.primary?.advice || []), ...(r.keywords.suggestions || [])].map((x) => <li key={x} className="[overflow-wrap:anywhere]">{x}</li>)}
              </ul>
            )}
          </Section>

          {r.notes.length > 0 && (
            <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
              {r.notes.map((x) => <li key={x}>{x}</li>)}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function Section({ title, tag, children }: { title: string; tag: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="space-y-1.5 border-t pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">{title}</p>
        {tag}
      </div>
      {children}
    </div>
  );
}

function Fold({ label, items }: { label: string; items: string[] }) {
  return (
    <details className="text-xs text-muted-foreground">
      <summary className="cursor-pointer">{label}</summary>
      <p className="mt-1 [overflow-wrap:anywhere]">{items.join(', ')}</p>
    </details>
  );
}

function KwList({ label, rows }: { label: string; rows: KwRow[] }) {
  if (!rows?.length) return null;
  const missing = rows.filter((x) => x.status === 'missing');
  return (
    <p className="text-xs [overflow-wrap:anywhere]">
      <span className="font-medium">{label}</span>: {rows.length - missing.length} of {rows.length} used
      {missing.length > 0 && <span className="text-muted-foreground"> · missing: {missing.map((x) => x.keyword || x.term).join(', ')}</span>}
    </p>
  );
}
