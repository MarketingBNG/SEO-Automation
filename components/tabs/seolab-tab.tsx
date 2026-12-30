'use client';

// SEO Lab: run the approved strategy's priority keywords (the same ~15-30 the blog pipeline works
// on) through the in-house SERPHouse clone (rank + SERP) and Surfer clone (terms), then build a
// blog prompt per keyword.
// The clones are called as-is through /api/seolab/*; their caps and pacing are never touched.
// The Google guard allows 1500 searches a day, so big lists stop when the budget runs out and can
// be continued the next day (already-fetched rows are kept on screen).
import { useEffect, useRef, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { LabStrategyCard } from './seolab-strategy';
import { useRole } from '@/hooks/use-role';
import { StatusTag, type Tone } from '@/components/shared/status-dot';
import { StatusBadge } from '@/components/shared/status-badge';
import { narrowCloneTerms, PROMPT_TERMS } from '@/lib/seolab/termSelect';
import { RefreshCw } from 'lucide-react';

type RankRow = { keyword: string; engine: string; position: number | null; url: string | null; checked: number; error?: string };
type SerpDetail = {
  organic: { position: number; title: string; url: string; domain: string; snippet: string; displayUrl?: string }[];
  peopleAlsoAsk: { question: string; answer: string }[];
  relatedSearches: string[];
  aiOverview: { text: string; sources: { title: string; url: string }[] } | null;
};
type TermsRow = { keyword: string; terms?: { term: string; target_range?: { min?: number | null; max?: number | null } }[]; pages?: string[]; error?: string; modelTerms?: any[]; termModel?: string };
type GuardUsage = Record<string, { usedToday: number; cap: number; pausedUntil: string | null }>;
// The lab brief grouped by pillar (lib/seolab/writerPrompt.ts pillarSections).
type LabSections = {
  headline?: {
    primary: string;
    rule: string;
    mustUse: { term: string; titles: number; of: number; inKeyword: boolean }[];
    topTitles: string[];
  };
  seo: {
    primary: string;
    placement: string;
    secondary: { keyword: string; volume: number | null; variants: string[] }[];
    related: string[];
    tracked: { keyword: string; position: number | null }[];
    terms: { term: string; min: number | null; max: number | null }[];
    market: string;
    top: { position: number; title: string; link: string }[];
    ourRank: { us: number | null; india: number | null };
  };
  aeo: {
    faq: { question: string; source: string }[];
    paa: { question: string; markets: string[] }[];
    searched: { question: string; volume: number | null }[];
  };
  geo: {
    overview: { points: string[]; cited: string[]; citesUs: boolean } | null;
    facts: { claim: string; source: string }[];
  };
  sxo: {
    length: { min: number; median: number; max: number; basedOn: string | number } | null;
    cta: { service: string; text: string; url: string };
    internalLinks: { title: string; url: string }[];
    ownPages: { query: string; url: string; position: number; impressions: number }[];
  };
};
type Status = 'idle' | 'running' | 'paused' | 'stopped' | 'done' | 'error';

const capHit = (e?: string) => !!e && /cap of|paused/i.test(e);

// Why a run stopped at a limit, in plain words. The Google counter can read 0 / 1500 while the stop came
// from the Webshare daily data share or a pause after a block, so the one fixed "search budget is used up"
// line misled. '' when the message is not one of these.
const capText = (e?: string) => {
  const s = String(e || '').replace(/^BUDGET_EXCEEDED:\s*/, '');
  if (/Webshare daily data cap/i.test(s)) {
    const m = s.match(/cap of ([\d.]+ MB) reached \(([\d.]+ MB) used today/);
    return `Today's Webshare data share is used up${m ? ` (${m[2]} used of ${m[1]})` : ''}, so no Google search was made. Finished keywords are kept; the rest continue after 5:30 am IST (midnight UTC).`;
  }
  if (/Webshare monthly data cap/i.test(s)) return `This month's Webshare data is used up: ${s}`;
  if (/paused after a block/i.test(s)) return `Google blocked the proxy, so searches are paused for a while (${s}). Finished keywords are kept; press Get keyword data again later.`;
  if (/cap of/i.test(s)) return "Today's Google search cap is used up. Finished keywords are kept; the rest continue on the next run.";
  return '';
};

// A failure the waiting cannot cure: something is missing or not set up, so it will read exactly
// the same in 90 seconds. Recovery passes are for an engine that paused mid-run, not for these.
const settingMissing = (e?: string) => !!e && /PROXY_REQUIRED|is not set|not set up|not configured|missing/i.test(e);
// Google showed captchas to every home IP tried, so that country's searches rest for 10 minutes or more
// (lib/openserp/client.ts). A 90 s recovery wait cannot cure it: asking again only reads "rests until ...".
const restingAfterCaptcha = (e?: string) => !!e && /\brests? until|rest for a while|rests? for a while/i.test(e);

// One reader for every /api/seolab/* call. The lab routes answer JSON, and on failure they answer
// { error: "<message>" } with a plain string. readJsonResponse looks for error.message or message,
// so that string was dropped and every failure reached the UI as a bare "Request failed (HTTP 500)".
// This reads the body once and hands back the status with it, so each caller decides what to do
// and the server's own words survive. Same calls, same routes, same flow as before.
async function labFetch(url: string, init?: RequestInit): Promise<{ ok: boolean; status: number; body: any }> {
  const res = await fetch(url, init);
  const text = await res.text();
  let body: any = {};
  if (text) {
    try { body = JSON.parse(text); }
    catch { throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`); }
  }
  return { ok: res.ok, status: res.status, body };
}

// "Failed to fetch" means the browser lost the connection (server reload, network blip), not that the
// search failed. Such a call is sent again once after 5 s; the server serves it from its cache if the
// first attempt had finished, so nothing is paid twice.
// Waits the run loop makes (the 10 s re-ask, the recovery wait). A browser slows the timers of a page it thinks is
// idle (tab in the background, no mouse or keys for a while) to about once a minute, so the run crept and then
// jumped ahead when the cursor moved. Timers inside a worker are not slowed that way, so the waits run there.
let sleepWorker: Worker | null | undefined;
const sleepWaiting = new Map<number, () => void>();
let sleepSeq = 0;
function bgSleep(ms: number): Promise<void> {
  if (sleepWorker === undefined) {
    try {
      const src = 'onmessage=function(e){setTimeout(function(){postMessage(e.data.id)},e.data.ms)}';
      sleepWorker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
      sleepWorker.onmessage = (e) => { const done = sleepWaiting.get(e.data); sleepWaiting.delete(e.data); done?.(); };
    } catch {
      sleepWorker = null;
    }
  }
  if (!sleepWorker) return new Promise((r) => setTimeout(r, ms));
  const id = ++sleepSeq;
  return new Promise<void>((r) => { sleepWaiting.set(id, r); sleepWorker!.postMessage({ id, ms }); });
}

// A long Google check answers { pending: true } (HTTP 202) while it carries on, and Cloudflare may still cut a slow
// answer (HTTP 524/504/502): the same request is sent again every 10 s, which waits on the same check on the server
// (never a second search), for up to 30 minutes.
async function labFetchRetry(url: string, init?: RequestInit): Promise<{ ok: boolean; status: number; body: any }> {
  const until = Date.now() + 30 * 60_000;
  let lost = 0;
  for (;;) {
    try {
      const r = await labFetch(url, init);
      if (!(r.status === 202 && r.body?.pending) || Date.now() > until) return r;
    } catch (e: any) {
      const msg = String(e?.message || e);
      const gateway = /^HTTP (524|504|502)\b/.test(msg);
      const dropped = e instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(msg);
      if (!(gateway || (dropped && lost++ < 1)) || Date.now() > until) throw e;
    }
    await bgSleep(10_000);
  }
}

// The message to show for a lab response, or '' when it succeeded.
function labError(r: { ok: boolean; status: number; body: any }): string {
  const e = r.body?.error;
  if (r.ok && !e) return '';
  if (typeof e === 'string' && e) return e;
  return e?.message || r.body?.message || `Request failed (HTTP ${r.status}).`;
}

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
  const [capWhy, setCapWhy] = useState(''); // the limit message that paused the last run
  const [extraBusy, setExtraBusy] = useState(false); // the admin's "Add 100 MB for today" call
  const [guard, setGuard] = useState<GuardUsage | null>(null);
  // The keywords of the last run, one row each. Each row's prompt is the lab brief (built on the row's
  // Build prompt button): the one prompt this page makes.
  const [prompts, setPrompts] = useState<{ keyword: string }[]>([]);
  const who = useRole();
  const isAdmin = who.role === 'admin';
  // Per-keyword context from the strategy's blog calendar (planned title, channels, pillar), the same line
  // production's autopilot hands the writer; sent with every prompt of this page.
  const [kwNotes, setKwNotes] = useState<Record<string, string>>({});
  // Keywords whose terms the server already keeps (30 days): complete for everyone, even a browser that never ran.
  const [serverKept, setServerKept] = useState<string[]>([]);
  // Keywords whose Google results the server has saved (rank check): complete without the raw SERP in this browser.
  const [serverSerp, setServerSerp] = useState<string[]>([]);
  // Per-keyword Retry (employees and admin): 'busy' while it runs, else the last message ('' = none).
  const [retrying, setRetrying] = useState<Record<string, string>>({});
  // The admin's refresh button on a volume box: true while that keyword's latest numbers are fetched.
  const [volumeBusy, setVolumeBusy] = useState<Record<string, boolean>>({});
  // Site check (lib/seolab/siteMatch.ts): per keyword, does usaindiacfo.com already cover it (refresh), or does it
  // need a new post with a distinct angle, or a new post. Claude Opus 5.5 decides, once per keyword list.
  const [siteCheck, setSiteCheck] = useState<any>(null);
  // What the strategy itself planned for each keyword (New, or Refresh of a page on the site): from the keyword list.
  const [planMark, setPlanMark] = useState<Record<string, { decision: string; url: string }>>({});
  const [planMetric, setPlanMetric] = useState<Record<string, PlanMetric>>({});
  const [listError, setListError] = useState('');
  // The morning daily run, as the keyword list reports it: for the employee's "Data is coming in" line.
  const [daily, setDaily] = useState<DailyInfo | null>(null);
  const [view, setView] = useState<Record<string, '' | 'coverage' | 'serp' | 'lab' | 'check'>>({});
  // Full-brief lab prompts: production-style writer prompt per keyword, built server-side from
  // SE Ranking (real) + the SERPHouse/Surfer clones. Fetched on demand, one keyword at a time.
  const [labBusy, setLabBusy] = useState<Record<string, boolean>>({});
  const [labPeek, setLabPeek] = useState<Record<string, 'loading' | 'none'>>({});
  // The pillar boxes from data already saved (no search, no paid call), for a keyword with no prompt built yet.
  const [labPreview, setLabPreview] = useState<Record<string, { sections: LabSections; missing: string[]; serpSavedAt: string | null; serpIndiaSavedAt: string | null }>>({});
  const [labPrompts, setLabPrompts] = useState<Record<string, { prompt: string; finalPrompt?: string; info: string; sections?: LabSections; keywordPlan?: unknown; collecting?: boolean }>>({});
  const [showTable, setShowTable] = useState(false);
  const [query, setQuery] = useState('');
  const [incompleteFirst, setIncompleteFirst] = useState(false);
  const [copied, setCopied] = useState('');
  // Where the blog prompts take their keywords from, as the server says: the lab's own monthly strategy, or the
  // approved production strategy until the lab has built one (app/api/seolab/keywords/route.ts).
  const [kwSource, setKwSource] = useState('lab strategy');
  const stop = useRef(false);

  // Hydration: on mount, repaint instantly from localStorage, then overlay the DB snapshots
  // (authoritative, survive deploys). Fresh in-memory data always wins over hydrated data.
  // v2 (30 Dec 2026): terms saved before the trained model (terms cache v11) are not kept, so they are fetched again.
  const SEOLAB_CACHE_KEY = 'seolab_ui_cache_v2';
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
          if (s.prompts?.length) setPrompts((prev) => (prev.length ? prev : s.prompts.map((p: { keyword: string }) => ({ keyword: p.keyword }))));
          if (s.kwNotes) setKwNotes((prev) => (Object.keys(prev).length ? prev : s.kwNotes));
        }
      } catch {}
      try {
        const { ok, body: j } = await labFetch('/api/seolab/snapshots', { cache: 'no-store' });
        if (!ok || cancelled) return;
        if (j.ranks) setRanks((prev) => ({ ...j.ranks, ...prev }));
        if (j.serps) setSerps((prev) => ({ ...j.serps, ...prev }));
      } catch {}
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // While the list comes from a strategy still pending review, coming back to the page checks it again (at most once
  // a minute), so the "pending review" tag goes as soon as the strategy is approved, without a reload. Only the label
  // changes: the approved plan is the same plan, so the list and its data stay as they are.
  useEffect(() => {
    if (!/pending review/i.test(kwSource)) return;
    let last = Date.now();
    const recheck = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < 60_000) return;
      last = Date.now();
      labFetch('/api/seolab/keywords', { cache: 'no-store' })
        .then((r) => { if (r.ok && r.body?.source) setKwSource(String(r.body.source)); })
        .catch(() => {});
    };
    window.addEventListener('focus', recheck);
    document.addEventListener('visibilitychange', recheck);
    return () => { window.removeEventListener('focus', recheck); document.removeEventListener('visibilitychange', recheck); };
  }, [kwSource]);

  // The keyword list loads on its own (one database read, no search), so an employee sees the keywords and
  // their Build prompt buttons without pressing anything. Get keyword data (rank + terms) stays the admin's.
  useEffect(() => {
    let cancelled = false;
    try { localStorage.removeItem('seolab_kw_source'); } catch {}
    labFetch('/api/seolab/keywords', { cache: 'no-store' })
      .then((r) => {
        if (cancelled) return;
        const failed = labError(r);
        if (failed) { setListError(failed); return; }
        const list: string[] = r.body.keywords || [];
        setListError('');
        if (r.body.source) setKwSource(String(r.body.source));
        setKeywords(list);
        if (r.body.notes && typeof r.body.notes === 'object') setKwNotes(r.body.notes);
        setPlanMark(r.body.planMarks && typeof r.body.planMarks === 'object' ? r.body.planMarks : {});
        setPlanMetric(r.body.planMetrics && typeof r.body.planMetrics === 'object' ? r.body.planMetrics : {});
        setServerKept(Array.isArray(r.body.keptTerms) ? r.body.keptTerms : []);
        setServerSerp(Array.isArray(r.body.haveSerp) ? r.body.haveSerp : []);
        setDaily(r.body.daily && typeof r.body.daily === 'object' ? r.body.daily : null);
        setPrompts(list.map((kw) => ({ keyword: kw })));
      })
      .catch((e) => { if (!cancelled) setListError(String(e?.message || e)); });
    return () => { cancelled = true; };
  }, []);

  // While the morning run is fetching data, an employee's page asks again every minute (one database read; the
  // volume step asks SE Ranking only for keywords with none kept), so "Data is coming in, 4/10" moves on by itself.
  useEffect(() => {
    if (isAdmin || !daily?.running) return;
    const timer = setInterval(() => {
      labFetch('/api/seolab/keywords', { cache: 'no-store' })
        .then((r) => {
          if (!r.ok) return;
          setServerKept(Array.isArray(r.body.keptTerms) ? r.body.keptTerms : []);
          setServerSerp(Array.isArray(r.body.haveSerp) ? r.body.haveSerp : []);
          setDaily(r.body.daily && typeof r.body.daily === 'object' ? r.body.daily : null);
        })
        .catch(() => {});
    }, 60_000);
    return () => clearInterval(timer);
  }, [isAdmin, daily?.running]);

  // The site check loads with the keyword list and starts by itself the first time for this list (one Claude
  // call for all keywords); while it runs the page asks again every 20 s. A failed one starts again by itself (lib/seolab/siteMatch.ts autoRetryDue),
  // and the daily run starts it too. Recheck site (admin) runs it again at any time.
  const keywordList = keywords.join('|');
  useEffect(() => {
    if (!keywordList) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async (first: boolean) => {
      try {
        let r = await labFetch('/api/seolab/site-check', { cache: 'no-store' });
        if (cancelled) return;
        // None yet, or a failed one: the server starts it (a failed one only when its retry is due, lib/seolab/siteMatch.ts).
        if (r.ok && (r.body?.check?.status === 'none' || r.body?.check?.status === 'failed') && first) r = await labFetch('/api/seolab/site-check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        if (cancelled) return;
        if (r.ok && r.body?.check) setSiteCheck(r.body.check);
        else if (!r.ok) setSiteCheck({ status: 'failed', error: r.body?.error || `HTTP ${r.status}` });
        if (r.ok && r.body?.check?.status === 'running') timer = setTimeout(() => void load(false), 20_000);
      } catch (e: any) {
        if (!cancelled) setSiteCheck({ status: 'failed', error: String(e?.message || e) });
      }
    };
    void load(true);
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, [keywordList]);
  async function recheckSite() {
    try {
      const r = await labFetch('/api/seolab/site-check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ force: true }) });
      if (!r.ok) { toast(r.body?.error || `HTTP ${r.status}`); return; }
      setSiteCheck(r.body.check);
      const poll = async () => {
        const g = await labFetch('/api/seolab/site-check', { cache: 'no-store' }).catch(() => null);
        if (g?.ok && g.body?.check) setSiteCheck(g.body.check);
        if (g?.ok && g.body?.check?.status === 'running') setTimeout(() => void poll(), 20_000);
      };
      setTimeout(() => void poll(), 20_000);
    } catch (e: any) {
      toast(String(e?.message || e));
    }
  }

  const LAB_PROMPTS_KEY = 'seolab_lab_prompts_v1';
  useEffect(() => {
    try {
      const raw = localStorage.getItem(LAB_PROMPTS_KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        setLabPrompts((prev) => ({ ...Object.fromEntries(Object.entries(saved).map(([k, v]: [string, any]) => [k, { ...v, prompt: v.finalPrompt }])), ...prev }));
      }
    } catch {}
  }, []);
  useEffect(() => {
    try {
      const slim = Object.fromEntries(
        Object.entries(labPrompts)
          .filter(([, v]) => v.finalPrompt || v.prompt)
          .map(([k, v]) => [k, { finalPrompt: v.finalPrompt || v.prompt, info: v.info, sections: v.sections, keywordPlan: v.keywordPlan }]),
      );
      localStorage.setItem(LAB_PROMPTS_KEY, JSON.stringify(slim));
    } catch {} // a full browser store only means the prompts are not kept after a reload
  }, [labPrompts]);

  useEffect(() => {
    try {
      localStorage.setItem(SEOLAB_CACHE_KEY, JSON.stringify({ keywords, ranks, serps, terms, prompts, kwNotes }));
    } catch {}
  }, [keywords, ranks, serps, terms, prompts, kwNotes]);

  // Admin only, when today's Webshare data share is used up: 100 MB more for today (once a day; app/api/seolab/data-extra).
  async function addDataToday() {
    setExtraBusy(true);
    try {
      const r = await labFetch('/api/seolab/data-extra', { method: 'POST' });
      const failed = labError(r);
      if (failed) { toast(failed); return; }
      setCapWhy('');
      toast(`${r.body.addedMb} MB added for today (${r.body.budget?.usedTodayMb ?? '?'} of ${r.body.budget?.todayMb ?? '?'} MB used). Press Get keyword data to carry on.`);
    } catch (e: any) {
      toast(String(e?.message || e));
    } finally {
      setExtraBusy(false);
    }
  }

  function toast(msg: string) {
    setCopied(msg);
    window.setTimeout(() => setCopied(''), 3000);
  }

  // Builds the production-style writer prompt from the full lab brief (SE Ranking real +
  // SERPHouse/Surfer clones + Search Console + internal links). Slow by design: the clone's
  // Google searches are spaced 45-120s apart, so this can take a few minutes per keyword.
  // The browser blocks clipboard writes this long after a click, so the result lands in the
  // row's Lab view with its own Copy button instead of being copied automatically.
  // again=true (Rebuild): the server starts a new job instead of returning the prompt it keeps for 30 hours. Only the
  // first request carries it; the polls never do (each would start another job).
  async function fetchLabPrompt(kw: string, again = false) {
    setLabBusy((s) => ({ ...s, [kw]: true }));
    toast(`Building the prompt for "${kw}" (can take a few minutes)…`);
    try {
      const n = kwNotes[kw];
      const url = `/api/seolab/prompt?keyword=${encodeURIComponent(kw)}${n ? `&notes=${encodeURIComponent(n)}` : ''}`;
      // The prompt is built only from full data: while the server collects it (and waits out a resting country), it
      // answers { collecting: true, message } and the row shows that line; the page asks again every 20 s.
      let res = await labFetch(again ? `${url}&again=1` : url);
      let lost = 0;
      while (res.status === 202 && res.body?.collecting) {
        const msg = String(res.body.message || 'Collecting the data for this prompt…');
        setLabPrompts((m) => ({ ...m, [kw]: { prompt: '', info: msg, collecting: true } }));
        await bgSleep(20_000);
        try { res = await labFetch(`${url}&poll=1`); lost = 0; }
        catch (e) { if (++lost > 6) throw e; }
      }
      const json = res.body;
      const failed = labError(res);
      if (failed) throw new Error(failed);
      applyPrompt(kw, json);
      toast(`Prompt ready for "${kw}": press Copy on its row`);
    } catch (e: any) {
      setLabPrompts((m) => ({ ...m, [kw]: { prompt: '', info: `Failed: ${e.message}` } }));
      // Stopped by today's Webshare data share: the admin's "Add 100 MB for today" button shows (it showed only after
      // a Get keyword data run that hit the cap, so a Build prompt stopped the same way had no way to add data).
      if (/Webshare daily data cap/i.test(String(e?.message || ''))) setCapWhy(String(e.message));
      toast(`Lab brief failed for "${kw}": ${e.message}`);
    } finally {
      setLabBusy((s) => ({ ...s, [kw]: false }));
    }
  }

  // Opening a keyword shows its data at once when a prompt was already built for it (by the daily run, or earlier):
  // poll=1 only reads the saved job and never starts one, so opening a row costs no search and no data (user
  // feedback, 30 Dec 2026: the data showed only after pressing Build prompt).
  async function loadSavedPrompt(kw: string) {
    if (labPrompts[kw] || labBusy[kw] || labPeek[kw]) return;
    setLabPeek((m) => ({ ...m, [kw]: 'loading' }));
    try {
      const n = kwNotes[kw];
      const res = await labFetch(`/api/seolab/prompt?keyword=${encodeURIComponent(kw)}${n ? `&notes=${encodeURIComponent(n)}` : ''}&poll=1`);
      if (res.ok && res.body?.prompt) { applyPrompt(kw, res.body); setLabPeek((m) => { const x = { ...m }; delete x[kw]; return x; }); return; }
      if (res.status === 202 && res.body?.collecting) {
        setLabPrompts((m) => ({ ...m, [kw]: { prompt: '', info: String(res.body.message || 'Collecting the data for this prompt…'), collecting: true } }));
        setLabPeek((m) => { const x = { ...m }; delete x[kw]; return x; });
        return;
      }
      // No prompt yet: the boxes from what is already saved (Google results, SE Ranking answers, kept terms).
      const pv = await labFetch(`/api/seolab/preview?keyword=${encodeURIComponent(kw)}${n ? `&notes=${encodeURIComponent(n)}` : ''}`);
      if (pv.ok && pv.body?.sections) setLabPreview((m) => ({ ...m, [kw]: pv.body }));
    } catch {}
    setLabPeek((m) => ({ ...m, [kw]: 'none' }));
  }

  function applyPrompt(kw: string, json: any) {
      const s = json.summary || {};
      const info = [
        s.finalChars ? `final prompt ${s.finalChars.toLocaleString()} chars (brief ${(s.promptChars || json.prompt.length).toLocaleString()})` : `${(s.promptChars || json.prompt.length).toLocaleString()} chars`,
        `${s.secondaryKeywords ?? 0} secondary keywords`,
        `${s.questions ?? 0} questions`,
        `${s.surferTerms ?? 0} coverage terms in the prompt${s.surferShortlist > (s.surferTerms ?? 0) ? ` (best of ${s.surferShortlist} shortlisted${s.termPages ? ` from ${s.termPages} pages` : ''})` : s.termPages ? ` (from ${s.termPages} pages)` : ''}`,
        s.lengthTarget ? `length ${s.lengthTarget.min}-${s.lengthTarget.max} (median ${s.lengthTarget.median})` : 'no length target',
        `${s.factsReused ?? 0} verified facts reused`,
        `CTA: ${s.cta?.service || '—'}`,
        ...(json.builtAt ? [`built ${new Date(json.builtAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST`] : []),
      ].join(' · ')
        + (json.serpIndiaSavedAt ? ` · Google India SERP from the rank check saved ${new Date(json.serpIndiaSavedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} (live search not run)` : '')
        + (json.notes?.length ? ` · Unavailable: ${json.notes.join('; ')}` : '');
      setLabPrompts((m) => ({ ...m, [kw]: { prompt: json.prompt, finalPrompt: json.finalPrompt, info, sections: json.sections, keywordPlan: json.keywordPlan } }));
  }

  // One click does everything: load the approved strategy's priority keywords (no credits),
  // then SERPHouse clone (rank + SERP) -> Surfer clone (terms) -> one prompt per keyword.
  // Local maps are kept alongside React state so the later phases see the fresh data.
  // While a run goes on, the screen is kept awake (Screen Wake Lock, where the browser has it), so the page is not
  // put to sleep with the display and the next keyword starts on time. Released when the run ends.
  async function runAll() {
    let lock: { release: () => Promise<void> } | null = null;
    try { lock = await (navigator as any).wakeLock?.request('screen'); } catch { lock = null; }
    try {
      await runAllSteps();
    } finally {
      lock?.release().catch(() => {});
    }
  }

  async function runAllSteps() {
    stop.current = false;
    let capped = false;
    const rankMap: Record<string, RankRow> = { ...ranks };
    const termsMap: Record<string, TermsRow> = { ...terms };

    setStatus('running');
    setCapWhy('');
    setStamp(new Date().toLocaleTimeString());
    setRunning('rank');
    setProgress('Loading the strategy keywords…');
    let list = keywords;
    // Terms (the costly step) only for keywords whose blog is due soon; null = server did not say, so all.
    let termsList: string[] | null = null;
    let notesMap: Record<string, string> = {};
    try {
      const r = await labFetch('/api/seolab/keywords');
      const j = r.body;
      const failed = labError(r);
      if (failed) { setProgress(`Keywords: ${failed}`); setRunning(''); setStatus('error'); setStamp(new Date().toLocaleTimeString()); return; }
      list = j.keywords || [];
      termsList = Array.isArray(j.termsKeywords) ? j.termsKeywords : null;
      notesMap = j.notes && typeof j.notes === 'object' ? j.notes : {};
      setKwNotes(notesMap);
      if (j.source) setKwSource(String(j.source));
      setKeywords(list);
      setPrompts([]);
      setProgress(`${list.length} priority keyword(s) loaded from the ${j.source || 'lab strategy'}.`);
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
        const r = await labFetchRetry(`/api/seolab/rank?keyword=${encodeURIComponent(kw)}`);
        const j = r.body;
        // The guard counter is reported even when the fetch failed, so read it first.
        if (j.usage) setGuard(j.usage);
        if (!r.ok && !j.row) throw new Error(labError(r));
        if (j.serp) setSerps((p) => ({ ...p, [kw]: j.serp }));
        const row: RankRow = j.row ?? { keyword: kw, engine: 'google', position: null, url: null, checked: 0, error: j.error || 'no row' };
        rankMap[kw] = row;
        setRanks((p) => ({ ...p, [kw]: row }));
        if (capHit(row.error) || capHit(j.error)) { setCapWhy(capHit(row.error) ? row.error! : j.error); return 'cap'; }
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
      while (Date.now() < end && !stop.current) await bgSleep(1000);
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
      const failed = list.filter((kw) => !rankMap[kw] || rankMap[kw].error);
      // Keywords that failed because the country rests after captchas are left for Retry / the next run: waiting 90 s
      // and asking again would only read "rests until ..." twice before the terms step could start.
      const missing = failed.filter((kw) => !restingAfterCaptcha(rankMap[kw]?.error));
      if (!missing.length) {
        if (failed.length) {
          const until = failed.map((kw) => /until about ([^.;]+)/i.exec(rankMap[kw]?.error || '')?.[1]).find(Boolean);
          setCurrentKw('');
          setProgress(`${failed.length} keyword(s) not ranked: Google showed captchas, so India searches rest${until ? ` until about ${until}` : ' for a while'}. Press Retry on them after that; moving on to terms.`);
        }
        break;
      }
      // Every one of them failed for the same reason, and it is a reason waiting cannot change.
      // Say so once and move on instead of sitting through two 90s passes for the same message.
      if (missing.every((kw) => settingMissing(rankMap[kw]?.error))) {
        setCurrentKw('');
        setProgress(`Rank stopped: ${rankMap[missing[0]]?.error} Retrying will not change this, so the recovery passes were skipped.`);
        break;
      }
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
      // A keyword whose Google page is saved (this run's rank step included) reads its terms from that saved page,
      // with no search and no proxy data, so it is never left out: the server's list was read before this run saved
      // the page (29 Dec 2026: terms for 6 of 10, the other 4 only after a second press).
      const pageSaved = (kw: string) => !!rankMap[kw] && !rankMap[kw].error;
      for (const kw of list) {
        if (stop.current) break;
        if (termsMap[kw] && !termsMap[kw].error) { tDone++; continue; }
        if (termsList && !termsList.includes(kw) && !pageSaved(kw)) { tDone++; continue; } // blog not due soon: terms saved for later
        setCurrentKw(kw);
        setProgress(`Step 3/4 Surfer clone: "${kw}" (${tDone + 1}/${list.length})… reads the top ranking pages, takes a minute per keyword.`);
        try {
          const r = await labFetchRetry(`/api/seolab/terms?keyword=${encodeURIComponent(kw)}`);
          const j = r.body;
          if (j.usage) setGuard(j.usage);
          const row: TermsRow = { keyword: kw, terms: j.terms, pages: j.pages, modelTerms: j.modelTerms, termModel: j.termModel, error: labError(r) || undefined };
          termsMap[kw] = row;
          setTerms((p) => ({ ...p, [kw]: row }));
          // A keyword whose saved Google page had too few readable sites needs a new search, which the cap stops. The
          // other keywords' terms come from their saved pages (no search, no proxy data), so the step goes on.
          if (capHit(j.error)) { capped = true; setCapWhy(j.error); }
        } catch (e: any) {
          const row: TermsRow = { keyword: kw, error: String(e?.message || e) };
          termsMap[kw] = row;
          setTerms((p) => ({ ...p, [kw]: row }));
        }
        tDone++;
      }
    }

    setPrompts(list.map((kw) => ({ keyword: kw })));
    setProgress(stop.current
      ? 'Stopped. Keywords with missing data are marked incomplete. Press Build prompt on a keyword to make its prompt.'
      : 'Done: rank and terms. Press Build prompt on a keyword to make its prompt. Keywords the budget could not cover are marked incomplete and finish on the next run.');
    setCurrentKw('');
    setRunning('');
    setStatus(stop.current ? 'stopped' : capped ? 'paused' : 'done');
    setStamp(new Date().toLocaleTimeString());
  }

  // Per-keyword completeness, reused by the stepper, the list rows and the sort.
  function rowState(kw: string): { complete: boolean; reason: string } {
    const r = ranks[kw];
    const t = terms[kw];
    if ((!r || r.error) && !serverSerp.includes(kw)) return { complete: false, reason: 'no SERP' };
    if ((!t || t.error || !t.terms?.length) && !serverKept.includes(kw)) return { complete: false, reason: 'no terms' };
    return { complete: true, reason: '' };
  }

  // Retry one keyword whose data did not come (an error, a timeout, a busy engine): the same rank and terms
  // calls as Get keyword data, for this keyword only, and only the part that is missing. The guard's daily cap
  // and the Webshare-only rule apply as always; at the cap it says so instead of trying again.
  // Latest SE Ranking volume, difficulty and CPC for one keyword (app/api/seolab/volume): 200 credits a press.
  async function refreshVolume(kw: string) {
    setVolumeBusy((m) => ({ ...m, [kw]: true }));
    try {
      const r = await labFetch('/api/seolab/volume', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ keyword: kw }) });
      if (!r.ok) { toast(r.body?.error || `HTTP ${r.status}`); return; }
      const m = r.body.metric;
      if (m) setPlanMetric((p) => ({ ...p, [kw]: { us: m.us ?? p[kw]?.us ?? null, india: m.india ?? p[kw]?.india ?? null, kd: m.kd ?? p[kw]?.kd ?? null, cpc: m.cpc ?? p[kw]?.cpc ?? null } }));
      toast(`Latest volume for "${kw}": ${r.body.credits} SE Ranking credits (${r.body.spentThisMonth} of ${r.body.cap} used this month).`);
    } catch (e: any) {
      toast(String(e?.message || e));
    } finally {
      setVolumeBusy((m) => ({ ...m, [kw]: false }));
    }
  }

  async function retryKeyword(kw: string) {
    setRetrying((m) => ({ ...m, [kw]: 'busy' }));
    let msg = '';
    try {
      const r0 = ranks[kw];
      if ((!r0 || r0.error) && !serverSerp.includes(kw)) {
        const r = await labFetchRetry(`/api/seolab/rank?keyword=${encodeURIComponent(kw)}`);
        const j = r.body;
        if (j.usage) setGuard(j.usage);
        if (j.serp) setSerps((p) => ({ ...p, [kw]: j.serp }));
        const row: RankRow = j.row ?? { keyword: kw, engine: 'google', position: null, url: null, checked: 0, error: j.error || labError(r) || 'no row' };
        setRanks((p) => ({ ...p, [kw]: row }));
        if (!row.error) setServerSerp((k) => (k.includes(kw) ? k : [...k, kw]));
        if (row.error) msg = capHit(row.error) || capHit(j.error) ? capText(capHit(row.error) ? row.error : j.error) || 'Today\'s search limit is used up. Try again tomorrow.' : settingMissing(row.error) ? `Not set up: ${row.error}` : `Google results still missing: ${row.error}`;
      }
      const t0 = terms[kw];
      if (!msg && (!t0 || t0.error || !t0.terms?.length) && !serverKept.includes(kw)) {
        const r = await labFetchRetry(`/api/seolab/terms?keyword=${encodeURIComponent(kw)}`);
        const j = r.body;
        if (j.usage) setGuard(j.usage);
        const err = labError(r) || undefined;
        setTerms((p) => ({ ...p, [kw]: { keyword: kw, terms: j.terms, pages: j.pages, modelTerms: j.modelTerms, termModel: j.termModel, error: err } }));
        if (err) msg = capHit(err) || capHit(j.error) ? capText(capHit(err) ? err : j.error) || 'Today\'s search limit is used up. Try again tomorrow.' : `Terms still missing: ${err}`;
        else if (j.terms?.length) setServerKept((k) => (k.includes(kw) ? k : [...k, kw]));
      }
    } catch (e: any) {
      msg = `Retry failed: ${String(e?.message || e)}`;
    }
    setRetrying((m) => ({ ...m, [kw]: msg }));
    toast(msg ? `"${kw}": ${msg}` : `Data complete for "${kw}"`);
  }

  const g = guard?.google;
  const rankDone = Object.values(ranks).filter((r) => !r.error).length;
  const termsDone = Object.values(terms).filter((t) => !t.error && t.terms?.length).length;
  const noStrategy = status === 'error' && /no strategy yet/i.test(progress);
  const budgetPct = g ? Math.min(100, Math.round((g.usedToday / g.cap) * 100)) : 0;
  const atCap = !!g && g.usedToday >= g.cap;

  const kwTotal = keywords.length;
  const rankOk = keywords.filter((kw) => ranks[kw] && !ranks[kw].error).length;
  const termsOk = keywords.filter((kw) => terms[kw] && !terms[kw].error && terms[kw].terms?.length).length;
  const promptText = (kw: string) => labPrompts[kw]?.finalPrompt || labPrompts[kw]?.prompt || '';
  const promptsBuilt = prompts.filter((p) => promptText(p.keyword)).length;
  // Keywords still without their rank or terms: the admin's button names how many (user, 30 Dec 2026).
  const missingKws = keywords.filter((kw) => !rowState(kw).complete);

  // The run states the code already has. Only a real run pulses.
  const statusMeta: Record<Status, { label: string; tone: Tone }> = {
    idle: { label: 'Idle', tone: 'neutral' },
    running: { label: currentKw ? `Running: "${currentKw}"` : 'Running', tone: 'yellow' },
    paused: { label: /block/i.test(capWhy) ? 'Paused after a Google block' : /Webshare/i.test(capWhy) ? 'Paused at the Webshare data cap' : 'Paused at the daily cap', tone: 'yellow' },
    stopped: { label: 'Stopped', tone: 'neutral' },
    done: { label: 'Finished', tone: 'green' },
    error: { label: 'Failed', tone: 'red' },
  };
  const sm = statusMeta[status];

  // Columns of the keyword table: arrow, keyword, action, rank (admin), US, India, KD, CPC, refresh (admin), status,
  // button. The header row and every keyword row use the same template, so the columns line up.
  const rowCols = isAdmin
    ? 'sm:grid-cols-[0.75rem_minmax(8rem,1.5fr)_minmax(8rem,1.5fr)_5.5rem_4rem_4rem_2.25rem_3.75rem_1rem_7rem_6.75rem]'
    : 'sm:grid-cols-[0.75rem_minmax(8rem,1.5fr)_minmax(8rem,1.5fr)_4rem_4rem_2.25rem_3.75rem_7rem_6.75rem]';

  const visiblePrompts = prompts
    .filter((p) => !query || p.keyword.toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => {
      if (!incompleteFirst) return 0;
      return Number(rowState(a.keyword).complete) - Number(rowState(b.keyword).complete);
    });

  return (
    // Two sections: the lab Monthly strategy and the Prompts. Same page frame as Home and Monthly Strategy.
    // data-sections-min: the section pills at the top show from 2 cards on this page (page-jump.tsx).
    <div className="space-y-4" data-sections-min="2">
      <LabStrategyCard />

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <CardTitle>Prompts</CardTitle>
              <CardDescription>
                {isAdmin
                  ? <>One prompt per keyword: the data comes in each morning by itself, then Create prompt.</>
                  : <>Press Create prompt, then Copy and paste it into Claude.ai.</>}
              </CardDescription>
            </div>
            {copied && <Badge variant="secondary" aria-live="polite">{copied}</Badge>}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {/* Admin: the button names what is missing; with every keyword's data in, it is a small, disabled
                "Data up to date" (the morning daily run checks again each day). */}
            {isAdmin && (running || kwTotal === 0 || missingKws.length > 0 ? (
              <Button disabled={!!running} onClick={runAll} title="Rank and terms for the keywords that have none yet (Google pages through Webshare, from today's data share). The morning daily run does this too.">
                {running === 'rank' ? 'Getting rank + SERP…' : running === 'terms' ? 'Getting terms…' : kwTotal ? `Get missing data (${missingKws.length})` : 'Get keyword data'}
              </Button>
            ) : (
              <Button size="sm" variant="outline" disabled title="Every keyword has its rank and terms. The morning daily run checks again each day.">Data up to date</Button>
            ))}
            {isAdmin && running && <Button variant="outline" onClick={() => { stop.current = true; }}>Stop</Button>}
            {prompts.length > 0 && (
              <Button
                variant="outline"
                disabled={!promptsBuilt}
                onClick={() => {
                  navigator.clipboard.writeText(prompts.map((p) => promptText(p.keyword)).filter(Boolean).join('\n\n---\n\n'));
                  toast(`Copied all ${promptsBuilt} prompts`);
                }}
              >
                Copy all prompts
              </Button>
            )}
            {isAdmin && (rankDone > 0 || termsDone > 0) && (
              <Button variant="ghost" onClick={() => setShowTable((v) => !v)}>
                {showTable ? 'Hide SERP data' : 'View SERP data'}
              </Button>
            )}
          </div>

          {!isAdmin && kwTotal > 0 && <DataStatusLine total={kwTotal} done={kwTotal - missingKws.length} daily={daily} />}

          {isAdmin && <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm" role="status">
            <StatusTag tone={sm.tone} pulse={status === 'running'}>{sm.label}</StatusTag>
            {stamp && <span className="text-xs text-muted-foreground">{stamp}</span>}
            {kwTotal > 0 && (
              <span className="text-xs text-muted-foreground">
                {kwTotal} keywords · rank {rankOk}/{kwTotal} · terms {termsOk}/{kwTotal} · prompts {promptsBuilt}/{prompts.length || kwTotal}
              </span>
            )}
          </div>}
          {isAdmin && progress && !noStrategy && (
            <div className="flex flex-wrap items-center gap-2">
              <p className={`min-w-0 flex-1 text-sm [overflow-wrap:anywhere] ${status === 'error' ? 'text-red-700 dark:text-red-400' : 'text-muted-foreground'}`}>{progress}</p>
              {status === 'error' && <Button size="sm" variant="outline" onClick={runAll}>Retry</Button>}
            </div>
          )}

          {/* Google budget: SERP data, for the admin only */}
          {isAdmin && g && (
            <div className="space-y-1" title="The Google guard allows 1500 searches a day with 45-120s gaps; a long list pauses at the cap and continues tomorrow.">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium">Google searches today: {g.usedToday} / {g.cap}</span>
                <span className="text-muted-foreground">{g.pausedUntil ? `paused until ${new Date(g.pausedUntil).toLocaleString()}` : 'resets daily'}</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={g.usedToday} aria-valuemin={0} aria-valuemax={g.cap}>
                <div className={`h-full rounded-full ${atCap ? 'bg-amber-500' : 'bg-primary'}`} style={{ width: `${budgetPct}%` }} />
              </div>
            </div>
          )}
          {isAdmin && (atCap || status === 'paused' || /Webshare daily data cap/i.test(capWhy)) && (
            <div className="flex flex-wrap items-center gap-2">
              <p className="min-w-0 flex-1 text-sm text-muted-foreground">{capText(capWhy) || <>Today&apos;s search budget is used up. Finished keywords are kept; the rest continue on the next run.</>}</p>
              {/Webshare daily data cap/i.test(capWhy) && (
                <Button size="sm" variant="outline" disabled={extraBusy} onClick={addDataToday}>{extraBusy ? 'Adding…' : 'Add 100 MB for today'}</Button>
              )}
            </div>
          )}

          {/* Employees: the keyword list could not load (no strategy yet, or an error) */}
          {!isAdmin && listError && (
            <div className="rounded-lg border border-dashed p-4 text-center text-sm">
              <p className="font-medium">{/no strategy yet/i.test(listError) ? 'No monthly strategy yet' : 'The keywords could not be loaded'}</p>
              <p className="mt-1 text-muted-foreground [overflow-wrap:anywhere]">{/no strategy yet/i.test(listError) ? 'Prompts appear here once this month\'s strategy is built.' : listError}</p>
            </div>
          )}

          {isAdmin && noStrategy && (
            <div className="rounded-lg border border-dashed p-4 text-center text-sm">
              <p className="font-medium">No monthly strategy yet</p>
              <p className="mt-1 text-muted-foreground">This page runs the lab strategy&apos;s priority keywords. Build the lab strategy above first, then come back and retry.</p>
              <Button size="sm" variant="outline" className="mt-2" onClick={runAll}>Retry</Button>
            </div>
          )}

          {status === 'running' && keywords.length === 0 && (
            <div className="space-y-2" aria-hidden>
              <div className="h-4 w-2/3 animate-pulse rounded bg-muted" />
              <div className="h-4 w-1/2 animate-pulse rounded bg-muted" />
            </div>
          )}

          {/* SERP data table: admin only */}
          {isAdmin && showTable && keywords.length > 0 && (
            <div className="rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Keyword</TableHead>
                    <TableHead>Rank (Google IN)</TableHead>
                    <TableHead>Terms</TableHead>
                    <TableHead>Strategy</TableHead>
                    <TableHead>Site check</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {keywords.map((kw) => {
                    const r = ranks[kw];
                    const t = terms[kw];
                    return (
                      <TableRow key={kw}>
                        <TableCell className="whitespace-normal font-medium">{kw}<VolumeLine m={planMetric[kw]} /></TableCell>
                        <TableCell className="whitespace-normal">
                          {!r ? '—' : r.error ? <span className="text-xs text-red-700 dark:text-red-400">{r.error}</span> : r.position ? `#${r.position}` : `not in top ${r.checked || 30}`}
                        </TableCell>
                        <TableCell className="whitespace-normal">
                          {!t ? '—' : t.error ? <span className="text-xs text-red-700 dark:text-red-400">{t.error}</span> : `${t.terms?.length ?? 0} candidate terms from ${t.pages?.length ?? 0} pages`}
                        </TableCell>
                        <TableCell className="whitespace-normal">
                          <PlanMarkTag mark={planMark[kw]} withUrl />
                        </TableCell>
                        <TableCell className="whitespace-normal">
                          <SiteVerdictTag check={siteCheck} keyword={kw} withUrl />
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}

          {prompts.length > 0 ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter keywords…" className="h-8 max-w-[260px] text-sm" aria-label="Filter keywords" />
                <Button size="sm" variant={incompleteFirst ? 'default' : 'ghost'} onClick={() => setIncompleteFirst((v) => !v)}>
                  Incomplete first
                </Button>
                <span className="text-xs text-muted-foreground">
                  {promptsBuilt} of {prompts.length} prompts ready{query ? ` · ${visiblePrompts.length} shown` : ''}
                </span>
                <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{siteCheckLine(siteCheck)}</span>
                {isAdmin && siteCheck && siteCheck.status !== 'running' && siteCheck.status !== 'none' && (
                  <Button size="sm" variant="ghost" onClick={() => void recheckSite()}>Recheck site</Button>
                )}
              </div>

              <div className={`hidden gap-x-3 px-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground sm:grid ${rowCols}`} aria-hidden>
                <span />
                <span>Keyword</span>
                <span>Action</span>
                {isAdmin && <span>Rank</span>}
                <span className="text-right" title="Monthly searches in the US">US</span>
                <span className="text-right" title="Monthly searches in India">India</span>
                <span className="text-right" title="Keyword difficulty, 0 to 100">KD</span>
                <span className="text-right" title="Cost per click in the US">CPC</span>
                {isAdmin && <span />}
                <span>Status</span>
                <span />
              </div>

              {visiblePrompts.map((p) => {
                const r = ranks[p.keyword];
                const t = terms[p.keyword];
                const v = view[p.keyword] || '';
                const st = rowState(p.keyword);
                const lp = labPrompts[p.keyword];
                const text = promptText(p.keyword);
                const busy = !!labBusy[p.keyword];
                // The same list the prompt carries (lib/seolab/brief.ts narrowCloneTerms, then the first PROMPT_TERMS):
                // before, this view showed the raw pool's first 30, which were not the terms the writer got. The keyword
                // plan gives the writer the first 12 as its priority (lib/keywordPlanner.ts).
                const all = t?.terms?.length ? (narrowCloneTerms(t, { keyword: p.keyword })?.terms || []).slice(0, PROMPT_TERMS) : [];
                return (
                  <details key={p.keyword} className="group rounded-lg border" onToggle={(e) => { if ((e.currentTarget as HTMLDetailsElement).open) void loadSavedPrompt(p.keyword); }}>
                    {/* One row of the keyword table (user, 30 Dec 2026): the columns of the header above on a wide
                        screen; on a phone the cells wrap as before and the numbers show as one line. */}
                    <summary className={`flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 p-3 text-sm sm:grid ${rowCols} [&::-webkit-details-marker]:hidden`}>
                      <span aria-hidden className="text-muted-foreground transition-transform group-open:rotate-90">▸</span>
                      <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{p.keyword}</span>
                      <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <PlanMarkTag mark={planMark[p.keyword]} withUrl />
                        {!sameAsPlan(planMark[p.keyword], siteCheck?.verdicts?.[p.keyword]) && <SiteVerdictTag check={siteCheck} keyword={p.keyword} label="Site check: " />}
                      </span>
                      {isAdmin && (
                        <span className="text-xs text-muted-foreground">
                          {!r || r.error ? '—' : r.position ? `#${r.position}` : `not in top ${r.checked || 30}`}
                        </span>
                      )}
                      <MetricCell m={planMetric[p.keyword]} k="us" />
                      <MetricCell m={planMetric[p.keyword]} k="india" />
                      <MetricCell m={planMetric[p.keyword]} k="kd" />
                      <MetricCell m={planMetric[p.keyword]} k="cpc" />
                      {isAdmin && <span className="hidden sm:block"><RefreshVolumeButton busy={!!volumeBusy[p.keyword]} onRefresh={() => void refreshVolume(p.keyword)} /></span>}
                      <span className="sm:hidden"><VolumeLine m={planMetric[p.keyword]} inline /></span>
                      <span className="flex flex-wrap items-center gap-1.5">
                        {busy ? (
                          <StatusTag tone="yellow" pulse>Building</StatusTag>
                        ) : text ? (
                          <StatusTag tone="green">Ready</StatusTag>
                        ) : (
                          <span className="text-xs text-muted-foreground">Not built</span>
                        )}
                        {!st.complete && (retrying[p.keyword] === 'busy'
                          ? <StatusTag tone="yellow" pulse>Retrying</StatusTag>
                          : (
                            <>
                              <span className="text-xs text-muted-foreground" title={isAdmin ? st.reason : undefined}>data incomplete</span>
                              <Button size="sm" variant="ghost" className="h-6 px-1.5 text-xs" onClick={(e) => { e.preventDefault(); void retryKeyword(p.keyword); }}>Retry</Button>
                            </>
                          ))}
                      </span>
                      <Button
                        size="sm"
                        variant="outline"
                        className="shrink-0 justify-self-end"
                        disabled={busy}
                        onClick={(e) => {
                          e.preventDefault();
                          if (text) { navigator.clipboard.writeText(text); toast(`Copied "${p.keyword}"`); }
                          else void fetchLabPrompt(p.keyword);
                        }}
                      >
                        {busy ? 'Building…' : text ? 'Copy' : 'Create prompt'}
                      </Button>
                    </summary>

                    <div className="space-y-4 border-t p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          size="sm"
                          className="bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-600 dark:hover:bg-blue-500"
                          disabled={busy}
                          onClick={() => {
                            if (text) { navigator.clipboard.writeText(text); toast(`Copied "${p.keyword}"`); }
                            else void fetchLabPrompt(p.keyword);
                          }}
                        >
                          {busy ? 'Building…' : text ? 'Copy prompt' : 'Create prompt'}
                        </Button>
                        {text && !busy && (
                          <Button size="sm" variant="ghost" onClick={() => void fetchLabPrompt(p.keyword, true)}>
                            Rebuild
                          </Button>
                        )}
                        {!text && !busy && labPeek[p.keyword] === 'loading' && <span className="text-xs text-muted-foreground">Loading the saved data…</span>}
                      </div>
                      <PlanMarkDetail mark={planMark[p.keyword]} />
                      <SiteVerdictDetail check={siteCheck} keyword={p.keyword} />
                      {!st.complete && retrying[p.keyword] && retrying[p.keyword] !== 'busy' && (
                        <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">Last retry: {retrying[p.keyword]}</p>
                      )}
                      {text && lp ? (
                        <>
                          {lp.sections && <LabPillars s={lp.sections} />}
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <p className="text-sm font-medium">Prompt</p>
                              <span className="text-xs text-muted-foreground">{text.length.toLocaleString()} characters</span>
                            </div>
                            <Textarea value={text} readOnly rows={12} className="text-xs" aria-label={`Prompt for ${p.keyword}`} />
                          </div>
                          {lp.info && (
                            <details className="text-xs text-muted-foreground">
                              <summary className="cursor-pointer">Data used</summary>
                              <p className="mt-1 [overflow-wrap:anywhere]">{lp.info}</p>
                            </details>
                          )}
                        </>
                      ) : busy ? (
                        <>
                          <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{lp?.collecting && lp.info ? lp.info : 'Building the prompt. It takes a few minutes; you can open other keywords meanwhile.'}</p>
                          {labPreview[p.keyword] && <LabPillars s={labPreview[p.keyword].sections} preview />}
                        </>
                      ) : lp?.info ? (
                        <p className="text-sm text-red-700 [overflow-wrap:anywhere] dark:text-red-400">{lp.info}</p>
                      ) : labPeek[p.keyword] === 'loading' ? null : labPreview[p.keyword] ? (
                        <>
                          <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                            From data already saved
                            {labPreview[p.keyword].serpSavedAt ? ` · Google US results saved ${new Date(labPreview[p.keyword].serpSavedAt as string).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST` : ''}
                            {labPreview[p.keyword].serpIndiaSavedAt ? ` · Google India results saved ${new Date(labPreview[p.keyword].serpIndiaSavedAt as string).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST` : ''}
                            {labPreview[p.keyword].missing.length ? ` · Not collected yet: ${labPreview[p.keyword].missing.join(', ')}. Press Create prompt for these and the prompt.` : ''}
                          </p>
                          <LabPillars s={labPreview[p.keyword].sections} preview />
                        </>
                      ) : (
                        <p className="text-sm text-muted-foreground">No data collected for this keyword yet. Press Create prompt: it collects the Google results and coverage terms, then shows the SEO, AEO, GEO and SXO data here with the prompt (a few minutes).</p>
                      )}

                      <div className="flex flex-wrap gap-2">
                        {isAdmin && !text && (
                          <Button size="sm" variant={v === 'coverage' ? 'default' : 'secondary'} disabled={!all.length} onClick={() => setView((s) => ({ ...s, [p.keyword]: v === 'coverage' ? '' : 'coverage' }))}>
                            AI priority (coverage)
                          </Button>
                        )}
                        {isAdmin && (
                          <Button size="sm" variant={v === 'serp' ? 'default' : 'secondary'} onClick={() => setView((s) => ({ ...s, [p.keyword]: v === 'serp' ? '' : 'serp' }))}>
                            Keyword &amp; SERP
                          </Button>
                        )}
                      </div>

                      {isAdmin && v === 'coverage' && !text && (
                        <div className="space-y-1.5 rounded-lg border p-3 text-xs">
                          <p className="font-medium">Coverage terms: the first 12 are the writer&apos;s priority (same as production)</p>
                          <Ranked top={12} items={all.map((x) => ({ key: x.term, text: x.term, note: range(x.target_range?.min ?? null, x.target_range?.max ?? null) || undefined }))} />
                        </div>
                      )}
                      {isAdmin && v === 'serp' && <SerpView keyword={p.keyword} r={r} t={t} s={serps[p.keyword]} />}
                    </div>
                  </details>
                );
              })}
            </div>
          ) : (
            !running && !noStrategy && status !== 'error' && (
              <p className="text-sm text-muted-foreground">{isAdmin ? 'Press Get keyword data to load this month\'s keywords.' : listError ? '' : 'Loading this month\'s keywords…'}</p>
            )
          )}

          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer font-medium text-foreground">How it works</summary>
            {!isAdmin ? (
              <p className="mt-1">
                Press Build prompt on a keyword (it takes a few minutes), then Copy the prompt. A keyword marked data incomplete has a
                Retry button: it fetches the missing Google data again for that keyword.
              </p>
            ) : (
            <p className="mt-1">
              Get keyword data checks each keyword&apos;s Google rank and the terms the top-ranking pages use (once a day,
              finished keywords are kept). Build prompt then makes that keyword&apos;s one prompt: the writer instructions plus
              its full brief from SE Ranking, Search Console and the Google results.
            </p>
            )}
          </details>
        </CardContent>
      </Card>
    </div>
  );
}

// ---------- Admin only: the raw Google results for one keyword ----------

function SerpView({ keyword, r, t, s: raw }: { keyword: string; r?: RankRow; t?: TermsRow; s?: SerpDetail | null }) {
  // A saved page can be partial (an older save, a rank-only row, the browser's cached copy): missing lists are empty,
  // and without the organic list there is no page to show, so one bad row cannot stop the whole tab.
  const s: SerpDetail | null = raw && Array.isArray(raw.organic)
    ? { ...raw, peopleAlsoAsk: raw.peopleAlsoAsk || [], relatedSearches: raw.relatedSearches || [], aiOverview: raw.aiOverview ? { text: raw.aiOverview.text || '', sources: raw.aiOverview.sources || [] } : null }
    : null;
  return (
    <div className="space-y-2 rounded-lg border p-3 text-xs">
      <p>
        <span className="font-medium">{keyword}</span>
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
                  <div className="break-all text-muted-foreground">{/^https?:\/\/(www\.)?google\.[a-z.]+\/(goto|url)\?/i.test(o.url) ? `${o.displayUrl || o.domain} (Google gave only a redirect link; this is the address it shows)` : o.url}</div>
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
            <summary className="cursor-pointer font-medium">Related searches on Google India, from the rank check ({s.relatedSearches.length})</summary>
            {s.relatedSearches.length ? (
              <ul className="mt-1 list-disc pl-5 space-y-0.5">
                {s.relatedSearches.map((q) => <li key={q}>{q}</li>)}
              </ul>
            ) : (
              <p className="mt-1 text-muted-foreground">None on Google India&apos;s first page. The prompt&apos;s related searches also include Google US.</p>
            )}
          </details>
        </>
      )}
      {t?.pages?.length ? (
        <details className="rounded border bg-background p-2">
          <summary className="cursor-pointer font-medium">Pages the coverage terms came from ({t.pages.length})</summary>
          <ol className="mt-1 list-decimal pl-5 space-y-0.5">
            {t.pages.map((u) => (
              <li key={u} className="break-all">{u}</li>
            ))}
          </ol>
        </details>
      ) : null}
    </div>
  );
}

// ---------- The brief in boxes: one box per pillar (same wording as Reports > SEO/AEO/GEO/SXO) ----------
// Each list is sorted by what matters most; the top items are shown larger and highlighted, the rest small
// behind "Show more".

const range = (min: number | null, max: number | null) => (min == null ? '' : `${min}${max ? `-${max}` : '+'}`);

type Item = { key: string; text: string; note?: string };

function Ranked({ items, top, list = false }: { items: Item[]; top: number; list?: boolean }) {
  const [more, setMore] = useState(false);
  const main = items.slice(0, top);
  const rest = items.slice(top);
  if (!items.length) return null;
  return (
    <div className="space-y-1.5">
      {list ? (
        <ul className="space-y-1">
          {main.map((x) => (
            <li key={x.key} className="border-l-2 border-primary/60 pl-2 text-sm [overflow-wrap:anywhere]">
              {x.text}
              {x.note && <span className="text-xs text-muted-foreground"> {x.note}</span>}
            </li>
          ))}
        </ul>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {main.map((x) => (
            <span key={x.key} className="rounded-md bg-primary/10 px-2 py-0.5 text-sm font-medium [overflow-wrap:anywhere]">
              {x.text}
              {x.note && <span className="ml-1 text-xs font-normal text-muted-foreground">{x.note}</span>}
            </span>
          ))}
        </div>
      )}
      {more && rest.length > 0 && (
        list ? (
          <ul className="space-y-0.5 pl-2.5 text-xs text-muted-foreground">
            {rest.map((x) => (
              <li key={x.key} className="[overflow-wrap:anywhere]">
                {x.text}
                {x.note && <span> {x.note}</span>}
              </li>
            ))}
          </ul>
        ) : (
          <div className="flex flex-wrap gap-1">
            {rest.map((x) => (
              <span key={x.key} className="rounded border px-1.5 py-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                {x.text}
                {x.note && <span> {x.note}</span>}
              </span>
            ))}
          </div>
        )
      )}
      {rest.length > 0 && (
        <button type="button" className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline" onClick={() => setMore((m) => !m)}>
          {more ? 'Show less' : `Show ${rest.length} more`}
        </button>
      )}
    </div>
  );
}

// Same look as the blog review screen (components/shared/blog-insights.tsx, "Keywords for this blog"):
// a bold heading, one muted line on how to use it, then a table, chips or a bullet list.
function PillarBox({ title, sub, empty, children }: { title: string; sub: string; empty: boolean; children: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-xl border bg-card p-4 text-card-foreground">
      <strong>{title}</strong>
      <p className="text-sm text-muted-foreground">{sub}</p>
      {empty ? <p className="mt-4 text-sm text-muted-foreground">No data for this keyword in this run.</p> : children}
    </div>
  );
}

function BoxPart({ label, help, children }: { label: string; help?: string; children: React.ReactNode }) {
  return (
    <div className="mt-4">
      <div className="text-sm font-medium">{label}</div>
      {help && <p className="mt-0.5 mb-1.5 text-sm text-muted-foreground">{help}</p>}
      <div className={help ? '' : 'mt-1.5'}>{children}</div>
    </div>
  );
}

const td = 'px-3 py-2 align-top [overflow-wrap:anywhere]';
const tdMuted = 'px-3 py-2 align-top text-muted-foreground [overflow-wrap:anywhere]';

// A table like the review screen's; long ones show the first rows and a "Show more" button.
function LabTable({ head, rows, top = 10 }: { head: string[]; rows: React.ReactNode[][]; top?: number }) {
  const [more, setMore] = useState(false);
  if (!rows.length) return null;
  const shown = more ? rows : rows.slice(0, top);
  return (
    <div className="space-y-1.5">
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>{head.map((h, i) => <th key={i} className="px-3 py-2 font-medium whitespace-nowrap">{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y">
            {shown.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={j === 0 ? td : tdMuted}>{c}</td>)}</tr>)}
          </tbody>
        </table>
      </div>
      {rows.length > top && (
        <button type="button" className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline" onClick={() => setMore((m) => !m)}>
          {more ? 'Show less' : `Show ${rows.length - top} more`}
        </button>
      )}
    </div>
  );
}

const Chips = ({ items, tone = 'pending' }: { items: { key: string; text: string; tone?: string }[]; tone?: string }) =>
  items.length ? (
    <div className="flex flex-wrap gap-1.5">
      {items.map((x) => <StatusBadge key={x.key} status={x.tone || tone} className="h-auto py-0.5 whitespace-normal">{x.text}</StatusBadge>)}
    </div>
  ) : null;

const Bullets = ({ items }: { items: { key: string; node: React.ReactNode }[] }) => (
  <ul className="list-disc pl-5 text-sm [overflow-wrap:anywhere]">{items.map((x) => <li key={x.key}>{x.node}</li>)}</ul>
);

const byNum = <T,>(f: (x: T) => number | null | undefined, asc = false) => (a: T, b: T) => {
  const x = f(a);
  const y = f(b);
  if (x == null && y == null) return 0;
  if (x == null) return 1;
  if (y == null) return -1;
  return asc ? x - y : y - x;
};

const shortUrl = (u: string) => String(u || '').replace(/^https?:\/\/(www\.)?usaindiacfo\.com/, '') || '/';

function LabPillars({ s, preview = false }: { s: LabSections; preview?: boolean }) {
  const { seo, aeo, geo, sxo } = s;
  const rankText = (r: number | null, where: string) => (r === null ? null : r ? `#${r} in ${where}` : `not in ${where} top results`);
  const ranks = [rankText(seo.ourRank.us, 'US'), rankText(seo.ourRank.india, 'India')].filter(Boolean).join(' · ');
  const hl = s.headline;
  return (
    <div className="space-y-3">
      {hl && (
        <PillarBox title="Blog headline" sub="Terms the title must use (from the titles ranking now)" empty={false}>
          <BoxPart label="Must use" help={hl.rule}>
            <div className="flex flex-wrap items-center gap-2">
              <strong>{hl.primary}</strong>
              <span className="text-sm text-muted-foreground">primary keyword</span>
            </div>
          </BoxPart>
          <BoxPart label="Terms the top titles share" help="Words most of the titles ranking now use. Put the common ones in the title where they read naturally.">
            {hl.mustUse.length ? (
              <LabTable
                head={['Term', 'Top titles using it', 'In the keyword']}
                rows={[...hl.mustUse].sort(byNum((t) => t.titles)).map((t) => [t.term, `${t.titles} of ${t.of}`, t.inKeyword ? 'Yes' : '-'])}
              />
            ) : (
              <p className="text-sm text-muted-foreground">Not enough top titles in this run to compare.</p>
            )}
          </BoxPart>
          {hl.topTitles.length > 0 && (
            <BoxPart label={`Titles ranking now (${hl.topTitles.length})`}>
              <Bullets items={hl.topTitles.map((t, i) => ({ key: `${i}`, node: t }))} />
            </BoxPart>
          )}
        </PillarBox>
      )}

      <PillarBox title="SEO" sub="Rankings and search traffic (the classic Google results)" empty={false}>
        <BoxPart label="Primary keyword" help={seo.placement || undefined}>
          <strong>{seo.primary}</strong>
        </BoxPart>
        {seo.secondary.length > 0 && (
          <BoxPart
            label={`Secondary keywords (${seo.secondary.length})`}
            help="Close variants with the same search intent. Use 3 to 6 of them in headings and body text where they read naturally. Near-identical searches are grouped, because Google treats them as one search and repeating each would be keyword stuffing."
          >
            <LabTable
              head={['Keyword to use', 'Searches / month', 'Where to put it']}
              rows={[...seo.secondary].sort(byNum((k) => k.volume)).map((k, i) => [
                <>
                  {k.keyword}
                  {k.variants?.length > 0 && <div className="text-xs text-muted-foreground">same search: {k.variants.slice(0, 3).join(', ')}</div>}
                </>,
                k.volume ?? '-',
                i < 3 ? 'A heading, plus the text under it' : 'Body text, once or twice',
              ])}
            />
          </BoxPart>
        )}
        {seo.related.length > 0 && (
          <BoxPart label="Related searches (long-tail, Google US and India)" help='Google "Related searches". Natural long-tail wording: use the ones that fit in headings and body text.'>
            <Chips items={seo.related.map((k) => ({ key: k, text: k }))} />
          </BoxPart>
        )}
        {seo.terms.length > 0 && (
          <BoxPart label={`Coverage terms (${seo.terms.length})`} help="Terms the top-ranking pages use, most important first. Use them where they fit naturally; never force a term or stuff it to hit a count.">
            <LabTable top={12} head={['Term', 'Top pages use']} rows={seo.terms.map((t) => [t.term, range(t.min, t.max) ? `${t.min ?? '-'}${t.max ? ` to ${t.max}` : '+'}` : '-'])} />
          </BoxPart>
        )}
        {seo.tracked.length > 0 && (
          <BoxPart label="Tracked in SE Ranking" help="Keywords we already track, with our current Google position.">
            <LabTable head={['Keyword', 'Our position']} rows={[...seo.tracked].sort(byNum((k) => k.position || null, true)).map((k) => [k.keyword, k.position ? `#${k.position}` : '-'])} />
          </BoxPart>
        )}
        {seo.top.length > 0 && (
          <BoxPart
            label={`Google top results${seo.market ? ` (${seo.market})` : ''}`}
            help={ranks ? `usaindiacfo.com: ${ranks}.` : 'The pages ranking now for this keyword.'}
          >
            <LabTable
              head={['#', 'Page']}
              rows={seo.top.map((r) => [
                r.position,
                <>
                  <span className="text-foreground">{r.title}</span>
                  <div className="text-xs">{r.link}</div>
                </>,
              ])}
            />
          </BoxPart>
        )}
      </PillarBox>

      <PillarBox title="AEO" sub="Answer engines: question searches, People Also Ask and FAQs" empty={!aeo.faq.length && !aeo.paa.length && !aeo.searched.length}>
        {aeo.faq.length > 0 && (
          <BoxPart label={`FAQ questions (${aeo.faq.length} planned)`} help="Real questions people ask. Use them as H2/H3 headings or FAQ questions and answer each in 40 to 60 words.">
            <LabTable head={['Question', 'From']} rows={aeo.faq.map((q) => [q.question, q.source || '-'])} />
          </BoxPart>
        )}
        {aeo.paa.length > 0 && (
          <BoxPart label="People also ask (Google)" help="The questions Google shows under the results.">
            <LabTable head={['Question', 'Shown in']} rows={[...aeo.paa].sort(byNum((q) => q.markets.length)).map((q) => [q.question, q.markets.length ? q.markets.join(', ') : '-'])} />
          </BoxPart>
        )}
        {aeo.searched.length > 0 && (
          <BoxPart label="Questions people search (SE Ranking)" help="Question searches with their monthly search volume.">
            <LabTable head={['Question', 'Searches / month']} rows={[...aeo.searched].sort(byNum((q) => q.volume)).map((q) => [q.question, q.volume ?? '-'])} />
          </BoxPart>
        )}
      </PillarBox>

      <PillarBox title="GEO" sub="Generative AI: AI Overviews and answers from ChatGPT, Gemini and others" empty={!geo.overview && !geo.facts.length}>
        {geo.overview && geo.overview.points.length > 0 && (
          <BoxPart label="Google AI Overview points" help="Cover each point, more accurately and with a source.">
            <Bullets items={geo.overview.points.map((pt, i) => ({ key: `${i}`, node: pt }))} />
          </BoxPart>
        )}
        {geo.overview && geo.overview.cited.length > 0 && (
          <BoxPart label="Sites the AI Overview cites" help={geo.overview.citesUs ? 'It already cites usaindiacfo.com.' : 'It does not cite usaindiacfo.com yet.'}>
            <Chips items={geo.overview.cited.map((h) => ({ key: h, text: h, tone: /usaindiacfo\.com/i.test(h) ? 'approved' : 'pending' }))} />
          </BoxPart>
        )}
        {geo.facts.length > 0 && (
          <BoxPart label={`Facts Register (${geo.facts.length})`} help="Verified facts to reuse; check each hard claim before approving.">
            <LabTable head={['Claim', 'Source']} rows={geo.facts.map((f) => [f.claim, f.source || '-'])} />
          </BoxPart>
        )}
      </PillarBox>

      <PillarBox title="SXO" sub="Search experience: whether visits from search engage, convert and find the page easy to use" empty={false}>
        <BoxPart label="Length target" help="Cut anything that does not help the reader.">
          <p className="text-sm">{sxo.length ? `${sxo.length.min}-${sxo.length.max} words (the pages ranking now use about ${sxo.length.median})` : <span className="text-muted-foreground">{preview ? 'Comes with Create prompt (the ranking pages are read then).' : 'No length target this run.'}</span>}</p>
        </BoxPart>
        <BoxPart label="Call to action" help={sxo.cta.text || undefined}>
          <strong className="text-sm">{sxo.cta.service}</strong>
        </BoxPart>
        {sxo.internalLinks.length > 0 && (
          <BoxPart label={`Internal links (${sxo.internalLinks.length})`} help="Existing posts and service pages. Include the ones that are genuinely relevant, with descriptive anchor text.">
            <LabTable head={['Page', 'Address']} rows={sxo.internalLinks.map((l) => [l.title, shortUrl(l.url)])} />
          </BoxPart>
        )}
        {sxo.ownPages.length > 0 && (
          <BoxPart label="Our pages already showing for these searches" help="Do not write a near-copy of these: cover a different angle and link to the relevant one.">
            <Bullets
              items={[...sxo.ownPages].sort(byNum((o) => o.impressions)).map((o) => ({
                key: `${o.query}-${o.url}`,
                node: <>&quot;{o.query}&quot; at position {o.position} on {shortUrl(o.url)} ({o.impressions} impressions)</>,
              }))}
            />
          </BoxPart>
        )}
      </PillarBox>
    </div>
  );
}

// Site check (lib/seolab/siteMatch.ts): what usaindiacfo.com already has for a keyword.
const SITE_LABEL: Record<string, { text: string; tone: Tone }> = {
  refresh: { text: 'Update old blog', tone: 'yellow' },
  angle: { text: 'New blog, new angle', tone: 'neutral' },
  new: { text: 'New blog', tone: 'green' },
};

function siteCheckLine(check: any): string {
  if (!check || check.status === 'none') return '';
  if (check.status === 'running') return 'Checking usaindiacfo.com for each keyword (Claude Opus 5.5, a few minutes)…';
  if (check.status === 'failed') return (check.attempts ?? 1) < 3
    ? `Site check did not finish; it starts again by itself in about half an hour (${check.error || 'unknown error'})`
    : `Site check did not finish after 3 tries; press Recheck site once the cause is fixed (${check.error || 'unknown error'})`;
  const v = Object.values(check.verdicts || {}) as any[];
  const n = (d: string) => v.filter((x) => x.decision === d).length;
  const when = check.finishedAt ? new Date(check.finishedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';
  return `On usaindiacfo.com: ${n('refresh')} update old blog, ${n('angle')} new angle, ${n('new')} new blog${check.inventory ? ` (checked against ${check.inventory.posts} posts and ${check.inventory.pages} pages${when ? `, ${when}` : ''})` : ''}`;
}

function SiteVerdictTag({ check, keyword, withUrl = false, label = '' }: { check: any; keyword: string; withUrl?: boolean; label?: string }) {
  if (!check || check.status === 'none') return null;
  if (check.status === 'running') return <StatusTag tone="neutral" pulse>Checking site</StatusTag>;
  const v = check.verdicts?.[keyword];
  if (!v) return withUrl ? <span className="text-xs text-muted-foreground">—</span> : null;
  const l = SITE_LABEL[v.decision] || SITE_LABEL.angle;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5" title={v.reason}>
      <StatusTag tone={l.tone}>{label}{l.text}</StatusTag>
      {v.confidence === 'low' && <span className="text-xs text-muted-foreground">check</span>}
      {withUrl && v.url && <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{v.url}</span>}
    </span>
  );
}

function SiteVerdictDetail({ check, keyword }: { check: any; keyword: string }) {
  const v = check?.status === 'done' ? check.verdicts?.[keyword] : null;
  if (!v) return null;
  const l = SITE_LABEL[v.decision] || SITE_LABEL.angle;
  return (
    <div className="space-y-1 rounded-md bg-muted/40 p-2 text-xs">
      <p className="flex flex-wrap items-center gap-1.5">
        <span className="font-medium">Site check (Opus):</span>
        <StatusTag tone={l.tone}>{l.text}</StatusTag>
        {v.url && (
          <a href={`https://usaindiacfo.com${v.url}`} target="_blank" rel="noreferrer" className="underline [overflow-wrap:anywhere]">{v.url}</a>
        )}
        {v.recentlyUpdated && <span className="text-muted-foreground">updated in the last 60 days</span>}
        <span className="text-muted-foreground">confidence {v.confidence}</span>
      </p>
      {v.angle && <p className="[overflow-wrap:anywhere]"><span className="font-medium">Angle:</span> {v.angle}</p>}
      {v.reason && <p className="text-muted-foreground [overflow-wrap:anywhere]">{v.reason}</p>}
      {v.related?.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
          {v.related.map((x: any) => (
            <li key={x.url} className="[overflow-wrap:anywhere]">
              <a href={`https://usaindiacfo.com${x.url}`} target="_blank" rel="noreferrer" className="underline">{x.url}</a>{x.why ? `: ${x.why}` : ''}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// The strategy's own plan for a keyword (lib/seolab/strategySource.ts planMarks): a new post, or a refresh of a page.
const slash = (u: string) => (u.endsWith('/') ? u : `${u}/`);
// The site check is shown next to a keyword only when it disagrees with the strategy.
function sameAsPlan(mark: { decision: string; url: string } | undefined, v: any): boolean {
  if (!v) return true;
  if (!mark) return false;
  if (mark.decision !== v.decision) return false;
  return mark.decision !== 'refresh' || slash(mark.url) === slash(String(v.url || ''));
}

// SE Ranking's monthly search volume (US, India) and difficulty, as the strategy saved them (planMetrics).
type PlanMetric = { us: number | null; india: number | null; kd: number | null; cpc?: number | null };
type DailyInfo = { running: boolean; last: { at: string; today: boolean; stopped?: string } | null };

// The employee's one line about the keyword data (user, 30 Dec 2026): no fetch button, only where the data stands.
// The data comes from the morning daily run; when today's Webshare data share ran out, the rest comes the next day.
function DataStatusLine({ total, done, daily }: { total: number; done: number; daily: DailyInfo | null }) {
  const left = total - done;
  const when = daily?.last?.at ? new Date(daily.last.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';
  const stoppedToday = !!daily?.last?.today && /data share|cap is used up/i.test(daily.last.stopped || '');
  const text = left <= 0 ? 'Data up to date'
    : daily?.running ? `Data is coming in, ${done}/${total}`
    : stoppedToday ? `${left} keyword${left > 1 ? 's' : ''} will be ready tomorrow (today's data limit is used up)`
    : `${done}/${total} keywords have their data; the rest come in the next morning run`;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" role="status">
      <StatusTag tone={left <= 0 ? 'green' : 'yellow'} pulse={left > 0 && !!daily?.running}>{text}</StatusTag>
      {when && <span className="text-xs text-muted-foreground">Last updated: {when}</span>}
    </div>
  );
}

function VolumeLine({ m, inline = false }: { m?: PlanMetric; inline?: boolean }) {
  if (!m) return null;
  const n = (v: number | null) => (v === null ? '—' : v.toLocaleString('en-US'));
  const cpc = m.cpc ?? null;
  const text = `Volume: US ${n(m.us)} · India ${n(m.india)}${m.kd !== null ? ` · KD ${m.kd}` : ''}${cpc !== null ? ` · CPC $${cpc.toFixed(2)}` : ''}`;
  return inline
    ? <span className="text-xs text-muted-foreground" title="Monthly searches, keyword difficulty and US cost per click from SE Ranking (the strategy's numbers first, the rest fetched by the lab)">{text}</span>
    : <span className="block text-xs font-normal text-muted-foreground" title="Monthly searches, keyword difficulty and US cost per click from SE Ranking (the strategy's numbers first, the rest fetched by the lab)">{text}</span>;
}

// One number of a keyword's row in the keyword table (user, 30 Dec 2026): "…" = not fetched from SE Ranking yet,
// "—" = SE Ranking has no data for it. Shown from the sm width; a phone shows VolumeLine instead.
function MetricCell({ m, k }: { m?: PlanMetric; k: 'us' | 'india' | 'kd' | 'cpc' }) {
  const cls = 'hidden text-right text-xs tabular-nums sm:block';
  if (!m) return <span className={`${cls} text-muted-foreground`} title="Not fetched from SE Ranking yet">…</span>;
  const v = m[k] ?? null;
  if (v === null) return <span className={`${cls} text-muted-foreground`} title="SE Ranking has no data for this">—</span>;
  return <span className={cls}>{k === 'cpc' ? `$${v.toFixed(2)}` : v.toLocaleString('en-US')}</span>;
}

// The admin's button next to a keyword's numbers: its latest volume, KD and CPC from SE Ranking (no automatic refresh
// once kept; 200 credits a press).
function RefreshVolumeButton({ onRefresh, busy = false }: { onRefresh: () => void; busy?: boolean }) {
  return (
    <button
      type="button"
      disabled={busy}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); onRefresh(); }}
      className="text-muted-foreground hover:text-foreground disabled:opacity-50"
      title="Get the latest volume, KD and CPC for this keyword from SE Ranking (200 credits)"
      aria-label="Get the latest volume for this keyword"
    >
      <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
    </button>
  );
}

function PlanMarkTag({ mark, withUrl = false }: { mark?: { decision: string; url: string }; withUrl?: boolean }) {
  if (!mark) return withUrl ? <span className="text-xs text-muted-foreground">not in the strategy</span> : null;
  const l = SITE_LABEL[mark.decision] || SITE_LABEL.new;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <StatusTag tone={l.tone}>{l.text}</StatusTag>
      {withUrl && mark.url && <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{mark.url}</span>}
    </span>
  );
}

function PlanMarkDetail({ mark }: { mark?: { decision: string; url: string } }) {
  if (!mark) return null;
  return (
    <p className="flex flex-wrap items-center gap-1.5 rounded-md bg-muted/40 p-2 text-xs">
      <span className="font-medium">Strategy plan:</span>
      <PlanMarkTag mark={mark} />
      {mark.url
        ? <a href={`https://usaindiacfo.com${mark.url}`} target="_blank" rel="noreferrer" className="underline [overflow-wrap:anywhere]">{mark.url}</a>
        : <span className="text-muted-foreground">a new post</span>}
    </p>
  );
}
