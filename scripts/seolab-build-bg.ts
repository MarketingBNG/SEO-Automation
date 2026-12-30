// One-off build of lib/seolab/termModel/bg45.json: on how many of the training pages (the 350 pages of the 45 keywords
// the Surfer-clone model was trained on) each term appears. The model's background signal ("is this term common on
// other topics' pages?") reads it at run time, so the lab needs no other keyword's pages. Terms on a single page are
// left out (their share is about 0 either way) to keep the file small. The training pages' addresses are kept too:
// when the lab reads one of them for a keyword, that page's own terms are taken back out (lib/seolab/termModel/index.ts),
// as the model was trained with the OTHER keywords' pages only.
// Run (DATABASE_URL may be a dummy; nothing is read from it):
//   npx tsx scripts/seolab-build-bg.ts <texts45.json> <competitors45.json> <fetch45-log.json> <source45.json> <out.json>
import fs from 'fs';
import { encodePage, backgroundDf } from '../lib/seolab/termModel/features';
import { normalizeUrl } from '../lib/openserp/terms';

const [textsPath, compPath, logPath, srcPath, out] = process.argv.slice(2);
const read = (p: string) => JSON.parse(fs.readFileSync(p, 'utf8'));
const texts: Record<string, string[]> = read(textsPath);
const comp: Record<string, { url: string }[]> = read(compPath);
const log: Record<string, { url: string; used?: boolean }[]> = read(logPath);
const src: Record<string, string> = read(srcPath);

const { df, pages } = backgroundDf(Object.values(texts).flatMap((p) => p.map(encodePage)));
const keep: Record<string, number> = {};
df.forEach((c, k) => { if (c >= 2) keep[k] = c; });

// Addresses: the pages actually read for the 40 new keywords (fetch log, used), all Surfer competitors for the first 5
// (their per-page read log was not kept; 48 of their 50 pages were read).
const urls = new Set<string>();
for (const kw of Object.keys(texts)) {
  const list = src[kw] === 'old5' ? comp[kw] || [] : (log[kw] || []).filter((x) => x.used);
  for (const x of list) if (x?.url) urls.add(normalizeUrl(x.url));
}
const json = JSON.stringify({ pages, df: keep, urls: [...urls].sort() });
fs.writeFileSync(out, json);
console.log(`pages ${pages}, terms kept ${Object.keys(keep).length} of ${df.size}, urls ${urls.size}, ${(json.length / 1024).toFixed(0)} KB`);
