// Shadow comparison for the OpenSerp switch-over. With OPENSERP_COMPARE=1 (and OPENSERP not 1), every
// Surfer / SerpHouse call also runs the OpenSerp clone in the background and appends one JSON line to
// data/openserp-compare/YYYY-MM-DD.jsonl: a small summary of what the live tool answered, what the clone
// answered, and the overlap. The live call is never blocked, slowed or failed by this: the clone runs
// fire-and-forget and its errors are logged, not thrown. Each (function, arguments) pair is shadowed at
// most once per process per day, so a cached live answer does not burn clone quota again and again.
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.join(process.cwd(), 'data', 'openserp-compare');
export const shadowOn = () => process.env.OPENSERP_COMPARE === '1' && process.env.OPENSERP !== '1';

const day = () => new Date().toISOString().slice(0, 10);
const seen = new Set<string>();

function log(row: Record<string, unknown>) {
  try {
    fs.mkdirSync(DIR, { recursive: true });
    fs.appendFileSync(path.join(DIR, `${day()}.jsonl`), JSON.stringify(row) + '\n');
  } catch {
    /* a logging failure must never touch the live call */
  }
}

export function shadow(fn: string, args: Record<string, unknown>, live: unknown, run: () => Promise<unknown>, summarise: (live: any, clone: any) => Record<string, unknown>) {
  try {
    if (!shadowOn()) return;
    const key = `${fn}|${JSON.stringify(args)}|${day()}`;
    if (seen.has(key)) return;
    seen.add(key);
    void run().then(
      (clone) => {
        // summarise must not be able to reject this promise: a throw here would be an unhandled rejection.
        let sum: Record<string, unknown>;
        try { sum = summarise(live, clone); } catch (e: any) { sum = { summariseError: String(e?.message || e) }; }
        log({ ts: new Date().toISOString(), fn, args, ...sum });
      },
      (e: any) => log({ ts: new Date().toISOString(), fn, args, cloneError: String(e?.message || e) }),
    );
  } catch {
    /* shadowing must never throw into the live call */
  }
}

// Summaries stay small and comparable; the full payloads are never written.
const organicOf = (j: any) => j?.results?.results?.organic || [];
const serpSide = (j: any) => ({
  organic: organicOf(j).length,
  top5: organicOf(j).slice(0, 5).map((r: any) => String(r.domain || '').toLowerCase()).filter(Boolean),
  paa: (j?.results?.results?.people_also_ask || []).length,
  aiOverview: Boolean(j?.results?.results?.ai_overview),
});
export function sumSerp(live: any, clone: any) {
  const L = serpSide(live), C = serpSide(clone);
  return { live: L, clone: C, top5Overlap: L.top5.filter((d: string) => C.top5.includes(d)).length };
}

const termList = (x: any) => (x?.terms || []).map((t: any) => String(t.term || '').toLowerCase()).filter(Boolean);
export function sumTerms(live: any, clone: any) {
  const L = termList(live), C = termList(clone);
  const top30 = L.slice(0, 30);
  const found = top30.filter((t: string) => C.some((c: string) => c === t || c.includes(t) || t.includes(c))).length;
  return { live: { terms: L.length }, clone: { terms: C.length }, liveTop30: top30.length, liveTop30Found: found };
}

export function sumRank(live: any, clone: any) {
  return { live: { position: live?.position ?? null, totalResults: live?.totalResults ?? null }, clone: { position: clone?.position ?? null, totalResults: clone?.totalResults ?? null } };
}
