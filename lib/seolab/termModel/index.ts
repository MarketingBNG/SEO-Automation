// SEO Lab: Surfer-like coverage terms picked by a trained model (user, 30 Dec 2026: "Surfer ke naye model ke sath").
// The model (assets/seolab-term-model/model45.json: 2 x 200 boosted trees) learned from Surfer's own term lists for
// 45 keywords which terms Surfer puts first. On keywords it had not seen, its 40 terms hold about 61% of Surfer's top
// 30 and about 80% of their minimum mentions (scratchpad agent2 report, 30 Dec 2026). It reads the same page texts
// the clone already reads; no search, no proxy data, no paid call. The features are in ./features.ts (the exact code
// the model was trained with: TypeScript and Python scores were equal on all 594,368 training rows).
// Files, read from disk once per server (shipped with every API route through next.config's ./assets/** include):
// - model45.json: the trees
// - wordrank.json: word frequency ranks (from bert-base-uncased's vocabulary, Apache-2.0), the rarity signal
// - bg45.json: on how many of the 350 training pages each term appears (the background signal), and those pages'
//   addresses (scripts/seolab-build-bg.ts)
// LAB_TERM_MODEL=off goes back to the earlier rule-based pick (lib/seolab/termSelect.ts).
import fs from 'fs';
import path from 'path';
import { encodePage, backgroundDf, termFeatures, pickTerms, pageCounts, type TermModel } from './features';
import { normalizeUrl } from '../../openserp/terms';

export const MODEL_NAME = 'surfer-clone-45';
export const MODEL_TERMS = 40;
export const termModelOn = () => process.env.LAB_TERM_MODEL !== 'off';

type Bg = { pages: number; df: Record<string, number>; urls: string[] };
let files: { model: TermModel; wordRank: Record<string, number>; bg: Bg; urls: Set<string> } | null = null;
function load() {
  if (!files) {
    const dir = path.join(process.cwd(), 'assets', 'seolab-term-model');
    const read = (f: string) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const bg: Bg = read('bg45.json');
    files = { model: read('model45.json'), wordRank: read('wordrank.json'), bg, urls: new Set(bg.urls) };
  }
  return files;
}

export type ModelTerm = { term: string; target_range: { min: number; max: number }; pages: number; avg: number; headings: number; score: number };

// The `limit` best terms for a keyword from its ranking pages' texts, with a range per term (25th to 75th percentile
// of its counts on the pages that use it, as buildTerms). The model was trained with the OTHER keywords' pages as
// background, so a page that was itself a training page (the same address) is taken back out of the background.
export function modelTermsFor(keyword: string, pages: { url: string; text: string }[], limit = MODEL_TERMS): ModelTerm[] {
  if (!pages.length) return [];
  const { model, wordRank, bg, urls } = load();
  const enc = pages.map((p) => encodePage(p.text));
  const own = enc.filter((_, i) => urls.has(normalizeUrl(pages[i].url)));
  const df = new Map(Object.entries(bg.df));
  if (own.length) backgroundDf(own).df.forEach((c, k) => { const v = df.get(k); if (v !== undefined) df.set(k, Math.max(0, v - c)); });
  const rows = termFeatures(keyword, enc, { df, pages: Math.max(1, bg.pages - own.length) }, wordRank);
  const { per, heads } = pageCounts(enc);
  return pickTerms(model, rows, limit).map((r) => {
    const used = per.map((m) => m.get(r.key) || 0).filter((c) => c > 0).sort((a, b) => a - b);
    const q = (p: number) => (used.length ? used[Math.min(used.length - 1, Math.floor(p * used.length))] : 1);
    const lo = q(0.25), hi = q(0.75);
    return {
      term: r.term,
      target_range: { min: lo, max: Math.max(hi, lo) },
      pages: used.length,
      avg: used.reduce((s, c) => s + c, 0) / enc.length,
      headings: heads.filter((h) => h.has(r.key)).length,
      score: Math.round(r.score * 1000) / 1000,
    };
  });
}
