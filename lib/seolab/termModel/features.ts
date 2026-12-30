// Pure-TypeScript features + boosted-tree scorer for picking Surfer-like terms (no Python, no ML runtime).
// Port of agent2/feats.py + ctx.py (deployable subset: no embeddings, no whole-page text).
// Inputs at run time: the keyword's page texts (as read by the clone, before cleanPageText), the page texts already
// saved for OTHER keywords (background share; may be empty), and wordrank.json (optional rarity signal).
import { cleanPageText, segments, tokens, termKey } from '../../openserp/terms';

// Same stop list as lib/openserp/terms.ts STOP (not exported there).
const STOP = new Set(("a an and are as at be but by for from has have he her his i if in into is it its of on or our she so than that the their them then there these they this to was we were what when which who will with you your not can do does how more most also about up out all any been being just like may one only other over some such their very would should could " +
  "you're you'll you've you'd it's we're we'll we've they're they'll they've i'm i've i'll don't doesn't didn't can't won't isn't aren't wasn't there's that's what's here's let's").split(' '));
const NUMBER_LABELS = new Set('form forms section sec schedule publication pub rule chapter article clause notice letter gstr itr cp'.split(' '));
const wordOk = (g: string[], j: number) => {
  const x = g[j];
  if (/^\d+$/.test(x)) return j > 0 && NUMBER_LABELS.has(g[j - 1]);
  if (x.length < 2) return g.length > 1 && x !== 'a' && x !== 'i';
  return true;
};
const singular = (w: string) => {
  if (w.length <= 3 || !w.endsWith('s') || /(ss|us|is|'s)$/.test(w)) return w;
  if (/(x|ch|sh|ss)es$/.test(w)) return w.slice(0, -2);
  if (/ies$/.test(w) && w.length > 4) return `${w.slice(0, -3)}y`;
  return w.slice(0, -1);
};

export type PageIn = { segs: string[][]; head: string[][]; fine: string[][] };
export function encodePage(text: string): PageIn {
  const c = cleanPageText(text);
  const lines = c.split(/\n+/);
  return {
    segs: segments(c).map((s) => tokens(s)).filter((x) => x.length),
    head: lines.filter((l) => /^\s*#{1,6}\s/.test(l)).flatMap((l) => segments(l).map((s) => tokens(s))).filter((x) => x.length),
    fine: segments(c).flatMap((s) => s.replace(/\]\([^)]*\)/g, ' ').split(/[(),\[\]{}"\u201c\u201d]/)).map((s) => tokens(s)).filter((x) => x.length),
  };
}

// 1-4 word n-grams, no stop word at either end, single letter "a" allowed inside a phrase ("register a company").
function eachGram(segs: string[][], fn: (g: string[], w: string[], i: number, n: number) => void) {
  for (const w of segs) {
    for (let n = 1; n <= 4; n++) {
      for (let i = 0; i + n <= w.length; i++) {
        const g = w.slice(i, i + n);
        if (STOP.has(g[0]) || STOP.has(g[n - 1])) continue;
        let bad = false;
        for (let j = 0; j < n; j++) {
          if (!wordOk(g, j)) { if (g[j] === 'a' && j > 0 && j < n - 1) continue; bad = true; break; }
        }
        if (bad || new Set(g).size < n) continue;
        fn(g, w, i, n);
      }
    }
  }
}
const inc = (m: Map<string, number>, k: string, c = 1) => m.set(k, (m.get(k) || 0) + c);
export function pageCounts(pages: PageIn[]) {
  const per: Map<string, number>[] = []; const heads: Set<string>[] = []; const surfaces = new Map<string, Map<string, number>>();
  for (const p of pages) {
    const m = new Map<string, number>();
    eachGram(p.segs, (g) => {
      const s = g.join(' '); const k = termKey(s); inc(m, k);
      let sf = surfaces.get(k); if (!sf) surfaces.set(k, (sf = new Map())); inc(sf, s);
    });
    per.push(m);
    const h = new Set<string>(); eachGram(p.head, (g) => h.add(termKey(g.join(' ')))); heads.push(h);
  }
  return { per, heads, surfaces };
}
// Background: for each term, on how many of the other keywords' pages it appears (pass the result of backgroundDf).
export function backgroundDf(otherPages: PageIn[]) {
  const df = new Map<string, number>();
  for (const p of otherPages) { const seen = new Set<string>(); eachGram(p.segs, (g) => seen.add(termKey(g.join(' ')))); seen.forEach((k) => inc(df, k)); }
  return { df, pages: otherPages.length };
}

function ctxFeatures(pages: PageIn[], key: 'segs' | 'fine') {
  const L = new Map<string, Map<string, number>>(); const R = new Map<string, Map<string, number>>();
  const occ = new Map<string, number>(); const bnd = new Map<string, number>();
  const isB = (x: string | undefined) => x === undefined || STOP.has(x) || !wordOk([x], 0);
  for (const p of pages) eachGram(p[key], (g, w, i, n) => {
    const k = termKey(g.join(' '));
    const l = i > 0 ? w[i - 1] : undefined; const r = i + n < w.length ? w[i + n] : undefined;
    const lb = isB(l), rb = isB(r);
    inc(occ, k);
    let lm = L.get(k); if (!lm) L.set(k, (lm = new Map())); inc(lm, lb ? '<B>' : termKey(l!));
    let rm = R.get(k); if (!rm) R.set(k, (rm = new Map())); inc(rm, rb ? '<B>' : termKey(r!));
    if (lb && rb) inc(bnd, k);
  });
  return (k: string, suf: string, out: Record<string, number>) => {
    const o = occ.get(k) || 1; const lm = L.get(k) || new Map(); const rm = R.get(k) || new Map();
    let lmax = 0, rmax = 0, ln = 0, rn = 0;
    lm.forEach((c, w) => { if (w !== '<B>') { ln++; if (c > lmax) lmax = c; } });
    rm.forEach((c, w) => { if (w !== '<B>') { rn++; if (c > rmax) rmax = c; } });
    const lB = lm.get('<B>') || 0, rB = rm.get('<B>') || 0;
    out['bshare' + suf] = (bnd.get(k) || 0) / o; out['lbshare' + suf] = lB / o; out['rbshare' + suf] = rB / o;
    out['ldom' + suf] = lmax / o; out['rdom' + suf] = rmax / o;
    out['lav' + suf] = Math.log1p(ln + lB); out['rav' + suf] = Math.log1p(rn + rB);
    out['av' + suf] = Math.min(out['lav' + suf], out['rav' + suf]); out['dom' + suf] = Math.max(out['ldom' + suf], out['rdom' + suf]);
    out['bcount' + suf] = Math.log1p(bnd.get(k) || 0);
  };
}

export type Row = { key: string; term: string; pages: number; f: Record<string, number> };
export function termFeatures(keyword: string, pages: PageIn[], bg: { df: Map<string, number>; pages: number }, wordRank: Record<string, number> | null): Row[] {
  const { per, heads, surfaces } = pageCounts(pages);
  const N = pages.length;
  const streams = pages.map((p) => ' ' + p.segs.map((s) => s.map((w) => termKey(w)).join(' ')).join(' | ') + ' ');
  const totWords = pages.map((p) => p.segs.reduce((a, s) => a + s.length, 0));
  const unigram = new Map<string, number>();
  for (const m of per) m.forEach((v, k) => { if (!k.includes(' ')) inc(unigram, k, v); });
  const cand = new Map<string, number[]>();
  for (const m of per) m.forEach((_, k) => { if (!cand.has(k)) cand.set(k, per.map((x) => x.get(k) || 0)); });
  const longer = new Map<string, string[]>(); const shorterN = new Map<string, number>();
  for (const k of cand.keys()) {
    const w = k.split(' '); const n = w.length;
    for (let a = 0; a < n; a++) for (let b = a + 1; b <= n; b++) {
      if (b - a === n) continue;
      const s = w.slice(a, b).join(' ');
      if (cand.has(s)) { (longer.get(s) || longer.set(s, []).get(s)!).push(k); inc(shorterN, k); }
    }
  }
  const kwk = termKey(keyword); const kww = new Set(kwk.split(' '));
  let tw = 0; unigram.forEach((v) => (tw += v)); tw = tw || 1;
  const rank = (w: string) => {
    if (!wordRank) return 0;
    const r = wordRank[w] || wordRank[singular(w)] || (w.endsWith('s') ? wordRank[w.slice(0, -1)] : undefined);
    return Math.log(r || 40000);
  };
  const ctxS = ctxFeatures(pages, 'segs'); const ctxF = ctxFeatures(pages, 'fine');
  const rows: Row[] = [];
  const pagesOf = (cs: number[]) => cs.reduce((a, c) => a + (c > 0 ? 1 : 0), 0);
  const sum = (cs: number[]) => cs.reduce((a, c) => a + c, 0);
  for (const [k, cs] of cand) {
    const w = k.split(' '); const n = w.length; const nw = k.replace(/-/g, ' ').split(/\s+/).filter(Boolean).length;
    const P = pagesOf(cs), T = sum(cs);
    const sf = surfaces.get(k) || new Map([[k, 1]]);
    let term = '', best = -1; sf.forEach((c, s) => { if (c > best || (c === best && s < term)) { best = c; term = s; } });
    const lg = longer.get(k) || [];
    let lpages = 0, ltot = 0, lsum = 0;
    for (const o of lg) { const oc = cand.get(o)!; lpages = Math.max(lpages, pagesOf(oc)); const t = sum(oc); ltot = Math.max(ltot, t); lsum += t; }
    const fpos: number[] = [];
    for (const s of streams) { const i = s.indexOf(` ${k} `); if (i >= 0) fpos.push(i / s.length); }
    const rar = wordRank ? term.replace(/-/g, ' ').split(/\s+/).filter((x) => x && !STOP.has(x)).map(rank) : [];
    let pmi = 0;
    if (n > 1) { let prod = 1; for (const x of w) prod *= (unigram.get(x) || 1) / tw; pmi = Math.log((T / tw) / prod) / Math.max(1, n - 1); }
    const cval = Math.log2(nw + 1) * (T - (lg.length ? lsum / lg.length : 0));
    let avgnorm = 0; cs.forEach((c, i) => { avgnorm += c / Math.max(1, totWords[i]) * 1000; }); avgnorm /= N;
    const inner = w.slice(1, -1);
    const f: Record<string, number> = {
      n, nw, chars: k.length, P, cov: P / N, logT: Math.log1p(T), maxc: Math.max(...cs), avgnorm,
      head: heads.reduce((a, h) => a + (h.has(k) ? 1 : 0), 0),
      fpos: fpos.length ? Math.min(...fpos) : 1, fposm: fpos.length ? fpos.reduce((a, x) => a + x, 0) / fpos.length : 1,
      bg: (bg.df.get(k) || 0) / Math.max(1, bg.pages),
      lpages, lratio: lpages / P, ltotr: ltot / T, nlonger: lg.length, nshorter: shorterN.get(k) || 0,
      rmin: rar.length ? Math.min(...rar) : 0, rmax: rar.length ? Math.max(...rar) : 0, rmean: rar.length ? rar.reduce((a, x) => a + x, 0) / rar.length : 0, rsum: rar.reduce((a, x) => a + x, 0),
      pmi, cval, kwover: w.filter((x, i) => w.indexOf(x) === i && kww.has(x)).length / Math.max(1, kww.size),
      kwin: ` ${k} `.includes(` ${kwk} `) || ` ${kwk} `.includes(` ${k} `) ? 1 : 0,
      digit: /\d/.test(k) ? 1 : 0, stopin: inner.some((x) => STOP.has(x) || x === 'a') ? 1 : 0,
    };
    ctxS(k, '', f); ctxF(k, '_f', f);
    rows.push({ key: k, term, pages: P, f });
  }
  return rows;
}

// Boosted-tree ensemble exported by deploy.py (model_*.json).
type Node = [number, number, number, number, number, number, number]; // feature, threshold, left, right, value, isLeaf, missingGoesLeft
export type TermModel = { features: string[]; models: { baseline: number; mean: number; std: number; trees: Node[][] }[] };
export function scoreRows(model: TermModel, rows: Row[]): number[] {
  return rows.map((r) => {
    const x = model.features.map((k) => Math.round(r.f[k] * 1e9) / 1e9); // same 9-decimal rounding as deploy.py
    let total = 0;
    for (const m of model.models) {
      let s = m.baseline;
      for (const t of m.trees) {
        let i = 0;
        while (!t[i][5]) { const nd = t[i]; const v = x[nd[0]]; i = v === undefined || Number.isNaN(v) ? (nd[6] ? nd[2] : nd[3]) : v <= nd[1] ? nd[2] : nd[3]; }
        s += t[i][4];
      }
      total += (s - m.mean) / m.std;
    }
    return total;
  });
}
// The writer's list: the `limit` best-scored terms (Surfer keeps nested phrases, so no containment filter).
export function pickTerms(model: TermModel, rows: Row[], limit = 40) {
  const s = scoreRows(model, rows);
  return rows.map((r, i) => ({ ...r, score: s[i] })).sort((a, b) => b.score - a.score || b.pages - a.pages || (a.term < b.term ? -1 : 1)).slice(0, limit);
}
